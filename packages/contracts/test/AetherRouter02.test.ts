import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { deployPeriphery, deployRouterPools, E18, FAR_DEADLINE } from "./fixtures";
import { at, getSigners } from "./helpers";
import { getAmountOut, signPermit } from "./utils";
import type { MockERC20, WETH9 } from "../typechain-types";

const first = (xs: readonly bigint[]) => at(xs, 0);
const last = (xs: readonly bigint[]) => at(xs, -1);

type Pools = Awaited<ReturnType<typeof deployRouterPools>>;

/** Asserts the router ends a call holding no tokens, WETH or native currency. */
async function expectRouterEmpty(f: Pools) {
  const router = await f.router.getAddress();
  for (const t of [f.tokenA, f.tokenB, f.tokenC, f.weth] as (MockERC20 | WETH9)[]) {
    expect(await t.balanceOf(router)).to.equal(0n);
  }
  expect(await ethers.provider.getBalance(router)).to.equal(0n);
}

describe("AetherRouter02", () => {
  it("stores factory and WETH", async () => {
    const { router, factory, weth } = await loadFixture(deployPeriphery);
    expect(await router.factory()).to.equal(await factory.getAddress());
    expect(await router.WETH()).to.equal(await weth.getAddress());
  });

  // ═════════════════════════════ library passthroughs ═════════════════════════════
  describe("quote / getAmount* passthroughs", () => {
    it("quote is exact (floor of amountA·reserveB / reserveA)", async () => {
      const { router } = await loadFixture(deployPeriphery);
      expect(await router.quote(1n * E18, 2n * E18, 6n * E18)).to.equal(3n * E18);
      // 3e18 · 7e18 / 11e18 = 1.909090…e18, floored.
      expect(await router.quote(3n * E18, 11n * E18, 7n * E18)).to.equal(
        1_909_090_909_090_909_090n,
      );
      await expect(router.quote(0, 1, 1)).to.be.revertedWithCustomError(
        router,
        "AetherLibrary__InsufficientAmount",
      );
      await expect(router.quote(1, 0, 1)).to.be.revertedWithCustomError(
        router,
        "AetherLibrary__InsufficientLiquidity",
      );
    });

    it("getAmountOut / getAmountIn match the formula and are inverse (up to rounding)", async () => {
      const { router } = await loadFixture(deployPeriphery);
      const [rIn, rOut] = [5_000n * E18, 3_000n * E18];
      const out = await router.getAmountOut(7n * E18, rIn, rOut);
      expect(out).to.equal(getAmountOut(7n * E18, rIn, rOut));
      const inNeeded = await router.getAmountIn(out, rIn, rOut);
      expect(inNeeded).to.be.lessThanOrEqual(7n * E18);
      expect(getAmountOut(inNeeded, rIn, rOut)).to.be.greaterThanOrEqual(out);
    });

    it("getAmount* reject zero amounts, empty reserves and buying the whole reserve", async () => {
      const { router } = await loadFixture(deployPeriphery);
      await expect(router.getAmountOut(0, 1, 1)).to.be.revertedWithCustomError(
        router,
        "AetherLibrary__InsufficientAmount",
      );
      await expect(router.getAmountOut(1, 0, 1)).to.be.revertedWithCustomError(
        router,
        "AetherLibrary__InsufficientLiquidity",
      );
      await expect(router.getAmountIn(0, 1, 1)).to.be.revertedWithCustomError(
        router,
        "AetherLibrary__InsufficientAmount",
      );
      await expect(router.getAmountIn(1, 1, 0)).to.be.revertedWithCustomError(
        router,
        "AetherLibrary__InsufficientLiquidity",
      );
      await expect(router.getAmountIn(10, 100, 10)).to.be.revertedWithCustomError(
        router,
        "AetherLibrary__InsufficientLiquidity",
      );
    });

    it("getAmountsOut matches a hand-computed two-hop figure", async () => {
      const { router, tokenA, tokenB, tokenC, deployer } = await loadFixture(deployPeriphery);
      const a = await tokenA.getAddress();
      const b = await tokenB.getAddress();
      const c = await tokenC.getAddress();
      const to = deployer.address;
      await router.addLiquidity(a, b, 10_000n * E18, 20_000n * E18, 0, 0, to, FAR_DEADLINE);
      await router.addLiquidity(b, c, 20_000n * E18, 5_000n * E18, 0, 0, to, FAR_DEADLINE);

      // out = 997·in·rOut / (1000·rIn + 997·in), computed by hand with integer division:
      //   hop 1: 100e18 A in, reserves 10_000e18 A / 20_000e18 B -> 197_431_606_879_412_259_770 B
      //   hop 2: that B in,   reserves 20_000e18 B /  5_000e18 C ->  48_730_226_798_717_130_056 C
      const amounts = await router.getAmountsOut(100n * E18, [a, b, c]);
      expect(amounts).to.deep.equal([
        100n * E18,
        197_431_606_879_412_259_770n,
        48_730_226_798_717_130_056n,
      ]);
      const before = await tokenC.balanceOf(to);
      await router.swapExactTokensForTokens(100n * E18, last(amounts), [a, b, c], to, FAR_DEADLINE);
      expect((await tokenC.balanceOf(to)) - before).to.equal(48_730_226_798_717_130_056n);
    });

    it("getAmountsOut / getAmountsIn reject a path shorter than 2", async () => {
      const { router, tokenA } = await loadFixture(deployPeriphery);
      const a = await tokenA.getAddress();
      await expect(router.getAmountsOut(1, [a])).to.be.revertedWithCustomError(
        router,
        "AetherLibrary__InvalidPath",
      );
      await expect(router.getAmountsIn(1, [a])).to.be.revertedWithCustomError(
        router,
        "AetherLibrary__InvalidPath",
      );
    });
  });

  // ═════════════════════════════ guards ═════════════════════════════
  describe("guards", () => {
    it("reverts with Expired when the deadline has passed", async () => {
      const { router, a, b, deployer } = await loadFixture(deployRouterPools);
      const past = BigInt(await time.latest()) - 1n;
      await expect(
        router.addLiquidity(a, b, E18, E18, 0, 0, deployer.address, past),
      ).to.be.revertedWithCustomError(router, "AetherRouter__Expired");
      await expect(
        router.swapExactTokensForTokens(E18, 0, [a, b], deployer.address, past),
      ).to.be.revertedWithCustomError(router, "AetherRouter__Expired");
      await expect(
        router.removeLiquidity(a, b, 1, 0, 0, deployer.address, past),
      ).to.be.revertedWithCustomError(router, "AetherRouter__Expired");
    });

    it("rejects plain native-currency transfers from anyone but WETH", async () => {
      const { router, deployer } = await loadFixture(deployPeriphery);
      await expect(
        deployer.sendTransaction({ to: await router.getAddress(), value: 1n }),
      ).to.be.revertedWithCustomError(router, "AetherRouter__OnlyWETH");
    });

    it("a swap through a pair with zero reserves reverts cleanly", async () => {
      const { router, factory, a, c, deployer } = await loadFixture(deployRouterPools);
      await factory.createPair(a, c); // exists, but empty
      await expect(
        router.swapExactTokensForTokens(E18, 0, [a, c], deployer.address, FAR_DEADLINE),
      ).to.be.revertedWithCustomError(router, "AetherLibrary__InsufficientLiquidity");
      await expect(
        router.swapTokensForExactTokens(E18, E18 * 10n, [a, c], deployer.address, FAR_DEADLINE),
      ).to.be.revertedWithCustomError(router, "AetherLibrary__InsufficientLiquidity");
    });

    it("a swap through a pair that doesn't exist reverts with PairNotFound", async () => {
      const { router, a, c, deployer } = await loadFixture(deployRouterPools);
      await expect(
        router.swapExactTokensForTokens(E18, 0, [a, c], deployer.address, FAR_DEADLINE),
      ).to.be.revertedWithCustomError(router, "AetherLibrary__PairNotFound");
    });

    it("bubbles up a failed token pull as TransferFromFailed", async () => {
      const { router, a, b } = await loadFixture(deployRouterPools);
      const [, , , broke] = await getSigners(4); // holds no tokens, approved nothing
      await expect(
        router.connect(broke).swapExactTokensForTokens(E18, 0, [a, b], broke.address, FAR_DEADLINE),
      ).to.be.revertedWithCustomError(router, "TransferHelper__TransferFromFailed");
    });

    it("bubbles up a failed native payout as NativeTransferFailed", async () => {
      const { router, a, w } = await loadFixture(deployRouterPools);
      const rejecter = await ethers.deployContract("EtherRejecter");
      await expect(
        router.swapExactTokensForETH(E18, 0, [a, w], await rejecter.getAddress(), FAR_DEADLINE),
      ).to.be.revertedWithCustomError(router, "TransferHelper__NativeTransferFailed");
    });
  });

  // ═════════════════════════════ add liquidity ═════════════════════════════
  describe("addLiquidity", () => {
    it("creates a pair that doesn't exist yet and mints LP", async () => {
      const { router, factory, tokenA, tokenB, deployer } = await loadFixture(deployPeriphery);
      const [a, b] = [await tokenA.getAddress(), await tokenB.getAddress()];
      expect(await factory.getPair(a, b)).to.equal(ethers.ZeroAddress);

      await expect(
        router.addLiquidity(a, b, 1_000n * E18, 4_000n * E18, 0, 0, deployer.address, FAR_DEADLINE),
      ).to.emit(factory, "PairCreated");

      const pairAddress = await factory.getPair(a, b);
      const pair = await ethers.getContractAt("IAetherPair", pairAddress);
      // First deposit: sqrt(1000e18 · 4000e18) = 2000e18, minus MINIMUM_LIQUIDITY.
      expect(await pair.balanceOf(deployer.address)).to.equal(2_000n * E18 - 1_000n);
      expect(await tokenA.balanceOf(pairAddress)).to.equal(1_000n * E18);
      expect(await tokenB.balanceOf(pairAddress)).to.equal(4_000n * E18);
    });

    it("uses all of A when B at the pool ratio fits; else all of B", async () => {
      const f = await loadFixture(deployRouterPools); // A/B = 10_000 : 20_000
      const { router, a, b, deployer } = f;
      const to = deployer.address;
      // B-optimal: 100 A needs 200 B <= 500 desired.
      expect(
        await router.addLiquidity.staticCall(a, b, 100n * E18, 500n * E18, 0, 0, to, FAR_DEADLINE),
      ).to.include.members([100n * E18, 200n * E18]);
      // A-optimal: 1000 A would need 2000 B > 1000 desired, so use 1000 B and 500 A.
      const [amountA, amountB] = await router.addLiquidity.staticCall(
        a,
        b,
        1_000n * E18,
        1_000n * E18,
        0,
        0,
        to,
        FAR_DEADLINE,
      );
      expect([amountA, amountB]).to.deep.equal([500n * E18, 1_000n * E18]);
      await router.addLiquidity(a, b, 1_000n * E18, 1_000n * E18, 0, 0, to, FAR_DEADLINE);
      await expectRouterEmpty(f);
    });

    it("enforces amountAMin / amountBMin", async () => {
      const { router, a, b, deployer } = await loadFixture(deployRouterPools);
      const to = deployer.address;
      await expect(
        router.addLiquidity(
          a,
          b,
          1_000n * E18,
          5_000n * E18,
          0,
          2_000n * E18 + 1n,
          to,
          FAR_DEADLINE,
        ),
      ).to.be.revertedWithCustomError(router, "AetherRouter__InsufficientBAmount");
      await expect(
        router.addLiquidity(a, b, 1_000n * E18, 1_000n * E18, 500n * E18 + 1n, 0, to, FAR_DEADLINE),
      ).to.be.revertedWithCustomError(router, "AetherRouter__InsufficientAAmount");
    });

    it("addLiquidityETH refunds native currency the pool ratio doesn't use", async () => {
      const f = await loadFixture(deployRouterPools); // A/WETH = 10_000 : 100
      const { router, a, deployer, pairAW, weth } = f;
      // 1000 A pairs with 10 ETH; send 50.
      const tx = router.addLiquidityETH(a, 1_000n * E18, 0, 0, deployer.address, FAR_DEADLINE, {
        value: 50n * E18,
      });
      await expect(tx).to.changeEtherBalance(deployer, -10n * E18);
      await expect(tx).to.changeTokenBalance(weth, pairAW, 10n * E18);
      await expectRouterEmpty(f);
    });
  });

  // ═════════════════════════════ remove liquidity ═════════════════════════════
  describe("removeLiquidity", () => {
    it("removeLiquidity returns pro-rata amounts and burns the LP", async () => {
      const f = await loadFixture(deployRouterPools);
      const { router, a, b, deployer, bob, pairAB, tokenA, tokenB } = f;
      const liquidity = (await pairAB.balanceOf(deployer.address)) / 2n;
      const supply = await pairAB.totalSupply();
      const expectedA = (liquidity * 10_000n * E18) / supply;
      const expectedB = (liquidity * 20_000n * E18) / supply;
      await pairAB.approve(await router.getAddress(), liquidity);

      expect(
        await router.removeLiquidity.staticCall(a, b, liquidity, 0, 0, bob.address, FAR_DEADLINE),
      ).to.deep.equal([expectedA, expectedB]);
      const tx = router.removeLiquidity(a, b, liquidity, 0, 0, bob.address, FAR_DEADLINE);
      await expect(tx).to.changeTokenBalances(tokenA, [bob], [expectedA]);
      await expect(tx).to.changeTokenBalances(tokenB, [bob], [expectedB]);
      expect(await pairAB.totalSupply()).to.equal(supply - liquidity);
      expect(await pairAB.balanceOf(await pairAB.getAddress())).to.equal(0n);
      await expectRouterEmpty(f);
    });

    it("removeLiquidity enforces amountAMin / amountBMin", async () => {
      const { router, a, b, deployer, pairAB } = await loadFixture(deployRouterPools);
      const liquidity = (await pairAB.balanceOf(deployer.address)) / 2n;
      const supply = await pairAB.totalSupply();
      const expectedA = (liquidity * 10_000n * E18) / supply;
      const expectedB = (liquidity * 20_000n * E18) / supply;
      await pairAB.approve(await router.getAddress(), ethers.MaxUint256);
      const to = deployer.address;
      await expect(
        router.removeLiquidity(a, b, liquidity, expectedA + 1n, 0, to, FAR_DEADLINE),
      ).to.be.revertedWithCustomError(router, "AetherRouter__InsufficientAAmount");
      await expect(
        router.removeLiquidity(a, b, liquidity, 0, expectedB + 1n, to, FAR_DEADLINE),
      ).to.be.revertedWithCustomError(router, "AetherRouter__InsufficientBAmount");
      // Token order passed in reverse is handled too.
      expect(
        await router.removeLiquidity.staticCall(b, a, liquidity, 0, 0, to, FAR_DEADLINE),
      ).to.deep.equal([expectedB, expectedA]);
    });

    it("removeLiquidityETH pays out the token and native currency", async () => {
      const f = await loadFixture(deployRouterPools);
      const { router, a, deployer, bob, pairAW, tokenA } = f;
      const liquidity = (await pairAW.balanceOf(deployer.address)) / 4n;
      const supply = await pairAW.totalSupply();
      const expectedToken = (liquidity * 10_000n * E18) / supply;
      const expectedEth = (liquidity * 100n * E18) / supply;
      await pairAW.approve(await router.getAddress(), liquidity);

      const tx = router.removeLiquidityETH(a, liquidity, 0, 0, bob.address, FAR_DEADLINE);
      await expect(tx).to.changeEtherBalance(bob, expectedEth);
      await expect(tx).to.changeTokenBalance(tokenA, bob, expectedToken);
      expect(await pairAW.totalSupply()).to.equal(supply - liquidity);
      await expectRouterEmpty(f);
    });

    for (const approveMax of [false, true]) {
      it(`removeLiquidityWithPermit works with no prior approve (approveMax=${approveMax})`, async () => {
        const f = await loadFixture(deployRouterPools);
        const { router, a, b, deployer, bob, pairAB, tokenA } = f;
        const routerAddress = await router.getAddress();
        expect(await pairAB.allowance(deployer.address, routerAddress)).to.equal(0n);

        const liquidity = (await pairAB.balanceOf(deployer.address)) / 3n;
        const supply = await pairAB.totalSupply();
        const deadline = BigInt(await time.latest()) + 3600n;
        const sig = await signPermit(pairAB, {
          owner: deployer,
          spender: routerAddress,
          value: approveMax ? ethers.MaxUint256 : liquidity,
          nonce: await pairAB.nonces(deployer.address),
          deadline,
        });
        const tx = router.removeLiquidityWithPermit(
          a,
          b,
          liquidity,
          0,
          0,
          bob.address,
          deadline,
          approveMax,
          sig.v,
          sig.r,
          sig.s,
        );
        await expect(tx).to.changeTokenBalance(tokenA, bob, (liquidity * 10_000n * E18) / supply);
        expect(await pairAB.allowance(deployer.address, routerAddress)).to.equal(
          approveMax ? ethers.MaxUint256 : 0n,
        );
        await expectRouterEmpty(f);
      });
    }

    it("removeLiquidityETHWithPermit works with no prior approve", async () => {
      const f = await loadFixture(deployRouterPools);
      const { router, a, deployer, bob, pairAW, tokenA } = f;
      const routerAddress = await router.getAddress();
      const liquidity = (await pairAW.balanceOf(deployer.address)) / 5n;
      const supply = await pairAW.totalSupply();
      const deadline = BigInt(await time.latest()) + 3600n;
      const sig = await signPermit(pairAW, {
        owner: deployer,
        spender: routerAddress,
        value: liquidity,
        nonce: 0n,
        deadline,
      });
      const tx = router.removeLiquidityETHWithPermit(
        a,
        liquidity,
        0,
        0,
        bob.address,
        deadline,
        false,
        sig.v,
        sig.r,
        sig.s,
      );
      await expect(tx).to.changeEtherBalance(bob, (liquidity * 100n * E18) / supply);
      await expect(tx).to.changeTokenBalance(tokenA, bob, (liquidity * 10_000n * E18) / supply);
      await expectRouterEmpty(f);
    });
  });

  // ═════════════════════════════ swaps ═════════════════════════════
  describe("swaps", () => {
    const tokenOf = (f: Pools, addr: string): MockERC20 | WETH9 => {
      const t = new Map<string, MockERC20 | WETH9>([
        [f.a, f.tokenA],
        [f.b, f.tokenB],
        [f.c, f.tokenC],
        [f.w, f.weth],
      ]).get(addr);
      if (!t) throw new Error(`unknown token ${addr}`);
      return t;
    };
    // Two- and three-token paths per variant. Pools: A/B, B/C, A/WETH.
    const P = (f: Pools) => ({
      tokens2: [f.a, f.b],
      tokens3: [f.a, f.b, f.c],
      ethIn2: [f.w, f.a],
      ethIn3: [f.w, f.a, f.b],
      ethOut2: [f.a, f.w],
      ethOut3: [f.b, f.a, f.w],
    });

    for (const hops of [2, 3] as const) {
      describe(`${hops}-token path`, () => {
        it("swapExactTokensForTokens", async () => {
          const f = await loadFixture(deployRouterPools);
          const path = hops === 2 ? P(f).tokens2 : P(f).tokens3;
          const amountIn = 10n * E18;
          const amounts = await f.router.getAmountsOut(amountIn, path);
          const tx = f.router.swapExactTokensForTokens(
            amountIn,
            last(amounts),
            path,
            f.bob.address,
            FAR_DEADLINE,
          );
          await expect(tx).to.changeTokenBalance(tokenOf(f, at(path, 0)), f.deployer, -amountIn);
          await expect(tx).to.changeTokenBalance(tokenOf(f, at(path, -1)), f.bob, last(amounts));
          await expectRouterEmpty(f);
        });

        it("swapTokensForExactTokens delivers the exact output and takes only what's needed", async () => {
          const f = await loadFixture(deployRouterPools);
          const path = hops === 2 ? P(f).tokens2 : P(f).tokens3;
          const amountOut = 5n * E18;
          const amounts = await f.router.getAmountsIn(amountOut, path);
          // A generous max: the router must still take exactly amounts[0].
          const tx = f.router.swapTokensForExactTokens(
            amountOut,
            first(amounts) * 2n,
            path,
            f.bob.address,
            FAR_DEADLINE,
          );
          await expect(tx).to.changeTokenBalance(tokenOf(f, at(path, -1)), f.bob, amountOut);
          await expect(tx).to.changeTokenBalance(
            tokenOf(f, at(path, 0)),
            f.deployer,
            -first(amounts),
          );
          await expectRouterEmpty(f);
        });

        it("swapExactETHForTokens", async () => {
          const f = await loadFixture(deployRouterPools);
          const path = hops === 2 ? P(f).ethIn2 : P(f).ethIn3;
          const value = E18;
          const amounts = await f.router.getAmountsOut(value, path);
          const tx = f.router.swapExactETHForTokens(
            last(amounts),
            path,
            f.bob.address,
            FAR_DEADLINE,
            {
              value,
            },
          );
          await expect(tx).to.changeEtherBalance(f.deployer, -value);
          await expect(tx).to.changeTokenBalance(tokenOf(f, at(path, -1)), f.bob, last(amounts));
          await expectRouterEmpty(f);
        });

        it("swapTokensForExactETH", async () => {
          const f = await loadFixture(deployRouterPools);
          const path = hops === 2 ? P(f).ethOut2 : P(f).ethOut3;
          const amountOut = E18 / 2n;
          const amounts = await f.router.getAmountsIn(amountOut, path);
          const tx = f.router.swapTokensForExactETH(
            amountOut,
            first(amounts),
            path,
            f.bob.address,
            FAR_DEADLINE,
          );
          await expect(tx).to.changeEtherBalance(f.bob, amountOut);
          await expect(tx).to.changeTokenBalance(
            tokenOf(f, at(path, 0)),
            f.deployer,
            -first(amounts),
          );
          await expectRouterEmpty(f);
        });

        it("swapExactTokensForETH", async () => {
          const f = await loadFixture(deployRouterPools);
          const path = hops === 2 ? P(f).ethOut2 : P(f).ethOut3;
          const amountIn = 20n * E18;
          const amounts = await f.router.getAmountsOut(amountIn, path);
          const tx = f.router.swapExactTokensForETH(
            amountIn,
            last(amounts),
            path,
            f.bob.address,
            FAR_DEADLINE,
          );
          await expect(tx).to.changeEtherBalance(f.bob, last(amounts));
          await expect(tx).to.changeTokenBalance(tokenOf(f, at(path, 0)), f.deployer, -amountIn);
          await expectRouterEmpty(f);
        });

        it("swapETHForExactTokens refunds the surplus native currency", async () => {
          const f = await loadFixture(deployRouterPools);
          const path = hops === 2 ? P(f).ethIn2 : P(f).ethIn3;
          const amountOut = 3n * E18;
          const amounts = await f.router.getAmountsIn(amountOut, path);
          const tx = f.router.swapETHForExactTokens(amountOut, path, f.bob.address, FAR_DEADLINE, {
            value: first(amounts) + 7n * E18, // overpay
          });
          await expect(tx).to.changeEtherBalance(f.deployer, -first(amounts));
          await expect(tx).to.changeTokenBalance(tokenOf(f, at(path, -1)), f.bob, amountOut);
          await expectRouterEmpty(f);
        });
      });
    }

    describe("slippage bounds", () => {
      it("exact-in: amountOutMin one wei above the real output reverts", async () => {
        const f = await loadFixture(deployRouterPools);
        const { router, bob } = f;
        const p = P(f);
        const to = bob.address;
        const outT = last(await router.getAmountsOut(E18, p.tokens3));
        await expect(
          router.swapExactTokensForTokens(E18, outT + 1n, p.tokens3, to, FAR_DEADLINE),
        ).to.be.revertedWithCustomError(router, "AetherRouter__InsufficientOutputAmount");

        const outE = last(await router.getAmountsOut(E18, p.ethIn2));
        await expect(
          router.swapExactETHForTokens(outE + 1n, p.ethIn2, to, FAR_DEADLINE, { value: E18 }),
        ).to.be.revertedWithCustomError(router, "AetherRouter__InsufficientOutputAmount");

        const outX = last(await router.getAmountsOut(E18, p.ethOut2));
        await expect(
          router.swapExactTokensForETH(E18, outX + 1n, p.ethOut2, to, FAR_DEADLINE),
        ).to.be.revertedWithCustomError(router, "AetherRouter__InsufficientOutputAmount");

        // And exactly the real output succeeds.
        await router.swapExactTokensForTokens(E18, outT, p.tokens3, to, FAR_DEADLINE);
      });

      it("exact-out: amountInMax (or msg.value) one wei below the real input reverts", async () => {
        const f = await loadFixture(deployRouterPools);
        const { router, bob } = f;
        const p = P(f);
        const to = bob.address;
        const inT = first(await router.getAmountsIn(E18, p.tokens3));
        await expect(
          router.swapTokensForExactTokens(E18, inT - 1n, p.tokens3, to, FAR_DEADLINE),
        ).to.be.revertedWithCustomError(router, "AetherRouter__ExcessiveInputAmount");

        const inX = first(await router.getAmountsIn(E18 / 10n, p.ethOut2));
        await expect(
          router.swapTokensForExactETH(E18 / 10n, inX - 1n, p.ethOut2, to, FAR_DEADLINE),
        ).to.be.revertedWithCustomError(router, "AetherRouter__ExcessiveInputAmount");

        const inE = first(await router.getAmountsIn(E18, p.ethIn2));
        await expect(
          router.swapETHForExactTokens(E18, p.ethIn2, to, FAR_DEADLINE, { value: inE - 1n }),
        ).to.be.revertedWithCustomError(router, "AetherRouter__ExcessiveInputAmount");

        await router.swapTokensForExactTokens(E18, inT, p.tokens3, to, FAR_DEADLINE);
      });
    });

    describe("native-currency path checks", () => {
      it("ETH-in swaps must start at WETH; ETH-out swaps must end at WETH", async () => {
        const f = await loadFixture(deployRouterPools);
        const { router, bob, a, b } = f;
        const to = bob.address;
        const bad = [a, b];
        await expect(
          router.swapExactETHForTokens(0, bad, to, FAR_DEADLINE, { value: E18 }),
        ).to.be.revertedWithCustomError(router, "AetherRouter__InvalidPath");
        await expect(
          router.swapETHForExactTokens(1, bad, to, FAR_DEADLINE, { value: E18 }),
        ).to.be.revertedWithCustomError(router, "AetherRouter__InvalidPath");
        await expect(
          router.swapExactTokensForETH(E18, 0, bad, to, FAR_DEADLINE),
        ).to.be.revertedWithCustomError(router, "AetherRouter__InvalidPath");
        await expect(
          router.swapTokensForExactETH(1, E18, bad, to, FAR_DEADLINE),
        ).to.be.revertedWithCustomError(router, "AetherRouter__InvalidPath");
      });
    });
  });
});
