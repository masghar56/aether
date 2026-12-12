import { Skeleton } from "@/components/ui/Skeleton";

/**
 * Suspense fallback while a page's chunk loads: a heading and two panels in the shapes most
 * pages start with, so the frame is never empty and the real page lands without a jump.
 * Usually not seen at all (pages are preloaded, and navigations keep the old page until the
 * new one is ready).
 */
export function PageSkeleton() {
  return (
    <div role="status" aria-label="Loading page" className="flex flex-col gap-4">
      <Skeleton className="h-9 w-[9ch] text-3xl" />
      <div className="glass h-56 rounded-[var(--radius-panel)] p-5">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="mt-6 block h-10 w-full" />
        <Skeleton className="mt-3 block h-10 w-2/3" />
      </div>
      <div className="glass h-32 rounded-[var(--radius-panel)] p-5">
        <Skeleton className="h-5 w-40" />
      </div>
    </div>
  );
}
