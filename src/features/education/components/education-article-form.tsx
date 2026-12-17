"use client";

import { useActionState, useState } from "react";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { Textarea } from "@/shared/components/ui/textarea";
import {
  articleLimits,
  articleStatuses,
  newSlugPattern,
} from "../education-article";
import { saveArticle } from "../server/education-actions";

type EditableArticle = {
  id: string;
  revision: string;
  title: string;
  slug: string;
  category: string;
  summary: string | null;
  content: string;
  status: keyof typeof articleStatuses;
};

export function EducationArticleForm({
  article,
}: {
  article?: EditableArticle;
}) {
  const status = article?.status ?? "DRAFT";
  const [message, submit, isPending] = useActionState(saveArticle, null);
  const [fields, setFields] = useState({
    title: article?.title ?? "",
    slug: article?.slug ?? "",
    category: article?.category ?? "",
    summary: article?.summary ?? "",
    content: article?.content ?? "",
  });

  function field(name: keyof typeof fields) {
    return {
      id: name,
      name,
      maxLength: articleLimits[name],
      value: fields[name],
      onChange: (
        event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
      ) => {
        const { value } = event.currentTarget;
        setFields((previous) => ({ ...previous, [name]: value }));
      },
    };
  }

  return (
    <div className="max-w-3xl rounded-xl border bg-card p-4 sm:p-6">
      <form action={submit}>
        <input
          name="operation"
          type="hidden"
          value={article ? "update" : "create"}
        />
        {article && (
          <>
            <input name="id" type="hidden" value={article.id} />
            <input name="revision" type="hidden" value={article.revision} />
          </>
        )}
        <fieldset className="space-y-4" disabled={isPending}>
          <div className="space-y-1 text-sm">
            <p>
              <strong>Current status</strong> {articleStatuses[status]}
            </p>
            <p>
              <strong>Audience when published</strong> All signed-in roles
            </p>
            <p className="text-muted-foreground">
              {status === "PUBLISHED"
                ? "Saving changes updates the live article."
                : "Publishing makes the article available in Education. Saving alone keeps it hidden."}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="title">Title</Label>
            <Input {...field("title")} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="slug">Article link</Label>
            <Input
              {...field("slug")}
              aria-describedby="article-link-help"
              pattern={article ? undefined : newSlugPattern}
              readOnly={Boolean(article)}
              required
            />
            <p className="text-sm text-muted-foreground" id="article-link-help">
              {article
                ? "This link stays the same when you edit the article."
                : "Use lowercase letters, numbers, and hyphens. The link stays the same after creation."}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="category">Category</Label>
            <Input {...field("category")} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="summary">Summary (optional)</Label>
            <Textarea {...field("summary")} rows={3} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="content">Content (plain text)</Label>
            <Textarea {...field("content")} required rows={12} />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button name="intent" type="submit" value="save" variant="outline">
              {article ? "Save changes" : "Save draft"}
            </Button>
            {status !== "PUBLISHED" && (
              <Button name="intent" type="submit" value="publish">
                Save and publish
              </Button>
            )}
          </div>
        </fieldset>
      </form>
      {article?.status === "PUBLISHED" && (
        <form action={submit} className="mt-6 space-y-2 border-t pt-4">
          <input name="operation" type="hidden" value="update" />
          <input name="id" type="hidden" value={article.id} />
          <input name="revision" type="hidden" value={article.revision} />
          <input name="intent" type="hidden" value="archive" />
          <p className="text-sm text-muted-foreground">
            Withdrawal removes the article from Education, including its reader
            link. Save any edits before withdrawing.
          </p>
          <Button disabled={isPending} type="submit" variant="destructive">
            Withdraw article
          </Button>
        </form>
      )}
      {isPending && (
        <output className="mt-3 block text-sm">Saving article…</output>
      )}
      {message && (
        <p className="mt-3 text-sm text-destructive" role="alert">
          {message}
        </p>
      )}
    </div>
  );
}
