import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "@/shared/components/ui/button";

export function DashboardLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <Button
      nativeButton={false}
      render={<Link href={href} prefetch={false} />}
      size="action"
      variant="outline"
    >
      {children}
    </Button>
  );
}
