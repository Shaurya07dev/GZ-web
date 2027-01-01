"use client";

import { useState } from "react";
import Link from "next/link";
import { CircleUserRound, ExternalLink, LogOut, ScanLine, Settings } from "lucide-react";
import { UserAvatar } from "@/components/shared/user-avatar";
import { SignOutDialog } from "@/components/shared/sign-out-dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useCurrentUser } from "@/hooks/useCurrentUser";

const ITEM =
  "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm text-foreground/90 transition-colors hover:bg-muted";

// The one place every portal signs out from: the avatar at the right end of the
// topbar (artist, collector, aggregator and admin), on every screen size. It
// also carries the shortcuts to the account's own pages; leave `profileHref` /
// `settingsHref` off for a portal that doesn't have them (admin has neither).
export function AccountMenu({
  role,
  profileHref,
  settingsHref,
}: {
  role: string;
  profileHref?: string;
  settingsHref?: string;
}) {
  const { data: me } = useCurrentUser();
  const [open, setOpen] = useState(false);
  const [signOutOpen, setSignOutOpen] = useState(false);

  return (
    <>
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label="Account menu"
        className="flex items-center rounded-full p-1 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <UserAvatar name={me?.name} photoUrl={me?.photoUrl} className="size-8" />
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" className="w-60 gap-0 p-1.5">
        <div className="px-2.5 py-2">
          <p className="truncate text-sm font-medium text-foreground">
            {me?.name ?? role}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {me?.email || role}
          </p>
        </div>
        {(profileHref || settingsHref) && (
          <div className="mt-1 flex flex-col border-t border-border pt-1">
            {profileHref && (
              <Link href={profileHref} onClick={() => setOpen(false)} className={ITEM}>
                <CircleUserRound className="size-4 text-muted-foreground" strokeWidth={1.75} />
                My Profile
              </Link>
            )}
            {settingsHref && (
              <Link href={settingsHref} onClick={() => setOpen(false)} className={ITEM}>
                <Settings className="size-4 text-muted-foreground" strokeWidth={1.75} />
                Settings
              </Link>
            )}
          </div>
        )}
        {/* Oeuvre is artist-only per owner directive 1 Jan 2027 —
            collectors and aggregators no longer see this entry even
            if they happen to have the oeuvre role in roles[]. Show
            only for users whose primary role is "artist". */}
        {me?.role === "artist" && me?.roles?.includes("oeuvre") && (
          <OeuvreJumpLink onClick={() => setOpen(false)} />
        )}
        <div className="mt-1 border-t border-border pt-1">
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              setSignOutOpen(true);
            }}
            className={ITEM}
          >
            <LogOut className="size-4 text-muted-foreground" strokeWidth={1.75} />
            Sign out
          </button>
        </div>
      </PopoverContent>
    </Popover>
    <SignOutDialog open={signOutOpen} onOpenChange={setSignOutOpen} />
    </>
  );
}

// Surfaces for users who also have the `oeuvre` role — lets them jump
// to galleryzone.art without hunting for the URL. Client flag 1 Jan
// 2027: an artist-with-oeuvre signed into .in, saw the artist
// dashboard, and thought their .art / Oeuvre account was broken
// because nothing pointed back to it.
function OeuvreJumpLink({ onClick }: { onClick: () => void }) {
  const url = process.env.NEXT_PUBLIC_OEUVRE_SITE_URL ?? "https://galleryzone.art";
  return (
    <div className="mt-1 flex flex-col border-t border-border pt-1">
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        onClick={onClick}
        className={`${ITEM} text-gold-bright`}
      >
        <ScanLine className="size-4" strokeWidth={1.75} />
        <span className="flex-1">Open Oeuvre</span>
        <ExternalLink className="size-3 opacity-60" strokeWidth={1.75} />
      </a>
    </div>
  );
}
