import { Skeleton } from "@/components/ui/skeleton";

export default function VendorsLoading() {
  return (
    <div role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">Loading vendors…</span>
      <Skeleton className="mb-6 h-8 w-40" />
      <div className="space-y-3 rounded-lg border bg-card p-4">
        {[0, 1, 2, 3, 4].map((n) => <Skeleton key={n} className="h-10 w-full" />)}
      </div>
    </div>
  );
}
