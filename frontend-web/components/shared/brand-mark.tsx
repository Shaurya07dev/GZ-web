import Image from "next/image";
import { cn } from "@/lib/utils";

interface BrandMarkProps {
  /** Height class comes from `className` (e.g. "h-9 w-auto"); width stays auto. */
  className?: string;
  /** Set when the mark sits in the above-the-fold hero or auth panel. */
  priority?: boolean;
  /** For surfaces that are intentionally dark in both themes (e.g. the
   *  marketplace passport card) — wraps the mark in a cream pill so
   *  the black-G brand colours stay readable on the dark surface. */
  forceDark?: boolean;
  /** Alt text; defaults to the brand name but can be empty when the mark is
   *  decorative next to a visible wordmark. */
  alt?: string;
}

// Always renders the REAL brand mark — the black "G" with an India map
// carving + gold "Z" (`gz-logo.png`). The white-G variant
// (`gz-logo-dark.png`) we used before on dark surfaces looked like a
// stripped-down logo and the client flagged it as "white G in black
// BG" on 2 Jan 2027. The fix is to keep the proper coloured mark
// everywhere and wrap it in a cream pill on dark surfaces so it has
// the light background the brand was designed on. Passport surfaces
// that are already dark pass `forceDark` to get the same cream-pill
// treatment.
export function BrandMark({
  className,
  priority,
  forceDark = false,
  alt = "GalleryZone",
}: BrandMarkProps) {
  const img = (
    <Image
      src="/brand/gz-logo.png"
      alt={alt}
      width={822}
      height={560}
      priority={priority}
      className={className}
    />
  );

  if (forceDark) {
    return (
      <span className="inline-flex items-center justify-center rounded-md border border-[rgba(201,164,107,0.4)] bg-[#f5efe6] px-1.5 py-1 leading-none">
        {img}
      </span>
    );
  }

  return (
    <>
      {/* Light mode: real brand mark on page background. */}
      <span className={cn("inline-flex leading-none dark:hidden")}>{img}</span>
      {/* Dark mode: same mark, wrapped in a cream pill so the black G
          stays readable. */}
      <span className="hidden items-center justify-center rounded-md border border-[rgba(201,164,107,0.4)] bg-[#f5efe6] px-1.5 py-1 leading-none dark:inline-flex">
        <Image
          src="/brand/gz-logo.png"
          alt={alt}
          width={822}
          height={560}
          priority={priority}
          className={className}
        />
      </span>
    </>
  );
}
