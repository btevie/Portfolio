"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui";

/**
 * Shows the first `step` items and reveals `step` more each time the sentinel scrolls near the screen.
 * Reset by changing `resetKey` (a new search or filter starts again from the top).
 */
export function useInfiniteSlice<T>(items: T[], step = 8, resetKey = "") {
  const [state, setState] = useState({ key: resetKey, count: step });
  const count = state.key === resetKey ? state.count : step;
  const more = useCallback(() => setState((s) => ({ key: resetKey, count: (s.key === resetKey ? s.count : step) + step })), [resetKey, step]);
  return { visible: items.slice(0, count), hasMore: count < items.length, more, shown: Math.min(count, items.length) };
}

/** Invisible trigger at the end of a list. Falls back to a "Show more" button, which also serves keyboard users and browsers without IntersectionObserver. */
export function InfiniteSentinel({ hasMore, onMore, shown, total }: { hasMore: boolean; onMore: () => void; shown: number; total: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(false);
  const [observed, setObserved] = useState(true);
  const lock = useRef(false);
  const load = useCallback(() => {
    if (lock.current) return;
    lock.current = true; setLoading(true);
    // A short beat so the placeholder rows read as "loading" rather than the list jumping.
    setTimeout(() => { onMore(); lock.current = false; setLoading(false); }, 350);
  }, [onMore]);
  useEffect(() => {
    if (!hasMore) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") { setObserved(false); return; }
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) load(); }, { rootMargin: "240px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, load, shown]);
  if (!hasMore) return total > 8 ? <p className="flex min-h-11 items-center justify-center py-3 text-center text-xs text-muted-foreground" role="status">You have reached the end, {total} in all.</p> : null;
  return (
    <div ref={ref} data-no-print className="py-3">
      {loading && <div aria-hidden className="space-y-3">{[0, 1].map((i) => <div key={i} className="flex items-center gap-3 py-2"><Skeleton className="size-12 rounded-lg" /><div className="flex-1 space-y-2"><Skeleton className="h-4 w-2/5" /><Skeleton className="h-3 w-1/4" /></div><Skeleton className="h-4 w-14" /></div>)}</div>}
      <div className="mt-2 flex min-h-11 flex-col items-center justify-center gap-1">
        {loading ? <Spinner label="Loading more" className="text-muted-foreground" /> : <Button variant="ghost" onClick={load}>{observed ? `Showing ${shown} of ${total}, show more` : "Show more"}</Button>}
      </div>
    </div>
  );
}
