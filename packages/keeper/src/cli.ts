/**
 * Aether price keeper.
 *
 *   pnpm keeper cycle [--chain sepolia|local] [--dry-run | --live] [--once | --loop [--interval 900]]
 *
 * Dry run is the default: it reads and plans and sends nothing. --live sends (and needs
 * KEEPER_PRIVATE_KEY; locally the Hardhat dev account #19). --once (default) runs one cycle and
 * exits; --loop runs a cycle every --interval seconds. KEEPER_DISABLED=1 is the kill switch: a
 * run that starts with it set exits before reading anything (every cron run is a new process).
 * A process already running --loop can't see a changed env var: stop it.
 *
 * --feeds ETH=0x…,BTC=0x… overrides feed addresses (local testing with a mock aggregator).
 */
import fs from "node:fs";
import path from "node:path";
import type { Account, Address } from "viem";
import type { FeedAsset } from "@aether/contracts/config/chains";
import { KEEPER_ADDRESSES } from "@aether/contracts/config/market";
import { DEFAULT_DEPLOYMENTS_DIR, parseArgs, readDeployment } from "./deployment";
import { clients, keeperAccount, resolveNetwork, shortError, type NetworkKey } from "./chain";
import { consoleLogger } from "./log";
import { killSwitchOn, runCycle } from "./keeper";

export function loadRootEnv() {
  const file = path.resolve(__dirname, "../../../.env");
  // Node ≥ 20.12. In GitHub Actions there is no .env: secrets arrive as env vars.
  if (fs.existsSync(file)) process.loadEnvFile(file);
}

export function parseFeeds(v: string | undefined): Partial<Record<FeedAsset, Address>> {
  const out: Partial<Record<FeedAsset, Address>> = {};
  for (const part of (v ?? "").split(",").filter(Boolean)) {
    const [asset, addr] = part.split("=");
    if (!asset || !addr || !/^0x[0-9a-fA-F]{40}$/.test(addr)) {
      throw new Error(`--feeds: expected ASSET=0xADDRESS, got "${part}"`);
    }
    out[asset as FeedAsset] = addr as Address;
  }
  return out;
}

async function main() {
  const args = parseArgs();
  loadRootEnv();
  const log = consoleLogger();
  if (killSwitchOn(process.env)) {
    log.event("disabled", {
      reason: "KEEPER_DISABLED is set: kill switch on, nothing read or sent",
    });
    return;
  }
  if (args.has("live") && args.has("dry-run")) throw new Error("--live and --dry-run conflict");
  const live = args.has("live");
  const net = resolveNetwork(
    (args.get("chain") ?? "sepolia") as NetworkKey,
    process.env,
    parseFeeds(args.get("feeds")),
  );
  const deployment = readDeployment(
    args.get("deployments") ?? DEFAULT_DEPLOYMENTS_DIR,
    net.chainId,
  );

  // Live needs the key. A dry run only needs the keeper's address (balances), so it can run
  // without any secret, e.g. in a fork's CI.
  let account: Account;
  if (live || net.key === "local" || process.env.KEEPER_PRIVATE_KEY) {
    account = keeperAccount(net, process.env);
  } else {
    const address = KEEPER_ADDRESSES[net.chainId];
    if (!address) throw new Error(`No keeper address configured for chain ${net.chainId}`);
    account = { address, type: "json-rpc" };
  }
  const { publicClient, walletClient } = clients(net, live ? account : undefined);
  const ctx = {
    net,
    deployment,
    publicClient,
    account,
    log,
    ...(walletClient ? { walletClient } : {}),
  };

  if (!args.has("loop")) {
    const r = await runCycle(ctx, { live });
    if (r.failed.length > 0) process.exitCode = 1;
    return;
  }
  const intervalSec = args.int("interval", 900);
  log.event("loop", { intervalSec, mode: live ? "live" : "dry-run" });
  for (;;) {
    if (killSwitchOn(process.env)) {
      log.event("disabled", { reason: "KEEPER_DISABLED set: loop stopped" });
      return;
    }
    try {
      await runCycle(ctx, { live });
    } catch (e) {
      log.event("cycle-error", { error: shortError(e) });
    }
    await new Promise((r) => setTimeout(r, intervalSec * 1000));
  }
}

if (require.main === module) {
  main().catch((e: unknown) => {
    console.error(JSON.stringify({ event: "fatal", error: shortError(e) }));
    process.exitCode = 1;
  });
}
