"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import Image from "next/image";
import { AggregatorMobileBottomNav } from "@/components/shared/aggregator-mobile-bottom-nav";
import { usePathname } from "next/navigation";
import {
  LayoutGrid,
  CircleUserRound,
  PackageSearch,
  GalleryVerticalEnd,
  ShoppingBag,
  Users,
  Building2,
  Truck,
  Wallet,
  Landmark,
  LineChart,
  MessageSquare,
  LifeBuoy,
  Settings as SettingsIcon,
  Menu,
  X,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { SidebarHeader } from "@/components/shared/sidebar-brand";
import { AccountMenu } from "@/components/shared/account-menu";
import { SwitchMode } from "@/components/switch-mode";
import { NotificationsPopover } from "@/components/notifications-popover";
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "@/components/ui/accordion";
import { useAggregatorMessages } from "@/hooks/useAggregatorMessages";

// Deliberately a parallel sibling to features/dashboard/dashboard-shell.tsx,
// not a shared/generalized abstraction over it — same reasoning as before:
// DashboardShell is hardcoded to artist nav items, AdminShell to admin nav
// items, this one to aggregator nav items. Grouped/collapsible nav is new
// here; if Admin or Artist want it too, extract then, against two real call
// sites instead of one.
interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  /** Marks this element so the onboarding tour can target it. */
  tourId?: string;
}

interface NavGroup {
  id: string;
  label: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    id: "main",
    label: "Main",
    items: [
      { label: "Dashboard", href: "/aggregator/dashboard", icon: LayoutGrid },
      {
        label: "My Profile",
        href: "/aggregator/profile",
        icon: CircleUserRound,
        tourId: "aggregator-profile",
      },
      {
        label: "Browse GalleryZone",
        href: "/aggregator/inventory",
        icon: PackageSearch,
        tourId: "aggregator-inventory",
      },
      {
        label: "My Inventory",
        href: "/aggregator/collection",
        icon: GalleryVerticalEnd,
        tourId: "aggregator-collection",
      },
    ],
  },
  {
    id: "operations",
    label: "Operations",
    items: [
      {
        label: "Orders & Sales",
        href: "/aggregator/orders",
        icon: ShoppingBag,
        tourId: "aggregator-orders",
      },
      { label: "Customers", href: "/aggregator/customers", icon: Users },
      {
        label: "Display Spaces",
        href: "/aggregator/gallery-spaces",
        icon: Building2,
        tourId: "aggregator-spaces",
      },
      {
        label: "Shipping & Logistics",
        href: "/aggregator/shipping",
        icon: Truck,
        tourId: "aggregator-shipping",
      },
    ],
  },
  {
    id: "finance",
    label: "Finance",
    items: [
      { label: "Earnings", href: "/aggregator/earnings", icon: Wallet, tourId: "aggregator-earnings" },
      { label: "Settlements", href: "/aggregator/settlements", icon: Landmark },
    ],
  },
  {
    id: "growth",
    label: "Growth",
    items: [
      { label: "Analytics", href: "/aggregator/analytics", icon: LineChart, tourId: "aggregator-analytics" },
      { label: "Messages", href: "/aggregator/messages", icon: MessageSquare },
    ],
  },
  {
    id: "support",
    label: "Support & Account",
    items: [
      { label: "Support", href: "/aggregator/support", icon: LifeBuoy, tourId: "aggregator-support" },
      { label: "Settings", href: "/aggregator/settings", icon: SettingsIcon },
    ],
  },
];

const ALL_GROUP_IDS = NAV_GROUPS.map((g) => g.id);
const ALL_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

// react-joyride is client-only and touches `window` at import, so dyn-import
// with ssr:false stops the server bundle from pulling it in.
const OnboardingTour = dynamic(
  () => import("@/features/onboarding/onboarding-tour").then((m) => m.OnboardingTour),
  { ssr: false },
);

export function AggregatorShell({ children }: { children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="flex min-h-[100dvh] bg-background">
      <Sidebar mobileOpen={mobileOpen} onClose={() => setMobileOpen(false)} />

      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar onMenuClick={() => setMobileOpen(true)} />
        <main className="relative flex-1 overflow-hidden px-5 py-6 sm:px-8 sm:py-8 lg:px-10 pb-20 lg:pb-6">
          {children}
        </main>
      </div>

      {/* Mobile bottom navigation — only shown on small screens */}
      <AggregatorMobileBottomNav />

      <OnboardingTour role="aggregator" />
    </div>
  );
}

function isItemActive(pathname: string, href: string) {
  return pathname.startsWith(href);
}

function NavLink({
  item,
  collapsed,
  onClick,
  active,
}: {
  item: NavItem;
  collapsed: boolean;
  onClick: () => void;
  active: boolean;
}) {
  const { data: messages } = useAggregatorMessages();
  const unreadMessages =
    item.label === "Messages"
      ? (messages?.filter((m) => m.unread).length ?? 0)
      : 0;

  return (
    <Link
      href={item.href}
      onClick={onClick}
      title={collapsed ? item.label : undefined}
      data-tour={item.tourId}
      className={cn(
        "flex items-center gap-3 rounded-md px-3 py-2.5 text-sm transition-colors",
        collapsed && "lg:justify-center lg:px-2",
        active
          ? "bg-sidebar-accent text-sidebar-accent-foreground"
          : "text-sidebar-foreground/70 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
      )}
    >
      <item.icon
        className={cn("size-4 shrink-0", active && "text-gold-bright")}
        strokeWidth={1.75}
      />
      <span className={cn("flex-1 truncate", collapsed && "lg:hidden")}>
        {item.label}
      </span>
      {unreadMessages > 0 && (
        <span
          className={cn(
            "flex size-4.5 shrink-0 items-center justify-center rounded-full bg-gold-bright text-[10px] font-semibold text-[#171310]",
            collapsed && "lg:hidden",
          )}
        >
          {unreadMessages}
        </span>
      )}
    </Link>
  );
}

