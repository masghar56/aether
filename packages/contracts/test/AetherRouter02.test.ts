import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { deployPeriphery, E18, FAR_DEADLINE } from "./fixtures";

describe("AetherRouter02", () => {
  it("stores factory and WETH", async () => {
    const { router, factory, weth } = await loadFixture(deployPeriphery);
    expect(await router.factory()).to.equal(await factory.getAddress());
    expect(await router.WETH()).to.equal(await weth.getAddress());
  });

  it("quote is exact (floor of amountA·reserveB / reserveA)", async () => {
    const { router } = await loadFixture(deployPeriphery);
    expect(await router.quote(1n * E18, 2n * E18, 6n * E18)).to.equal(3n * E18);
    // 3e18 · 7e18 / 11e18 = 1.909090…e18, floored.
    expect(await router.quote(3n * E18, 11n * E18, 7n * E18)).to.equal(1_909_090_909_090_909_090n);
    await expect(router.quote(0, 1, 1)).to.be.revertedWithCustomError(
      router,
      "AetherLibrary__InsufficientAmount",
    );
    await expect(router.quote(1, 0, 1)).to.be.revertedWithCustomError(
      router,
      "AetherLibrary__InsufficientLiquidity",
    );
  });

  it("addLiquidity creates a pair that doesn't exist yet and mints LP", async () => {
    const { router, factory, tokenA, tokenB, deployer } = await loadFixture(deployPeriphery);
    const [a, b] = [await tokenA.getAddress(), await tokenB.getAddress()];
    expect(await factory.getPair(a, b)).to.equal(ethers.ZeroAddress);

    await expect(
      router.addLiquidity(a, b, 1_000n * E18, 4_000n * E18, 0, 0, deployer.address, FAR_DEADLINE),
    ).to.emit(factory, "PairCreated");

    const pairAddress = await factory.getPair(a, b);
    expect(pairAddress).to.not.equal(ethers.ZeroAddress);
    const pair = await ethers.getContractAt("IAetherPair", pairAddress);
    // First deposit: sqrt(1000e18 · 4000e18) = 2000e18, minus MINIMUM_LIQUIDITY locked at address(0).
    expect(await pair.balanceOf(deployer.address)).to.equal(2_000n * E18 - 1_000n);
    expect(await pair.totalSupply()).to.equal(2_000n * E18);
    expect(await tokenA.balanceOf(pairAddress)).to.equal(1_000n * E18);
    expect(await tokenB.balanceOf(pairAddress)).to.equal(4_000n * E18);
  });

  it("getAmountsOut matches a hand-computed two-hop figure", async () => {
    const { router, tokenA, tokenB, tokenC, deployer } = await loadFixture(deployPeriphery);
    const a = await tokenA.getAddress();
    const b = await tokenB.getAddress();
    const c = await tokenC.getAddress();
    await router.addLiquidity(
      a,
      b,
      10_000n * E18,
      20_000n * E18,
      0,
      0,
      deployer.address,
      FAR_DEADLINE,
    );
    await router.addLiquidity(
      b,
      c,
      20_000n * E18,
      5_000n * E18,
      0,
      0,
      deployer.address,
      FAR_DEADLINE,
    );

    // out = 997·in·rOut / (1000·rIn + 997·in), computed by hand with integer division:
    //   hop 1: 100e18 A in, reserves 10_000e18 A / 20_000e18 B -> 197_431_606_879_412_259_770 B
    //   hop 2: that B in,   reserves 20_000e18 B /  5_000e18 C ->  48_730_226_798_717_130_056 C
    const amounts = await router.getAmountsOut(100n * E18, [a, b, c]);
    expect(amounts).to.deep.equal([
      100n * E18,
      197_431_606_879_412_259_770n,
      48_730_226_798_717_130_056n,
    ]);

    // And the swap actually delivers it.
    const before = await tokenC.balanceOf(deployer.address);
    await router.swapExactTokensForTokens(
      100n * E18,
      48_730_226_798_717_130_056n,
      [a, b, c],
      deployer.address,
      FAR_DEADLINE,
    );
    expect((await tokenC.balanceOf(deployer.address)) - before).to.equal(
      48_730_226_798_717_130_056n,
    );
  });

  it("getAmountsOut rejects a path shorter than 2", async () => {
    const { router, tokenA } = await loadFixture(deployPeriphery);
    await expect(
      router.getAmountsOut(1, [await tokenA.getAddress()]),
    ).to.be.revertedWithCustomError(router, "AetherLibrary__InvalidPath");
  });

  it("reverts with Expired when the deadline has passed", async () => {
    const { router, tokenA, tokenB, deployer } = await loadFixture(deployPeriphery);
    const [a, b] = [await tokenA.getAddress(), await tokenB.getAddress()];
    const past = BigInt(await time.latest()) - 1n;
    await expect(
      router.addLiquidity(a, b, E18, E18, 0, 0, deployer.address, past),
    ).to.be.revertedWithCustomError(router, "AetherRouter__Expired");
    await expect(
      router.swapExactTokensForTokens(E18, 0, [a, b], deployer.address, past),
    ).to.be.revertedWithCustomError(router, "AetherRouter__Expired");
  });

  it("rejects plain native-currency transfers from anyone but WETH", async () => {
    const { router, deployer } = await loadFixture(deployPeriphery);
    await expect(
      deployer.sendTransaction({ to: await router.getAddress(), value: 1n }),
    ).to.be.revertedWithCustomError(router, "AetherRouter__OnlyWETH");
  });
});
