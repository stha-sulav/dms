"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { Button } from "@/shared/components/ui/button";

export function RouteButton({
  children,
  className,
  href,
  onNavigate,
  variant = "outline",
}: {
  children: ReactNode;
  className?: string;
  href: `/${string}`;
  onNavigate?: () => void;
  variant?: "default" | "outline";
}) {
  const router = useRouter();

  return (
    <Button
      className={className}
      data-destination={href}
      onClick={() => {
        onNavigate?.();
        router.push(href);
      }}
      size="action"
      type="button"
      variant={variant}
    >
      {children}
    </Button>
  );
}
