// @ts-check
/**
 * Renders every page at 1440px and 390px against the LOCAL stack and saves PNGs to
 * docs/screenshots/ (repo root). Needs `pnpm dev:local` running (node :8545 + Vite :5173).
 *
 *   node apps/web/scripts/screenshots.mjs [--reduced-motion] [--out <dir>] [--only swap,farms]
 *
 * A test wallet is injected (EIP-6963 + window.ethereum) that forwards every request to the
 * local hardhat node, which signs with its unlocked dev account #0 (the deployer: it holds LP,
 * tokens and AETH). So the connected states are real reads, not mocks. Local chain only.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const OUT = path.resolve(opt("out") ?? path.join(ROOT, "docs", "screenshots"));
const BASE = opt("base") ?? "http://localhost:5173";
const RPC = "http://127.0.0.1:8545";
const ACCOUNT = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"; // hardhat dev #0 (public key)
const only = opt("only")?.split(",");

const PAGES = [
  ["swap", "/swap"],
  ["liquidity", "/liquidity"],
  ["add-liquidity", "/liquidity/add?a=USDC&b=USDT"],
  ["pools", "/pools"],
  ["farms", "/farms"],
  ["portfolio", "/portfolio"],
  ["faucet", "/faucet"],
  ["analytics", "/analytics"],
  ["wrap", "/wrap"],
  ["limit", "/limit"],
];
const VIEWPORTS = [
  ["desktop", { width: 1440, height: 900 }],
  ["mobile", { width: 390, height: 844 }],
];

/** Runs in the page before any app code: a minimal EIP-1193 wallet over the node's RPC. */
function injectWallet({ rpc, account }) {
  let id = 0;
  const listeners = {};
  const send = async (method, params) => {
    const r = await fetch(rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params: params ?? [] }),
    });
    const body = await r.json();
    if (body.error) {
      const e = new Error(body.error.message);
      Object.assign(e, { code: body.error.code, data: body.error.data });
      throw e;
    }
    return body.result;
  };
  const provider = {
    isMetaMask: false,
    request: async ({ method, params }) => {
      switch (method) {
        case "eth_requestAccounts":
        case "eth_accounts":
          return [account];
        case "eth_chainId":
          return "0x7a69";
        case "wallet_switchEthereumChain":
        case "wallet_addEthereumChain":
        case "wallet_watchAsset":
          return null;
        case "wallet_requestPermissions":
        case "wallet_getPermissions":
          return [{ parentCapability: "eth_accounts" }];
        default:
          return send(method, params);
      }
    },
    on: (ev, fn) => ((listeners[ev] ??= []).push(fn), provider),
    removeListener: (ev, fn) => {
      listeners[ev] = (listeners[ev] ?? []).filter((f) => f !== fn);
      return provider;
    },
  };
  // @ts-expect-error test wallet
  window.ethereum = provider;
  const info = {
    uuid: "00000000-0000-4000-8000-000000000001",
    name: "Aether Test Wallet",
    icon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'/%3E",
    rdns: "dev.aether.test",
  };
  const announce = () =>
    window.dispatchEvent(
      new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) }),
    );
  window.addEventListener("eip6963:requestProvider", announce);
  announce();
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const reduced = flag("reduced-motion");
  const browser = await chromium.launch();
  const problems = [];
  for (const [vpName, viewport] of VIEWPORTS) {
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: 1,
      reducedMotion: reduced ? "reduce" : "no-preference",
    });
    await context.addInitScript(injectWallet, { rpc: RPC, account: ACCOUNT });
    const page = await context.newPage();
    page.on("console", (m) => {
      if (m.type() === "error") problems.push(`[${vpName}] console: ${m.text().slice(0, 200)}`);
    });
    page.on("pageerror", (e) => problems.push(`[${vpName}] pageerror: ${e.message}`));

    // Connect once per context; wagmi persists the connection in localStorage.
    await page.goto(`${BASE}/swap`);
    const connect = page.getByRole("button", { name: /connect wallet/i }).first();
    if (await connect.isVisible().catch(() => false)) {
      await connect.click();
      await page.getByRole("button", { name: /Aether Test Wallet/ }).click();
      await page.waitForTimeout(800);
    }

    for (const [name, route] of PAGES) {
      if (only && !only.includes(name)) continue;
      await page.goto(`${BASE}${route}`);
      await page.waitForLoadState("networkidle").catch(() => undefined);
      await page.waitForTimeout(2500); // reads, scans, count-ups settle
      // Horizontal overflow = something is wider than the viewport.
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      if (overflow > 1) problems.push(`[${vpName}] ${name}: page overflows by ${overflow}px`);
      const file = path.join(OUT, `${name}-${vpName}${reduced ? "-reduced" : ""}.png`);
      await page.screenshot({ path: file, fullPage: true });
      console.log(`saved ${path.relative(ROOT, file)}`);
    }
    await context.close();
  }
  await browser.close();
  if (problems.length) {
    console.log("\nProblems seen:");
    for (const p of [...new Set(problems)]) console.log(`  - ${p}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
