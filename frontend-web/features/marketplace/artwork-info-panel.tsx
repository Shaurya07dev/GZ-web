"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { isApiError } from "@/lib/api";
import {
  BadgeCheck,
  Heart,
  ScrollText,
  ShoppingCart,
} from "lucide-react";
import { cn, humanize } from "@/lib/utils";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { useArtworkReservation } from "@/hooks/useArtwork";
import { useCart, CART_MAX_ITEMS } from "@/store/useCartStore";
import { toastWishlistError, useWishlistStore } from "@/store/useWishlistStore";
import { PriceTag } from "@/components/shared/price-tag";
import { VerifiedBadge } from "@/components/shared/verified-badge";
import {
  InstagramGlyph,
  TiktokGlyph,
  XGlyph,
  YoutubeGlyph,
} from "@/components/social-icons";
import type { ArtistVerificationState } from "@/types/artist";
import type { Artwork, SocialProofLink } from "@/types/artwork";

const SOCIAL_ICON: Record<SocialProofLink["platform"], typeof InstagramGlyph> =
  {
    instagram: InstagramGlyph,
    youtube: YoutubeGlyph,
    x: XGlyph,
    tiktok: TiktokGlyph,
  };

const SOCIAL_LABEL: Record<SocialProofLink["platform"], string> = {
  instagram: "Instagram",
  youtube: "YouTube",
  x: "X",
  tiktok: "TikTok",
};

