import { useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "react-router";
import { WagmiProvider } from "wagmi";
import { AmbientBackground } from "@/components/ambient/AmbientBackground";
import { MotionProvider } from "@/components/motion/MotionProvider";
import { NoDeployments } from "@/components/NoDeployments";
import { Toaster } from "@/components/ui/Toaster";
import { DEPLOYED_CHAINS, toViemChain } from "@/lib/deployedChains";
import { createQueryClient } from "@/lib/queryClient";
import { buildWagmiConfig } from "@/lib/wagmi";
import { createAppRouter } from "@/router";

function Shell() {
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
      </QueryClientProvider>
    </WagmiProvider>
  );
}

export default function App() {
  return (
    <MotionProvider>
      <AmbientBackground />
      <Shell />
    </MotionProvider>
  );
}
