import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time, setStorageAt } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import {
  deployPeriphery,
  deploySeededPair,
  deploySeededPairFeeOn,
  E18,
  SEED0,
  SEED1,
} from "./fixtures";
import { getAmountOut, MAX_UINT112, MAX_UINT256, prng, Q112, sqrt, uqPrice } from "./utils";
import type { AetherPair, MockERC20 } from "../typechain-types";

const MINIMUM_LIQUIDITY = 1000n;

async function reserves(pair: AetherPair): Promise<[bigint, bigint]> {
  const [r0, r1] = await pair.getReserves();
  return [r0, r1];
}

/** Swap `amountIn` of token0 (zeroForOne) or token1 for the max output, directly on the pair. */
async function swapExactIn(
  pair: AetherPair,
  token0: MockERC20,
  token1: MockERC20,
  amountIn: bigint,
  zeroForOne: boolean,
  to: string,
) {
  const [r0, r1] = await reserves(pair);
  const pairAddress = await pair.getAddress();
  if (zeroForOne) {
    const out = getAmountOut(amountIn, r0, r1);
    await token0.transfer(pairAddress, amountIn);
    await pair.swap(0, out, to, "0x");
    return out;
  }
  const out = getAmountOut(amountIn, r1, r0);
  await token1.transfer(pairAddress, amountIn);
  await pair.swap(out, 0, to, "0x");
  return out;
}

