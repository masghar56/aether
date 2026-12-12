import { useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "react-router";
import { WagmiProvider } from "wagmi";
import { NoDeployments } from "@/components/NoDeployments";
import { LiveAnnouncer } from "@/components/ui/LiveAnnouncer";
import { Toaster } from "@/components/ui/Toaster";
import { DEPLOYED_CHAINS, toViemChain } from "@/lib/deployedChains";
import { createQueryClient } from "@/lib/queryClient";
import { buildWagmiConfig } from "@/lib/wagmi";
import { createAppRouter } from "@/router";

/**
 * The app shell: wallet stack (wagmi + viem), data layer (react-query) and router. Its own
 * chunk, loaded by App while ShellFrame is painted, so the first frame doesn't wait for it.
 */
export default function Shell() {
  const [first, ...rest] = DEPLOYED_CHAINS.map(toViemChain);
  // Created once per app lifetime (useState initializers run once).
  const [config] = useState(() =>
    first
      ? buildWagmiConfig([first, ...rest], {
          walletConnectProjectId: import.meta.env.VITE_WC_PROJECT_ID,
        })
      : null,
  );
  const [queryClient] = useState(createQueryClient);
  const [router] = useState(createAppRouter);
  if (!config) return <NoDeployments />;
  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
        <Toaster />
        <LiveAnnouncer />
      </QueryClientProvider>
    </WagmiProvider>
  );
}
