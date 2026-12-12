import { FaucetPanel } from "@/features/faucet/FaucetPanel";

export default function FaucetPage() {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <div>
        <h1 className="font-display text-3xl font-semibold tracking-wide">Faucet</h1>
        <p className="mt-1 text-sm text-ink-muted">
          Free test tokens for trying Aether: 1,000 of each, once every 12 hours per address. They
          have no value.
        </p>
      </div>
      <FaucetPanel />
    </div>
  );
}
