import Link from "next/link";
import styles from "@/app/admin/panel.module.css";
import { getPendingPrices } from "@/lib/db/stock";
import { decidePriceChange } from "./actions";

/**
 * Prices the morning stock check found on a shop's page that differ from the
 * ones on the look. The check never changes a price itself: an editor takes
 * the shop's price or keeps ours here.
 */
export const dynamic = "force-dynamic";

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const day = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" });
const SLOT = { original: "As worn", swap: "Swap", budget: "Budget swap" } as const;

export default async function AdminPriceChanges() {
  const pending = await getPendingPrices();

  return (
    <>
      <div className={styles.listTop}>
        <p>
          {pending.length
            ? `${pending.length} ${pending.length === 1 ? "price differs" : "prices differ"} from the shop's page.`
            : "Every price matches the shop's page."}{" "}
          The morning stock check finds these; nothing changes until you choose.
        </p>
      </div>

      {pending.length === 0 ? (
        <div className={styles.empty}>
          <strong>Nothing to review</strong>
          <p>
            When a shop changes a price, the 08:00 stock check lists it here for you to take or keep. Stock and sizes
            update on their own.
          </p>
        </div>
      ) : (
        <div className={styles.tableWrap}>
          <div className={styles.scroll}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Seen</th>
                  <th>Piece</th>
                  <th>Ours → shop</th>
                  <th>Decide</th>
                </tr>
              </thead>
              <tbody>
                {pending.map((row) => {
                  const change = row.theirs - row.ours;
                  const pct = Math.round((change / row.ours) * 100);
                  return (
                    <tr key={`${row.outfitId}-${row.itemId}-${row.url}`}>
                      <td className={`${styles.num} ${styles.muted}`}>{day.format(new Date(`${row.seenAt}T00:00:00`))}</td>
                      <td>
                        <p className={styles.reportBody}>
                          {row.piece} <span className={styles.chip}>{SLOT[row.slot]}</span>
                        </p>
                        <p className={styles.reportMeta}>
                          <Link href={`/admin/outfits/${row.outfitId}`}>
                            {row.celebrity} · {row.event}
                          </Link>
                          {row.live ? null : <span>draft</span>}
                          <a href={row.url} target="_blank" rel="noreferrer noopener nofollow">
                            {row.retailer} ↗
                          </a>
                        </p>
                      </td>
                      <td className={styles.num}>
                        {inr.format(row.ours)} → <b>{inr.format(row.theirs)}</b>{" "}
                        <span className={styles.muted}>
                          ({change > 0 ? "+" : ""}
                          {pct}%)
                        </span>
                      </td>
                      <td>
                        <span className={styles.rowActions}>
                          {(["approve", "dismiss"] as const).map((decision) => (
                            <form action={decidePriceChange} key={decision}>
                              <input type="hidden" name="outfitId" value={row.outfitId} />
                              <input type="hidden" name="itemId" value={row.itemId} />
                              <input type="hidden" name="slot" value={row.slot} />
                              <input type="hidden" name="url" value={row.url} />
                              <input type="hidden" name="decision" value={decision} />
                              <button type="submit">{decision === "approve" ? `Use ${inr.format(row.theirs)}` : "Keep ours"}</button>
                            </form>
                          ))}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
