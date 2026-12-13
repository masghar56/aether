import type { HardhatRuntimeEnvironment } from "hardhat/types";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import {
  formatEther,
  parseEther,
  formatUnits,
  getCreate2Address,
  keccak256,
  MaxUint256,
  solidityPackedKeccak256,
  type TransactionReceipt,
  type TransactionResponse,
} from "ethers";
import {
  deploymentSchema,
  type Deployment,
  type DeploymentState,
  type DeployedToken,
} from "../../config/deployment";
import {
  depthUsdPerSide,
  farmBudget,
  IMPACT_PROBE_USD,
  IMPACT_WARN_PCT,
  LOCAL_CHAIN_ID,
  priceMovePct,
  getChainDeployConfig,
  pairLabel,
  PAIRS,
  rewardPerBlock,
  seedAmounts,
  WNATIVE,
  type ChainDeployConfig,
  type PairConfig,
} from "../../config/deploy";
import { MULTICALL3_ADDRESS } from "../../config/chains";
import { TEST_TOKENS } from "../../config/tokens";
import { deploymentPath, gitCommit, loadStateForDeploy, writeJson } from "./deploymentFile";

export interface DeployOptions {
  /** Directory holding <chainId>.json. */
  deploymentsDir: string;
  /** Without it the run only prints the plan and cost estimate (the CLI's --yes). */
  confirm: boolean;
  log?: (line: string) => void;
  /** Defaults to the first configured signer. */
  signer?: HardhatEthersSigner;
  /** Test hook: throw after this many executed (non-skipped) steps to simulate a crash. */
  crashAfterSteps?: number;
}

export interface DeployResult {
  /** False for a dry run (no --yes). */
  executed: boolean;
  deployment?: Deployment;
  ran: string[];
  skipped: string[];
  /**
   * gasCost includes the fee margin; nativeValue is the native currency put into pools;
   * total = gasCost + nativeValue, the amount the deployer must hold.
   */
  estimate: {
    gas: bigint;
    feePerGas: bigint;
    gasCost: bigint;
    nativeValue: bigint;
    total: bigint;
    /** Pools where a $100 trade would move the price by more than 5%. */
    shallowPools: string[];
  };
}

/**
 * Gas per step, for the cost estimate only: gasUsed measured on a full local deploy (7 pairs,
 * 27.47M in total) plus ~5% headroom. Re-measure if the contracts or PAIRS change.
 */
const GAS = {
  weth: 560_000n, // measured 530,892
  factory: 2_330_000n, // 2,211,606
  router: 2_620_000n, // 2,495,706
  token: 785_000n, // 746,156
  farm: 1_270_000n, // 1,202,189
  mint: 75_000n, // 70,941 (first mint to an address)
  createPair: 1_940_000n, // 1,829,042–1,846,132
  approve: 50_000n, // 46,706
  addLiquidity: 250_000n, // 221,369–235,287: first mint into an empty, existing pair
  farmAdd: 200_000n, // 137,666 → 175,541: grows ~7.6k per existing pool (massUpdatePools)
};
/** Fees can move between estimate and execution. */
const FEE_MARGIN_PCT = 130n;

interface Step {
  id: string;
  gas: bigint;
  value: bigint;
  isDone: () => Promise<boolean>;
  run: () => Promise<void>;
}

