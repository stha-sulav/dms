"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { hasActionOrigin } from "@/features/auth/server/auth-action-origin";
import { getPermissionAccess } from "@/features/authorization/server/authorization";
import { reportServerError } from "@/server/report-server-error";
import { articleMutationSchema } from "../education-article";
import {
  articlePath,
  educationPath,
  manageEducationPath,
} from "../education-paths";
import { writeArticle } from "./education-repository";

export async function saveArticle(_previous: string | null, form: FormData) {
  const denied = "You do not have permission to change educational content.";
  if (!(await hasActionOrigin())) return denied;
  const access = await getPermissionAccess("education:manage", {
    requireEnabled: true,
  });
  if (access.status === "unavailable")
    return "Your session could not be checked. Try again.";
  if (access.status !== "allowed") return denied;

  const parsed = articleMutationSchema.safeParse({
    operation: form.get("operation"),
    intent: form.get("intent") ?? "save",
    id: form.get("id"),
    revision: form.get("revision"),
    title: form.get("title"),
    slug: form.get("slug"),
    category: form.get("category"),
    summary: form.get("summary"),
    content: form.get("content"),
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return issue?.path[0] === "id" || issue?.path[0] === "revision"
      ? "Reload the article before saving."
      : (issue?.message ?? "Check the article fields and try again.");
  }

  const result = await writeArticle(parsed.data, access.user.id).catch(
    (error) => {
      reportServerError("Save article failed", error);
      return { status: "unavailable" } as const;
    },
  );
  if (result.status === "duplicate")
    return "That article link is already in use.";
  if (result.status === "changed")
    return "This article has changed. Reload it before saving.";
  if (result.status === "unavailable")
    return "We could not confirm the save. Check the article before trying again.";

  revalidatePath(educationPath);
  revalidatePath(articlePath(result.slug));
  revalidatePath(manageEducationPath);
  redirect(`${manageEducationPath}?saved=${parsed.data.intent}`);
}
