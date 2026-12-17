import { z } from "zod";

export const articleLimits = {
  title: 255,
  slug: 255,
  category: 100,
  summary: 2000,
  content: 100000,
};

export const articleStatuses = {
  DRAFT: "Draft",
  PUBLISHED: "Published",
  ARCHIVED: "Archived",
};

export const articleIdSchema = z.uuid();
export const articleSlugSchema = z
  .string()
  .min(1)
  .max(articleLimits.slug)
  .refine((value) => !value.includes("\0"));
export const newSlugPattern = "[a-z0-9]+(-[a-z0-9]+)*";

function articleText(label: string, limit: number) {
  return z
    .string()
    .trim()
    .max(limit, `${label} must be at most ${limit} characters.`)
    .refine(
      (value) => !value.includes("\0"),
      `${label} contains an invalid character.`,
    );
}

const articleFields = z.object({
  title: articleText("Title", articleLimits.title).min(1, "Enter a title."),
  category: articleText("Category", articleLimits.category).min(
    1,
    "Enter a category.",
  ),
  summary: articleText("Summary", articleLimits.summary),
  content: articleText("Content", articleLimits.content).min(
    1,
    "Enter the article content.",
  ),
});

const articleReference = z.object({
  operation: z.literal("update"),
  id: articleIdSchema,
  revision: z.string().regex(/^-?\d{1,13}\.\d{6}$/),
});

export const articleMutationSchema = z.discriminatedUnion("operation", [
  articleFields.extend({
    operation: z.literal("create"),
    intent: z.enum(["save", "publish"]),
    slug: articleText("Article link", articleLimits.slug).regex(
      new RegExp(`^${newSlugPattern}$`),
      "Use lowercase letters, numbers, and single hyphens in the article link.",
    ),
  }),
  z.discriminatedUnion("intent", [
    articleReference.extend({ intent: z.literal("archive") }),
    articleFields.extend({
      ...articleReference.shape,
      intent: z.enum(["save", "publish"]),
    }),
  ]),
]);

export type ArticleMutation = z.infer<typeof articleMutationSchema>;
