import { ethers } from "hardhat";
import { getSigners } from "./helpers";

export const E18 = 10n ** 18n;
/** A deadline far enough ahead that it never expires mid-test. */
export const FAR_DEADLINE = 2n ** 48n;

/** Factory + WETH9 + router + three mintable 18-dec tokens, with the deployer funded and the router approved. */
export async function deployPeriphery() {
  const [deployer, other] = await getSigners(2);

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
    await t.mint(deployer.address, 1_000_000n * E18);
    await t.approve(routerAddress, ethers.MaxUint256);
  }

  return { deployer, other, factory, weth, router, lib, tokenA, tokenB, tokenC };
}
