import "server-only";

import { z } from "zod";
import {
  directoryCursor,
  protectedDirectoryReferences,
} from "@/features/admin-users/server/admin-user-reference";
import { readSessionKey } from "@/server/config/session-config";
import type {
  AssignmentFilters,
  SelectorRole,
} from "../admin-assignment-types";
import { assignmentIdSchema } from "../schemas/assignment-schema";

const CURSOR_TTL_MS = 10 * 60_000;
const SELECTION_TTL_MS = 15 * 60_000;

export const assignmentKeysetSchema = z.strictObject({
  id: assignmentIdSchema,
  assignedAt: z.iso.datetime({ precision: 6 }),
});
const selection = z.strictObject({ id: assignmentIdSchema, subject: z.guid() });
export type AssignmentKeyset = z.output<typeof assignmentKeysetSchema>;

export function assignmentReferences(actor: string, pool: string) {
  const key = readSessionKey();
  if (!key) return null;
  const { open, seal } = protectedDirectoryReferences(
    { key, actor, pool },
    "care-assignments",
  );
  return {
    sealDirectoryCursor(cursor: AssignmentKeyset, filters: AssignmentFilters) {
      return seal(
        cursor,
        `directory:${JSON.stringify(filters)}`,
        CURSOR_TTL_MS,
      );
    },
    openDirectoryCursor(reference: unknown, filters: AssignmentFilters) {
      return assignmentKeysetSchema.safeParse(
        open(reference, `directory:${JSON.stringify(filters)}`),
      ).data;
    },
    sealSelectorCursor(
      cursor: z.output<typeof directoryCursor>,
      role: SelectorRole,
      search: string,
    ) {
      return seal(
        cursor,
        `selector:${JSON.stringify([role, search])}`,
        CURSOR_TTL_MS,
      );
    },
    openSelectorCursor(reference: unknown, role: SelectorRole, search: string) {
      return directoryCursor.safeParse(
        open(reference, `selector:${JSON.stringify([role, search])}`),
      ).data;
    },
    sealSelection(value: z.output<typeof selection>, role: SelectorRole) {
      return seal(value, `selection:${role}`, SELECTION_TTL_MS);
    },
    openSelection(reference: unknown, role: SelectorRole) {
      return selection.safeParse(open(reference, `selection:${role}`)).data;
    },
  };
}
