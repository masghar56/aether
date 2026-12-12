/**
 * Faucet against the REAL TestTokens on the local node (test-integration/globalSetup.ts), with
 * the functions the page uses. Account #8. The 12-hour time jump runs inside evm_snapshot /
 * evm_revert, so the chain clock is back to normal for the other integration files (their
 * router deadlines are wall-clock based).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inject } from "vitest";
import { defineChain, parseUnits, type Address } from "viem";
import { createConfig, http, type Config } from "wagmi";
import { connect } from "wagmi/actions";
import { mock } from "wagmi/connectors";
import { deploymentSchema, type Deployment } from "@aether/contracts/config/deployment";
import "@/test/integration/providedContext";
import { waitForTx } from "@/lib/swap/execute";
import { describeSwapError } from "@/lib/swap/errors";
import { chainNow, faucetTokens, readFaucetState, sendFaucetClaim } from "./actions";
import { FAUCET_COOLDOWN_SEC, getClaimButtonState } from "./faucet";

const CHAIN_ID = 31337;
const USER = "0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f" as Address; // dev account #8
let d: Deployment;
let config: Config;
let snapshotId: string | undefined;

async function rpc(method: string, params: unknown[] = []): Promise<unknown> {
  const r = await fetch(inject("rpcUrl"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await r.json()) as { result?: unknown; error?: { message: string } };
  if (body.error) throw new Error(body.error.message);
  return body.result;
}

const read = () => readFaucetState(config, { chainId: CHAIN_ID, deployment: d, account: USER });
const tokenState = async (sym: string) => {
  const s = await read();
  const t = s.tokens.find((x) => x.symbol === sym);
  if (!t) throw new Error(sym);
  return { s, t };
};
const buttonFor = async (sym: string) => {
  const { s, t } = await tokenState(sym);
  return getClaimButtonState({
    connected: true,
    chain: { kind: "ok" },
    readyAt: t.readyAt,
    chainNowSec: chainNow(s, Date.now()),
    totalSupply: t.totalSupply,
    maxSupply: t.maxSupply,
    faucetAmount: t.faucetAmount,
    busy: "idle",
  });
};
const claim = async (sym: string) => {
  const token = d.tokens.find((t) => t.symbol === sym);
  if (!token) throw new Error(sym);
  const hash = await sendFaucetClaim(config, {
    chainId: CHAIN_ID,
    token: token.address,
    account: USER,
  });
  const r = await waitForTx(config, { chainId: CHAIN_ID, hash });
  expect(r.status).toBe("success");
};

beforeAll(async () => {
  d = deploymentSchema.parse(JSON.parse(inject("deploymentJson")));
  const chain = defineChain({
    id: CHAIN_ID,
    name: "Hardhat",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [inject("rpcUrl")] } },
  });
  config = createConfig({
    chains: [chain],
    connectors: [mock({ accounts: [USER] })],
    transports: { [CHAIN_ID]: http(inject("rpcUrl"), { batch: true }) },
    storage: null,
  });
  const c = config.connectors[0];
  if (!c) throw new Error("no connector");
  await connect(config, { connector: c });
});

afterAll(async () => {
  if (snapshotId) await rpc("evm_revert", [snapshotId]);
});

describe("faucet on the local node (account #8)", () => {
  it("lists every TestToken (not WETH) and reads them in one go", async () => {
    const s = await read();
    expect(s.tokens.map((t) => t.symbol)).toEqual(faucetTokens(d).map((t) => t.symbol));
    expect(s.tokens.some((t) => t.symbol === "WETH")).toBe(false);
    for (const t of s.tokens) {
      expect(t.readyAt).toBe(0n);
      expect(t.faucetAmount).toBe(parseUnits("1000", t.decimals));
    }
  });

  it("mints exactly 1000 whole tokens for a 6-decimal and an 18-decimal token", async () => {
    for (const sym of ["USDC", "DAI"]) {
      const before = (await tokenState(sym)).t;
      expect((await buttonFor(sym)).action).toBe("claim");
      await claim(sym);
      const after = (await tokenState(sym)).t;
      expect(after.balance - before.balance).toBe(parseUnits("1000", before.decimals));
      expect(after.readyAt).toBeGreaterThan(0n);
    }
    expect((await tokenState("USDC")).t.decimals).toBe(6);
    expect((await tokenState("DAI")).t.decimals).toBe(18);
  });

  it("a second claim inside the window is blocked by the UI, and decoded if sent anyway", async () => {
    const btn = await buttonFor("USDC");
    expect(btn.disabled).toBe(true);
    expect(btn.label).toMatch(/^Ready in (11|12):\d\d:\d\d$/);

    const token = d.tokens.find((t) => t.symbol === "USDC");
    if (!token) throw new Error("USDC");
    const err = await sendFaucetClaim(config, {
      chainId: CHAIN_ID,
      token: token.address,
      account: USER,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(describeSwapError(err)).toMatch(
      /^You already claimed this token from the faucet in the last 12 hours\. It's ready again at /,
    );
  });

  it("the cooldown clears once 12 hours pass on the chain", async () => {
    snapshotId = (await rpc("evm_snapshot")) as string;
    await rpc("evm_increaseTime", [FAUCET_COOLDOWN_SEC]);
    await rpc("evm_mine");
    const { t } = await tokenState("USDC");
    expect(t.readyAt).toBe(0n);
    expect((await buttonFor("USDC")).action).toBe("claim");
    const before = t.balance;
    await claim("USDC");
    expect((await tokenState("USDC")).t.balance - before).toBe(parseUnits("1000", 6));
  });
});
