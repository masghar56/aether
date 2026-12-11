import { Link } from "react-router";
import { MyPositions } from "@/features/liquidity/MyPositions";

export default function LiquidityPage() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-3xl font-semibold tracking-wide">Liquidity</h1>
        <Link
          to="/liquidity/add"
          className="inline-flex h-10 items-center rounded-[var(--radius-control)] bg-primary px-4 text-sm font-medium text-primary-ink hover:bg-primary-strong"
        >
          Add liquidity
        </Link>
      </div>
      <MyPositions />
    </div>
  );
}