describe("AetherPair", () => {
  // ────────────────────────────── mint ──────────────────────────────
  describe("mint", () => {
    it("first mint sets the price, mints sqrt(k) - MINIMUM_LIQUIDITY and locks 1e3 at address(0)", async () => {
      const { factory, tokenA, tokenB, deployer } = await loadFixture(deployPeriphery);
      const [a, b] = [await tokenA.getAddress(), await tokenB.getAddress()];
      await factory.createPair(a, b);
      const pair = await ethers.getContractAt("AetherPair", await factory.getPair(a, b));
      const pairAddress = await pair.getAddress();
      const [token0, token1] = (await pair.token0()) === a ? [tokenA, tokenB] : [tokenB, tokenA];

      const amount0 = 1_000n * E18;
      const amount1 = 9_000n * E18;
      await token0.transfer(pairAddress, amount0);
      await token1.transfer(pairAddress, amount1);
      const expected = sqrt(amount0 * amount1) - MINIMUM_LIQUIDITY; // 3000e18 - 1000

      await expect(pair.mint(deployer.address))
        .to.emit(pair, "Mint")
        .withArgs(deployer.address, amount0, amount1)
        .and.to.emit(pair, "Sync")
        .withArgs(amount0, amount1)
        .and.to.emit(pair, "Transfer")
        .withArgs(ethers.ZeroAddress, ethers.ZeroAddress, MINIMUM_LIQUIDITY);

      expect(await pair.balanceOf(deployer.address)).to.equal(expected);
      expect(await pair.balanceOf(ethers.ZeroAddress)).to.equal(MINIMUM_LIQUIDITY);
      expect(await pair.totalSupply()).to.equal(3_000n * E18);
      expect(await reserves(pair)).to.deep.equal([amount0, amount1]);
      // Price is set by the deposit ratio.
      expect(uqPrice(amount1, amount0)).to.equal(9n * Q112);
    });

    it("reverts when the first deposit is too small to mint anything above MINIMUM_LIQUIDITY", async () => {
      const { factory, tokenA, tokenB, deployer } = await loadFixture(deployPeriphery);
      const [a, b] = [await tokenA.getAddress(), await tokenB.getAddress()];
      await factory.createPair(a, b);
      const pair = await ethers.getContractAt("AetherPair", await factory.getPair(a, b));
      // sqrt(1000 * 1000) - 1000 == 0
      await tokenA.transfer(await pair.getAddress(), 1000n);
      await tokenB.transfer(await pair.getAddress(), 1000n);
      await expect(pair.mint(deployer.address)).to.be.revertedWithCustomError(
        pair,
        "AetherPair__InsufficientLiquidityMinted",
      );
    });

    it("a second, balanced mint is exactly proportional", async () => {
      const { pair, pairAddress, token0, token1, bob } = await loadFixture(deploySeededPair);
      const supply = await pair.totalSupply(); // sqrt(1e4 * 4e4) e18 = 20_000e18
      expect(supply).to.equal(20_000n * E18);

      await token0.transfer(pairAddress, SEED0 / 10n);
      await token1.transfer(pairAddress, SEED1 / 10n);
      await pair.mint(bob.address);
      expect(await pair.balanceOf(bob.address)).to.equal(supply / 10n);
    });

    it("an unbalanced mint uses the worse ratio and leaves the surplus in the pool", async () => {
      const { pair, pairAddress, token0, token1, bob } = await loadFixture(deploySeededPair);
      const supply = await pair.totalSupply();

      // 10% of reserve0 but 20% of reserve1.
      const in0 = SEED0 / 10n;
      const in1 = SEED1 / 5n;
      await token0.transfer(pairAddress, in0);
      await token1.transfer(pairAddress, in1);
      await pair.mint(bob.address);

      const minted = await pair.balanceOf(bob.address);
      const worse = (in0 * supply) / SEED0; // 10%
      const better = (in1 * supply) / SEED1; // 20%
      expect(minted).to.equal(worse);
      expect(minted).to.be.lessThan(better);
      // The surplus token1 is in the reserves, credited to nobody in particular.
      expect(await reserves(pair)).to.deep.equal([SEED0 + in0, SEED1 + in1]);

      // Bob's LP is now worth less token1 than he deposited: the surplus went to all LPs.
      const [r0, r1] = await reserves(pair);
      const total = await pair.totalSupply();
      expect((minted * r0) / total).to.equal(in0);
      expect((minted * r1) / total).to.be.lessThan(in1);
    });
  });

  // ────────────────────────────── burn ──────────────────────────────
  describe("burn", () => {
    it("returns both tokens pro rata and burns the LP", async () => {
      const { pair, pairAddress, token0, token1, deployer, bob } =
        await loadFixture(deploySeededPair);
      const supply = await pair.totalSupply();
      const liquidity = supply / 4n;

      await pair.transfer(pairAddress, liquidity);
      const expected0 = (liquidity * SEED0) / supply;
      const expected1 = (liquidity * SEED1) / supply;
      await expect(pair.burn(bob.address))
        .to.emit(pair, "Burn")
        .withArgs(deployer.address, expected0, expected1, bob.address);

      expect(await token0.balanceOf(bob.address)).to.equal(10_000_000n * E18 + expected0);
      expect(await token1.balanceOf(bob.address)).to.equal(10_000_000n * E18 + expected1);
      expect(await pair.totalSupply()).to.equal(supply - liquidity);
      expect(await reserves(pair)).to.deep.equal([SEED0 - expected0, SEED1 - expected1]);
    });

    it("can't burn the whole supply: MINIMUM_LIQUIDITY stays locked", async () => {
      const { pair, pairAddress, deployer } = await loadFixture(deploySeededPair);
      const mine = await pair.balanceOf(deployer.address);
      expect(mine).to.equal((await pair.totalSupply()) - MINIMUM_LIQUIDITY);

      await pair.transfer(pairAddress, mine);
      await pair.burn(deployer.address);

      expect(await pair.totalSupply()).to.equal(MINIMUM_LIQUIDITY);
      expect(await pair.balanceOf(ethers.ZeroAddress)).to.equal(MINIMUM_LIQUIDITY);
      const [r0, r1] = await reserves(pair);
      expect(r0).to.be.greaterThan(0n);
      expect(r1).to.be.greaterThan(0n);
      // Nothing left to burn.
      await expect(pair.burn(deployer.address)).to.be.revertedWithCustomError(
        pair,
        "AetherPair__InsufficientLiquidityBurned",
      );
    });
  });

  // ────────────────────────────── swap ──────────────────────────────
  describe("swap", () => {
    it("moves the price in the direction of the trade", async () => {
      const { pair, token0, token1, bob } = await loadFixture(deploySeededPair);
      const before = uqPrice(SEED1, SEED0);
      const out = await swapExactIn(pair, token0, token1, 100n * E18, true, bob.address);
      expect(out).to.equal(getAmountOut(100n * E18, SEED0, SEED1));
      expect(await token1.balanceOf(bob.address)).to.equal(10_000_000n * E18 + out);
      const [r0, r1] = await reserves(pair);
      expect(uqPrice(r1, r0)).to.be.lessThan(before); // token0 got cheaper
    });

    it("k never decreases across 20 randomised swaps in both directions", async () => {
      const { pair, token0, token1, bob } = await loadFixture(deploySeededPair);
      const rnd = prng(0xae7e1);
      let [r0, r1] = await reserves(pair);
      for (let i = 0; i < 20; i++) {
        const zeroForOne = rnd.bool();
        const amountIn = rnd.bigint(1n, (zeroForOne ? r0 : r1) / 5n);
        await swapExactIn(pair, token0, token1, amountIn, zeroForOne, bob.address);
        const [n0, n1] = await reserves(pair);
        expect(n0 * n1, `swap #${i}`).to.be.greaterThanOrEqual(r0 * r1);
        [r0, r1] = [n0, n1];
      }
    });

    it("emits Swap with in/out amounts", async () => {
      const { pair, pairAddress, token0, deployer, bob } = await loadFixture(deploySeededPair);
      const amountIn = 50n * E18;
      const out = getAmountOut(amountIn, SEED0, SEED1);
      await token0.transfer(pairAddress, amountIn);
      await expect(pair.swap(0, out, bob.address, "0x"))
        .to.emit(pair, "Swap")
        .withArgs(deployer.address, amountIn, 0, 0, out, bob.address);
    });

    it("reverts on zero output", async () => {
      const { pair, bob } = await loadFixture(deploySeededPair);
      await expect(pair.swap(0, 0, bob.address, "0x")).to.be.revertedWithCustomError(
        pair,
        "AetherPair__InsufficientOutputAmount",
      );
    });

    it("reverts when output is >= the reserve", async () => {
      const { pair, bob } = await loadFixture(deploySeededPair);
      await expect(pair.swap(SEED0, 0, bob.address, "0x")).to.be.revertedWithCustomError(
        pair,
        "AetherPair__InsufficientLiquidity",
      );
      await expect(pair.swap(0, SEED1 + 1n, bob.address, "0x")).to.be.revertedWithCustomError(
        pair,
        "AetherPair__InsufficientLiquidity",
      );
    });

    it("reverts when nothing was paid in", async () => {
      const { pair, bob } = await loadFixture(deploySeededPair);
      await expect(pair.swap(0, E18, bob.address, "0x")).to.be.revertedWithCustomError(
        pair,
        "AetherPair__InsufficientInputAmount",
      );
    });

    it("reverts with K when the input doesn't cover the output plus fee", async () => {
      const { pair, pairAddress, token0, bob } = await loadFixture(deploySeededPair);
      const amountIn = 100n * E18;
      await token0.transfer(pairAddress, amountIn);
      const tooMuch = getAmountOut(amountIn, SEED0, SEED1) + 1n;
      await expect(pair.swap(0, tooMuch, bob.address, "0x")).to.be.revertedWithCustomError(
        pair,
        "AetherPair__K",
      );
    });

    it("reverts when `to` is one of the pair's tokens", async () => {
      const { pair, pairAddress, token0, token1 } = await loadFixture(deploySeededPair);
      await token0.transfer(pairAddress, E18);
      await expect(pair.swap(0, 1n, await token0.getAddress(), "0x")).to.be.revertedWithCustomError(
        pair,
        "AetherPair__InvalidTo",
      );
      await expect(pair.swap(0, 1n, await token1.getAddress(), "0x")).to.be.revertedWithCustomError(
        pair,
        "AetherPair__InvalidTo",
      );
    });
  });

  // ────────────────────────────── skim / sync ──────────────────────────────
  describe("skim / sync", () => {
    it("skim sends tokens sent directly to the pair to `to`, leaving reserves alone", async () => {
      const { pair, pairAddress, token0, token1, bob } = await loadFixture(deploySeededPair);
      const extra0 = 5n * E18;
      const extra1 = 7n * E18;
      await token0.transfer(pairAddress, extra0);
      await token1.transfer(pairAddress, extra1);

      const before0 = await token0.balanceOf(bob.address);
      const before1 = await token1.balanceOf(bob.address);
      await pair.skim(bob.address);
      expect((await token0.balanceOf(bob.address)) - before0).to.equal(extra0);
      expect((await token1.balanceOf(bob.address)) - before1).to.equal(extra1);
      expect(await reserves(pair)).to.deep.equal([SEED0, SEED1]);
      expect(await token0.balanceOf(pairAddress)).to.equal(SEED0);
    });

    it("sync updates reserves to pick up a direct transfer", async () => {
      const { pair, pairAddress, token1 } = await loadFixture(deploySeededPair);
      await token1.transfer(pairAddress, 3n * E18);
      await expect(pair.sync())
        .to.emit(pair, "Sync")
        .withArgs(SEED0, SEED1 + 3n * E18);
      expect(await reserves(pair)).to.deep.equal([SEED0, SEED1 + 3n * E18]);
    });
  });

  // ────────────────────────────── reentrancy / flash swaps ──────────────────────────────
  describe("flash swaps", () => {
    it("rejects re-entering swap from inside the callback (lock)", async () => {
      const { pair, pairAddress } = await loadFixture(deploySeededPair);
      const attacker = await ethers.deployContract("ReentrantCallee");
      await expect(attacker.attack(pairAddress, E18)).to.be.revertedWithCustomError(
        pair,
        "AetherPair__Locked",
      );
    });

    it("borrow and repay with the 0.3% fee in the same call succeeds; one wei short reverts", async () => {
      const { pair, pairAddress, token0 } = await loadFixture(deploySeededPair);
      const borrower = await ethers.deployContract("FlashBorrower");
      const borrowerAddress = await borrower.getAddress();

      const amount = 1_000n * E18;
      // Repaying in the borrowed token: need 997·in >= 1000·out, so in = ceil(1000·out / 997).
      const repay = (amount * 1000n + 996n) / 997n;
      const fee = repay - amount;
      // The borrower has to supply the fee itself.
      await token0.transfer(borrowerAddress, fee * 2n);

      await expect(
        borrower.borrow(pairAddress, amount, 0, repay - 1n, 0),
      ).to.be.revertedWithCustomError(pair, "AetherPair__K");

      await expect(borrower.borrow(pairAddress, amount, 0, repay, 0)).to.emit(pair, "Swap");
      const [r0, r1] = await reserves(pair);
      expect(r0).to.equal(SEED0 + fee);
      expect(r1).to.equal(SEED1);
      expect(await token0.balanceOf(borrowerAddress)).to.equal(fee);
    });
  });

  // ────────────────────────────── oracle ──────────────────────────────
  describe("price oracle", () => {
    it("price0/1CumulativeLast advance by price × elapsed over several blocks", async () => {
      const { pair, token0, bob } = await loadFixture(deploySeededPair);
      const [, , t0] = await pair.getReserves();
      let expected0 = 0n;
      let expected1 = 0n;
      let last = BigInt(t0);
      let [r0, r1] = await reserves(pair);

      const step = async (dt: bigint, action: () => Promise<unknown>) => {
        await time.setNextBlockTimestamp(last + dt);
        await action();
        // The accumulators use the reserves from *before* this block.
        expected0 += uqPrice(r1, r0) * dt;
        expected1 += uqPrice(r0, r1) * dt;
        last += dt;
        [r0, r1] = await reserves(pair);
        expect(await pair.price0CumulativeLast()).to.equal(expected0);
        expect(await pair.price1CumulativeLast()).to.equal(expected1);
        expect((await pair.getReserves())[2]).to.equal(last);
      };

      // Price 4 (and 1/4) exactly for the first two windows.
      await step(10n, () => pair.sync());
      expect(await pair.price0CumulativeLast()).to.equal(4n * Q112 * 10n);
      expect(await pair.price1CumulativeLast()).to.equal((Q112 / 4n) * 10n);
      await step(25n, () => pair.sync());
      // A swap changes the price; the next window must use the new reserves. The token
      // transfer doesn't touch the pair, so only the swap's block (pinned) matters.
      const amountIn = 500n * E18;
      const out = getAmountOut(amountIn, r0, r1);
      await token0.transfer(await pair.getAddress(), amountIn);
      await step(6n, () => pair.swap(0, out, bob.address, "0x"));
      await step(100n, () => pair.sync());
      await step(1n, () => pair.sync());

      // The TWAP over the last window equals the spot price during it.
      const c0 = await pair.price0CumulativeLast();
      await step(50n, () => pair.sync());
      expect(((await pair.price0CumulativeLast()) - c0) / 50n).to.equal(uqPrice(r1, r0));
    });

    it("accumulates at most once per block", async () => {
      const { pair } = await loadFixture(deploySeededPair);
      const [, , tLast] = await pair.getReserves();
      const c0 = await pair.price0CumulativeLast();
      // Three syncs mined in ONE block, 3 s after the last update: the first adds price·3,
      // the other two see elapsed = 0 and add nothing.
      await ethers.provider.send("evm_setAutomine", [false]);
      try {
        await pair.sync();
        await pair.sync();
        await pair.sync();
        await time.setNextBlockTimestamp(BigInt(tLast) + 3n);
        await ethers.provider.send("evm_mine", []);
      } finally {
        await ethers.provider.send("evm_setAutomine", [true]);
      }
      expect((await pair.getReserves())[2]).to.equal(BigInt(tLast) + 3n);
      expect(await pair.price0CumulativeLast()).to.equal(c0 + uqPrice(SEED1, SEED0) * 3n);
    });

    it("the accumulator wraps past type(uint256).max and the TWAP delta is still correct", async () => {
      const { pair, pairAddress } = await loadFixture(deploySeededPair);

      // Find the storage slot of price0CumulativeLast by checking it against the getter.
      await time.increase(7);
      await pair.sync();
      const PRICE0_SLOT = 7n;
      expect(BigInt(await ethers.provider.getStorage(pairAddress, PRICE0_SLOT))).to.equal(
        await pair.price0CumulativeLast(),
      );

      const price0 = uqPrice(SEED1, SEED0); // 4 · 2**112
      const elapsed = 10n;
      // Start just below the top so that adding price0·elapsed must wrap.
      const start = MAX_UINT256 - price0 * 3n;
      await setStorageAt(pairAddress, PRICE0_SLOT, ethers.toBeHex(start, 32));
      expect(await pair.price0CumulativeLast()).to.equal(start);

      const [, , tLast] = await pair.getReserves();
      await time.setNextBlockTimestamp(BigInt(tLast) + elapsed);
      await pair.sync(); // would panic (0x11) here if the accumulation were checked

      const end = await pair.price0CumulativeLast();
      expect(end).to.be.lessThan(start); // it wrapped
      expect(end).to.equal((start + price0 * elapsed) % 2n ** 256n);
      // Oracles subtract modulo 2**256, which recovers the true TWAP.
      const delta = (end - start + 2n ** 256n) % 2n ** 256n;
      expect(delta / elapsed).to.equal(price0);
    });
  });

  // ────────────────────────────── protocol fee ──────────────────────────────
  describe("protocol fee", () => {
    async function doSwaps(f: Awaited<ReturnType<typeof deploySeededPair>>) {
      await swapExactIn(f.pair, f.token0, f.token1, 1_000n * E18, true, f.bob.address);
      await swapExactIn(f.pair, f.token0, f.token1, 4_000n * E18, false, f.bob.address);
      await swapExactIn(f.pair, f.token0, f.token1, 2_500n * E18, true, f.bob.address);
    }

    it("with feeTo unset, nothing is minted to anyone and kLast stays 0", async () => {
      const f = await loadFixture(deploySeededPair);
      expect(await f.factory.feeTo()).to.equal(ethers.ZeroAddress);
      await doSwaps(f);
      const supplyBefore = await f.pair.totalSupply();

      await f.token0.transfer(f.pairAddress, E18);
      await f.token1.transfer(f.pairAddress, 4n * E18);
      const tx = await f.pair.mint(f.other.address);
      const minted = await f.pair.balanceOf(f.other.address);
      expect(await f.pair.totalSupply()).to.equal(supplyBefore + minted);
      // Only one LP Transfer (to `other`), no fee mint.
      const receipt = await tx.wait();
      if (!receipt) throw new Error("no receipt");
      const transfers = receipt.logs
        .map((l) => f.pair.interface.parseLog(l))
        .filter((e) => e?.name === "Transfer");
      expect(transfers).to.have.length(1);
      expect(await f.pair.kLast()).to.equal(0n);
    });

    it("with feeTo set, mints LP to feeTo worth 1/6 of the growth in sqrt(k)", async () => {
      const f = await loadFixture(deploySeededPairFeeOn);
      const kLast = await f.pair.kLast();
      expect(kLast).to.equal(SEED0 * SEED1);
      await doSwaps(f);

      const [r0, r1] = await reserves(f.pair);
      const rootK = sqrt(r0 * r1);
      const rootKLast = sqrt(kLast);
      expect(rootK).to.be.greaterThan(rootKLast);
      const supply = await f.pair.totalSupply();
      const expectedFee = (supply * (rootK - rootKLast)) / (rootK * 5n + rootKLast);

      // Any liquidity event triggers the fee: here, a small burn.
      await f.pair.transfer(f.pairAddress, E18);
      await f.pair.burn(f.deployer.address);
      const feeLp = await f.pair.balanceOf(f.feeRecipient.address);
      expect(feeLp).to.equal(expectedFee);

      // Sanity check on the "1/6": the fee LP's share of sqrt(k) is ~1/6 of the growth.
      const feeValue = (feeLp * rootK) / (supply + feeLp);
      const growth = rootK - rootKLast;
      expect(feeValue * 6n).to.be.closeTo(growth, growth / 1_000_000n);

      // kLast now tracks the post-burn reserves.
      const [n0, n1] = await reserves(f.pair);
      expect(await f.pair.kLast()).to.equal(n0 * n1);
    });

    it("no growth means no fee", async () => {
      const f = await loadFixture(deploySeededPairFeeOn);
      await f.token0.transfer(f.pairAddress, SEED0 / 100n);
      await f.token1.transfer(f.pairAddress, SEED1 / 100n);
      await f.pair.mint(f.other.address);
      expect(await f.pair.balanceOf(f.feeRecipient.address)).to.equal(0n);
    });

    it("burning all withdrawable LP leaves kLast = residual k; it resets to 0 once the fee is turned off", async () => {
      const f = await loadFixture(deploySeededPairFeeOn);
      await doSwaps(f);

      // Burn everything the deployer holds (the "burn-to-empty" the pair allows).
      await f.pair.transfer(f.pairAddress, await f.pair.balanceOf(f.deployer.address));
      await f.pair.burn(f.deployer.address);
      const [r0, r1] = await reserves(f.pair);
      // The pool can't be fully emptied (MINIMUM_LIQUIDITY + fee LP remain), so kLast is the
      // product of what's left, not 0.
      expect(r0 * r1).to.be.greaterThan(0n);
      expect(await f.pair.kLast()).to.equal(r0 * r1);

      // Turn the fee off. The next liquidity event clears kLast, so growth while the fee was
      // off is never charged if it's turned back on.
      await f.factory.setFeeTo(ethers.ZeroAddress);
      await f.token0.transfer(f.pairAddress, r0);
      await f.token1.transfer(f.pairAddress, r1);
      await f.pair.mint(f.other.address);
      expect(await f.pair.kLast()).to.equal(0n);
    });
  });

  // ────────────────────────────── overflow ──────────────────────────────
  describe("uint112 bounds", () => {
    it("a reserve of exactly type(uint112).max is accepted; one more reverts with Overflow", async () => {
      const { factory, tokenA, tokenB, deployer } = await loadFixture(deployPeriphery);
      const [a, b] = [await tokenA.getAddress(), await tokenB.getAddress()];
      await factory.createPair(a, b);
      const pair = await ethers.getContractAt("AetherPair", await factory.getPair(a, b));
      const pairAddress = await pair.getAddress();
      await tokenA.mint(deployer.address, MAX_UINT112 + 1n);

      await tokenA.transfer(pairAddress, MAX_UINT112);
      await tokenB.transfer(pairAddress, E18);
      await pair.mint(deployer.address);

      await tokenA.transfer(pairAddress, 1n);
      await expect(pair.sync()).to.be.revertedWithCustomError(pair, "AetherPair__Overflow");
    });

    it("a mint that pushes a reserve past type(uint112).max reverts", async () => {
      const { factory, tokenA, tokenB, deployer } = await loadFixture(deployPeriphery);
      const [a, b] = [await tokenA.getAddress(), await tokenB.getAddress()];
      await factory.createPair(a, b);
      const pair = await ethers.getContractAt("AetherPair", await factory.getPair(a, b));
      const pairAddress = await pair.getAddress();
      await tokenA.mint(deployer.address, MAX_UINT112 + 1n);

      await tokenA.transfer(pairAddress, MAX_UINT112 + 1n);
      await tokenB.transfer(pairAddress, E18);
      await expect(pair.mint(deployer.address)).to.be.revertedWithCustomError(
        pair,
        "AetherPair__Overflow",
      );
    });
  });
});