function Sidebar({
  mobileOpen,
  onClose,
}: {
  mobileOpen: boolean;
  onClose: () => void;
}) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  // All 5 groups open by default. Base UI's <Accordion multiple> makes this
  // controllable via an array of open item values — every nav Link is
  // always reachable on first load, and a user who collapses a group stays
  // collapsed until they reopen it themselves (no auto-expand-on-navigate:
  // you can only land on a page whose group is collapsed by typing a URL or
  // using browser back/forward, since the link itself is hidden while
  // collapsed — a minor, acceptable edge case, not worth the extra state
  // sync this would take to close).
  const [openGroups, setOpenGroups] = useState<string[]>(ALL_GROUP_IDS);

  return (
    <>
      {mobileOpen && (
        <button
          aria-label="Close menu"
          onClick={onClose}
          className="fixed inset-0 z-40 bg-background backdrop-blur-sm lg:hidden"
        />
      )}

      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-64 shrink-0 flex-col border-r border-sidebar-border bg-sidebar transition-[transform,width] lg:sticky lg:top-0 lg:h-[100dvh] lg:translate-x-0",
          mobileOpen ? "translate-x-0" : "-translate-x-full",
          collapsed ? "lg:w-20" : "lg:w-64",
        )}
      >
        <SidebarHeader
          collapsed={collapsed}
          onToggle={() => setCollapsed((c) => !c)}
        >
          <button
            aria-label="Close menu"
            onClick={onClose}
            className="rounded-md p-1 text-sidebar-foreground/70 hover:text-sidebar-foreground lg:hidden"
          >
            <X className="size-5" />
          </button>
        </SidebarHeader>

        <span
          className={cn(
            "mx-5 mt-1 mb-3 text-[11px] font-medium tracking-[0.14em] text-muted-foreground uppercase",
            collapsed && "lg:hidden",
          )}
        >
          Aggregator Portal
        </span>

        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-1">
          {collapsed ? (
            // Rail-collapsed: grouping is a full-width-sidebar concept only
            // (a group header with no room for its label is meaningless) —
            // render every item as one flat icon list instead.
            <nav className="flex flex-col gap-1">
              {ALL_ITEMS.map((item) => (
                <NavLink
                  key={item.href}
                  item={item}
                  collapsed={collapsed}
                  onClick={onClose}
                  active={isItemActive(pathname, item.href)}
                />
              ))}
            </nav>
          ) : (
            <Accordion
              multiple
              value={openGroups}
              onValueChange={(value) => setOpenGroups(value as string[])}
            >
              {NAV_GROUPS.map((group) => (
                <AccordionItem
                  key={group.id}
                  value={group.id}
                  className="border-b-0"
                >
                  <AccordionTrigger className="rounded-md px-2 py-2 text-[11px] font-medium tracking-[0.12em] text-muted-foreground uppercase no-underline hover:bg-sidebar-accent/40 hover:text-muted-foreground hover:no-underline **:data-[slot=accordion-trigger-icon]:size-3.5">
                    {group.label}
                  </AccordionTrigger>
                  <AccordionContent className="pb-1">
                    <nav className="flex flex-col gap-1 pt-1">
                      {group.items.map((item) => (
                        <NavLink
                          key={item.href}
                          item={item}
                          collapsed={collapsed}
                          onClick={onClose}
                          active={isItemActive(pathname, item.href)}
                        />
                      ))}
                    </nav>
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          )}
        </div>
      </aside>
    </>
  );
}

const PAGE_TITLES: Record<string, string> = Object.fromEntries(
  ALL_ITEMS.map((item) => [item.href, item.label]),
);
PAGE_TITLES["/aggregator/notifications"] = "Notifications";

function Topbar({ onMenuClick }: { onMenuClick: () => void }) {
  const pathname = usePathname();
  const title = PAGE_TITLES[pathname] ?? "Aggregator Portal";

  return (
    <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-border bg-background/80 px-4 backdrop-blur-md sm:px-8 lg:px-10">
      {/* Mobile layout: hamburger + GZ logo centered + bell + avatar */}
      <div className="flex flex-1 items-center gap-3 lg:hidden">
        <button
          aria-label="Open menu"
          onClick={onMenuClick}
          className="rounded-md p-1.5 text-foreground/80 hover:text-foreground"
        >
          <Menu className="size-5" />
        </button>
        <div className="flex flex-1 flex-col">
          <span className="font-display text-xs font-bold uppercase tracking-widest text-gold-bright leading-none">GZ GalleryZone</span>
          <span className="text-[10px] text-muted-foreground leading-none mt-0.5">Aggregator Portal</span>
        </div>
        <NotificationsPopover />
        <AccountMenu
          role="Aggregator"
          profileHref="/aggregator/profile"
          settingsHref="/aggregator/settings"
        />
      </div>

      {/* Desktop layout: page title + controls */}
      <div className="hidden lg:flex lg:flex-1 lg:items-center lg:gap-3">
        <h1 className="font-display text-lg font-semibold text-foreground">
          {title}
        </h1>
      </div>
      <div className="hidden lg:flex lg:items-center lg:gap-2">
        <NotificationsPopover />
        <SwitchMode />
        <AccountMenu
          role="Aggregator"
          profileHref="/aggregator/profile"
          settingsHref="/aggregator/settings"
        />
      </div>
    </header>
  );
}
