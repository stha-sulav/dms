import { sql } from "drizzle-orm";
import {
	boolean,
	check,
	index,
	pgTable,
	text,
	timestamp,
	uuid,
	varchar,
} from "drizzle-orm/pg-core";
import { patientProfiles } from "./patient-profiles";
import { users } from "./users";

export const medicalNotes = pgTable(
	"medical_notes",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		patientId: uuid("patient_id")
			.notNull()
			.references(() => patientProfiles.id, {
				onDelete: "no action",
				onUpdate: "no action",
			}),
		providerId: uuid("provider_id")
			.notNull()
			.references(() => users.id, {
				onDelete: "no action",
				onUpdate: "no action",
			}),
		title: varchar("title", { length: 200 }).notNull(),
		content: text("content").notNull(),
		visibleToPatient: boolean("visible_to_patient").notNull().default(true),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		index("idx_notes_patient_time").on(table.patientId, table.createdAt.desc()),
		index("idx_notes_provider").on(table.providerId),
		check(
			"chk_medical_notes_title_not_blank",
			sql`${table.title} ~ '[^[:space:]]'`,
		),
		check(
			"chk_medical_notes_content_not_blank",
			sql`${table.content} ~ '[^[:space:]]'`,
		),
	],
);
export type MedicalNote = typeof medicalNotes.$inferSelect;
export type NewMedicalNote = typeof medicalNotes.$inferInsert;
