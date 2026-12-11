// @vitest-environment jsdom
/**
 * The real Swap page (widget + activity) in jsdom against the real local deployment: type an
 * amount, approve, review, confirm, see it confirmed. Same wallet caveat as
 * swap.integration.test.ts: wagmi's mock connector forwards transactions to the hardhat node,
 * which signs them; there's no wallet popup.
 */
import { beforeAll, describe, expect, inject, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { defineChain, type Address } from "viem";
import { createConfig, http, WagmiProvider, type Config } from "wagmi";
import { connect, readContract, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { mock } from "wagmi/connectors";
import { deploymentSchema, type Deployment } from "@aether/contracts/config/deployment";
import "@/test/integration/providedContext";

vi.mock("@/generated", async () => {
  const { inject: injectCtx } = await import("vitest");
  const { deploymentSchema: schema } = await import("@aether/contracts/config/deployment");
  const abis = await import("@/generated/abis");
  const deployment = schema.parse(JSON.parse(injectCtx("deploymentJson")));
  return {
    ...abis,
    deployments: { [deployment.chainId]: deployment },
    getDeployment: (id: number) => (id === deployment.chainId ? deployment : undefined),
  };
});

const { default: SwapPage } = await import("@/pages/SwapPage");
const { createQueryClient } = await import("@/lib/queryClient");
const { testTokenAbi } = await import("@/generated/abis");

// Hardhat dev account #2: unused by the other integration file.
const USER = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC" as Address;
const CHAIN_ID = 31337;
let config: Config;
let d: Deployment;
const tokenAddr = (sym: string) => {
  const t = d.tokens.find((x) => x.symbol === sym);
  if (!t) throw new Error(sym);
  return t.address;
};

beforeAll(async () => {
  d = deploymentSchema.parse(JSON.parse(inject("deploymentJson")));
  const chain = defineChain({
    id: CHAIN_ID,
    name: "Hardhat (local)",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [inject("rpcUrl")] } },
  });
  config = createConfig({
    chains: [chain],
    connectors: [mock({ accounts: [USER] })],
    transports: { [CHAIN_ID]: http(inject("rpcUrl"), { batch: true }) },
    multiInjectedProviderDiscovery: false,
    storage: null,
    pollingInterval: 300,
  });
  const connector = config.connectors[0];
  if (!connector) throw new Error("no connector");
  await connect(config, { connector });
  const hash = await writeContract(config, {
    chainId: CHAIN_ID,
    address: tokenAddr("USDC"),
    abi: testTokenAbi,
    functionName: "faucet",
    account: USER,
  });
  await waitForTransactionReceipt(config, { hash });
});

function renderPage() {
  return render(
    <WagmiProvider config={config} reconnectOnMount={false}>
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter>
          <SwapPage />
        </MemoryRouter>
      </QueryClientProvider>
    </WagmiProvider>,
  );
}

const usdtBalance = () =>
  readContract(config, {
    chainId: CHAIN_ID,
    address: tokenAddr("USDT"),
    abi: testTokenAbi,
    functionName: "balanceOf",
    args: [USER],
  });

describe("Swap page against the local deployment", () => {
  it("opens on USDC → USDT, approves, reviews and confirms a swap", async () => {
    const user = userEvent.setup();
    renderPage();
    const pay = await screen.findByLabelText("You pay");
    // Default pair is token/token.
    const [inBtn, outBtn] = screen.getAllByRole("button", { name: /USDC|USDT/ });
    expect(inBtn).toHaveTextContent("USDC");
    expect(outBtn).toHaveTextContent("USDT");
    expect(screen.getByRole("button", { name: "Enter an amount" })).toBeDisabled();

    await user.type(pay, "25");
    const approve = await screen.findByRole(
      "button",
      { name: "Approve USDC" },
      { timeout: 20_000 },
    );
    // Details panel shows the route and an LP fee.
    expect(screen.getByText("Route")).toBeInTheDocument();
    expect(screen.getByText(/LP fee/)).toBeInTheDocument();

    await user.click(approve);
    const review = await screen.findByRole("button", { name: "Review swap" }, { timeout: 20_000 });
    const before = await usdtBalance();
    await user.click(review);
    const dialog = await screen.findByRole("dialog", { name: "Review swap" });
    await user.click(within(dialog).getByRole("button", { name: "Confirm swap" }));
    await screen.findByRole("dialog", { name: "Swap confirmed" }, { timeout: 20_000 });

    const gained = (await usdtBalance()) - before;
    expect(gained).toBeGreaterThan(24_000_000n); // ≈ 24.9x USDT (6 decimals)
    expect(gained).toBeLessThan(25_000_000n);
    // Recorded in the activity list with a confirmed status.
    const activity = screen.getByRole("region", { name: "Recent activity" });
    await waitFor(() =>
      expect(within(activity).getByText(/^Swap 25 USDC for/)).toBeInTheDocument(),
    );
    expect(within(activity).getAllByText(/Confirmed ·/).length).toBeGreaterThanOrEqual(1);
  });

  it("blocks a trade the shallow WETH pool can't absorb, with calm copy", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: /USDT/ }));
    const picker = await screen.findByRole("dialog", { name: "Select a token" });
    await user.click(within(picker).getByRole("button", { name: /^WETH/ }));
    await user.type(screen.getByLabelText("You pay"), "500");
    expect(
      await screen.findByRole("button", { name: "Price impact too high" }, { timeout: 20_000 }),
    ).toBeDisabled();
    expect(screen.getByText(/above the 15% limit/)).toBeInTheDocument();
    expect(
      screen.getByText(/deliberately small \(they're funded from faucets\)/),
    ).toBeInTheDocument();
  });
});
