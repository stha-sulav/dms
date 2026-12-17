import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { startSession } from "@/features/auth/server/session";
import { epochSeconds } from "@/features/auth/server/session-cookies";
import {
  adminGetUser,
  applicationUser,
  config,
  cookieJar,
  findUserByCognitoSub,
  initiate,
  issuer,
  listGroups,
  queryUsers,
  requestHeaders,
  revalidatePath,
  signJwt,
} from "@/features/auth/server/session-test-setup.mjs";
import type { ApplicationRole } from "@/features/authorization/role-policy";
import { getSidebarNavigation } from "@/features/navigation/sidebar-navigation";
import { renderWithAppRouter } from "@/shared/components/route-button-test-support";
import { submitConfirmedArticleWithdrawal } from "../components/education-article-form";
import {
  EducationArticle,
  EducationDirectory,
  EducationEditor,
} from "../components/education-pages";
import { articleLimits } from "../education-article";
import { saveArticle } from "./education-actions";

const id = "23842782-9c67-4824-9a0b-a0bb72bc9e44";
const colleagueId = "23842782-9c67-4824-9a0b-a0bb72bc9e45";
const createdAt = "2026-12-17T12:00:00.123456Z";
const changedAt = "2026-12-17T12:01:00.654321Z";
const firstRevision = "1797508800.123456";
const secondRevision = "1797508860.654321";
const content =
  "First paragraph.\n\nSecond paragraph with <strong>literal markup</strong>.";
const fields = {
  operation: "create",
  intent: "save",
  title: "Synthetic article",
  slug: "synthetic-article",
  category: "App guide",
  summary: "Synthetic summary",
  content,
};
const params = Promise.resolve({ slug: fields.slug });
const editorParams = Promise.resolve({ id });
const searchParams = Promise.resolve({});
type StoredArticle = {
  author: unknown;
  title: unknown;
  slug: unknown;
  category: unknown;
  summary: unknown;
  content: unknown;
  status: unknown;
  publishedAt: string | null;
  updatedAt: string;
  revision: string;
};
let article: StoredArticle | undefined;
let role: ApplicationRole;
let actorId: string;
let failRead: boolean;

async function signIn(nextRole: ApplicationRole, userId = applicationUser.id) {
  role = nextRole;
  actorId = userId;
  cookieJar.clear();
  const claims = {
    iss: issuer,
    sub: applicationUser.cognitoSub,
    exp: epochSeconds() + 360,
  };
  initiate.mock.mockImplementationOnce(async () => ({
    AuthenticationResult: {
      AccessToken: signJwt({
        ...claims,
        token_use: "access",
        client_id: config.clientId,
        username: "synthetic-user",
        scope: "aws.cognito.signin.user.admin",
        "cognito:groups": [role],
      }),
      IdToken: signJwt({
        ...claims,
        token_use: "id",
        aud: config.clientId,
        email: "synthetic@example.test",
        email_verified: true,
        name: "Synthetic user",
      }),
      RefreshToken: "synthetic-refresh",
    },
  }));
  assert.equal(
    (
      await startSession({
        email: "synthetic@example.test",
        password: "Synthetic-Password123",
      })
    ).status,
    "authenticated",
  );
}

function form(values: Record<string, string>) {
  const result = new FormData();
  for (const [name, value] of Object.entries(values)) result.set(name, value);
  return result;
}

function expectRedirect(path: string) {
  return { digest: `NEXT_REDIRECT;replace;${path};307;` };
}

function saved(values: Record<string, string>) {
  return assert.rejects(
    saveArticle(null, form(values)).then(async (message) => {
      await queryUsers.mock.calls.at(-1)?.result;
      assert.fail(message);
    }),
    expectRedirect(`/admin/education?saved=${values.intent}`),
  );
}

function directory(view: "reader" | "manage" = "reader") {
  return EducationDirectory({ view, searchParams }).then(renderWithAppRouter);
}

function directLink() {
  return EducationArticle({ params }).then(renderWithAppRouter);
}

