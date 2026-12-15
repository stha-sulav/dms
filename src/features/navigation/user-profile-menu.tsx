"use client";

import { ChevronDown, LogOut, UserRound } from "lucide-react";
import Link from "next/link";
import { useTheme } from "next-themes";
import { useId } from "react";
import { useFormStatus } from "react-dom";
import { Avatar, AvatarFallback } from "@/shared/components/ui/avatar";
import { Button } from "@/shared/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/components/ui/dropdown-menu";

const APPEARANCE_OPTIONS = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
] as const;

function SignOutMenuItem({ formId }: { formId: string }) {
  const { pending } = useFormStatus();

  return (
    <DropdownMenuItem
      className="min-h-11 w-full px-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      closeOnClick={false}
      disabled={pending}
      nativeButton
      // The dropdown renders in a portal outside the form's DOM subtree.
      render={<button form={formId} type="submit" />}
      variant="destructive"
    >
      <LogOut aria-hidden="true" />
      {pending ? "Signing out…" : "Sign out"}
    </DropdownMenuItem>
  );
}

type UserProfileMenuProps = {
  email: string;
  fullName: string;
  initials: string;
  roleLabel: string;
  logoutAction: () => Promise<void>;
};

export function UserProfileMenu({
  email,
  fullName,
  initials,
  roleLabel,
  logoutAction,
}: UserProfileMenuProps) {
  const { theme, setTheme } = useTheme();
  const formId = useId();
  const appearanceId = useId();

  return (
    <form
      action={logoutAction}
      className="min-w-0 max-w-[50%] shrink-0"
      id={formId}
    >
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Account menu for ${fullName}`}
          render={
            <Button
              className="h-11 min-w-11 max-w-full gap-2 px-1.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:px-2"
              type="button"
              variant="ghost"
            />
          }
        >
          <Avatar aria-hidden="true">
            <AvatarFallback className="bg-primary-soft font-semibold text-primary-soft-foreground">
              {initials}
            </AvatarFallback>
          </Avatar>
          <span className="hidden min-w-0 text-start sm:block">
            <span className="block truncate text-dms-label">{fullName}</span>
            <span className="block truncate text-dms-caption text-muted-foreground">
              {roleLabel}
            </span>
          </span>
          <ChevronDown aria-hidden="true" className="hidden sm:block" />
        </DropdownMenuTrigger>

        <DropdownMenuContent
          align="end"
          className="w-64 min-w-0 max-w-(--available-width)"
          sideOffset={8}
        >
          <div className="space-y-0.5 wrap-anywhere px-3 py-2">
            <p className="font-semibold text-dms-label">{fullName}</p>
            <p className="text-dms-caption text-muted-foreground">{email}</p>
            <p className="text-dms-caption text-muted-foreground">
              {roleLabel}
            </p>
          </div>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="min-h-11 px-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
            render={<Link href="/account" prefetch={false} />}
          >
            <UserRound aria-hidden="true" />
            My Profile
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel className="px-3" id={appearanceId}>
              Appearance
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup
              aria-labelledby={appearanceId}
              onValueChange={setTheme}
              value={theme}
            >
              {APPEARANCE_OPTIONS.map(({ value, label }) => (
                <DropdownMenuRadioItem
                  className="min-h-11 pl-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                  key={value}
                  value={value}
                >
                  {label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <SignOutMenuItem formId={formId} />
        </DropdownMenuContent>
      </DropdownMenu>
    </form>
  );
}
