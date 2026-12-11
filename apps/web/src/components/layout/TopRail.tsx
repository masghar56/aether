import { ChainSwitcher } from "@/components/chain/ChainSwitcher";
import { WalletButton } from "@/components/wallet/WalletButton";
import { GasIndicator } from "./GasIndicator";
import { Logo } from "./Logo";
import { SettingsButton } from "./SettingsButton";

export function TopRail() {
  return (
    <div className="mx-auto flex h-16 max-w-6xl items-center gap-2 px-4 sm:gap-3 sm:px-6">
      <Logo />
      <div className="flex-1" />
      <ChainSwitcher />
      <div className="hidden md:block">
        <GasIndicator />
      </div>
      <SettingsButton />
      <WalletButton />
    </div>
  );
}
