import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ProtectedAccessMessage } from "@/features/authorization/components/protected-access-message";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import { reportServerError } from "@/server/report-server-error";
import { BrowserTime } from "@/shared/components/browser-time";
import { EmptyState, ErrorState } from "@/shared/components/feedback-states";
import { PageHeader } from "@/shared/components/page-header";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import {
  articleIdSchema,
  articleSlugSchema,
  articleStatuses,
} from "../education-article";
import {
  articlePath,
  editArticlePath,
  educationPath,
  manageEducationPath,
  newArticlePath,
} from "../education-paths";
import {
  articlePageSize,
  listArticles,
  readArticleForEditing,
  readPublishedArticle,
} from "../server/education-repository";
import { EducationArticleForm } from "./education-article-form";

export type EducationSearch = Promise<{
  page?: string | string[];
  saved?: string | string[];
}>;

const loadFailed = Symbol("education load failed");
function markLoadFailed(error: unknown): typeof loadFailed {
  reportServerError("Load educational content failed", error);
  return loadFailed;
}
const saveMessages = {
  save: "Article saved.",
  publish: "Article published.",
  archive: "Article withdrawn.",
};

async function getEducationAccess(view: "reader" | "manage") {
  const access = await getPermissionAccess(
    view === "reader" ? "education:view-published" : "education:manage",
  );
  if (access.status === "unauthenticated") redirect("/login");
  return access;
}

function EducationLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  return (
    <Button
      nativeButton={false}
      render={<Link href={href} prefetch={false} />}
      variant="outline"
    >
      {children}
    </Button>
  );
}

function EducationLoadFailure() {
  return (
    <ErrorState
      title="Education temporarily unavailable"
      description="Reload this page to try again."
    />
  );
}

export async function EducationDirectory({
  view,
  searchParams,
}: {
  view: "reader" | "manage";
  searchParams: EducationSearch;
}) {
  const access = await getEducationAccess(view);
  if (access.status !== "allowed")
    return <ProtectedAccessMessage access={access} />;
  const { page: pageParam, saved } = await searchParams;
  const page =
    typeof pageParam === "string" && /^[1-9]\d{0,5}$/.test(pageParam)
      ? Number(pageParam)
      : 1;
  const rows = await listArticles(page, view).catch(markLoadFailed);
  if (rows === loadFailed) return <EducationLoadFailure />;

  const managing = view === "manage";
  const basePath = managing ? manageEducationPath : educationPath;
  const previous = page === 2 ? basePath : `${basePath}?page=${page - 1}`;
  const hasNext = rows.length > articlePageSize && page < 999999;
  const notice =
    managing && (saved === "save" || saved === "publish" || saved === "archive")
      ? saveMessages[saved]
      : null;

  return (
    <>
      <PageHeader
        hideTitle
        title={managing ? "Educational content" : "Education"}
        primaryAction={
          managing && (
            <EducationLink href={newArticlePath}>New article</EducationLink>
          )
        }
        secondaryActions={
          managing && (
            <EducationLink href={educationPath}>View Education</EducationLink>
          )
        }
      />
      <div className="space-y-4">
        {notice && <output className="block">{notice}</output>}
        {!rows.length && (
          <EmptyState
            title={
              page > 1
                ? "No articles on this page"
                : managing
                  ? "No articles yet"
                  : "No published articles yet"
            }
            description={
              managing
                ? "Create an article to get started."
                : "Published articles will appear here."
            }
          />
        )}
        {rows.length > 0 && (
          <ul className="grid gap-4 md:grid-cols-2">
            {rows.slice(0, articlePageSize).map((article) => {
              const instant = managing
                ? article.updatedAt
                : article.publishedAt;
              return (
                <li
                  className="min-w-0 space-y-2 rounded-xl border bg-card p-4"
                  key={article.id}
                >
                  <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                    <span className="wrap-anywhere">{article.category}</span>
                    {managing && (
                      <Badge variant="outline">
                        {articleStatuses[article.status]}
                      </Badge>
                    )}
                  </div>
                  <h2 className="wrap-anywhere text-dms-card-heading">
                    <Link
                      className="underline-offset-4 hover:underline focus-visible:underline"
                      href={
                        managing
                          ? editArticlePath(article.id)
                          : articlePath(article.slug)
                      }
                      prefetch={false}
                    >
                      {article.title}
                    </Link>
                  </h2>
                  {article.summary && (
                    <p className="line-clamp-3 wrap-anywhere text-sm">
                      {article.summary}
                    </p>
                  )}
                  {instant && (
                    <p className="text-sm text-muted-foreground">
                      {managing ? "Updated " : "Published "}
                      <BrowserTime instant={instant.toISOString()} />
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {(page > 1 || hasNext) && (
          <nav
            aria-label="Education pages"
            className="flex flex-wrap items-center gap-3"
          >
            {page > 1 && (
              <EducationLink href={previous}>Previous</EducationLink>
            )}
            <span className="text-sm">Page {page}</span>
            {hasNext && (
              <EducationLink href={`${basePath}?page=${page + 1}`}>
                Next
              </EducationLink>
            )}
          </nav>
        )}
      </div>
    </>
  );
}

export async function EducationArticle({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const access = await getEducationAccess("reader");
  if (access.status !== "allowed")
    return <ProtectedAccessMessage access={access} />;
  const slug = articleSlugSchema.safeParse((await params).slug);
  if (!slug.success) notFound();
  const article = await readPublishedArticle(slug.data).catch(markLoadFailed);
  if (article === loadFailed) return <EducationLoadFailure />;
  if (!article) notFound();

  return (
    <article className="max-w-3xl">
      <PageHeader
        title={article.title}
        metadata={
          <>
            <p>{article.category}</p>
            {article.publishedAt && (
              <p>
                Published{" "}
                <BrowserTime instant={article.publishedAt.toISOString()} />
              </p>
            )}
          </>
        }
        secondaryActions={
          <EducationLink href={educationPath}>Back to Education</EducationLink>
        }
      />
      <div className="space-y-5 rounded-xl border bg-card p-4 sm:p-6">
        {article.summary && (
          <p className="wrap-anywhere whitespace-pre-wrap text-muted-foreground">
            {article.summary}
          </p>
        )}
        <div className="wrap-anywhere whitespace-pre-wrap leading-relaxed">
          {article.content}
        </div>
      </div>
    </article>
  );
}

export async function EducationEditor({
  params,
}: {
  params?: Promise<{ id: string }>;
}) {
  const access = await getEducationAccess("manage");
  if (access.status !== "allowed")
    return <ProtectedAccessMessage access={access} />;
  let article: Awaited<ReturnType<typeof readArticleForEditing>> | undefined;
  if (params) {
    const id = articleIdSchema.safeParse((await params).id);
    if (!id.success) notFound();
    const result = await readArticleForEditing(id.data).catch(markLoadFailed);
    if (result === loadFailed) return <EducationLoadFailure />;
    if (!result) notFound();
    article = result;
  }
  return (
    <>
      <PageHeader
        title={article ? "Edit article" : "New article"}
        metadata={
          article && (
            <>
              Updated <BrowserTime instant={article.updatedAt.toISOString()} />
            </>
          )
        }
        secondaryActions={
          <EducationLink href={manageEducationPath}>
            Back to educational content
          </EducationLink>
        }
      />
      <EducationArticleForm
        article={article}
        key={article?.revision ?? "new"}
      />
    </>
  );
}
