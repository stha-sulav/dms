import { type ReactNode, useId } from "react";
import { Label } from "@/shared/components/ui/label";

export function FormSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  const descriptionId = useId();

  return (
    <fieldset
      aria-describedby={description ? descriptionId : undefined}
      className="min-w-0 space-y-4 rounded-2xl border bg-card p-5 shadow-card sm:p-6 [&>legend+*]:clear-both"
    >
      <legend className="float-left mb-1 w-full font-heading font-semibold text-dms-h3">
        {title}
      </legend>
      {description && (
        <p
          className="text-dms-secondary text-muted-foreground"
          id={descriptionId}
        >
          {description}
        </p>
      )}
      {children}
    </fieldset>
  );
}

type FieldAccessibility = {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
};

export function FormField({
  label,
  description,
  error,
  required,
  group,
  children,
}: {
  label: string;
  description?: string;
  error?: string;
  required?: boolean;
  group?: boolean;
  children: (props: FieldAccessibility & { labelId: string }) => ReactNode;
}) {
  const id = useId();
  const labelId = `${id}-label`;
  const descriptionId = `${id}-help`;
  const errorId = `${id}-error`;
  const describedBy = [description && descriptionId, error && errorId]
    .filter(Boolean)
    .join(" ");
  const labelContent = (
    <>
      {label}
      {required && <span aria-hidden="true"> (required)</span>}
    </>
  );

  return (
    <div className="min-w-0 space-y-2">
      {group ? (
        <p className="text-dms-label" id={labelId}>
          {labelContent}
        </p>
      ) : (
        <Label htmlFor={id} id={labelId}>
          {labelContent}
        </Label>
      )}
      {children({
        id,
        labelId,
        "aria-describedby": describedBy || undefined,
        "aria-invalid": error ? true : undefined,
      })}
      {description && (
        <p
          className="text-dms-secondary text-muted-foreground"
          id={descriptionId}
        >
          {description}
        </p>
      )}
      <output
        className={
          error ? "block text-dms-secondary text-destructive" : "sr-only"
        }
        id={errorId}
      >
        {error}
      </output>
    </div>
  );
}
