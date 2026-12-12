import type { HardhatRuntimeEnvironment } from "hardhat/types";
import { formatEther, MaxUint256 } from "ethers";
import type { DeployedToken, SeedTradeRun } from "../../config/deployment";
import { prng } from "./prng";
import { deploymentPath, readDeployment, readState, writeJson } from "./deploymentFile";

export interface SeedTradesOptions {
  deploymentsDir: string;
  count: number;
  /** Wall-clock delay between swaps. This is the only way to stretch history on a public chain. */
  delayMs: number;
  seed?: number;
  log?: (line: string) => void;
}

/**
 * Real swaps through the router, so the charts have some history.
 *
 * Limitation: timestamps are whatever the chain assigns as the swaps happen. We can't (and don't)
 * backdate anything on a public testnet, so the OHLC history spans exactly as long as this
 * script runs: --count 120 --delay 60000 gives ~2 hours of one-minute-spaced trades. The run is
 * recorded in the deployment file after every swap (as seedTrades[]).
 */
export async function seedTrades(
  hre: HardhatRuntimeEnvironment,
  opts: SeedTradesOptions,
): Promise<SeedTradeRun> {
  const { ethers } = hre;
  const log = opts.log ?? ((l: string) => console.log(l));
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  const d = readDeployment(opts.deploymentsDir, chainId);
  // Write back the full *state* (startedAt, steps, …), not `d`: deploymentSchema strips the
  // deploy's bookkeeping fields, and a file saved from it no longer passes the deploy's loader.
  const state = readState(opts.deploymentsDir, chainId);
  if (!state) throw new Error(`No deployment state for chain ${chainId}.`);
  const file = deploymentPath(opts.deploymentsDir, chainId);
  const [signer] = await ethers.getSigners();
  if (!signer) throw new Error("No signer configured (PRIVATE_KEY).");
  const me = await signer.getAddress();
  const router = await ethers.getContractAt("AetherRouter02", d.contracts.router, signer);
  const routerAddr = d.contracts.router;
  const tokenAt = (a: string) => d.tokens.find((t) => t.address.toLowerCase() === a.toLowerCase());
  const rnd = prng(opts.seed ?? Date.now() >>> 0);

  const run: SeedTradeRun = {
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    requested: opts.count,
    executed: 0,
    skipped: 0,
    fromBlock: await ethers.provider.getBlockNumber(),
    toBlock: await ethers.provider.getBlockNumber(),
    perPair: {},
  };
  d.seedTrades.push(run);
  state.seedTrades.push(run);
  const save = () => {
    run.finishedAt = new Date().toISOString();
    writeJson(file, state);
  };

  log(`Seeding ${opts.count} trades on ${d.name}, ${opts.delayMs} ms apart, from ${me}`);
  for (let i = 0; i < opts.count; i++) {
    const p = d.pairs[rnd.int(d.pairs.length)];
    if (!p) break;
    const pair = await ethers.getContractAt("AetherPair", p.address);
    const [r0, r1] = await pair.getReserves();
    const zeroForOne = rnd.bool();
    const [tin, tout] = zeroForOne ? [p.token0, p.token1] : [p.token1, p.token0];
    const reserveIn = zeroForOne ? r0 : r1;
    // 0.2% to 2% of the input reserve: visible on a chart, without draining the pool.
    const amountIn = (reserveIn * BigInt(20 + rnd.int(181))) / 10_000n;
    const tokIn = tokenAt(tin);
    const tokOut = tokenAt(tout);
    if (!tokIn || !tokOut || amountIn === 0n) {
      run.skipped++;
      continue;
    }
    const path = [tin, tout];
    const expected = (await router.getAmountsOut(amountIn, path))[1] ?? 0n;
    const minOut = (expected * 98n) / 100n;
    const deadline = BigInt((await ethers.provider.getBlock("latest"))?.timestamp ?? 0) + 600n;

    try {
      if (tokIn.role === "wrappedNative") {
        const bal = await ethers.provider.getBalance(me);
        if (bal < amountIn * 2n) {
          log(
            `  #${i} skip ${p.label}: only ${formatEther(bal)} native, need ${formatEther(amountIn)}+gas`,
          );
          run.skipped++;
          continue;
        }
        await (
          await router.swapExactETHForTokens(minOut, path, me, deadline, { value: amountIn })
        ).wait();
      } else {
        await ensureBalance(hre, tokIn, me, amountIn, routerAddr);
        const tx =
          tokOut.role === "wrappedNative"
            ? await router.swapExactTokensForETH(amountIn, minOut, path, me, deadline)
            : await router.swapExactTokensForTokens(amountIn, minOut, path, me, deadline);
        await tx.wait();
      }
    } catch (err) {
      log(
        `  #${i} skip ${p.label}: ${err instanceof Error ? err.message.split("\n")[0] : String(err)}`,
      );
      run.skipped++;
      save();
      continue;
    }
    run.executed++;
    run.perPair[p.label] = (run.perPair[p.label] ?? 0) + 1;
    run.toBlock = await ethers.provider.getBlockNumber();
    save();
    log(`  #${i} ${p.label.padEnd(10)} ${tokIn.symbol} → ${tokOut.symbol}  in ${amountIn}`);
    if (opts.delayMs > 0 && i < opts.count - 1)
      await new Promise((r) => setTimeout(r, opts.delayMs));
  }
  save();
  log(
    `Done: ${run.executed} executed, ${run.skipped} skipped (blocks ${run.fromBlock}–${run.toBlock}).`,
  );
  return run;
}

/** Tops up a test token by owner-minting (the deployer owns them) and approves the router. */
async function ensureBalance(
  hre: HardhatRuntimeEnvironment,
  t: DeployedToken,
  me: string,
  amount: bigint,
  router: string,
) {
  const [signer] = await hre.ethers.getSigners();
  const token = await hre.ethers.getContractAt("TestToken", t.address, signer);
  const bal = await token.balanceOf(me);
  if (bal < amount) await (await token.mint(me, amount - bal)).wait();
  if ((await token.allowance(me, router)) < amount) {
    await (await token.approve(router, MaxUint256)).wait();
  }
}
