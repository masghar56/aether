import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { deploySeededPairFeeOn, E18 } from "./fixtures";
import { getAmountOut, prng } from "./utils";
import { at } from "./helpers";

/**
 * Stateful fuzz: 200 random operations (mint / burn / swap either way) by 3 users on one pair
 * with the protocol fee ON (so fee mints are part of the accounting). After every step:
 *   1. reserves == token balances held by the pair (nothing un-synced is left behind)
 *   2. k = r0·r1 never decreases, except across a burn
 *   3. totalSupply == sum of every LP holder's balance (users, feeTo, address(0), the pair)
 *   4. kLast == r0·r1 right after any mint/burn (the fee is on)
 * Override the seed with AETHER_FUZZ_SEED to explore other sequences.
 */
describe("Invariants (stateful fuzz, 200 ops)", () => {
  const SEED = Number(process.env.AETHER_FUZZ_SEED ?? 0xae7e7);
  const OPS = 200;

  it(`holds for seed 0x${SEED.toString(16)}`, async () => {
    const f = await loadFixture(deploySeededPairFeeOn);
    const { pair, pairAddress, token0, token1, deployer, other, bob, feeRecipient } = f;
    const users = [deployer, other, bob];
    const holders = [
      ...users.map((u) => u.address),
      feeRecipient.address,
      ethers.ZeroAddress,
      pairAddress,
    ];
    const rnd = prng(SEED);
    const counts = { mint: 0, burn: 0, swap0: 0, swap1: 0, skipped: 0 };

    const reserves = async () => {
      const [r0, r1] = await pair.getReserves();
      return [r0, r1] as const;
    };
    let [r0, r1] = await reserves();

    for (let i = 0; i < OPS; i++) {
      const user = at(users, rnd.int(users.length));
      const op = rnd.int(4); // 0 mint, 1 burn, 2 swap 0→1, 3 swap 1→0
      const kBefore = r0 * r1;
      const ctx = `op #${i} (${["mint", "burn", "swap0", "swap1"][op]}) seed 0x${SEED.toString(16)}`;

      if (op === 0) {
        // Roughly at the pool ratio, skewed up to ±20% so the surplus path gets exercised too.
        const amount0 = rnd.bigint(E18 / 100n, r0 / 10n);
        const skew = 80n + BigInt(rnd.int(41)); // 80..120 %
        const amount1 = (((amount0 * r1) / r0) * skew) / 100n + 1n;
        await token0.connect(user).transfer(pairAddress, amount0);
        await token1.connect(user).transfer(pairAddress, amount1);
        await pair.connect(user).mint(user.address);
        counts.mint++;
      } else if (op === 1) {
        const lp = await pair.balanceOf(user.address);
        if (lp === 0n) {
          counts.skipped++;
          continue;
        }
        const liquidity = (lp * BigInt(1 + rnd.int(100))) / 100n;
        await pair.connect(user).transfer(pairAddress, liquidity);
        await pair.connect(user).burn(user.address);
        counts.burn++;
      } else {
        const zeroForOne = op === 2;
        const [rIn, rOut] = zeroForOne ? [r0, r1] : [r1, r0];
        const amountIn = rnd.bigint(1_000n, rIn / 4n);
        const out = getAmountOut(amountIn, rIn, rOut);
        if (out === 0n) {
          counts.skipped++;
          continue;
        }
        await (zeroForOne ? token0 : token1).connect(user).transfer(pairAddress, amountIn);
        await pair
          .connect(user)
          .swap(zeroForOne ? 0n : out, zeroForOne ? out : 0n, user.address, "0x");
        counts[zeroForOne ? "swap0" : "swap1"]++;
      }

      [r0, r1] = await reserves();
      // 1. reserves match balances
      expect(await token0.balanceOf(pairAddress), ctx).to.equal(r0);
      expect(await token1.balanceOf(pairAddress), ctx).to.equal(r1);
      // 2. k is monotonic except across burns
      if (op !== 1) expect(r0 * r1, ctx).to.be.greaterThanOrEqual(kBefore);
      else expect(r0 * r1, ctx).to.be.lessThan(kBefore);
      // 3. LP supply accounting
      let sum = 0n;
      for (const h of holders) sum += await pair.balanceOf(h);
      expect(await pair.totalSupply(), ctx).to.equal(sum);
      expect(await pair.balanceOf(pairAddress), ctx).to.equal(0n);
      // 4. kLast tracks liquidity events while the fee is on
      if (op <= 1) expect(await pair.kLast(), ctx).to.equal(r0 * r1);
    }

    // Make sure the run actually exercised every operation, and the fee accrued.
    expect(counts.mint).to.be.greaterThan(20);
    expect(counts.burn).to.be.greaterThan(20);
    expect(counts.swap0).to.be.greaterThan(20);
    expect(counts.swap1).to.be.greaterThan(20);
    expect(await pair.balanceOf(feeRecipient.address)).to.be.greaterThan(0n);
    console.log(`      ops: ${JSON.stringify(counts)}`);
  });
});
