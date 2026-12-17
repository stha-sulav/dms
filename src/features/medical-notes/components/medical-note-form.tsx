"use client";

import { useId, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { Textarea } from "@/shared/components/ui/textarea";
import {
  MEDICAL_NOTE_TITLE_LIMIT,
  type MedicalNoteInput,
} from "../medical-note-schema";
import { saveMedicalNote } from "../server/medical-note-actions";

type FormValues = Omit<MedicalNoteInput, "patientId">;

export function MedicalNoteForm({
  patientId,
  patientName,
}: {
  patientId: string;
  patientName: string;
}) {
  const id = useId();
  const saving = useRef(false);
  const [result, setResult] =
    useState<Awaited<ReturnType<typeof saveMedicalNote>>>();
  const {
    register,
    handleSubmit,
    reset,
    formState: { isSubmitting },
  } = useForm<FormValues>({
    defaultValues: { title: "", content: "", audience: "private" },
  });

  async function submit(values: FormValues) {
    if (saving.current) return;
    saving.current = true;
    setResult(undefined);
    try {
      const outcome = await saveMedicalNote({ ...values, patientId });
      setResult(outcome);
      if (outcome.status === "saved") reset();
    } catch {
      setResult({
        status: "error",
        message:
          "We could not confirm the save. Reload and check the history before trying again.",
      });
    } finally {
      saving.current = false;
    }
  }

  return (
    <form
      onSubmit={handleSubmit(submit)}
      className="space-y-4"
      aria-labelledby={`${id}-heading`}
    >
      <h2 id={`${id}-heading`} className="wrap-anywhere text-dms-card-heading">
        New note for {patientName}
      </h2>
      <fieldset disabled={isSubmitting} className="min-w-0 space-y-4">
        <div className="space-y-2">
          <Label htmlFor={`${id}-audience`}>Audience</Label>
          <select
            id={`${id}-audience`}
            className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm"
            defaultValue="private"
            {...register("audience")}
          >
            <option value="private">
              Private clinical note (visible to you)
            </option>
            <option value="patient">
              Feedback (visible to you and the patient)
            </option>
          </select>
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-title`}>Title</Label>
          <Input
            id={`${id}-title`}
            aria-describedby={`${id}-title-limit`}
            required
            {...register("title")}
          />
          <p id={`${id}-title-limit`} className="text-sm text-muted-foreground">
            Up to {MEDICAL_NOTE_TITLE_LIMIT} characters.
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-content`}>Message</Label>
          <Textarea
            id={`${id}-content`}
            required
            rows={5}
            {...register("content")}
          />
        </div>
      </fieldset>
      <Button type="submit" size="action" disabled={isSubmitting}>
        {isSubmitting ? "Saving…" : "Save note"}
      </Button>
      <output className="block text-sm empty:hidden">
        {result?.status === "saved" && "Note saved."}
      </output>
      {result?.status === "error" && (
        <p role="alert" className="text-sm text-destructive">
          {result.message}
        </p>
      )}
    </form>
  );
}
