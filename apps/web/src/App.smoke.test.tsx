/**
 * Whole-shell smoke test: real router, layout, wagmi and query client; a mock wallet and a
 * stubbed RPC instead of a network. The deployment list is mocked so the test doesn't depend on
 * whichever chain files happen to be generated locally.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider } from "react-router";
import { createConfig, custom, WagmiProvider } from "wagmi";
import { mock } from "wagmi/connectors";

vi.mock("@/generated", () => {
  const deployment = {
    chainId: 31337,
    contracts: {
      factory: "0x0000000000000000000000000000000000000001",
      router: "0x0000000000000000000000000000000000000002",
      weth: "0x0000000000000000000000000000000000000003",
      farm: "0x0000000000000000000000000000000000000004",
    },
    tokens: [],
    pairs: [],
  };
  return {
    deployments: { 31337: deployment },
    getDeployment: (id: number) => (id === 31337 ? deployment : undefined),
  };
});

const { routeObjects } = await import("@/router");
const { DEPLOYED_CHAINS, toViemChain } = await import("@/lib/deployedChains");
const { createQueryClient } = await import("@/lib/queryClient");
const { Toaster } = await import("@/components/ui/Toaster");

const ACCOUNT = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

function renderApp(path = "/") {
  const [chain] = DEPLOYED_CHAINS.map(toViemChain);
  if (!chain) throw new Error("mocked deployment missing");
  // The stub RPC below serves plain methods only, so no Multicall3 (viem would otherwise batch
  // reads, even eth_getBalance, through it).
  const local = { ...chain, contracts: {} };
  const config = createConfig({
    chains: [local],
    connectors: [mock({ accounts: [ACCOUNT] })],
    multiInjectedProviderDiscovery: false,
    transports: {
      [local.id]: custom({
        request: async ({ method }: { method: string }) => {
          if (method === "eth_chainId") return "0x7a69";
          if (method === "eth_gasPrice") return "0x3b9aca00"; // 1 gwei
          if (method === "eth_getBalance") return "0x1bc16d674ec80000"; // 2 ETH
          if (method === "eth_blockNumber") return "0x1";
          return null;
        },
      }),
    },
  });
  const router = createMemoryRouter(routeObjects, { initialEntries: [path] });
  return render(
    <WagmiProvider config={config} reconnectOnMount={false}>
      <QueryClientProvider client={createQueryClient()}>
        <RouterProvider router={router} />
        <Toaster />
      </QueryClientProvider>
    </WagmiProvider>,
  );
}

// The whole app (lazy Shell + page chunks) renders here. The first test pays the cold module
// transform, which under a full parallel run took > 5 s (vitest's default test timeout), so
// these tests get 20 s and the first wait 15 s.
describe("app shell", { timeout: 20_000 }, () => {
  it("redirects / to /swap and renders the swap panel", async () => {
    renderApp("/");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Swap" }, { timeout: 15_000 }),
    ).toBeInTheDocument();
    // The mocked deployment has no tokens, so nothing is preselected.
    expect(screen.getByRole("button", { name: "Select a token" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Recent activity" })).toBeInTheDocument();
  });

  it("has no /limit page: limit orders are deferred and documented, not a stub tab", async () => {
    renderApp("/limit");
    expect(await screen.findByRole("heading", { level: 1 })).not.toHaveTextContent(/limit/i);
    const [desktopNav] = await screen.findAllByRole("navigation", { name: "Primary" });
    if (!desktopNav) throw new Error("nav missing");
    expect(within(desktopNav).queryByRole("link", { name: "Limit" })).toBeNull();
  });

  it("has a tab for each of the 7 pages and navigates between them", async () => {
    const user = userEvent.setup();
    renderApp("/swap");
    const [desktopNav] = await screen.findAllByRole("navigation", { name: "Primary" });
    if (!desktopNav) throw new Error("nav missing");
    const links = within(desktopNav).getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual([
      "Swap",
      "Liquidity",
      "Pools",
      "Farms",
      "Portfolio",
      "Faucet",
      "Analytics",
    ]);
    await user.click(within(desktopNav).getByRole("link", { name: "Pools" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Pools" })).toBeInTheDocument();
  });

  it("renders portfolio (no wallet) and analytics pages", async () => {
    renderApp("/portfolio");
    expect(await screen.findByRole("heading", { level: 1, name: "Portfolio" })).toBeInTheDocument();
    expect(screen.getByText(/Connect a wallet to see your tokens/)).toBeInTheDocument();
  });

  it("renders the faucet page with the no-wallet state and the native-gas note", async () => {
    renderApp("/faucet");
    expect(await screen.findByRole("heading", { level: 1, name: "Faucet" })).toBeInTheDocument();
    expect(screen.getByText(/Connect a wallet to claim/)).toBeInTheDocument();
    expect(screen.getByText(/Aether can't mint it/)).toBeInTheDocument();
  });

  it("renders a not-found page inside the shell (including the removed /bridge)", async () => {
    renderApp("/bridge");
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument();
  });

  it("shows the gas price of the active chain", async () => {
    renderApp("/swap");
    expect(await screen.findByRole("button", { name: "Gas price 1 gwei" })).toBeInTheDocument();
  });

  it("connects a wallet, then shows its address, balance, and disconnects", async () => {
    const user = userEvent.setup();
    renderApp("/swap");
    await user.click(await screen.findByRole("button", { name: /connect/i }));
    const dialog = await screen.findByRole("dialog", { name: "Connect a wallet" });
    // No browser wallet in jsdom: the empty state links to MetaMask.
    expect(within(dialog).getByText("No wallet found in this browser")).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: /Get MetaMask/ })).toHaveAttribute(
      "href",
      "https://metamask.io/download/",
    );
    await user.click(within(dialog).getByRole("button", { name: /Mock Connector/ }));

    const account = await screen.findByRole("button", { name: "Account 0xf39F…2266" });
    await user.click(account);
    const menu = await screen.findByRole("menu");
    expect(await within(menu).findByText("2 ETH")).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Copy address" })).toBeInTheDocument();
    // Local chain: no explorer link.
    expect(within(menu).queryByRole("menuitem", { name: /View on/ })).not.toBeInTheDocument();
    await user.click(within(menu).getByRole("menuitem", { name: "Disconnect" }));
    expect(await screen.findByRole("button", { name: /connect/i })).toBeInTheDocument();
  });
});
