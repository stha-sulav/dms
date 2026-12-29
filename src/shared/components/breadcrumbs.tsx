"use client";

import Link from "next/link";
import { Fragment } from "react";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/shared/components/ui/breadcrumb";
import { cn } from "@/shared/lib/utils";

export function Breadcrumbs({
  ancestors = [],
  current,
  parentOnlyOnNarrow = false,
}: {
  ancestors?: readonly { label: string; href: `/${string}` }[];
  current: string;
  parentOnlyOnNarrow?: boolean;
}) {
  const collapseToParent = parentOnlyOnNarrow && ancestors.length > 0;

  return (
    <Breadcrumb aria-label="Breadcrumb" className="min-w-0">
      <BreadcrumbList className="flex-nowrap gap-1 sm:gap-1.5">
        {ancestors.map(({ href, label }, index) => {
          const isNarrowParent =
            collapseToParent && index === ancestors.length - 1;
          return (
            <Fragment key={href}>
              <BreadcrumbItem
                className={cn(
                  "min-w-0",
                  collapseToParent &&
                    !isNarrowParent &&
                    "hidden lg:inline-flex",
                )}
              >
                <BreadcrumbLink
                  className={cn(
                    "rounded-sm",
                    isNarrowParent
                      ? "min-w-0 wrap-anywhere underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:truncate lg:no-underline"
                      : "truncate",
                  )}
                  render={<Link href={href} prefetch={false} />}
                >
                  {label}
                </BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator
                className={cn(
                  "shrink-0",
                  collapseToParent && "hidden lg:block",
                )}
              />
            </Fragment>
          );
        })}
        <BreadcrumbItem
          className={cn("min-w-0", collapseToParent && "hidden lg:inline-flex")}
        >
          <BreadcrumbPage className="line-clamp-2 font-bold font-heading text-foreground text-xl leading-7 tracking-tight sm:text-[1.75rem] sm:leading-9 lg:text-[2rem] lg:leading-10">
            {current}
          </BreadcrumbPage>
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  );
}
