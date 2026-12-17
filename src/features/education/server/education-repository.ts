import "server-only";

import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { educationalArticles as articles } from "@/db/schema/educational-articles";
import type { ArticleMutation } from "../education-article";

export const articlePageSize = 20;
const published = eq(articles.status, "PUBLISHED");
const revision = sql<string>`extract(epoch from ${articles.updatedAt})::text`;

const articleSummary = {
  id: articles.id,
  slug: articles.slug,
  title: articles.title,
  category: articles.category,
  summary: articles.summary,
  status: articles.status,
  publishedAt: articles.publishedAt,
  updatedAt: articles.updatedAt,
};

export function listArticles(page: number, view: "reader" | "manage") {
  return db
    .select(articleSummary)
    .from(articles)
    .where(view === "reader" ? published : undefined)
    .orderBy(
      desc(view === "reader" ? articles.publishedAt : articles.updatedAt),
      desc(articles.id),
    )
    .limit(articlePageSize + 1)
    .offset((page - 1) * articlePageSize);
}

export async function readPublishedArticle(slug: string) {
  const [article] = await db
    .select({ ...articleSummary, content: articles.content })
    .from(articles)
    .where(and(published, eq(articles.slug, slug)))
    .limit(1);
  return article ?? null;
}

export async function readArticleForEditing(id: string) {
  const [article] = await db
    .select({ ...articleSummary, content: articles.content, revision })
    .from(articles)
    .where(eq(articles.id, id))
    .limit(1);
  return article ?? null;
}

export async function writeArticle(input: ArticleMutation, authorId: string) {
  const { intent } = input;
  const now = sql`now()`;

  if (input.operation === "create") {
    const [article] = await db
      .insert(articles)
      .values({
        title: input.title,
        category: input.category,
        summary: input.summary || null,
        content: input.content,
        authorId,
        slug: input.slug,
        status: intent === "publish" ? "PUBLISHED" : "DRAFT",
        publishedAt: intent === "publish" ? now : null,
      })
      .onConflictDoNothing({ target: articles.slug })
      .returning({ slug: articles.slug });
    return article
      ? ({ status: "saved", ...article } as const)
      : ({ status: "duplicate" } as const);
  }

  const fields =
    intent === "archive"
      ? undefined
      : {
          title: input.title,
          category: input.category,
          summary: input.summary || null,
          content: input.content,
        };
  const [article] = await db
    .update(articles)
    .set({
      ...fields,
      updatedAt: now,
      ...(intent === "publish" && { status: "PUBLISHED", publishedAt: now }),
      ...(intent === "archive" && { status: "ARCHIVED" }),
    })
    .where(
      and(
        eq(articles.id, input.id),
        eq(revision, input.revision),
        intent === "publish"
          ? inArray(articles.status, ["DRAFT", "ARCHIVED"])
          : undefined,
        intent === "archive" ? published : undefined,
      ),
    )
    .returning({ slug: articles.slug });
  return article
    ? ({ status: "saved", ...article } as const)
    : ({ status: "changed" } as const);
}
