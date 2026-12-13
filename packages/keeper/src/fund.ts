/**
 * Funds the keeper's own account from the deployer: TestToken owner-mint up to each token's
 * inventory target, plus a native top-up to its target. The keeper is a separate account, so a
 * drained keeper can never block a redeploy.
 *
 *   pnpm keeper fund [--chain sepolia|local] [--yes]
 *
 * Dry run unless --yes: prints what it would mint/send and sends nothing. The deployer key is
 * PRIVATE_KEY (locally the Hardhat dev account #0, which owns the local TestTokens).
 */
import {
  formatUnits,
  parseUnits,
  type Account,
  type Address,
  type PublicClient,
  type WalletClient,
} from "viem";
import { mnemonicToAccount, privateKeyToAccount } from "viem/accounts";
import type { Deployment } from "@aether/contracts/config/deployment";
import { KEEPER_ADDRESSES } from "@aether/contracts/config/market";
import { DEFAULT_DEPLOYMENTS_DIR, parseArgs, readDeployment } from "./deployment";
import { INVENTORY, type InventoryRule } from "./config";
import {
  clients,
  erc20Abi,
  HARDHAT_MNEMONIC,
  requireKey,
  resolveNetwork,
  shortError,
  type KeeperNetwork,
  type NetworkKey,
} from "./chain";
import { loadRootEnv } from "./cli";
import { consoleLogger, type Logger } from "./log";

export interface FundingItem {
  readonly symbol: string;
  readonly kind: "mint" | "native";
  readonly token?: Address;
  readonly decimals: number;
  readonly have: bigint;
  readonly target: bigint;
  readonly amount: bigint;
}

/** What it takes to bring every balance up to its target (0 where it's already there). */
export async function planFunding(
  client: PublicClient,
  d: Deployment,
  keeper: Address,
  inventory: Readonly<Record<string, InventoryRule>> = INVENTORY,
): Promise<FundingItem[]> {
  const items: FundingItem[] = [];
  const nativeRule = inventory.native;
  if (nativeRule) {
    const have = await client.getBalance({ address: keeper });
    const target = parseUnits(nativeRule.target, 18);
    items.push({
      symbol: "native",
      kind: "native",
      decimals: 18,
      have,
      target,
      amount: have < target ? target - have : 0n,
    });
  }
  for (const t of d.tokens) {
    if (t.role === "wrappedNative") continue;
    const rule = inventory[t.symbol];
    if (!rule) continue;
    const have = await client.readContract({
      address: t.address,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [keeper],
    });
    const target = parseUnits(rule.target, t.decimals);
    items.push({
      symbol: t.symbol,
      kind: "mint",
      token: t.address,
      decimals: t.decimals,
      have,
      target,
      amount: have < target ? target - have : 0n,
    });
  }
  return items;
}

export async function fundKeeper(
  ctx: {
    net: KeeperNetwork;
    deployment: Deployment;
    publicClient: PublicClient;
    walletClient?: WalletClient;
    deployer: Account;
    keeper: Address;
    log: Logger;
    inventory?: Readonly<Record<string, InventoryRule>>;
  },
  opts: { send: boolean },
): Promise<{ items: FundingItem[]; sent: number; failed: number }> {
  const { publicClient: client, log } = ctx;
  if (ctx.keeper.toLowerCase() === ctx.deployer.address.toLowerCase()) {
    throw new Error("The keeper must be its own account, not the deployer.");
  }
  const items = await planFunding(client, ctx.deployment, ctx.keeper, ctx.inventory);
  for (const i of items) {
    log.line(
      `  ${i.symbol.padEnd(7)} have ${formatUnits(i.have, i.decimals)}  target ${formatUnits(i.target, i.decimals)}  ` +
        (i.amount > 0n ? `→ ${i.kind} ${formatUnits(i.amount, i.decimals)}` : "ok"),
    );
  }
  if (!opts.send) {
    log.event("fund-dry-run", {
      keeper: ctx.keeper,
      todo: items.filter((i) => i.amount > 0n).length,
    });
    return { items, sent: 0, failed: 0 };
  }
  const wallet = ctx.walletClient;
  if (!wallet) throw new Error("sending needs the deployer's wallet client");
  let sent = 0;
  let failed = 0;
  for (const i of items) {
    if (i.amount === 0n) continue;
    try {
      let hash: `0x${string}`;
      if (i.kind === "native") {
        hash = await wallet.sendTransaction({
          account: ctx.deployer,
          chain: wallet.chain,
          to: ctx.keeper,
          value: i.amount,
        });
      } else {
        const { request } = await client.simulateContract({
          account: ctx.deployer,
          address: i.token as Address,
          abi: erc20Abi,
          functionName: "mint",
          args: [ctx.keeper, i.amount],
        });
        hash = await wallet.writeContract({ ...request, chain: wallet.chain });
      }
      const r = await client.waitForTransactionReceipt({ hash });
      if (r.status !== "success") throw new Error(`tx ${hash} reverted`);
      sent++;
      log.event("funded", { symbol: i.symbol, kind: i.kind, amount: i.amount, hash });
    } catch (e) {
      failed++;
      log.event("fund-failed", { symbol: i.symbol, kind: i.kind, error: shortError(e) });
    }
  }
  return { items, sent, failed };
}

async function main() {
  const args = parseArgs();
  loadRootEnv();
  const log = consoleLogger();
  const net = resolveNetwork((args.get("chain") ?? "sepolia") as NetworkKey, process.env);
  const deployment = readDeployment(
    args.get("deployments") ?? DEFAULT_DEPLOYMENTS_DIR,
    net.chainId,
  );
  const keeper = KEEPER_ADDRESSES[net.chainId];
  if (!keeper) throw new Error(`No keeper address configured for chain ${net.chainId}`);
  const deployer =
    net.key === "local"
      ? mnemonicToAccount(HARDHAT_MNEMONIC, { addressIndex: 0 })
      : privateKeyToAccount(requireKey(process.env.PRIVATE_KEY, "PRIVATE_KEY"));
  if (deployer.address.toLowerCase() !== deployment.deployer.toLowerCase()) {
    throw new Error(
      `PRIVATE_KEY is ${deployer.address}, but ${net.name}'s tokens are owned by the deployer ` +
        `${deployment.deployer}: only it can mint.`,
    );
  }
  const send = args.has("yes");
  const { publicClient, walletClient } = clients(net, send ? deployer : undefined);
  log.line(
    `Fund keeper ${keeper} on ${net.name} from ${deployer.address}${send ? "" : " (dry run)"}`,
  );
  const r = await fundKeeper(
    {
      net,
      deployment,
      publicClient,
      deployer,
      keeper,
      log,
      ...(walletClient ? { walletClient } : {}),
    },
    { send },
  );
  if (!send) log.line("Dry run: nothing sent. Re-run with --yes to fund.");
  if (r.failed > 0) process.exitCode = 1;
}

if (require.main === module) {
  main().catch((e: unknown) => {
    console.error(JSON.stringify({ event: "fatal", error: shortError(e) }));
    process.exitCode = 1;
  });
}
