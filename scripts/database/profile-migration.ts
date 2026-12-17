import { z } from "zod";
import { pictureReference } from "../../src/features/users/profile-picture-reference";
import { profileSchema } from "../../src/features/users/schemas/profile-schema";
import { validNamedTimezone } from "../../src/shared/lib/patient-date-time";

export type LegacyProfile = {
  id: string;
  sub: string | null;
  fullName: string;
  birthdate: string | null;
  zoneinfo: string;
  contactNumber: string | null;
  photoKey: string | null;
};
export type ProfileAttributes = Readonly<Record<string, string | undefined>>;
type Mode = "dry-run" | "apply" | "verify" | "refresh-names";

export async function runProfileMigration({
  mode,
  rows,
  bucket,
  directory,
  read,
  write,
  project,
}: {
  mode: Mode;
  rows: AsyncIterable<LegacyProfile>;
  bucket?: string;
  directory: ReadonlyMap<string, string | null>;
  read: (username: string) => Promise<ProfileAttributes>;
  write: (username: string, changes: Record<string, string>) => Promise<void>;
  project: (
    id: string,
    sub: string,
    oldName: string,
    name: string,
  ) => Promise<boolean>;
}) {
  const counts = {
    inspected: 0,
    unlinked: 0,
    missingCognitoUser: 0,
    identityConflict: 0,
    invalidLegacyAttribute: 0,
    pictureConflict: 0,
    phoneConflict: 0,
    verifiedPhoneConflict: 0,
    phoneNeedsConfirmation: 0,
    ready: 0,
    pendingChanges: 0,
    updated: 0,
    failed: 0,
  };
  for await (const row of rows) {
    counts.inspected++;
    if (!row.sub) {
      counts.unlinked++;
      continue;
    }
    const username = directory.get(row.sub);
    if (username === undefined) {
      counts.missingCognitoUser++;
      continue;
    }
    if (!username) {
      counts.identityConflict++;
      continue;
    }
    try {
      const current = await read(username);
      if (current.sub !== row.sub) {
        counts.identityConflict++;
        continue;
      }

      if (mode === "refresh-names") {
        const name = profileSchema.shape.fullName.safeParse(current.name);
        if (!name.success) counts.invalidLegacyAttribute++;
        else if (name.data === row.fullName) counts.ready++;
        else if (await project(row.id, row.sub, row.fullName, name.data))
          counts.updated++;
        else counts.failed++;
        continue;
      }

      if (row.contactNumber) {
        if (
          !current.phone_number ||
          (current.phone_number === row.contactNumber &&
            current.phone_number_verified !== "true")
        )
          counts.phoneNeedsConfirmation++;
        else if (current.phone_number !== row.contactNumber) {
          counts.phoneConflict++;
          if (current.phone_number_verified === "true")
            counts.verifiedPhoneConflict++;
        }
      }

      const fullName = profileSchema.shape.fullName.safeParse(row.fullName);
      const zoneinfo = validNamedTimezone(row.zoneinfo);
      const picture = row.photoKey
        ? pictureReference(bucket, row.id, row.photoKey)
        : undefined;
      if (
        !fullName.success ||
        !zoneinfo ||
        (row.birthdate &&
          !z.iso
            .date()
            .refine((date) => !date.startsWith("0000"))
            .safeParse(row.birthdate).success) ||
        (row.photoKey && !picture)
      ) {
        counts.invalidLegacyAttribute++;
        continue;
      }
      const pictureConflict = Boolean(
        current.picture && current.picture !== picture,
      );
      if (pictureConflict) counts.pictureConflict++;

      const target = {
        name: fullName.data,
        zoneinfo,
        ...(row.birthdate ? { birthdate: row.birthdate } : {}),
        ...(picture && !pictureConflict ? { picture } : {}),
      };
      const changes = Object.fromEntries(
        Object.entries(target).filter(([key, value]) => current[key] !== value),
      );
      if (!Object.keys(changes).length) {
        counts.ready++;
        continue;
      }
      if (mode !== "apply") {
        counts.pendingChanges++;
        continue;
      }
      await write(username, changes);
      const confirmed = await read(username);
      if (
        confirmed.sub !== row.sub ||
        Object.entries(target).some(([key, value]) => confirmed[key] !== value)
      ) {
        counts.failed++;
        continue;
      }
      counts.updated++;
    } catch {
      counts.failed++;
    }
  }
  return counts;
}
