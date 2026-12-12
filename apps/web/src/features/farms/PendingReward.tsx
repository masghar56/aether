import { useRef, useState } from "react";
import { formatUnits } from "viem";
import { useRafLoop } from "@/hooks/useRafLoop";
import { observePending, pendingEpoch, shownPending, type PendingTicker } from "@/lib/farms/math";

const TICK_MS = 100;

/**
 * Pending AETH, ticking between block reads (observePending/shownPending): smooth, capped at
 * one block ahead, never backwards except when the user's own stake/harvest resets it.
 */
export function PendingReward(p: {
  pending: bigint;
  readAtMs: number;
  amount: bigint;
  rewardDebt: bigint;
  ratePerBlock: bigint;
  blockTimeMs: number;
  decimals: number;
  symbol: string;
}) {
  const epoch = pendingEpoch(p.amount, p.rewardDebt);
  const read = {
    epoch,
    pending: p.pending,
    atMs: p.readAtMs,
    ratePerBlock: p.ratePerBlock,
    blockTimeMs: p.blockTimeMs,
  };
  const readKey = `${epoch}|${p.pending}|${p.readAtMs}|${p.ratePerBlock}`;
  const [ticker, setTicker] = useState<PendingTicker>(() => observePending(undefined, read));
  const [anchoredKey, setAnchoredKey] = useState(readKey);
  const [now, setNow] = useState(() => Date.now());
  // Re-anchor on every new read ("adjusting state when a prop changes"), so the first paint
  // after a read already uses it.
  let current = ticker;
  if (anchoredKey !== readKey) {
    current = observePending(ticker, read);
    setAnchoredKey(readKey);
    setTicker(current);
  }

  // One RAF loop, re-rendering at most every TICK_MS; cancelled on unmount (useRafLoop) and
  // paused by the browser in background tabs. shownPending never goes backwards in an epoch.
  const ticking = p.ratePerBlock > 0n;
  const lastSet = useRef(0);
  useRafLoop(() => {
    const t = Date.now();
    if (t - lastSet.current < TICK_MS) return;
    lastSet.current = t;
    setNow(t);
  }, ticking);

  const value = shownPending(current, Math.max(now, p.readAtMs));
  const [whole, frac = ""] = formatUnits(value, p.decimals).split(".");
  return (
    <span className="num" aria-label={`${formatUnits(p.pending, p.decimals)} ${p.symbol} pending`}>
      {Number(whole).toLocaleString("en-US")}
      <span className="text-ink-muted">.{(frac + "000000").slice(0, 6)}</span> {p.symbol}
    </span>
  );
}
