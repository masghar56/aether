import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect } from "chai";
import { parseEther } from "ethers";
import hre, { ethers } from "hardhat";
import { setBalance } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { assertDeploymentInvariants, deployAether } from "../scripts/lib/deployAether";
import {
  deploymentPath,
  loadStateForDeploy,
  readDeployment,
  readState,
  writeJson,
} from "../scripts/lib/deploymentFile";
import { seedTrades } from "../scripts/lib/seedTrades";
import { exportAbis } from "../scripts/lib/exportAbis";
import {
  CHAIN_DEPLOY,
  farmBudget,
  getChainDeployConfig,
  IMPACT_WARN_PCT,
  pairLabel,
  priceMovePct,
  LOCAL_CHAIN_ID,
  PAIRS,
  rewardPerBlock,
  seedAmounts,
} from "../config/deploy";
import { CHAINS, MULTICALL3_ADDRESS } from "../config/chains";
import { deploymentSchema } from "../config/deployment";
import { at, defined, expectRejection, getSigners } from "./helpers";

const quiet = () => undefined;
const tmpDir = (tag: string) => fs.mkdtempSync(path.join(os.tmpdir(), `aether-${tag}-`));
const blockNumber = () => ethers.provider.getBlockNumber();

describe("Deploy pipeline", function () {
  this.timeout(120_000);

  describe("config/deploy.ts", () => {
    it("has a config for every supported chain plus local", () => {
      for (const c of Object.values(CHAINS))
        expect(CHAIN_DEPLOY[c.id], c.name).to.not.equal(undefined);
      expect(CHAIN_DEPLOY[LOCAL_CHAIN_ID]).to.not.equal(undefined);
      expect(() => getChainDeployConfig(1)).to.throw(/No deploy config for chain 1/);
    });

    it("derives rewardPerBlock = aethPerDay × blockTime / 1 day, with Arbitrum on L1 cadence", () => {
      const sep = getChainDeployConfig(CHAINS.sepolia.id);
      const arb = getChainDeployConfig(CHAINS.arbitrumSepolia.id);
      const base = getChainDeployConfig(CHAINS.baseSepolia.id);
      // 20 000e18 × 12 000 / 86 400 000 = 2.777…e18
      expect(rewardPerBlock(sep)).to.equal(2_777_777_777_777_777_777n);
      expect(rewardPerBlock(arb)).to.equal(rewardPerBlock(sep));
      // 20 000e18 × 2 000 / 86 400 000 = 0.4629…e18
      expect(rewardPerBlock(base)).to.equal(462_962_962_962_962_962n);
      expect(farmBudget()).to.equal(600_000n * 10n ** 18n);
    });

    it("computes seed amounts from USD prices with exact integer math", () => {
      const cfg = getChainDeployConfig(CHAINS.sepolia.id);
      const dec = (s: string) =>
        ({ USDC: 6, USDT: 6, DAI: 18, WBTC: 8, LINK: 18, AETH: 18 })[s] ?? 18;
      const wbtcUsdc = defined(
        PAIRS.find((p) => p.base === "WBTC"),
        "WBTC pair",
      );
      // $1M per side: 1 000 000 / 95 000 WBTC = 10.52631578 WBTC (8 dec, floored)
      expect(seedAmounts(wbtcUsdc, dec, cfg)).to.deep.equal([
        1_052_631_578n,
        1_000_000n * 10n ** 6n,
      ]);
      const wethUsdc = at(PAIRS, 0);
      // 0.02 ETH × $3000 = $60 per side: shallow, but the same $3000 price
      expect(seedAmounts(wethUsdc, dec, cfg)).to.deep.equal([2n * 10n ** 16n, 60n * 10n ** 6n]);
    });

    it("keeps faucet-funded seeding small and token/token pools deep", () => {
      for (const cfg of Object.values(CHAIN_DEPLOY)) {
        const native = PAIRS.filter((p) => p.depthUsd === undefined).length;
        const seeding = parseEther(cfg.seedNativePerPair) * BigInt(native);
        expect(seeding, cfg.name).to.be.lessThan(parseEther(cfg.nativeBudget));
      }
      // ETH chains: 3 × 0.02 = 0.06 ETH of seeding, leaving 0.04 of the 0.1 budget for gas.
      const sep = getChainDeployConfig(CHAINS.sepolia.id);
      expect(sep.seedNativePerPair).to.equal("0.02");
      expect(sep.nativeBudget).to.equal("0.1");
      for (const p of PAIRS.filter((x) => x.depthUsd !== undefined)) {
        expect(Number(p.depthUsd), pairLabel(p, sep)).to.be.within(500_000, 1_000_000);
      }
      // A deep AETH quote route exists besides the shallow WETH/AETH pool.
      expect(PAIRS.map((p) => pairLabel(p, sep))).to.include("AETH/USDC");
    });

    it("flags pools where a $100 trade moves the price > 5%", () => {
      expect(priceMovePct(60, 100)).to.be.greaterThan(IMPACT_WARN_PCT); // 0.02 ETH pool
      expect(priceMovePct(1_000_000, 100)).to.be.lessThan(0.1); // deep stable pool: ~0.3% fee + 0.02%
    });
  });

  describe("full run on the in-process network", () => {
    const dir = tmpDir("deploy");

    it("a dry run (no --yes) prints an estimate and sends nothing", async () => {
      const before = await blockNumber();
      const res = await deployAether(hre, { deploymentsDir: dir, confirm: false, log: quiet });
      expect(res.executed).to.equal(false);
      expect(res.estimate.gas).to.be.greaterThan(20_000_000n); // 7 × createPair alone is ~13M
      expect(res.estimate.nativeValue).to.equal(3n * 2n * 10n ** 16n); // 3 native pairs × 0.02 ETH
      expect(res.estimate.total).to.equal(res.estimate.gasCost + res.estimate.nativeValue);
      expect(res.estimate.shallowPools).to.deep.equal(["WETH/USDC", "WETH/AETH", "LINK/WETH"]);
      expect(await blockNumber()).to.equal(before);
    });

    let firstWeth: string | undefined;
    let firstFactory: string | undefined;

    it("dies halfway (simulated), leaving a partial state file written step by step", async () => {
      await expectRejection(
        deployAether(hre, { deploymentsDir: dir, confirm: true, log: quiet, crashAfterSteps: 7 }),
        /simulated crash/,
      );
      const st = readState(dir, LOCAL_CHAIN_ID);
      expect(st?.status).to.equal("partial");
      expect(st?.contracts.weth).to.match(/^0x/);
      expect(st?.contracts.factory).to.match(/^0x/);
      expect(st?.logScanFromBlock).to.be.a("number");
      expect(st?.pending).to.equal(undefined);
      firstWeth = st?.contracts.weth;
      firstFactory = st?.contracts.factory;
    });

    it("a re-run resumes: completed steps are skipped, earlier contracts are kept", async () => {
      const res = await deployAether(hre, { deploymentsDir: dir, confirm: true, log: quiet });
      expect(res.executed).to.equal(true);
      expect(res.skipped).to.include.members(["deploy:weth", "deploy:factory", "deploy:router"]);
      expect(res.skipped).to.have.length(7);
      const d = defined(res.deployment, "deployment");
      expect(d.contracts.weth).to.equal(firstWeth);
      expect(d.contracts.factory).to.equal(firstFactory);
    });

    it("the local deploy places Multicall3 at its canonical address (like public chains)", async () => {
      expect(await ethers.provider.getCode(MULTICALL3_ADDRESS)).to.not.equal("0x");
    });

    it("the final file matches the schema and the end-of-deploy invariants hold", async () => {
      const d = readDeployment(dir, LOCAL_CHAIN_ID);
      expect(deploymentSchema.safeParse(d).success).to.equal(true);
      expect(d.tokens.map((t) => t.symbol)).to.deep.equal([
        "WETH",
        "USDC",
        "USDT",
        "DAI",
        "WBTC",
        "LINK",
        "AETH",
      ]);
      expect(d.pairs.map((p) => p.label)).to.deep.equal([
        "WETH/USDC",
        "WETH/AETH",
        "USDC/USDT",
        "USDC/DAI",
        "WBTC/USDC",
        "LINK/WETH",
        "AETH/USDC",
      ]);
      expect(d.pairs.map((p) => p.pid)).to.deep.equal([0, 1, 2, 3, 4, 5, 6]);
      expect(d.params.farmStartBlock).to.equal("0");
      expect(d.logScanFromBlock).to.be.greaterThan(0);
      // Throws on any violation.
      await assertDeploymentInvariants(hre, d, { fundedThisRun: true });

      // Seeded prices: WBTC/USDC reserves price WBTC at $95 000.
      const wbtcUsdc = defined(
        d.pairs.find((p) => p.label === "WBTC/USDC"),
        "WBTC/USDC",
      );
      const wbtc = defined(
        d.tokens.find((t) => t.symbol === "WBTC"),
        "WBTC",
      );
      const [r0, r1] = wbtcUsdc.seededReserves.map(BigInt) as [bigint, bigint];
      const [rWbtc, rUsdc] = wbtcUsdc.token0 === wbtc.address ? [r0, r1] : [r1, r0];
      // USDC (6 dec) per WBTC (8 dec): rUsdc/1e6 ÷ rWbtc/1e8
      expect((rUsdc * 100n) / rWbtc).to.be.closeTo(95_000n, 1n);
    });

    it("running again is a no-op: zero transactions", async () => {
      const before = await blockNumber();
      const res = await deployAether(hre, { deploymentsDir: dir, confirm: true, log: quiet });
      expect(res.ran).to.deep.equal([]);
      expect(await blockNumber()).to.equal(before);
    });

    it("refuses to resume with a different deployer key", async () => {
      const [, other] = await getSigners(2);
      await expectRejection(
        deployAether(hre, { deploymentsDir: dir, confirm: true, log: quiet, signer: other }),
        /was started by .* current deployer is/,
      );
    });

    it("seed-trades swaps for real and records the run in the deployment file", async () => {
      const before = readDeployment(dir, LOCAL_CHAIN_ID);
      const run = await seedTrades(hre, {
        deploymentsDir: dir,
        count: 8,
        delayMs: 0,
        seed: 7,
        log: quiet,
      });
      expect(run.executed + run.skipped).to.equal(8);
      expect(run.executed).to.be.greaterThan(5);
      const after = readDeployment(dir, LOCAL_CHAIN_ID);
      expect(after.seedTrades).to.have.length(before.seedTrades.length + 1);
      expect(after.seedTrades.at(-1)?.executed).to.equal(run.executed);
      expect(run.toBlock).to.be.greaterThan(run.fromBlock);
    });

    it("regression: seed-trades keeps the deploy's bookkeeping, so a re-deploy still loads", async () => {
      const st = readState(dir, LOCAL_CHAIN_ID);
      expect(st?.startedAt).to.be.a("string");
      expect(Object.keys(st?.steps ?? {})).to.not.have.length(0);
      const before = await blockNumber();
      const res = await deployAether(hre, { deploymentsDir: dir, confirm: true, log: quiet });
      expect(res.ran).to.deep.equal([]);
      expect(await blockNumber()).to.equal(before);
    });

    it("export-abis emits typed TS: abis, one file per chain, and a zod-validating index", async () => {
      const out = tmpDir("generated");
      const deployments = await exportAbis(hre, {
        deploymentsDir: dir,
        outDir: out,
        includeLocal: true,
        log: quiet,
      });
      expect(deployments.map((d) => d.chainId)).to.deep.equal([LOCAL_CHAIN_ID]);
      const files = fs.readdirSync(out).sort();
      expect(files).to.deep.equal(["abis.ts", "chain31337.ts", "index.ts"]);
      const chainFile = fs.readFileSync(path.join(out, "chain31337.ts"), "utf8");
      expect(chainFile).to.contain(readDeployment(dir, LOCAL_CHAIN_ID).contracts.factory);
      expect(chainFile).to.contain("satisfies DeploymentInput");
      expect(fs.readFileSync(path.join(out, "index.ts"), "utf8")).to.contain(
        "deploymentSchema.safeParse",
      );
      expect(fs.readFileSync(path.join(out, "abis.ts"), "utf8")).to.contain(
        "export const aetherRouterAbi",
      );

      // Without --local, the local chain is left out (and a stale chain file is removed).
      await exportAbis(hre, { deploymentsDir: dir, outDir: out, includeLocal: false, log: quiet });
      expect(fs.readdirSync(out).sort()).to.deep.equal(["abis.ts", "index.ts"]);
    });
  });

  describe("invalid deployment file", () => {
    const writeBad = (dir: string, body: string) =>
      fs.writeFileSync(deploymentPath(dir, LOCAL_CHAIN_ID), body);

    it("local chain: warns naming the file and the bad field, moves it aside, deploys fresh", async () => {
      const dir = tmpDir("malformed");
      const [deployer] = await getSigners(1);
      // A pre-fix file: startedAt missing (what seed-trades used to leave behind).
      writeBad(
        dir,
        JSON.stringify({
          status: "partial",
          chainId: LOCAL_CHAIN_ID,
          name: "Hardhat (local)",
          deployer: deployer.address,
        }),
      );
      const lines: string[] = [];
      const res = await deployAether(hre, {
        deploymentsDir: dir,
        confirm: true,
        log: (l) => lines.push(l),
      });
      const out = lines.join("\n");
      expect(out).to.contain(deploymentPath(dir, LOCAL_CHAIN_ID));
      expect(out).to.match(/startedAt: .*expected string/);
      expect(out).to.match(/starting a fresh deploy/);
      expect(out).to.match(/\(new\)/);
      expect(res.deployment?.status).to.equal("complete");
      const files = fs.readdirSync(dir);
      expect(files.some((f) => /^31337\.invalid-\d+\.json$/.test(f))).to.equal(true);
      expect(readState(dir, LOCAL_CHAIN_ID)?.startedAt).to.be.a("string");
    });

    it("local chain: a file whose contracts have no code (node restarted) starts fresh", async () => {
      const dir = tmpDir("reset");
      const [deployer] = await getSigners(1);
      const ghost = "0x00000000000000000000000000000000000a37e1";
      writeJson(deploymentPath(dir, LOCAL_CHAIN_ID), {
        status: "complete",
        chainId: LOCAL_CHAIN_ID,
        name: "Hardhat (local)",
        deployer: deployer.address,
        startedAt: "2026-01-01T00:00:00.000Z",
        contracts: { weth: ghost, factory: ghost },
        steps: { "deploy:weth": `0x${"11".repeat(32)}` },
      });
      const lines: string[] = [];
      const res = await deployAether(hre, {
        deploymentsDir: dir,
        confirm: true,
        log: (l) => lines.push(l),
      });
      expect(lines.join("\n")).to.match(/node restarted\): starting fresh/);
      expect(res.skipped).to.deep.equal([]);
      const st = readState(dir, LOCAL_CHAIN_ID);
      expect(st?.startedAt).to.not.equal("2026-01-01T00:00:00.000Z");
      expect(st?.contracts.weth).to.not.equal(ghost);
    });

    it("local chain: broken JSON takes the same warn-and-restart path", () => {
      const dir = tmpDir("badjson");
      writeBad(dir, "{ not json");
      const lines: string[] = [];
      const st = loadStateForDeploy(dir, LOCAL_CHAIN_ID, {
        isLocal: true,
        warn: (l) => lines.push(l),
      });
      expect(st).to.equal(undefined);
      expect(lines.join("\n")).to.match(/not valid JSON/);
      expect(fs.existsSync(deploymentPath(dir, LOCAL_CHAIN_ID))).to.equal(false);
    });

    it("public chain: refuses, names the field, and leaves the file untouched", () => {
      const dir = tmpDir("public-bad");
      const id = CHAINS.sepolia.id;
      const body = JSON.stringify({ status: "complete", chainId: id, name: "Sepolia" });
      fs.writeFileSync(deploymentPath(dir, id), body);
      expect(() => loadStateForDeploy(dir, id, { isLocal: false, warn: quiet })).to.throw(
        /failed validation:[\s\S]*deployer:[\s\S]*public chain[\s\S]*Inspect it/,
      );
      expect(fs.readFileSync(deploymentPath(dir, id), "utf8")).to.equal(body);
    });
  });

  describe("crash while waiting for a receipt", () => {
    it("a tx recorded as pending is adopted on resume instead of being re-sent", async () => {
      const dir = tmpDir("pending");
      const [deployer] = await getSigners(1);
      // Simulate a run that broadcast the WETH deploy, recorded it as pending, then died.
      const cf = await ethers.getContractFactory("WETH9", deployer);
      const tx = await deployer.sendTransaction(
        await cf.getDeployTransaction("Wrapped Ether", "WETH"),
      );
      writeJson(deploymentPath(dir, LOCAL_CHAIN_ID), {
        status: "partial",
        chainId: LOCAL_CHAIN_ID,
        name: "Hardhat (local)",
        deployer: deployer.address,
        startedAt: new Date().toISOString(),
        pending: { step: "deploy:weth", hash: tx.hash },
      });
      const expectedWeth = (await tx.wait())?.contractAddress;

      const res = await deployAether(hre, {
        deploymentsDir: dir,
        confirm: true,
        log: quiet,
        crashAfterSteps: 1,
      }).catch((e: unknown) => e);
      expect(String(res)).to.match(/simulated crash/);
      const st = readState(dir, LOCAL_CHAIN_ID);
      expect(st?.contracts.weth).to.equal(expectedWeth);
      expect(st?.steps["deploy:weth"]).to.equal(tx.hash);
      expect(st?.pending).to.equal(undefined);
    });

    it("a seed whose hash was never saved is not re-sent when 'latest' reads are stale", async () => {
      const dir = tmpDir("stale-seed");
      const [deployer] = await getSigners(1);
      // Run through the first seed (WETH/USDC, which carries native value), then stop.
      const firstSeed = `seed:${pairLabel(at(PAIRS, 0), getChainDeployConfig(LOCAL_CHAIN_ID))}`;
      const first = await deployAether(hre, {
        deploymentsDir: dir,
        confirm: true,
        log: quiet,
        crashAfterSteps: 19,
      }).catch((e: unknown) => e);
      expect(String(first)).to.match(/simulated crash before seed:/);
      const st = defined(readState(dir, LOCAL_CHAIN_ID));
      const addTx = await ethers.provider.getTransaction(defined(st.steps[`${firstSeed}:add`]));
      if (!addTx?.blockNumber) throw new Error("the first seed's add tx was not mined");
      const seedBlock = addTx.blockNumber;
      const label = firstSeed.slice("seed:".length);
      const pairAddr = defined(st.pairs.find((p) => p.label === label)?.address);

      // As if the run died between the broadcast and saving the hash: only the reserved nonce.
      st.steps = Object.fromEntries(
        Object.entries(st.steps).filter(([k]) => k !== `${firstSeed}:add`),
      );
      for (const p of st.pairs) if (p.label === label) delete p.seededReserves;
      st.pending = { step: `${firstSeed}:add`, nonce: addTx.nonce };
      writeJson(deploymentPath(dir, LOCAL_CHAIN_ID), st);
      const pair = await ethers.getContractAt("AetherPair", pairAddr);
      const supplyBefore = await pair.totalSupply();
      const nonceBefore = await ethers.provider.getTransactionCount(deployer.address);

      // A load-balanced RPC: every "latest" read reaches a backend still at the block before the
      // seed (the pair looks empty there), and eth_blockNumber alternates between that backend and
      // a current one. Before the fix, the seed's isDone read "latest", saw 0/0 and seeded again.
      const net = hre.network.provider;
      const realSend = net.send.bind(net);
      const hex = (n: number) => `0x${n.toString(16)}`;
      const lagging = hex(seedBlock - 1);
      const TAGGED_READS = new Set([
        "eth_call",
        "eth_getCode",
        "eth_getBalance",
        "eth_getStorageAt",
      ]);
      let flip = false;
      net.send = (async (method: string, params: unknown[] = []) => {
        if (method === "eth_blockNumber") {
          flip = !flip;
          if (flip) return lagging;
        }
        if (TAGGED_READS.has(method) && params[params.length - 1] === "latest") {
          return realSend(method, [...params.slice(0, -1), lagging]);
        }
        return realSend(method, params);
      }) as typeof net.send;
      try {
        const res = await deployAether(hre, {
          deploymentsDir: dir,
          confirm: true,
          log: quiet,
          crashAfterSteps: 0,
        }).catch((e: unknown) => e);
        // The first seed is skipped as done; the run stops before the next one, having sent nothing.
        expect(String(res)).to.match(/simulated crash before seed:/);
        expect(String(res)).to.not.match(new RegExp(`before ${firstSeed}$`));
      } finally {
        net.send = realSend;
      }
      expect(await pair.totalSupply()).to.equal(supplyBefore);
      expect(await ethers.provider.getTransactionCount(deployer.address)).to.equal(nonceBefore);
      const after = defined(readState(dir, LOCAL_CHAIN_ID));
      expect(after.pending).to.equal(undefined);
      expect(after.pairs.find((p) => p.label === label)?.seededReserves).to.not.equal(undefined);
    });
  });

  describe("preflight", () => {
    it("fails early, naming the faucet, when the deployer can't cover the estimate", async () => {
      const dir = tmpDir("poor");
      const [, , , , , poor] = await getSigners(6);
      await setBalance(poor.address, 10n ** 16n); // 0.01 ETH
      const before = await blockNumber();
      await expectRejection(
        deployAether(hre, { deploymentsDir: dir, confirm: true, log: quiet, signer: poor }),
        /has 0\.01 ETH .* need ~.*\n.*Fund it from: `pnpm contracts node`/,
      );
      expect(await blockNumber()).to.equal(before);
    });
  });
});
