/**
 * One description of the panel's routes.
 *
 * The sidebar reads it for links, grouping and counts. The header reads it for
 * the breadcrumb, title and standfirst. Adding a screen means adding a row
 * here and a page file, and nothing else.
 */

export type AdminIconKey =
  | "overview"
  | "outfits"
  | "celebrities"
  | "occasions"
  | "brands"
  | "budgets"
  | "trending"
  | "reports"
  | "requests"
  | "revenue"
  | "subscribers"
  | "broadcasts"
  | "settings";

export type AdminGroup = "Panel" | "Content" | "Operations" | "System";

export type AdminRoute = {
  href: string;
  /** Sidebar label, and the page heading. */
  label: string;
  icon: AdminIconKey;
  group: AdminGroup;
  /** One short line, shown beside the page name. */
  description: string;
  /** Which count to show beside the sidebar link, if any. */
  countKey?: "outfits" | "celebrities" | "occasions" | "reports" | "requests" | "subscribers";
};

export const adminRoutes: AdminRoute[] = [
  {
    href: "/admin",
    label: "Overview",
    icon: "overview",
    group: "Panel",
    description: "Shop clicks, traffic, content and what to do next",
  },
  {
    href: "/admin/home",
    label: "Homepage",
    icon: "overview",
    group: "Content",
    description: "The copy the archive cannot write for itself",
  },
  {
    href: "/admin/outfits",
    label: "Outfits",
    icon: "outfits",
    group: "Content",
    countKey: "outfits",
    description: "Every decoded look, add, edit or remove",
  },
  {
    href: "/admin/celebrities",
    label: "Celebrities",
    icon: "celebrities",
    group: "Content",
    countKey: "celebrities",
    description: "Names and bios; the counts come from the outfits",
  },
  {
    href: "/admin/occasions",
    label: "Occasions",
    icon: "occasions",
    group: "Content",
    countKey: "occasions",
    description: "Groups, guide copy and the countdown dates",
  },
  {
    href: "/admin/brands",
    label: "Brands",
    icon: "brands",
    group: "Content",
    description: "Intros and search fields for each label's page",
  },
  {
    href: "/admin/budgets",
    label: "Budget pages",
    icon: "budgets",
    group: "Content",
    description: "Intros and search fields for the four budget pages",
  },
  {
    href: "/admin/trending",
    label: "Trending",
    icon: "trending",
    group: "Operations",
    description: "What the public leaderboard publishes",
  },
  {
    href: "/admin/reports",
    label: "Price reports",
    icon: "reports",
    group: "Operations",
    countKey: "reports",
    description: "Corrections and swap suggestions from readers",
  },
  {
    href: "/admin/price-changes",
    label: "Price changes",
    icon: "reports",
    group: "Operations",
    description: "Prices the morning stock check found changed at the shop",
  },
  {
    href: "/admin/requests",
    label: "Requests",
    icon: "requests",
    group: "Operations",
    countKey: "requests",
    description: "Who readers want decoded next, ranked by demand",
  },
  {
    href: "/admin/subscribers",
    label: "Subscribers",
    icon: "subscribers",
    group: "Operations",
    countKey: "subscribers",
    description: "Email addresses collected by the homepage form",
  },
  {
    href: "/admin/revenue",
    label: "Revenue",
    icon: "revenue",
    group: "Operations",
    description: "Outbound clicks, links that need a person, and looks still missing a swap",
  },
  {
    href: "/admin/broadcasts",
    label: "Broadcasts",
    icon: "broadcasts",
    group: "Operations",
    description: "Announce a look to the readers who confirmed their address",
  },
  {
    href: "/admin/settings",
    label: "Settings",
    icon: "settings",
    group: "System",
    description: "Environment, legal identity and access",
  },
];

/** Screens reachable from a list rather than the sidebar. */
export const adminDetailRoutes: { href: string; group: AdminGroup; label: string; description: string; exact?: boolean }[] = [
  { href: "/admin/outfits/from-links", group: "Content", label: "New look from links", description: "Add a look, Claude researches it, you review and publish", exact: true },
  { href: "/admin/outfits/new", group: "Content", label: "New outfit", description: "Add a decoded look" },
  { href: "/admin/outfits", group: "Content", label: "Edit outfit", description: "Totals are calculated from the pieces" },
  { href: "/admin/celebrities/new", group: "Content", label: "New celebrity", description: "Add a style archive" },
  { href: "/admin/celebrities", group: "Content", label: "Edit celebrity", description: "Name and bio; her figures are counted for you" },
  { href: "/admin/occasions/new", group: "Content", label: "New occasion", description: "Add an event category" },
  { href: "/admin/occasions", group: "Content", label: "Edit occasion", description: "Group, palette, guide copy and next date" },
  { href: "/admin/brands", group: "Content", label: "Edit brand page", description: "Intro and search fields; the looks are counted" },
  { href: "/admin/budgets", group: "Content", label: "Edit budget page", description: "Intro and search fields; the looks are counted" },
  { href: "/admin/trending/new", group: "Operations", label: "New search term", description: "Add a leaderboard row" },
  { href: "/admin/trending", group: "Operations", label: "Edit search term", description: "Leaderboard row" },
];

export const adminGroups: AdminGroup[] = [
  "Panel",
  "Content",
  "Operations",
  "System",
];

/** Longest matching route, so /admin never wins over /admin/outfits. */
export function findAdminRoute(pathname: string): AdminRoute | undefined {
  const detail = adminDetailRoutes.find((route) =>
    route.href.endsWith("/new") || route.exact
      ? pathname === route.href
      : pathname.startsWith(`${route.href}/`),
  );
  if (detail) {
    return { ...detail, icon: "overview", countKey: undefined };
  }
  return [...adminRoutes]
    .sort((a, b) => b.href.length - a.href.length)
    .find(
      (route) =>
        pathname === route.href || pathname.startsWith(`${route.href}/`),
    );
}

export type AdminCounts = Partial<Record<NonNullable<AdminRoute["countKey"]>, number>>;

/** Remembers whether the sidebar is folded to icons; read by the panel layout. */
export const SIDEBAR_COOKIE = "admin-sidebar";

/**
 * "open" or "collapsed" when the editor chose; "auto" until then, which folds
 * the sidebar to icons on narrower laptop screens and keeps it open on wide ones.
 */
export type SidebarMode = "auto" | "open" | "collapsed";
export const sidebarMode = (cookie: string | undefined): SidebarMode => (cookie === "open" || cookie === "collapsed" ? cookie : "auto");
