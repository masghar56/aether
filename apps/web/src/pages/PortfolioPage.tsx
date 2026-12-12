import { PortfolioView } from "@/features/portfolio/PortfolioView";

export default function PortfolioPage() {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <h1 className="font-display text-3xl font-semibold tracking-wide">Portfolio</h1>
      <PortfolioView />
    </div>
  );
}