beforeEach(() => {
  for (const fn of [
    adminGetUser,
    findUserByCognitoSub,
    initiate,
    listGroups,
    queryUsers,
    revalidatePath,
  ]) {
    fn.mock.restore();
    fn.mock.resetCalls();
  }
  article = undefined;
  failRead = false;
  process.env.AUTH_SESSION_SECRET = "a5".repeat(32);
  process.env.COGNITO_USER_POOL_ID = config.userPoolId;
  process.env.COGNITO_CLIENT_ID = config.clientId;
  process.env.COGNITO_CLIENT_SECRET = config.clientSecret;
  process.env.AWS_REGION = "us-east-1";
  requestHeaders.set("origin", "https://example.test");
  listGroups.mock.mockImplementation(async () => ({
    Groups: [{ GroupName: role }],
  }));
  findUserByCognitoSub.mock.mockImplementation(async () => ({
    ...applicationUser,
    id: actorId,
  }));
  adminGetUser.mock.mockImplementation(async () => ({
    Enabled: true,
    Username: "synthetic-user",
    UserStatus: "CONFIRMED",
    UserAttributes: [{ Name: "sub", Value: applicationUser.cognitoSub }],
  }));
  queryUsers.mock.mockImplementation(async ({ text }, values) => {
    assert.match(text, /"educational_articles"/);
    if (text.startsWith("insert")) {
      const [author, title, slug, category, summary, body, status] = values;
      assert.match(text, /on conflict \("slug"\) do nothing/);
      if (article?.slug === slug) return { rows: [] };
      article = {
        author,
        title,
        slug,
        category,
        summary,
        content: body,
        status,
        publishedAt: status === "PUBLISHED" ? createdAt : null,
        updatedAt: createdAt,
        revision: firstRevision,
      };
      return { rows: [[slug]] };
    }
    if (text.startsWith("update")) {
      assert.ok(article);
      assert.match(text, /extract\(epoch from .*"updated_at"\)::text =/);
      assert.doesNotMatch(text, /"author_id"/);
      if (!values.includes(article.revision)) return { rows: [] };
      if (values[0] === "ARCHIVED") {
        assert.ok(values.includes("PUBLISHED"));
        if (article.status !== "PUBLISHED") return { rows: [] };
        article = { ...article, status: "ARCHIVED", updatedAt: changedAt };
        return { rows: [[article.slug]] };
      }
      const [title, category, summary, body] = values;
      article = {
        ...article,
        title,
        category,
        summary,
        content: body,
        updatedAt: changedAt,
        revision: secondRevision,
      };
      if (values[4] === "PUBLISHED") {
        assert.match(text, /"published_at" = now\(\)/);
        article.status = "PUBLISHED";
        article.publishedAt = changedAt;
      }
      return { rows: [[article.slug]] };
    }
    assert.match(text, /^select /);
    if (failRead) throw new Error("Synthetic query failure");
    const isEditor = text.includes("extract(epoch");
    const isDetail = text.includes('"content"');
    if (!isEditor && (role !== "ADMIN" || isDetail)) {
      assert.match(text, /"educational_articles"\."status" =/);
      assert.ok(values.includes("PUBLISHED"));
    }
    if (
      !article ||
      (values.includes("PUBLISHED") && article.status !== "PUBLISHED")
    )
      return { rows: [] };
    if (isDetail && !values.includes(isEditor ? id : article.slug))
      return { rows: [] };
    return {
      rows: [
        [
          id,
          article.slug,
          article.title,
          article.category,
          article.summary,
          article.status,
          article.publishedAt,
          article.updatedAt,
          ...(isDetail ? [article.content] : []),
          ...(isEditor ? [article.revision] : []),
        ],
      ],
    };
  });
});

test("administrators can reopen, edit, publish and withdraw another admin's draft", async () => {
  await signIn("ADMIN");
  await saved(fields);
  assert.equal(article?.author, applicationUser.id);
  assert.equal(article?.publishedAt, null);
  assert.match(await directory("manage"), /Draft/);
  assert.equal(
    await saveArticle(null, form(fields)),
    "That article link is already in use.",
  );

  await signIn("PATIENT");
  assert.match(await directory(), /No published articles yet/);
  await assert.rejects(directLink(), {
    digest: "NEXT_HTTP_ERROR_FALLBACK;404",
  });

  await signIn("ADMIN", colleagueId);
  const editor = renderWithAppRouter(
    await EducationEditor({ params: editorParams }),
  );
  assert.match(editor, /value="Synthetic article"/);
  assert.match(editor, /value="App guide"/);
  assert.match(editor, /Second paragraph with &lt;strong&gt;literal markup/);
  assert.match(editor, /All signed-in roles/);
  const edit = {
    ...fields,
    id,
    revision: firstRevision,
    operation: "update",
    title: "Updated article",
    intent: "publish",
  };
  await saved(edit);
  assert.equal(article?.author, applicationUser.id);
  assert.equal(article?.publishedAt, changedAt);
  assert.match(await directory("manage"), /Published/);
  assert.equal(
    await saveArticle(null, form(edit)),
    "This article has changed. Reload it before saving.",
  );

  for (const reader of [
    "PATIENT",
    "DOCTOR",
    "NUTRITIONIST",
    "ADMIN",
  ] as const) {
    await signIn(reader);
    assert.match(
      await directory(),
      /href="\/education\/synthetic-article"[^>]*>Updated article/,
    );
    const markup = await directLink();
    assert.match(
      markup,
      /First paragraph\.\n\nSecond paragraph with &lt;strong&gt;literal markup/,
    );
    assert.match(markup, /dateTime="2026-12-17T12:01:00.654Z"/i);
    const links = getSidebarNavigation(reader).groups.flatMap((group) =>
      group.items.map(({ href }) => href),
    );
    assert.ok(links.includes("/education"));
    assert.equal(links.includes("/admin/education"), reader === "ADMIN");
  }

  await signIn("ADMIN", colleagueId);
  await saved({
    id,
    operation: "update",
    intent: "archive",
    revision: secondRevision,
  });
  assert.equal(article?.title, edit.title);
  assert.equal(article?.publishedAt, changedAt);
  assert.match(await directory("manage"), /Archived/);
  assert.ok(
    revalidatePath.mock.calls.some(
      ({ arguments: args }) => args[0] === "/education/synthetic-article",
    ),
  );
  await signIn("PATIENT");
  assert.match(await directory(), /No published articles yet/);
  await assert.rejects(directLink(), {
    digest: "NEXT_HTTP_ERROR_FALLBACK;404",
  });
});

