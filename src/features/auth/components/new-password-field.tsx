"use client";

import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";

export function FieldError({ id, errors }: { id: string; errors?: string[] }) {
  if (!errors?.length) return null;

  return (
    <p className="text-sm text-destructive" id={id}>
      {errors.join(" ")}
    </p>
  );
}

export function PasswordField({
  name,
  label,
  errors,
  showRequirements,
  requirements,
  idPrefix,
}: {
  name: "password" | "confirmPassword";
  label: string;
  errors?: string[];
  showRequirements?: boolean;
  requirements?: string;
  idPrefix: string;
}) {
  const [isVisible, setIsVisible] = useState(false);
  const id = `${idPrefix}-${name}`;
  const errorId = `${id}-error`;
  const requirementsId = `${id}-requirements`;
  const describedBy = [
    showRequirements || requirements ? requirementsId : undefined,
    errors?.length ? errorId : undefined,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <Input
          aria-describedby={describedBy || undefined}
          aria-invalid={Boolean(errors?.length)}
          autoComplete="new-password"
          className="h-11 pr-12"
          id={id}
          name={name}
          required
          type={isVisible ? "text" : "password"}
        />
        <Button
          aria-controls={id}
          aria-label={`${isVisible ? "Hide" : "Show"} ${label.toLowerCase()}`}
          className="absolute inset-y-0 right-1 my-auto size-9 text-muted-foreground"
          onClick={() => setIsVisible(!isVisible)}
          size="icon"
          type="button"
          variant="ghost"
        >
          {isVisible ? (
            <EyeOff aria-hidden="true" />
          ) : (
            <Eye aria-hidden="true" />
          )}
        </Button>
      </div>
      {(showRequirements || requirements) && (
        <p
          className="text-sm leading-relaxed text-muted-foreground"
          id={requirementsId}
        >
          {requirements ??
            "Use 8 or more characters with an uppercase letter, a lowercase letter, a number, and a special character."}
        </p>
      )}
      <FieldError errors={errors} id={errorId} />
    </div>
  );
}
