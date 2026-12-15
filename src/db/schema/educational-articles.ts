import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { articleStatusEnum } from "./enums";
import { users } from "./users";

export const educationalArticles = pgTable(
  "educational_articles",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id, {
        onDelete: "no action",
        onUpdate: "no action",
      }),
    title: varchar("title", { length: 255 }).notNull(),
    slug: varchar("slug", { length: 255 }).notNull().unique(),
    category: varchar("category", { length: 100 }).notNull(),
    summary: text("summary"),
    content: text("content").notNull(),
    coverImageKey: text("cover_image_key"),
    status: articleStatusEnum("status").notNull().default("DRAFT"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("idx_articles_author").on(table.authorId),
    index("idx_articles_published")
      .on(table.publishedAt.desc())
      .where(sql`${table.status} = 'PUBLISHED'`),
    check(
      "chk_educational_articles_title_not_blank",
      sql`${table.title} ~ '[^[:space:]]'`,
    ),
    check(
      "chk_educational_articles_slug_not_blank",
      sql`${table.slug} ~ '[^[:space:]]'`,
    ),
    check(
      "chk_educational_articles_category_not_blank",
      sql`${table.category} ~ '[^[:space:]]'`,
    ),
    check(
      "chk_educational_articles_content_not_blank",
      sql`${table.content} ~ '[^[:space:]]'`,
    ),
    check(
      "chk_educational_articles_published_at",
      sql`(${table.status} <> 'PUBLISHED' OR ${table.publishedAt} IS NOT NULL)`,
    ),
  ],
);
export type EducationalArticle = typeof educationalArticles.$inferSelect;
export type NewEducationalArticle = typeof educationalArticles.$inferInsert;
