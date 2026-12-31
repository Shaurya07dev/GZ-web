import Image from "next/image";
import { cn } from "@/lib/utils";

// Honest "no image yet" state for artworks with no uploaded photo — shown
// instead of the shared stock fallback image so unrelated listings don't
// render as visual duplicates of each other.
export function ArtworkImagePlaceholder({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "flex h-full w-full flex-col items-center justify-center gap-2 bg-muted/60",
        className,
      )}
    >
      {/* gz-logo-mark.png is a 3777×2536 horizontal lockup (aspect
          1.489:1); the h-8/w-8 forced-square from the previous revision
          squeezed the letters. Height-locked, width-auto preserves it. */}
      <Image
        src="/brand/gz-logo-mark.png"
        alt=""
        width={120}
        height={80}
        className="h-8 w-auto opacity-25 grayscale sm:h-10"
      />
      <span className="text-[10px] font-medium tracking-wide text-muted-foreground sm:text-[11px]">
        Image coming soon
      </span>
    </div>
  );
}