export async function deployAether(
  hre: HardhatRuntimeEnvironment,
  opts: DeployOptions,
): Promise<DeployResult> {
  const { ethers } = hre;
  const log = opts.log ?? ((l: string) => console.log(l));
  const maybeSigner = opts.signer ?? (await ethers.getSigners())[0];
  if (!maybeSigner) {
    throw new Error(
      `No deployer account for network "${hre.network.name}". Set PRIVATE_KEY in the repo-root .env.`,
    );
  }
  const signer: HardhatEthersSigner = maybeSigner;
  const provider = ethers.provider;
  const chainId = Number((await provider.getNetwork()).chainId);
  const cfg = getChainDeployConfig(chainId);
  const file = deploymentPath(opts.deploymentsDir, chainId);
  const deployer = (await signer.getAddress()) as `0x${string}`;

  // ─────────────── state (loaded or fresh), saved after every step ───────────────
  const isLocal = chainId === LOCAL_CHAIN_ID;
  let existing = loadStateForDeploy(opts.deploymentsDir, chainId, { isLocal, warn: log });
  // A restarted `hardhat node` is an empty chain: if none of the recorded contracts has code, the
  // file describes a chain that no longer exists (its history, seed runs, block numbers are all
  // stale). Start fresh. Local only: on a public chain that would mean a wrong RPC, not a reset.
  if (isLocal && existing) {
    const recorded = Object.values(existing.contracts).filter((a): a is `0x${string}` => !!a);
    const codes = await Promise.all(recorded.map((a) => provider.getCode(a)));
    if (recorded.length > 0 && codes.every((c) => c === "0x")) {
      log(`  ${file} describes contracts this node doesn't have (node restarted): starting fresh.`);
      existing = undefined;
    }
  }
  if (existing && existing.deployer.toLowerCase() !== deployer.toLowerCase()) {
    throw new Error(
      `${file} was started by ${existing.deployer}, but the current deployer is ${deployer}. ` +
        `Resume with the same key, or move the file away to start over.`,
    );
  }
  const st: DeploymentState = existing ?? {
    status: "partial",
    chainId,
    name: cfg.name,
    deployer,
    startedAt: new Date().toISOString(),
    contracts: {},
    tokens: [],
    pairs: [],
    steps: {},
    seedTrades: [],
  };
  const save = () => writeJson(file, st);

  log(`Aether deploy → ${cfg.name} (chain ${chainId})`);
  if (isLocal) await ensureLocalMulticall3(hre, log);
  log(`  deployer  ${deployer}`);
  log(`  state     ${file} (${existing ? `resuming, status=${existing.status}` : "new"})`);

  // ─────────────── helpers ───────────────
  const hasCode = async (a: string | undefined) => !!a && (await provider.getCode(a)) !== "0x";
  const nativeSeed = ethers.parseEther(cfg.seedNativePerPair);
  const RPB = rewardPerBlock(cfg);
  const BUDGET = farmBudget();

  const tokenBySymbol = (sym: string): DeployedToken | undefined =>
    st.tokens.find((t) => t.symbol === (sym === WNATIVE ? cfg.wrappedNative.symbol : sym));
  const addrOf = (sym: string): string | undefined =>
    sym === WNATIVE ? st.contracts.weth : tokenBySymbol(sym)?.address;
  const decimalsOf = (sym: string): number => {
    if (sym === WNATIVE) return 18;
    const t = TEST_TOKENS.find((x) => x.symbol === sym);
    if (!t) throw new Error(`Unknown token symbol ${sym}`);
    return t.decimals;
  };
  const upsertToken = (t: DeployedToken) => {
    st.tokens = [...st.tokens.filter((x) => x.symbol !== t.symbol), t];
  };
  const pairRecord = (label: string) => {
    let rec = st.pairs.find((p) => p.label === label);
    if (!rec) {
      rec = { label };
      st.pairs.push(rec);
    }
    return rec;
  };

  /** Deploy-step setters, keyed by step id, so a pending deploy tx can be recorded on resume. */
  const deploySetters = new Map<string, (address: `0x${string}`, block: number) => void>();

  // ─────────────── exactly-once sends ───────────────
  // Every tx gets an explicit nonce, saved in `pending` BEFORE the broadcast; its hash is saved
  // right after. hardhat's signer can't sign without sending, so the nonce is the only thing that
  // can be recorded first. Ethereum mines at most one tx per nonce, so a resume that re-uses a
  // reserved nonce can never mine a second copy: a stray first copy makes the re-send fail instead.
  /** "Already done?" reads for value-bearing steps are pinned at a block ≥ this (see readPinned). */
  let floorBlock = 0;
  let localNextNonce = 0;
  /** Set by settlePending when a reserved nonce was never seen used: the next send takes it. */
  let reuseNonce: number | undefined;
  const raiseFloor = (b: number) => {
    if (b > floorBlock) floorBlock = b;
  };
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  async function nextNonce(): Promise<number> {
    if (reuseNonce !== undefined) {
      const n = reuseNonce;
      reuseNonce = undefined;
      return n;
    }
    // A lagging backend can report a low count: never go below what this process already used.
    // (Too low can't double anything: the node rejects it with "nonce too low".)
    return Math.max(await provider.getTransactionCount(deployer, "pending"), localNextNonce);
  }

  /**
   * Sends a tx with a pinned nonce: saves `pending {step, nonce}` before the broadcast and the hash
   * right after it, waits for the receipt, then records completion. `send` must pass `ov` through.
   */
  async function sendTracked(
    stepId: string,
    send: (ov: { nonce: number }) => Promise<TransactionResponse>,
  ): Promise<TransactionReceipt> {
    const nonce = await nextNonce();
    st.pending = { step: stepId, nonce };
    save();
    const tx = await send({ nonce });
    localNextNonce = nonce + 1;
    st.pending = { step: stepId, nonce, hash: tx.hash as `0x${string}` };
    save();
    const receipt = await tx.wait();
    if (!receipt || receipt.status !== 1) throw new Error(`${stepId}: tx ${tx.hash} reverted`);
    st.pending = undefined;
    st.steps[stepId] = tx.hash as `0x${string}`;
    save();
    raiseFloor(receipt.blockNumber);
    await waitForReadsAt(receipt.blockNumber);
    return receipt;
  }

  /**
   * Reads state at a pinned block ≥ floorBlock instead of "latest". A load-balanced RPC can send a
   * "latest" read to a backend that is a few blocks behind and answer with old state; a read pinned
   * to a block that backend doesn't have yet fails instead (and is retried), so a successful answer
   * is never older than the newest tx we know about.
   */
  async function readPinned<T>(what: string, read: (block: number) => Promise<T>) {
    return readUntil(
      what,
      async () => {
        const head = Number(await provider.send("eth_blockNumber", []));
        const block = Math.max(head, floorBlock);
        return { block, value: await read(block) };
      },
      () => true,
    );
  }

  // Public RPCs are load-balanced: a read right after a receipt can reach a backend that hasn't
  // seen that block yet. The first Sepolia deploy stopped twice on this (getPair returned 0, then
  // token1() returned 0x, right after createPair confirmed). Waiting until several back-to-back
  // eth_blockNumber reads report the receipt's block makes that rarer (and keeps the next nonce
  // fresh), but separate requests can still reach a lagging backend. So the post-tx values we
  // record never depend on one read: they come from the receipt (pair address, token order), or
  // go through readUntil (reserves, pid). No sleep when the node is current (local never waits).
  async function waitForReadsAt(block: number) {
    const STREAK = 3;
    const deadline = Date.now() + 120_000;
    let streak = 0;
    while (streak < STREAK) {
      const n = Number(await provider.send("eth_blockNumber", []));
      if (n >= block) {
        streak++;
        continue;
      }
      streak = 0;
      if (Date.now() > deadline) {
        throw new Error(`RPC still behind block ${block} after 120 s; re-run to resume`);
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  // Re-read until the value is plausible (see waitForReadsAt). Throws after 120 s; the step stays
  // undone or its record incomplete, and a re-run resumes from on-chain state.
  async function readUntil<T>(what: string, read: () => Promise<T>, ok: (v: T) => boolean) {
    const deadline = Date.now() + 120_000;
    for (;;) {
      try {
        const v = await read();
        if (ok(v)) return v;
      } catch {
        // a lagging backend can answer 0x for a contract it doesn't know yet: retry
      }
      if (Date.now() > deadline) throw new Error(`${what}: RPC returned stale data for 120 s`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  // A tx from a previous run whose receipt was never seen: settle it before deciding anything.
  async function settlePending() {
    const p = st.pending;
    if (!p) return;
    if (p.hash) {
      log(`  pending   ${p.step}: waiting for ${p.hash} from the previous run…`);
      const tx = await provider.getTransaction(p.hash);
      const receipt = tx ? await tx.wait() : null;
      if (receipt) raiseFloor(receipt.blockNumber);
      if (receipt && receipt.status === 1) {
        st.steps[p.step] = p.hash;
        const setter = deploySetters.get(p.step);
        if (setter && receipt.contractAddress) {
          setter(receipt.contractAddress as `0x${string}`, receipt.blockNumber);
        }
        log(`            confirmed in block ${receipt.blockNumber}`);
        st.pending = undefined;
        save();
        return;
      }
      if (tx || p.nonce === undefined) {
        // Reverted (its nonce is spent, nothing changed), or an old file without a nonce.
        log(
          `            ${tx ? "reverted" : "not found"}; the step will be re-checked and retried`,
        );
        st.pending = undefined;
        save();
        return;
      }
      // Not found, but this RPC may just be lagging: decide by the nonce below.
    }
    if (p.nonce === undefined) return;
    log(`  pending   ${p.step}: nonce ${p.nonce} was reserved by the previous run; checking it…`);
    const deadline = Date.now() + 180_000;
    for (;;) {
      const { block, value: count } = await readPinned(`nonce ${p.nonce}`, (b) =>
        provider.getTransactionCount(deployer, b),
      );
      if (count > p.nonce) {
        // Used. Whether by this step's tx is for its isDone to say, from reads at ≥ this block.
        raiseFloor(block);
        log(`            used by block ${block}; the step is re-checked from on-chain state`);
        st.pending = undefined;
        save();
        return;
      }
      if (Date.now() > deadline) {
        // Unused for 3 min: probably dropped, but a copy may still sit in some mempool. The next
        // send takes this nonce, so only one of the two can ever be mined. `pending` stays until
        // that send overwrites it.
        reuseNonce = p.nonce;
        log(`            unused after 180 s; the next tx re-uses nonce ${p.nonce}`);
        return;
      }
      await sleep(3000);
    }
  }

  function deployStep(
    id: string,
    contractName: string,
    args: () => unknown[],
    get: () => string | undefined,
    set: (address: `0x${string}`, block: number) => void,
    gas: bigint,
  ): Step {
    deploySetters.set(id, set);
    return {
      id,
      gas,
      value: 0n,
      isDone: () => hasCode(get()),
      run: async () => {
        const cf = await ethers.getContractFactory(contractName, signer);
        const req = await cf.getDeployTransaction(...args());
        const receipt = await sendTracked(id, (ov) => signer.sendTransaction({ ...req, ...ov }));
        if (!receipt.contractAddress) throw new Error(`${id}: no contract address in receipt`);
        set(receipt.contractAddress as `0x${string}`, receipt.blockNumber);
        save();
      },
    };
  }

  const factoryC = () => ethers.getContractAt("AetherFactory", must(st.contracts.factory), signer);
  const routerC = () => ethers.getContractAt("AetherRouter02", must(st.contracts.router), signer);
  const farmC = () => ethers.getContractAt("MasterFarm", must(st.contracts.farm), signer);
  const testTokenC = (a: string) => ethers.getContractAt("TestToken", a, signer);

  // ─────────────── the plan ───────────────
  const steps: Step[] = [];

  steps.push(
    deployStep(
      "deploy:weth",
      "WETH9",
      () => [cfg.wrappedNative.name, cfg.wrappedNative.symbol],
      () => st.contracts.weth,
      (a) => {
        st.contracts.weth = a;
        upsertToken({ ...cfg.wrappedNative, address: a, decimals: 18, role: "wrappedNative" });
      },
      GAS.weth,
    ),
    deployStep(
      "deploy:factory",
      "AetherFactory",
      () => [deployer],
      () => st.contracts.factory,
      (a, block) => {
        st.contracts.factory = a;
        st.logScanFromBlock = block; // RPC/L2 block space: the frontend's eth_getLogs floor
      },
      GAS.factory,
    ),
    deployStep(
      "deploy:router",
      "AetherRouter02",
      () => [must(st.contracts.factory), must(st.contracts.weth)],
      () => st.contracts.router,
      (a) => (st.contracts.router = a),
      GAS.router,
    ),
  );

  // 5 market tokens, then AETH (TEST_TOKENS order puts AETH last).
  for (const t of TEST_TOKENS) {
    steps.push(
      deployStep(
        `deploy:token:${t.symbol}`,
        "TestToken",
        () => [t.name, t.symbol, t.decimals],
        () => tokenBySymbol(t.symbol)?.address,
        (a) =>
          upsertToken({
            symbol: t.symbol,
            name: t.name,
            decimals: t.decimals,
            address: a,
            role: t.role,
          }),
        GAS.token,
      ),
    );
  }

  steps.push(
    deployStep(
      "deploy:farm",
      "MasterFarm",
      // startBlock 0: EVM block.number space (L1 on Arbitrum); see config/deploy.ts.
      () => [must(addrOf("AETH")), RPB, 0n],
      () => st.contracts.farm,
      (a) => (st.contracts.farm = a),
      GAS.farm,
    ),
    {
      id: "fundFarm",
      gas: GAS.mint,
      value: 0n,
      isDone: async () => {
        if (st.steps.fundFarm) return true;
        // Also accept a funding tx we never recorded (crash between broadcast and save).
        if (!(await hasCode(st.contracts.farm)) || !(await hasCode(addrOf("AETH")))) return false;
        const aeth = await testTokenC(must(addrOf("AETH")));
        return (await aeth.balanceOf(must(st.contracts.farm))) >= BUDGET;
      },
      run: async () => {
        const aeth = await testTokenC(must(addrOf("AETH")));
        await sendTracked("fundFarm", (ov) => aeth.mint(must(st.contracts.farm), BUDGET, ov));
      },
    },
  );

  const pairAddressOnChain = async (p: PairConfig): Promise<string | undefined> => {
    const a = addrOf(p.base);
    const b = addrOf(p.quote);
    if (!(await hasCode(st.contracts.factory)) || !a || !b) return undefined;
    const addr = await (await factoryC()).getPair(a, b);
    return addr === "0x0000000000000000000000000000000000000000" ? undefined : addr;
  };
  // token0/token1 are the two addresses sorted, as AetherFactory.createPair orders them: no read.
  const recordPair = (p: PairConfig, address: string) => {
    const rec = pairRecord(pairLabel(p, cfg));
    const a = must(addrOf(p.base));
    const b = must(addrOf(p.quote));
    const [t0, t1] = BigInt(a) < BigInt(b) ? [a, b] : [b, a];
    rec.address = address as `0x${string}`;
    rec.token0 = t0 as `0x${string}`;
    rec.token1 = t1 as `0x${string}`;
  };

  for (const p of PAIRS) {
    const label = pairLabel(p, cfg);
    steps.push({
      id: `createPair:${label}`,
      gas: GAS.createPair,
      value: 0n,
      isDone: async () => {
        const addr = await pairAddressOnChain(p);
        if (addr && !pairRecord(label).address) {
          recordPair(p, addr);
          save();
        }
        return !!addr;
      },
      run: async () => {
        const factory = await factoryC();
        const receipt = await sendTracked(`createPair:${label}`, (ov) =>
          factory.createPair(must(addrOf(p.base)), must(addrOf(p.quote)), ov),
        );
        // The pair address comes from the receipt's PairCreated event, not a getPair read.
        let pairAddr: string | undefined;
        for (const l of receipt.logs) {
          const ev = factory.interface.parseLog(l);
          if (ev?.name === "PairCreated") pairAddr = ev.args.getValue("pair") as string;
        }
        recordPair(p, must(pairAddr));
        save();
      },
    });
  }

  for (const p of PAIRS) {
    const label = pairLabel(p, cfg);
    const nativeSide = p.base === WNATIVE ? "base" : p.quote === WNATIVE ? "quote" : undefined;
    steps.push({
      id: `seed:${label}`,
      gas: nativeSide
        ? GAS.mint + GAS.approve + GAS.addLiquidity
        : 2n * (GAS.mint + GAS.approve) + GAS.addLiquidity,
      value: nativeSide ? nativeSeed : 0n,
      // A seed has no on-chain guard (a second addLiquidity just succeeds: twice the native spent,
      // and on a stale read possibly at the wrong price), so "not seeded" must never come from a
      // lagging backend. Done = the add tx is recorded as confirmed (this run, an earlier one, or
      // adopted from `pending`), or the pair has liquidity in a read pinned at ≥ floorBlock.
      // Not done only if reserves AND totalSupply are all zero there.
      isDone: async () => {
        if (st.steps[`seed:${label}:add`]) return true;
        const addr = pairRecord(label).address ?? (await pairAddressOnChain(p));
        if (!addr) return false;
        const pair = await ethers.getContractAt("AetherPair", addr);
        const {
          value: [r0, r1, supply],
        } = await readPinned(`seed:${label} state`, async (blockTag) => {
          const [a, b] = await pair.getReserves({ blockTag });
          return [a, b, await pair.totalSupply({ blockTag })] as const;
        });
        if (r0 === 0n && r1 === 0n && supply === 0n) return false;
        if (r0 === 0n || r1 === 0n) {
          throw new Error(
            `seed:${label}: pair ${addr} has totalSupply ${supply} but reserves ${r0}/${r1}. ` +
              `Inspect it before seeding; nothing was sent.`,
          );
        }
        const rec = pairRecord(label);
        if (!rec.seededReserves) {
          rec.seededReserves = [r0.toString(), r1.toString()];
          save();
        }
        return true;
      },
      run: async () => {
        const [amountBase, amountQuote] = seedAmounts(p, decimalsOf, cfg);
        const router = await routerC();
        const routerAddr = await router.getAddress();
        const deadline = BigInt((await provider.getBlock("latest"))?.timestamp ?? 0) + 3600n;

        // Make sure the deployer holds and has approved each test-token side.
        const sides: [string, bigint][] = [
          [p.base, amountBase],
          [p.quote, amountQuote],
        ];
        for (const [sym, amount] of sides) {
          if (sym === WNATIVE) continue;
          const token = await testTokenC(must(addrOf(sym)));
          const have = await token.balanceOf(deployer);
          if (have < amount) {
            await sendTracked(`seed:${label}:mint:${sym}`, (ov) =>
              token.mint(deployer, amount - have, ov),
            );
          }
          if ((await token.allowance(deployer, routerAddr)) < amount) {
            await sendTracked(`approve:${sym}`, (ov) => token.approve(routerAddr, MaxUint256, ov));
          }
        }

        if (nativeSide) {
          const [tokenSym, tokenAmt] =
            nativeSide === "base" ? [p.quote, amountQuote] : [p.base, amountBase];
          const nativeAmt = nativeSide === "base" ? amountBase : amountQuote;
          await sendTracked(`seed:${label}:add`, (ov) =>
            router.addLiquidityETH(
              must(addrOf(tokenSym)),
              tokenAmt,
              tokenAmt,
              nativeAmt,
              deployer,
              deadline,
              { value: nativeAmt, ...ov },
            ),
          );
        } else {
          await sendTracked(`seed:${label}:add`, (ov) =>
            router.addLiquidity(
              must(addrOf(p.base)),
              must(addrOf(p.quote)),
              amountBase,
              amountQuote,
              amountBase,
              amountQuote,
              deployer,
              deadline,
              ov,
            ),
          );
        }
        const pair = await ethers.getContractAt("AetherPair", must(pairRecord(label).address));
        const [r0, r1] = await readUntil(
          `seed:${label} reserves`,
          () => pair.getReserves(),
          ([a, b]) => a > 0n && b > 0n,
        );
        pairRecord(label).seededReserves = [r0.toString(), r1.toString()];
        save();
      },
    });
  }

  const findPid = async (lp: string): Promise<number | undefined> => {
    const farm = await farmC();
    const n = Number(await farm.poolLength());
    for (let pid = 0; pid < n; pid++) {
      if ((await farm.poolInfo(pid)).lpToken.toLowerCase() === lp.toLowerCase()) return pid;
    }
    return undefined;
  };
  for (const p of PAIRS) {
    const label = pairLabel(p, cfg);
    steps.push({
      id: `farmAdd:${label}`,
      gas: GAS.farmAdd,
      value: 0n,
      isDone: async () => {
        const lp = pairRecord(label).address;
        if (!lp || !(await hasCode(st.contracts.farm))) return false;
        if (!(await (await farmC()).isLpRegistered(lp))) return false;
        if (pairRecord(label).pid === undefined) {
          pairRecord(label).pid = await findPid(lp);
          save();
        }
        return true;
      },
      run: async () => {
        const lp = must(pairRecord(label).address);
        const farm = await farmC();
        await sendTracked(`farmAdd:${label}`, (ov) => farm.add(p.allocPoint, lp, ov));
        pairRecord(label).pid = await readUntil(
          `farmAdd:${label} pid`,
          () => findPid(lp),
          (pid) => pid !== undefined,
        );
        save();
      },
    });
  }

  // ─────────────── resume, estimate, preflight ───────────────
  await settlePending();

  let gas = 0n;
  let nativeValue = 0n;
  const todo: Step[] = [];
  for (const s of steps) {
    if (await s.isDone()) continue;
    todo.push(s);
    gas += s.gas;
    nativeValue += s.value;
  }
  const fee = await provider.getFeeData();
  // Price at what a tx actually pays now (eth_gasPrice ≈ base fee + tip), not maxFeePerGas,
  // which is an inclusion ceiling (~2× base fee) and double-counted with FEE_MARGIN_PCT.
  const feePerGas = fee.gasPrice ?? fee.maxFeePerGas ?? 0n;
  const gasCost = (gas * feePerGas * FEE_MARGIN_PCT) / 100n;
  const total = gasCost + nativeValue;
  const sym = cfg.nativeSymbol;
  const shallowPools = PAIRS.map((p) => ({
    label: pairLabel(p, cfg),
    depthUsd: Number(formatEther(depthUsdPerSide(p, cfg))),
  }))
    .map((p) => ({ ...p, move: priceMovePct(p.depthUsd, IMPACT_PROBE_USD) }))
    .filter((p) => p.move > IMPACT_WARN_PCT);
  const estimate = {
    gas,
    feePerGas,
    gasCost,
    nativeValue,
    total,
    shallowPools: shallowPools.map((p) => p.label),
  };

  log("");
  log(
    `  steps     ${steps.length - todo.length}/${steps.length} already done, ${todo.length} to run`,
  );
  if (todo.length > 0) {
    log(`  gas       ~${gas.toLocaleString("en")} (createPair alone is ~1.83M each)`);
    log(
      `  fee       ${formatUnits(feePerGas, "gwei")} gwei/gas (+${FEE_MARGIN_PCT - 100n}% margin)`,
    );
    log(`  gas cost  ~${formatEther(gasCost)} ${sym}`);
    log(`  native    ${formatEther(nativeValue)} ${sym} seeded into wrapped-native pairs`);
    log(`  TOTAL     ~${formatEther(total)} ${sym}  (gas cost + native)`);
    const budget = parseEther(cfg.nativeBudget);
    if (total > budget) {
      // Break-even fee: the price per gas at which gas cost + native would exactly fit the budget.
      const room = budget - nativeValue;
      const breakEven = room > 0n ? (room * 100n) / (gas * FEE_MARGIN_PCT) : 0n;
      log(
        `  ⚠ over the ${cfg.nativeBudget} ${sym} budget for this chain; fits at ≤ ` +
          `${formatUnits(breakEven, "gwei")} gwei/gas. Consider waiting for lower fees.`,
      );
    } else {
      log(`  budget    within ${cfg.nativeBudget} ${sym}`);
    }
  }
  for (const p of shallowPools) {
    log(
      `  ⚠ shallow pool ${p.label}: $${p.depthUsd.toLocaleString("en")}/side, a $${IMPACT_PROBE_USD} ` +
        `trade moves its price ${p.move.toFixed(1)}% (> ${IMPACT_WARN_PCT}%). Don't default the UI to it.`,
    );
  }
  const balance = await provider.getBalance(deployer);
  log(`  balance   ${formatEther(balance)} ${sym}`);

  if (todo.length > 0 && balance < total) {
    throw new Error(
      `Deployer ${deployer} has ${formatEther(balance)} ${sym} on ${cfg.name}, but the remaining ` +
        `${todo.length} steps need ~${formatEther(total)} ${sym}.\n` +
        `Fund it from: ${cfg.faucets.join(" | ")}`,
    );
  }

  await warnOnBlockTime(hre, cfg, log);

  if (!opts.confirm) {
    log("");
    log("Dry run: nothing sent. Re-run with --yes to deploy.");
    return { executed: false, ran: [], skipped: [], estimate };
  }

  // ─────────────── execute ───────────────
  log("");
  const ran: string[] = [];
  const skipped: string[] = [];
  for (const s of steps) {
    if (await s.isDone()) {
      skipped.push(s.id);
      log(`  ✔ skip  ${s.id}`);
      continue;
    }
    if (opts.crashAfterSteps !== undefined && ran.length >= opts.crashAfterSteps) {
      throw new Error(`simulated crash before ${s.id}`);
    }
    log(`  → run   ${s.id}`);
    await s.run();
    ran.push(s.id);
  }

  // ─────────────── finalize ───────────────
  const factory = await factoryC();
  const onChainHash = await factory.INIT_CODE_PAIR_HASH();
  st.initCodeHash = onChainHash as `0x${string}`;
  st.params = {
    feeToSetter: deployer,
    rewardPerBlock: RPB.toString(),
    farmStartBlock: "0",
    farmBudget: BUDGET.toString(),
    rewardBlockTimeMs: cfg.rewardBlockTimeMs,
  };
  st.gitCommit ??= gitCommit();
  st.deployedAt ??= new Date().toISOString();
  st.status = "complete";
  // Keep config order for pairs and tokens, whatever order a resumed run recorded them in.
  st.pairs.sort(
    (x, y) =>
      PAIRS.findIndex((p) => pairLabel(p, cfg) === x.label) -
      PAIRS.findIndex((p) => pairLabel(p, cfg) === y.label),
  );
  const order = [cfg.wrappedNative.symbol, ...TEST_TOKENS.map((t) => t.symbol)];
  st.tokens.sort((a, b) => order.indexOf(a.symbol) - order.indexOf(b.symbol));
  save();

  const deployment = deploymentSchema.parse(st);
  log("");
  log("Invariants:");
  await assertDeploymentInvariants(hre, deployment, {
    log,
    fundedThisRun: ran.includes("fundFarm"),
  });
  log("");
  log(`Done: ${ran.length} steps run, ${skipped.length} skipped. Wrote ${file}`);
  return { executed: true, deployment, ran, skipped, estimate };
}

/**
 * End-of-deploy checks, also used by the deploy test. Throws on the first failure.
 * `fundedThisRun`: the farm must hold exactly its budget. On a later re-run, harvests may have
 * legitimately reduced it, so only "non-zero" is required then.
 */
/**
 * Local node only: put Multicall3 at its canonical address (where every public testnet already
 * has it), so the app batches reads into one eth_call locally too. Without it, viem sends one
 * eth_call per read, and Hardhat reports a revert as JSON-RPC -32603, which viem retries with
 * backoff: a quote with two pool-less candidate paths took ~4.5 s. Idempotent (skips when the
 * address has code); no transaction, so it isn't a deploy step and costs no gas.
 */
export async function ensureLocalMulticall3(
  hre: HardhatRuntimeEnvironment,
  log: (l: string) => void = () => undefined,
): Promise<void> {
  const provider = hre.ethers.provider;
  if ((await provider.getCode(MULTICALL3_ADDRESS)) !== "0x") return;
  const artifact = await hre.artifacts.readArtifact("Multicall3");
  await provider.send("hardhat_setCode", [MULTICALL3_ADDRESS, artifact.deployedBytecode]);
  log(`  multicall3 ${MULTICALL3_ADDRESS} (local stand-in, hardhat_setCode)`);
}

export async function assertDeploymentInvariants(
  hre: HardhatRuntimeEnvironment,
  d: Deployment,
  opts: { log?: (l: string) => void; fundedThisRun: boolean },
): Promise<void> {
  const { ethers } = hre;
  const log = opts.log ?? (() => undefined);
  const ok = (msg: string) => log(`  ✓ ${msg}`);
  const fail = (msg: string): never => {
    throw new Error(`Deployment invariant failed: ${msg}`);
  };

  const factory = await ethers.getContractAt("AetherFactory", d.contracts.factory);
  const farm = await ethers.getContractAt("MasterFarm", d.contracts.farm);

  // Every contract has code.
  for (const [name, a] of Object.entries(d.contracts)) {
    if ((await ethers.provider.getCode(a)) === "0x") fail(`${name} at ${a} has no code`);
  }
  for (const t of d.tokens) {
    if ((await ethers.provider.getCode(t.address)) === "0x")
      fail(`${t.symbol} at ${t.address} has no code`);
  }
  ok(`${Object.keys(d.contracts).length} core contracts + ${d.tokens.length} tokens have code`);

  // The init code hash: compiled artifact == factory constant == recorded value.
  const compiled = keccak256((await hre.artifacts.readArtifact("AetherPair")).bytecode);
  const onChain = await factory.INIT_CODE_PAIR_HASH();
  if (compiled !== onChain) fail(`compiled init code hash ${compiled} != factory's ${onChain}`);
  if (d.initCodeHash !== onChain)
    fail(`recorded initCodeHash ${d.initCodeHash} != factory's ${onChain}`);
  ok(`init code hash ${compiled.slice(0, 10)}… matches the compiled AetherPair`);

  const aeth = d.tokens.find((t) => t.role === "reward") ?? fail("no reward token recorded");
  const farmBal = await (
    await ethers.getContractAt("TestToken", aeth.address)
  ).balanceOf(d.contracts.farm);
  const budget = BigInt(d.params.farmBudget);
  if (opts.fundedThisRun ? farmBal !== budget : farmBal === 0n) {
    fail(`farm holds ${formatEther(farmBal)} AETH, expected ${formatEther(budget)}`);
  }
  ok(`farm holds ${formatEther(farmBal)} AETH (budget ${formatEther(budget)})`);
  if ((await farm.rewardToken()).toLowerCase() !== aeth.address.toLowerCase())
    fail("farm reward token != AETH");

  if (Number(await farm.poolLength()) !== d.pairs.length) {
    fail(`farm has ${await farm.poolLength()} pools, expected ${d.pairs.length}`);
  }
  for (const p of d.pairs) {
    const viaFactory = await factory.getPair(p.token0, p.token1);
    const [t0, t1] =
      BigInt(p.token0) < BigInt(p.token1) ? [p.token0, p.token1] : [p.token1, p.token0];
    const viaCreate2 = getCreate2Address(
      d.contracts.factory,
      solidityPackedKeccak256(["address", "address"], [t0, t1]),
      compiled,
    );
    if (viaFactory !== p.address)
      fail(`${p.label}: factory.getPair ${viaFactory} != recorded ${p.address}`);
    if (viaCreate2 !== p.address) fail(`${p.label}: pairForCreate2 ${viaCreate2} != ${p.address}`);

    const pair = await ethers.getContractAt("AetherPair", p.address);
    const [r0, r1] = await pair.getReserves();
    if (r0 === 0n || r1 === 0n) fail(`${p.label}: zero reserves (${r0}, ${r1})`);

    const pool = await farm.poolInfo(p.pid);
    if (pool.lpToken.toLowerCase() !== p.address.toLowerCase()) {
      fail(`${p.label}: farm pool ${p.pid} stakes ${pool.lpToken}, not the pair ${p.address}`);
    }
    ok(`${p.label.padEnd(10)} ${p.address}  pid ${p.pid}  reserves (${r0}, ${r1})`);
  }
}

/** Samples recent blocks and warns if rewardBlockTimeMs looks badly wrong for this chain. */
async function warnOnBlockTime(
  hre: HardhatRuntimeEnvironment,
  cfg: ChainDeployConfig,
  log: (l: string) => void,
) {
  if (!cfg.measurableBlockTime) return;
  const SAMPLE = 1000;
  const latest = await hre.ethers.provider.getBlock("latest");
  if (!latest || latest.number < SAMPLE) return;
  const old = await hre.ethers.provider.getBlock(latest.number - SAMPLE);
  if (!old) return;
  const measuredMs = ((latest.timestamp - old.timestamp) * 1000) / SAMPLE;
  const ratio = measuredMs / cfg.rewardBlockTimeMs;
  log(
    `  blocks    ~${(measuredMs / 1000).toFixed(2)} s measured vs ${cfg.rewardBlockTimeMs / 1000} s configured`,
  );
  if (ratio < 0.5 || ratio > 2) {
    log(
      `  ⚠ WARNING block time differs by ${ratio.toFixed(1)}×: AETH/day will be off by the same factor. ` +
        `Adjust rewardBlockTimeMs in config/deploy.ts (or farm.setRewardPerBlock after deploy).`,
    );
  }
}

function must<T>(v: T | undefined): T {
  if (v === undefined) throw new Error("internal: dependency not deployed yet");
  return v;
}
