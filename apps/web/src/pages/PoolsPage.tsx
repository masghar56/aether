import { PoolsTable } from "@/features/pools/PoolsTable";

export default function PoolsPage() {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <h1 className="font-display text-3xl font-semibold tracking-wide">Pools</h1>
      <PoolsTable />
    </div>
  );
}
