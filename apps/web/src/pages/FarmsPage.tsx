import { FarmsList } from "@/features/farms/FarmsList";

export default function FarmsPage() {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <div>
        <h1 className="font-display text-3xl font-semibold tracking-wide">Farms</h1>
        <p className="mt-1 text-sm text-ink-muted">
          Stake LP tokens to earn AETH. Rewards accrue every block and are paid when you harvest,
          stake more or unstake.
        </p>
      </div>
      <FarmsList />
    </div>
  );
}