// "7m 43s" / "43s" — short-form countdown for the reservation banner.
function formatCountdown(seconds: number): string {
  if (seconds <= 0) return "0s";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

interface ArtworkInfoPanelProps {
  artwork: Artwork;
  verification: ArtistVerificationState;
}

// The single client "island" holding every interactive affordance on the
// Artwork Detail page (wishlist toggle) —
// per SAD §5.6, static content (title, metadata, description) renders
// through this same component for simplicity (the page is small enough that
// splitting it further would be more files than the situation warrants),
// but nothing here depends on client-only state except the two toggles.
export function ArtworkInfoPanel({
  artwork,
  verification,
}: ArtworkInfoPanelProps) {
  const isWishlisted = useWishlistStore((state) => state.has(artwork.id));
  const toggleWishlist = useWishlistStore((state) => state.toggle);
  const cart = useCart();
  const isInCart = cart.has(artwork.id);
  const router = useRouter();

  async function handleCartClick() {
    try {
      if (isInCart) {
        await cart.remove(artwork.id);
        toast.success("Removed from cart");
        return;
      }
      await cart.add(artwork.id);
      toast.success("Added to cart", {
        description: "View it in your cart whenever you're ready.",
      });
    } catch (error) {
      // 401/403 means a signed-out visitor tried to add to cart. Guide them
      // to sign in with a next= param back to this artwork, instead of
      // leaving a confusing "couldn't update your cart" toast.
      if (isApiError(error, 401) || isApiError(error, 403)) {
        toast.error("Sign in to use your cart", {
          description: "Your cart stays with your account across devices.",
          action: {
            label: "Sign in",
            onClick: () => {
              router.push(
                `/login?next=${encodeURIComponent(`/marketplace/${artwork.id}`)}`,
              );
            },
          },
        });
        return;
      }
      // Server-side cap or auth problem — show the API's message. The server
      // enforces the max so a full cart surfaces here even if the UI thought
      // there was room.
      const message = error instanceof Error ? error.message : String(error);
      if (message.toLowerCase().includes("cart")) {
        toast.error(message || `Cart is full (max ${CART_MAX_ITEMS} items).`);
      } else {
        toast.error("Couldn't update your cart. Try again in a moment.");
      }
    }
  }

  const { data: me } = useCurrentUser();
  // Only poll reservation while the artwork is still shoppable — once it's
  // sold the reservation state doesn't matter and we'd be hammering the
  // API for nothing.
  const statusIsMarketplace = artwork.status === "marketplace";
  const { data: reservation } = useArtworkReservation(
    statusIsMarketplace ? artwork.id : "",
  );
  const heldByOther = Boolean(
    reservation?.reserved &&
      reservation.heldByCustomerId &&
      reservation.heldByCustomerId !== me?.uid,
  );
  const heldByMe = Boolean(
    reservation?.reserved && reservation.heldByCustomerId === me?.uid,
  );

  const isAvailable = statusIsMarketplace && !heldByOther;
  const buyLabel =
    artwork.status === "reserved"
      ? "Reserved"
      : artwork.status === "sold"
        ? "Sold"
        : heldByOther
          ? `Reserved by another collector · ${formatCountdown(reservation!.secondsRemaining)} left`
          : "No longer available";

  return (
    <div className="flex flex-col gap-7">
      <div>
        <p className="text-xs font-medium tracking-[0.14em] text-gold-bright uppercase">
          {artwork.category}
        </p>
        <h1 className="mt-2 text-balance font-display text-3xl leading-[1.15] font-semibold sm:text-4xl">
          {artwork.title}
        </h1>

        <div className="mt-3 flex items-center gap-2 text-sm">
          <Link
            href={`/artists/${artwork.artistId}`}
            className="font-medium text-foreground/90 transition-colors hover:text-gold-bright"
          >
            {artwork.artistName}
          </Link>
          <VerifiedBadge verification={verification} size="sm" />
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div>
          <PriceTag amount={artwork.customerPrice} className="block text-3xl leading-none" />
          <p className="mt-2 text-xs text-muted-foreground">incl. GST</p>
        </div>

        {artwork.exclusive && (
          <span
            title="One-of-a-kind original, sold only on GalleryZone"
            className="inline-flex items-center gap-1.5 rounded-full border border-gold/60 bg-gold/15 px-3 py-1.5 text-xs font-semibold tracking-[0.06em] text-gold-bright uppercase"
          >
            Exclusive
          </span>
        )}
      </div>

      {heldByMe && reservation ? (
        <div className="flex items-center gap-2 rounded-md border border-gold/40 bg-gold/10 px-4 py-2.5 text-sm text-gold-bright">
          <span className="font-medium">Your hold</span>
          <span className="text-foreground/70">·</span>
          <span>{formatCountdown(reservation.secondsRemaining)} left to pay</span>
        </div>
      ) : null}

      {/* Buying sits with the price: at the end of the panel it was a screen and a half below the fold on phones. */}
      <div className="flex flex-col gap-3 sm:flex-row">
        {isAvailable ? (
          <Link
            href={`/checkout?artworkId=${artwork.id}`}
            className="inline-flex flex-1 items-center justify-center rounded-md bg-gold-bright px-6 py-3 text-sm font-semibold text-background transition-colors hover:bg-gold"
          >
            Buy Now
          </Link>
        ) : (
          <button
            type="button"
            disabled
            className="inline-flex flex-1 cursor-not-allowed items-center justify-center rounded-md border border-border bg-muted px-6 py-3 text-sm font-semibold text-muted-foreground"
          >
            {buyLabel}
          </button>
        )}

        {isAvailable ? (
          <button
            type="button"
            onClick={handleCartClick}
            aria-pressed={isInCart}
            className={cn(
              "inline-flex items-center justify-center gap-2 rounded-md border px-5 py-3 text-sm font-medium transition-colors",
              isInCart
                ? "border-gold/50 bg-gold/10 text-gold-bright"
                : "border-border text-foreground/85 hover:border-gold/40 hover:text-gold-bright",
            )}
          >
            <ShoppingCart
              className={cn("size-4", isInCart && "fill-gold-bright")}
              strokeWidth={1.75}
            />
            {isInCart ? "In cart" : "Add to cart"}
          </button>
        ) : null}

        <button
          type="button"
          onClick={() => Promise.resolve(toggleWishlist(artwork.id)).catch(toastWishlistError)}
          aria-pressed={isWishlisted}
          className={cn(
            "inline-flex items-center justify-center gap-2 rounded-md border px-5 py-3 text-sm font-medium transition-colors",
            isWishlisted
              ? "border-gold/50 bg-gold/10 text-gold-bright"
              : "border-border text-foreground/85 hover:border-gold/40 hover:text-gold-bright",
          )}
        >
          <Heart
            className={cn("size-4", isWishlisted && "fill-gold-bright")}
            strokeWidth={1.75}
          />
          {isWishlisted ? "Wishlisted" : "Wishlist"}
        </button>
      </div>

      {artwork.verifiedArtist && (
        <p className="-mt-4 flex items-center gap-1.5 text-xs text-muted-foreground">
          <BadgeCheck className="size-3.5 text-gold-bright" strokeWidth={2} />
          Sold by a verified GalleryZone artist.
        </p>
      )}

      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 border-y border-border py-5 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-xs text-muted-foreground">Category</dt>
          <dd className="mt-0.5 font-medium text-foreground capitalize">
            {artwork.category}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Medium</dt>
          <dd className="mt-0.5 font-medium text-foreground">
            {humanize(artwork.medium)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Dimensions</dt>
          <dd className="mt-0.5 font-medium text-foreground">
            {artwork.dimensions ?? "Not specified"}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Year</dt>
          <dd className="mt-0.5 font-medium text-foreground">
            {artwork.yearCreated ?? "Not specified"}
          </dd>
        </div>
      </dl>

      <p className="text-balance text-sm leading-relaxed text-muted-foreground">
        {artwork.description}
      </p>

      <Link
        href={`/verify/${artwork.id}`}
        className="inline-flex w-fit items-center gap-1.5 text-xs font-medium text-gold-bright hover:underline"
      >
        <ScrollText className="size-3.5" strokeWidth={1.75} />
        View this artwork&rsquo;s digital passport
      </Link>

      {artwork.socialProofLinks.length > 0 && (
        <div>
          <p className="text-xs text-muted-foreground">
            Process &amp; provenance
          </p>
          <div className="mt-2 flex items-center gap-2">
            {artwork.socialProofLinks.map((link) => {
              const Icon = SOCIAL_ICON[link.platform];
              return (
                <a
                  key={link.url}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`View on ${SOCIAL_LABEL[link.platform]}`}
                  className="flex size-9 items-center justify-center rounded-md border border-border text-foreground/80 transition-colors hover:border-gold/50 hover:text-gold-bright"
                >
                  <Icon className="size-4" />
                </a>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