test("saving edits keeps a draft private and prefills the saved fields when reopened", async () => {
  await signIn("ADMIN");
  await saved(fields);
  await saved({
    ...fields,
    id,
    operation: "update",
    revision: firstRevision,
    title: "Edited draft title",
    category: "Edited category",
    summary: "",
    content: "Edited draft body",
  });
  const editor = renderWithAppRouter(
    await EducationEditor({ params: editorParams }),
  );
  assert.match(editor, /value="Edited draft title"/);
  assert.match(editor, /value="Edited category"/);
  assert.match(editor, /Edited draft body/);
  assert.equal(article?.summary, null);
  assert.equal(article?.status, "DRAFT");
  assert.equal(article?.publishedAt, null);
  assert.match(await directory(), /No published articles yet/);
  await assert.rejects(directLink(), {
    digest: "NEXT_HTTP_ERROR_FALLBACK;404",
  });
});

test("only a confirmed withdrawal submits, blocks a concurrent repeat, and can retry a failed request", async () => {
  await signIn("ADMIN");
  await saved({ ...fields, intent: "publish" });
  const editor = renderWithAppRouter(
    await EducationEditor({ params: editorParams }),
  );
  assert.match(
    editor,
    /<\/form>[\s\S]*<button[^>]*type="button"[^>]*>Withdraw article<\/button>/,
  );
  assert.doesNotMatch(editor, /name="intent"[^>]*value="archive"/);
  assert.match(editor, />Save changes<\/button>/);

  const confirmation = { id, revision: firstRevision };
  const inFlight = { current: false };
  const writesBefore = queryUsers.mock.callCount();
  assert.equal(
    await submitConfirmedArticleWithdrawal(null, inFlight),
    undefined,
  );
  assert.equal(queryUsers.mock.callCount(), writesBefore);

  const finish = Promise.withResolvers<void>();
  queryUsers.mock.mockImplementationOnce(async ({ text }, values) => {
    assert.match(text, /^update "educational_articles"/);
    assert.match(text, /set "status" =/);
    assert.ok(values.includes("ARCHIVED"));
    assert.ok(values.includes(firstRevision));
    await finish.promise;
    return { rows: [] };
  });

  const first = submitConfirmedArticleWithdrawal(confirmation, inFlight);
  assert.equal(inFlight.current, true);
  assert.equal(
    await submitConfirmedArticleWithdrawal(confirmation, inFlight),
    undefined,
  );
  finish.resolve();
  assert.equal(
    await first,
    "This article has changed. Reload it before saving.",
  );
  assert.equal(queryUsers.mock.callCount(), writesBefore + 1);
  assert.equal(inFlight.current, false);
  assert.equal(article?.status, "PUBLISHED");
  assert.equal(article?.content, fields.content);

  await assert.rejects(
    submitConfirmedArticleWithdrawal(confirmation, inFlight),
    expectRedirect("/admin/education?saved=archive"),
  );
  assert.equal(queryUsers.mock.callCount(), writesBefore + 2);
  assert.equal(article?.status, "ARCHIVED");
  assert.equal(article?.content, fields.content);
});

test("reader actions, missing origins, and invalid fields reach no article query", async () => {
  const location = expectRedirect("/login");
  cookieJar.clear();
  await assert.rejects(directLink(), location);
  for (const reader of ["PATIENT", "DOCTOR", "NUTRITIONIST"] as const) {
    await signIn(reader);
    assert.match(
      await saveArticle(null, form(fields)),
      /do not have permission/,
    );
    assert.doesNotMatch(
      renderWithAppRouter(await EducationEditor({})),
      /<form/,
    );
  }
  await signIn("ADMIN");
  requestHeaders.delete("origin");
  assert.match(await saveArticle(null, form(fields)), /do not have permission/);
  requestHeaders.set("origin", "https://example.test");
  assert.equal(
    await saveArticle(null, form({ ...fields, content: " \n " })),
    "Enter the article content.",
  );
  assert.match(
    await saveArticle(
      null,
      form({ ...fields, title: "a".repeat(articleLimits.title + 1) }),
    ),
    /Title must be at most/,
  );
  assert.equal(queryUsers.mock.callCount(), 0);
});

test("load failure is distinct from a successful empty reader directory", async () => {
  await signIn("PATIENT");
  const empty = await directory();
  await queryUsers.mock.calls.at(-1)?.result;
  assert.match(empty, /No published articles yet/);
  failRead = true;
  assert.match(await directory(), /Education temporarily unavailable/);
  assert.match(await directLink(), /Education temporarily unavailable/);
});
