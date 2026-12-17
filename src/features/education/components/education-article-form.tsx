"use client";

import {
  type RefObject,
  useActionState,
  useRef,
  useState,
  useTransition,
} from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/shared/components/ui/alert-dialog";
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

export async function submitConfirmedArticleWithdrawal(
  confirmation: Pick<EditableArticle, "id" | "revision"> | null,
  inFlight: RefObject<boolean>,
) {
  if (!confirmation || inFlight.current) return;

  const data = new FormData();
  data.set("operation", "update");
  data.set("id", confirmation.id);
  data.set("revision", confirmation.revision);
  data.set("intent", "archive");

  inFlight.current = true;
  try {
    return await saveArticle(null, data);
  } finally {
    inFlight.current = false;
  }
}

export function EducationArticleForm({
  article,
}: {
  article?: EditableArticle;
}) {
  const status = article?.status ?? "DRAFT";
  const [message, submit, isSaving] = useActionState(saveArticle, null);
  const [confirmation, setConfirmation] = useState<EditableArticle | null>(
    null,
  );
  const [withdrawalError, setWithdrawalError] = useState<string | null>(null);
  const [isWithdrawing, startWithdrawal] = useTransition();
  const withdrawalInFlight = useRef(false);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const withdrawButton = useRef<HTMLButtonElement>(null);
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

  function confirmWithdrawal() {
    if (
      !confirmation ||
      isSaving ||
      isWithdrawing ||
      withdrawalInFlight.current
    )
      return;
    setWithdrawalError(null);
    startWithdrawal(async () => {
      const error = await submitConfirmedArticleWithdrawal(
        confirmation,
        withdrawalInFlight,
      );
      if (error) setWithdrawalError(error);
    });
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
        <fieldset className="space-y-4" disabled={isSaving || isWithdrawing}>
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
        <div className="mt-6 border-t pt-4">
          <AlertDialog
            onOpenChange={(open, event) => {
              if (isWithdrawing || withdrawalInFlight.current) {
                event.cancel();
                return;
              }
              if (open) setWithdrawalError(null);
              setConfirmation(open ? article : null);
            }}
            open={confirmation !== null}
          >
            <AlertDialogTrigger
              render={
                <Button
                  disabled={isSaving || isWithdrawing}
                  type="button"
                  variant="destructive"
                />
              }
              ref={withdrawButton}
            >
              Withdraw article
            </AlertDialogTrigger>
            <AlertDialogContent
              finalFocus={withdrawButton}
              initialFocus={cancelButton}
            >
              <AlertDialogHeader>
                <AlertDialogTitle>Withdraw this article?</AlertDialogTitle>
                <AlertDialogDescription>
                  Withdrawing “{article.title}” removes it from Education and
                  makes its reader link unavailable. Save any edits before
                  withdrawing.
                </AlertDialogDescription>
              </AlertDialogHeader>
              {isWithdrawing && (
                <output className="text-sm">Withdrawing article…</output>
              )}
              {withdrawalError && (
                <p
                  className="wrap-anywhere text-sm text-destructive"
                  role="alert"
                >
                  {withdrawalError}
                </p>
              )}
              <AlertDialogFooter>
                <AlertDialogCancel
                  disabled={isWithdrawing}
                  ref={cancelButton}
                  type="button"
                >
                  Cancel
                </AlertDialogCancel>
                <AlertDialogAction
                  disabled={isWithdrawing}
                  focusableWhenDisabled
                  onClick={confirmWithdrawal}
                  type="button"
                  variant="destructive"
                >
                  Withdraw article
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      )}
      {isSaving && (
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
