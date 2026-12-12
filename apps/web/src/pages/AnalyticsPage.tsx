import { AnalyticsView } from "@/features/analytics/AnalyticsView";

export default function AnalyticsPage() {
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5">
      <h1 className="font-display text-3xl font-semibold tracking-wide">Analytics</h1>
      <AnalyticsView />
    </div>
  );
}
