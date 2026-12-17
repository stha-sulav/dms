"use client";

import Image from "next/image";
import { useState } from "react";
import { cn } from "@/shared/lib/utils";
import { Avatar } from "./ui/avatar";

const DEFAULT_AVATAR = "/default-avatar.png";

function ProfileAvatarImage({ url }: { url?: string }) {
  const [hasFailed, setHasFailed] = useState(false);
  const custom = Boolean(url && !hasFailed);
  return (
    <Image
      alt=""
      className="size-full rounded-full object-cover"
      height={96}
      loading="eager"
      onError={custom ? () => setHasFailed(true) : undefined}
      referrerPolicy="no-referrer"
      src={custom && url ? url : DEFAULT_AVATAR}
      unoptimized
      width={96}
    />
  );
}

export function ProfileAvatar({
  url,
  className,
}: {
  url?: string;
  className?: string;
}) {
  return (
    <Avatar
      aria-hidden="true"
      className={cn("overflow-hidden bg-muted", className)}
    >
      <ProfileAvatarImage key={url ?? DEFAULT_AVATAR} url={url} />
    </Avatar>
  );
}
