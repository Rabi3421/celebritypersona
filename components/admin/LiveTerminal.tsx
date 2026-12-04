"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { lookJobProgressAction } from "@/app/admin/(panel)/outfits/from-links/actions";
import type { LookJobProgress } from "@/lib/look-jobs";
import local from "./look-jobs.module.css";

const POLL_MS = 3000;
const time = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });

/** Lines that read as a step's outcome get a colour, like the terminal. */
function tone(text: string): string | undefined {
  const line = text.trim();
  if (line.startsWith("✓") || line.includes(" ✓ ")) return local.termOk;
  if (line.startsWith("✗") || line.startsWith("!")) return local.termBad;
  if (line.startsWith("💭")) return local.termDim;
  if (line.startsWith("▶") || line.startsWith("◆")) return local.termHead;
  return undefined;
}

/**
 * The research runner's terminal, mirrored: the same lines it prints on the
 * editor's computer, a few seconds behind, with its live status underneath.
 * Follows the newest line unless the editor has scrolled up to read.
 */
export function LiveTerminal({ jobId, initial, startedAt }: { jobId: string; initial: LookJobProgress | null; startedAt: string }) {
  const router = useRouter();
  const [polled, setProgress] = useState<LookJobProgress | null>(null);
  // Whichever is newer: the last poll, or the page's own refresh from the server.
  const progress = polled && (!initial || polled.updatedAt >= initial.updatedAt) ? polled : initial;
  const [now, setNow] = useState(() => Date.now());
  const box = useRef<HTMLDivElement>(null);
  const follow = useRef(true);

  useEffect(() => {
    let stopped = false;
    const poll = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const next = await lookJobProgressAction(jobId);
        if (stopped || !next) return;
        if (next.progress) setProgress(next.progress);
        // Finished, failed or cancelled: the page moves the look to its next section.
        if (next.status !== "running") router.refresh();
      } catch {
        // A missed poll is fine; the next one catches up.
      }
    };
    const timer = window.setInterval(poll, POLL_MS);
    const clock = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.clearInterval(clock);
    };
  }, [jobId, router]);

  useEffect(() => {
    const el = box.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [progress?.lines.length]);

  const lines = progress?.lines ?? [];
  const seconds = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000));
  const running = `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;

  return (
    <div className={local.term}>
      <div className={local.termBar}>
        <span className={local.termDots} aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span>looks:runner</span>
        <span className={local.termTime}>{running}</span>
      </div>
      <div
        ref={box}
        className={local.termBody}
        role="log"
        aria-live="polite"
        aria-label="What Claude is doing"
        onScroll={(event) => {
          const el = event.currentTarget;
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {lines.length ? (
          lines.map((line, index) => (
            <div key={`${line.at}-${index}`} className={`${local.termLine} ${tone(line.text) ?? ""}`}>
              <span className={local.termAt}>{time.format(new Date(line.at))}</span>
              <span>{line.text}</span>
            </div>
          ))
        ) : (
          <div className={`${local.termLine} ${local.termDim}`}>
            <span className={local.termAt}>{time.format(new Date(startedAt))}</span>
            <span>Starting up… the steps appear here within a few seconds.</span>
          </div>
        )}
      </div>
      <div className={local.termStatus}>
        <span className={local.spinner} aria-hidden="true" />
        <span>{progress?.status ?? "Claude is researching"}</span>
      </div>
    </div>
  );
}
