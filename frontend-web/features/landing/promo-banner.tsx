"use client";

import "@/lib/motion-config";
import Link from "next/link";
import { motion } from "framer-motion";
import { ArrowRight, BadgeCheck, Palette } from "lucide-react";

// The ads in the space between the hero and "The identity of art" (client,
// 12 Dec 2026). Edit this list to change them; each offer here must be one the
// site actually makes (the early program and the passport are both live).
const PROMOS = [
  {
    eyebrow: "FOR ARTISTS",
    title: "Six months free for early artists",
    body: "List your work, get it verified and give every piece its own certificate.",
    cta: "Become an Early Artist",
    href: "/register?role=artist",
    icon: Palette,
  },
  {
    eyebrow: "FOR COLLECTORS",
    title: "Every piece comes with its passport",
    body: "A certificate of authenticity and an NFC tag that prove where it came from.",
    cta: "Explore the marketplace",
    href: "/marketplace",
    icon: BadgeCheck,
  },
] as const;

export function PromoBanner() {
  return (
    <section aria-label="Offers" className="relative py-10 sm:py-14">
      <div className="mx-auto grid max-w-[1280px] grid-cols-1 gap-4 px-6 sm:gap-6 md:grid-cols-2 lg:px-10">
        {PROMOS.map((promo, i) => (
          <motion.div
            key={promo.href}
            initial={{ opacity: 0, y: 16 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: "-10%" }}
            transition={{ duration: 0.5, ease: "easeOut", delay: i * 0.08 }}
          >
            <Link
              href={promo.href}
              prefetch={promo.href.startsWith("/register") ? false : undefined}
              className="group flex h-full min-w-0 items-start gap-5 rounded-2xl border border-gold/25 bg-gradient-to-br from-gold/10 via-card/60 to-transparent p-6 transition-colors hover:border-gold/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-bright sm:p-8"
            >
              <span className="flex size-12 shrink-0 items-center justify-center rounded-full border border-gold/30 bg-gold/10 text-gold-bright">
                <promo.icon className="size-5" aria-hidden />
              </span>
              <span className="flex min-w-0 flex-col gap-2">
                <span className="text-xs font-medium tracking-[0.16em] text-gold-bright">{promo.eyebrow}</span>
                <span className="text-balance font-display text-2xl leading-tight font-semibold">{promo.title}</span>
                <span className="text-sm leading-relaxed text-muted-foreground">{promo.body}</span>
                <span className="mt-2 inline-flex items-center gap-1.5 text-sm font-semibold text-gold-bright">
                  {promo.cta}
                  <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
                </span>
              </span>
            </Link>
          </motion.div>
        ))}
      </div>
    </section>
  );
}
