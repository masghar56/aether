import { ethers } from "hardhat";
import { getSigners } from "./helpers";
import type { AetherPair, MockERC20 } from "../typechain-types";

export const E18 = 10n ** 18n;
/** A deadline far enough ahead that it never expires mid-test. */
export const FAR_DEADLINE = 2n ** 48n;
const FUNDING = 10_000_000n * E18;

/**
 * Base fixture: factory + WETH9 + router + library harness + three mintable 18-dec tokens.
 * deployer, other and bob each hold FUNDING of every token and have approved the router.
 */
export async function deployPeriphery() {
  const [deployer, other, bob] = await getSigners(3);

  const factory = await ethers.deployContract("AetherFactory", [deployer.address]);
  const weth = await ethers.deployContract("WETH9", ["Wrapped Ether", "WETH"]);
  const router = await ethers.deployContract("AetherRouter02", [
    await factory.getAddress(),
    await weth.getAddress(),
  ]);
  const lib = await ethers.deployContract("AetherLibraryHarness");

  const tokenA = await ethers.deployContract("MockERC20", ["Token A", "TKA", 18]);
  const tokenB = await ethers.deployContract("MockERC20", ["Token B", "TKB", 18]);
  const tokenC = await ethers.deployContract("MockERC20", ["Token C", "TKC", 18]);

  const routerAddress = await router.getAddress();
  for (const t of [tokenA, tokenB, tokenC]) {
    for (const s of [deployer, other, bob]) {
      await t.mint(s.address, FUNDING);
      await t.connect(s).approve(routerAddress, ethers.MaxUint256);
    }
  }

  return { deployer, other, bob, factory, weth, router, lib, tokenA, tokenB, tokenC };
}

/** Creates the A/B pair via the factory and returns it with its tokens in pair order. */
async function pairWithSortedTokens(base: Awaited<ReturnType<typeof deployPeriphery>>) {
  const { factory, tokenA, tokenB } = base;
  const [a, b] = [await tokenA.getAddress(), await tokenB.getAddress()];
  await factory.createPair(a, b);
  const pair: AetherPair = await ethers.getContractAt("AetherPair", await factory.getPair(a, b));
  const [token0, token1]: [MockERC20, MockERC20] =
    (await pair.token0()) === a ? [tokenA, tokenB] : [tokenB, tokenA];
  return { pair, token0, token1 };
}

/** Initial reserves of the seeded pair: price0 = r1/r0 = 4 exactly. */
export const SEED0 = 10_000n * E18;
export const SEED1 = 40_000n * E18;

/**
 * Core fixture: the A/B pair seeded directly (transfer + pair.mint, no router) with
 * SEED0/SEED1, deployer holding all the LP. Protocol fee off.
 */
export async function deploySeededPair() {
  const base = await deployPeriphery();
  const p = await pairWithSortedTokens(base);
  const pairAddress = await p.pair.getAddress();
  await p.token0.transfer(pairAddress, SEED0);
  await p.token1.transfer(pairAddress, SEED1);
  await p.pair.mint(base.deployer.address);
  return { ...base, ...p, pairAddress };
}

/** Same as deploySeededPair, but feeTo is set *before* seeding so kLast is tracked from the start. */
export async function deploySeededPairFeeOn() {
  const base = await deployPeriphery();
  const [, , , feeRecipient] = await getSigners(4);
  await base.factory.setFeeTo(feeRecipient.address);
  const p = await pairWithSortedTokens(base);
  const pairAddress = await p.pair.getAddress();
  await p.token0.transfer(pairAddress, SEED0);
  await p.token1.transfer(pairAddress, SEED1);
  await p.pair.mint(base.deployer.address);
  return { ...base, ...p, pairAddress, feeRecipient };
}

/**
 * Router fixture: pools added through the router.
 *   A/B    10_000 A : 20_000 B
 *   B/C    20_000 B :  5_000 C
 *   A/WETH 10_000 A :    100 ETH
 */
export async function deployRouterPools() {
  const base = await deployPeriphery();
  const { router, deployer, tokenA, tokenB, tokenC, weth, factory } = base;
  const [a, b, c, w] = [
    await tokenA.getAddress(),
    await tokenB.getAddress(),
    await tokenC.getAddress(),
    await weth.getAddress(),
  ];
  const to = deployer.address;
  await router.addLiquidity(a, b, 10_000n * E18, 20_000n * E18, 0, 0, to, FAR_DEADLINE);
  await router.addLiquidity(b, c, 20_000n * E18, 5_000n * E18, 0, 0, to, FAR_DEADLINE);
  await router.addLiquidityETH(a, 10_000n * E18, 0, 0, to, FAR_DEADLINE, { value: 100n * E18 });

  const pairAB: AetherPair = await ethers.getContractAt("AetherPair", await factory.getPair(a, b));
  const pairAW: AetherPair = await ethers.getContractAt("AetherPair", await factory.getPair(a, w));
  return { ...base, a, b, c, w, pairAB, pairAW };
}

/** Multicall3 stand-in (deployed normally here; the local deploy puts it at the canonical address). */
export async function deployMulticall3() {
  const fx = await deployRouterPools();
  const multicall = await ethers.deployContract("Multicall3");
  return { ...fx, multicall };
}
