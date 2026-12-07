import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { AdminShell } from "@/components/admin/AdminShell";
import { Sidebar } from "@/components/admin/Sidebar";
import { requireAdmin } from "@/lib/auth/admin";
import { idleSeconds } from "@/lib/auth/token";
import { AdminSession } from "@/components/admin/session/AdminSession";
import { SIDEBAR_COOKIE, sidebarMode } from "@/lib/admin-nav";
import { getAdminCounts, getAllOutfits, getCelebrityViews, getOccasionViews } from "@/lib/db/content";
import styles from "@/app/admin/panel.module.css";

/**
 * Shell for every signed-in page: sidebar, one shared header, then the page.
 * Sits in a route group so /admin/login, which shares the /admin prefix, stays
 * outside the sidebar and outside the guard.
 *
 * requireAdmin() here is the authoritative check. proxy.ts already redirects
 * signed-out visitors, but that runs before rendering and is optimistic.
 */
export default async function PanelLayout({ children }: { children: ReactNode }) {
  const session = await requireAdmin();
  // The views, not the raw documents, so a sidebar count and the list it opens
  // never disagree: both include names the outfits mention with no record yet.
  // Reports, requests and active subscribers are counted by the database: this
  // layout renders on every admin page, and loading each collection in full
  // just to take its length would grow with the subscriber list.
  const [outfits, celebrities, occasions, counts, store] =
    await Promise.all([
      getAllOutfits(),
      getCelebrityViews(),
      getOccasionViews(),
      getAdminCounts(),
      cookies(),
    ]);

  // Often enough that the session is renewed well inside its idle window.
  const heartbeatSeconds = Math.max(15, Math.min(10 * 60, Math.floor(idleSeconds() / 3)));

  return (
    <AdminSession email={session.email} heartbeatSeconds={heartbeatSeconds}>
    <AdminShell
      initialMode={sidebarMode(store.get(SIDEBAR_COOKIE)?.value)}
      sidebar={
        <Sidebar
          counts={{
            outfits: outfits.length,
            celebrities: celebrities.length,
            occasions: occasions.length,
            reports: counts.reports,
            requests: counts.requests,
            subscribers: counts.subscribers,
          }}
        />
      }
    >
      <AdminHeader email={session.email} />
      <main className={styles.body} id="admin-main">{children}</main>
    </AdminShell>
    </AdminSession>
  );
}
