import { cn } from "@/shared/lib/utils";

function initialsOf(name: string) {
  const letters = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] ?? "")
    .join("");
  return letters.toUpperCase() || "?";
}

export function InitialsAvatar({
  name,
  className,
}: {
  name: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid size-10 shrink-0 place-items-center rounded-full bg-primary-soft font-heading font-semibold text-primary-soft-foreground text-sm",
        className,
      )}
    >
      {initialsOf(name)}
    </span>
  );
}
