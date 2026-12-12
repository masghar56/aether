// @vitest-environment jsdom
/**
 * The real Add Liquidity and Pools pages in jsdom against the local deployment. Wallet caveat
 * as in the other integration files (mock connector, the node signs).
 */
import { beforeAll, describe, expect, inject, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router";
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

const { default: AddLiquidityPage } = await import("@/pages/AddLiquidityPage");
const { default: PoolsPage } = await import("@/pages/PoolsPage");
const { createQueryClient } = await import("@/lib/queryClient");
const { aetherPairAbi, testTokenAbi } = await import("@/generated/abis");

// Hardhat dev account #5.
const USER = "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc" as Address;
const CHAIN_ID = 31337;
let config: Config;
let d: Deployment;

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
  for (const sym of ["USDC", "USDT"]) {
    const t = d.tokens.find((x) => x.symbol === sym);
    if (!t) throw new Error(sym);
    const hash = await writeContract(config, {
      chainId: CHAIN_ID,
      address: t.address,
      abi: testTokenAbi,
      functionName: "faucet",
      account: USER,
    });
    await waitForTransactionReceipt(config, { hash });
  }
});

function renderAt(path: string) {
  return render(
    <WagmiProvider config={config} reconnectOnMount={false}>
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/liquidity/add" element={<AddLiquidityPage />} />
            <Route path="/pools" element={<PoolsPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </WagmiProvider>,
  );
}

describe("Add liquidity page", () => {
  it("reads the pair from the URL, derives the follower, sequences both approvals, adds", async () => {
    const user = userEvent.setup();
    renderAt("/liquidity/add?a=USDC&b=USDT");
    const [first] = await screen.findAllByLabelText("Deposit");
    if (!first) throw new Error("no input");
    await user.type(first, "40");
    // The USDT side is derived and marked as the follower.
    expect(await screen.findByText("Matched to pool ratio")).toBeInTheDocument();
    const approveA = await screen.findByRole(
      "button",
      { name: "Approve USDC (1 of 2)" },
      { timeout: 20_000 },
    );
    expect(screen.getByText("Current pool ratio")).toBeInTheDocument();
    await user.click(approveA);
    const approveB = await screen.findByRole(
      "button",
      { name: "Approve USDT" },
      { timeout: 20_000 },
    );
    await user.click(approveB);
    const add = await screen.findByRole("button", { name: "Add liquidity" }, { timeout: 20_000 });
    await user.click(add);
    expect(await screen.findByText("Confirmed", {}, { timeout: 20_000 })).toBeInTheDocument();

    const pair = d.pairs.find((p) => p.label === "USDC/USDT");
    if (!pair) throw new Error("pair");
    const lp = await readContract(config, {
      chainId: CHAIN_ID,
      address: pair.address,
      abi: aetherPairAbi,
      functionName: "balanceOf",
      args: [USER],
    });
    expect(lp).toBeGreaterThan(0n);
  });
});

describe("Pools page", () => {
  it("lists every deployment pool with TVL from real reserves and an honest history label", async () => {
    renderAt("/pools");
    const table = await screen.findByRole("table", {}, { timeout: 20_000 });
    const rows = within(table).getAllByRole("row");
    expect(rows.length).toBe(d.pairs.length + 1); // + header
    // USDC/USDT holds ≈ $1M per side → $2M TVL.
    const usdcUsdt = within(table)
      .getByRole("button", { name: /USDC\/USDT/ })
      .closest("tr");
    if (!usdcUsdt) throw new Error("row");
    expect(usdcUsdt).toHaveTextContent(/\$2(\.0\d)?M/);
    // A fresh deployment has minutes of history and says so instead of extrapolating.
    expect(await screen.findByText(/of data/, {}, { timeout: 20_000 })).toBeInTheDocument();
    expect(screen.getByText(/Nothing is extrapolated/)).toBeInTheDocument();
  });

  it("on a phone (< 640px) renders one card per pool, no table", async () => {
    const real = window.matchMedia;
    window.matchMedia = ((q: string) => ({
      ...real(q),
      matches: q.includes("max-width: 639.98px"),
    })) as typeof window.matchMedia;
    try {
      renderAt("/pools");
      const list = await screen.findByRole("list", { name: "Pools" }, { timeout: 20_000 });
      expect(screen.queryByRole("table")).toBeNull();
      const cards = within(list).getAllByRole("listitem");
      expect(cards.length).toBe(d.pairs.length);
      const card = within(list).getByRole("listitem", { name: "USDC/USDT pool" });
      expect(card).toHaveTextContent(/TVL\s*\$2(\.0\d)?M/);
      expect(card).toHaveTextContent(/Farm APR/);
      // Sorting still works without column headers.
      await userEvent.selectOptions(screen.getByLabelText("Sort by"), "label:1");
      const labels = within(list)
        .getAllByRole("listitem")
        .map((li) => li.getAttribute("aria-label"));
      expect(labels).toEqual([...labels].sort());
    } finally {
      window.matchMedia = real;
    }
  });
});
