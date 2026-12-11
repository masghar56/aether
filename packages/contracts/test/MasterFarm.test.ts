import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, mine } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { at, getSigners } from "./helpers";
import { E18 } from "./fixtures";
import { prng } from "./utils";
import type { MasterFarm, MockERC20, TestToken } from "../typechain-types";

/** 10 AETH per block: divisible by every allocPoint total used below, so expectations are exact. */
const RPB = 10n * E18;
const FUNDING = 10_000_000n * E18;
const STAKE_FUNDS = 1_000_000n * E18;

const blockNumber = async () => BigInt(await ethers.provider.getBlockNumber());

async function baseFarm(startOffset: bigint, fund: bigint) {
  const [owner, alice, bob, carol, dave] = await getSigners(5);
  const aeth: TestToken = await ethers.deployContract("TestToken", ["Aether", "AETH", 18]);
  const start = (await blockNumber()) + startOffset;
  const farm: MasterFarm = await ethers.deployContract("MasterFarm", [
    await aeth.getAddress(),
    RPB,
    start,
  ]);
  const farmAddress = await farm.getAddress();
  if (fund > 0n) await aeth.mint(farmAddress, fund);

  const lps: MockERC20[] = [];
  for (const sym of ["LP0", "LP1", "LP2"]) {
    const lp = await ethers.deployContract("MockERC20", [sym, sym, 18]);
    for (const u of [alice, bob, carol, dave]) {
      await lp.mint(u.address, STAKE_FUNDS);
      await lp.connect(u).approve(farmAddress, ethers.MaxUint256);
    }
    lps.push(lp);
  }
  const [lp0, lp1, lp2] = [at(lps, 0), at(lps, 1), at(lps, 2)];
  return { owner, alice, bob, carol, dave, aeth, farm, farmAddress, lp0, lp1, lp2, start };
}

/** Rewards started (startBlock in the past), farm funded. */
const deployFarm = () => baseFarm(-1n, FUNDING);
/** startBlock 100 blocks ahead (setup uses ~30), farm funded. */
const deployFarmDelayed = () => baseFarm(100n, FUNDING);
/** Rewards started, farm holds only 5 AETH (half a block's emission). */
const deployFarmUnderfunded = () => baseFarm(-1n, 5n * E18);

describe("MasterFarm", () => {
  describe("admin", () => {
    it("stores reward token, rate and start block", async () => {
      const { farm, aeth, start } = await loadFixture(deployFarm);
      expect(await farm.rewardToken()).to.equal(await aeth.getAddress());
      expect(await farm.rewardPerBlock()).to.equal(RPB);
      expect(await farm.startBlock()).to.equal(start);
      expect(await farm.poolLength()).to.equal(0n);
    });

    it("add registers a pool and emits PoolAdded; a duplicate LP reverts", async () => {
      const { farm, lp0 } = await loadFixture(deployFarm);
      const lp = await lp0.getAddress();
      await expect(farm.add(5, lp)).to.emit(farm, "PoolAdded").withArgs(0, lp, 5);
      expect(await farm.isLpRegistered(lp)).to.equal(true);
      expect(await farm.totalAllocPoint()).to.equal(5n);
      await expect(farm.add(1, lp)).to.be.revertedWithCustomError(
        farm,
        "MasterFarm__DuplicatePool",
      );
    });

    it("rejects the reward token and address(0) as LP tokens", async () => {
      const { farm, aeth } = await loadFixture(deployFarm);
      await expect(farm.add(1, await aeth.getAddress())).to.be.revertedWithCustomError(
        farm,
        "MasterFarm__RewardTokenNotAllowed",
      );
      await expect(farm.add(1, ethers.ZeroAddress)).to.be.revertedWithCustomError(
        farm,
        "MasterFarm__ZeroAddress",
      );
    });

    it("rejects a zero reward token at construction", async () => {
      await expect(
        ethers.deployContract("MasterFarm", [ethers.ZeroAddress, RPB, 0]),
      ).to.be.revertedWithCustomError(
        await ethers.getContractFactory("MasterFarm"),
        "MasterFarm__ZeroAddress",
      );
    });

    it("add / set / setRewardPerBlock are owner-only", async () => {
      const { farm, lp0, alice } = await loadFixture(deployFarm);
      await expect(farm.connect(alice).add(1, await lp0.getAddress()))
        .to.be.revertedWithCustomError(farm, "OwnableUnauthorizedAccount")
        .withArgs(alice.address);
      await farm.add(1, await lp0.getAddress());
      await expect(farm.connect(alice).set(0, 2)).to.be.revertedWithCustomError(
        farm,
        "OwnableUnauthorizedAccount",
      );
      await expect(farm.connect(alice).setRewardPerBlock(1)).to.be.revertedWithCustomError(
        farm,
        "OwnableUnauthorizedAccount",
      );
    });

    it("set / setRewardPerBlock emit their events; unknown pids revert", async () => {
      const { farm, lp0 } = await loadFixture(deployFarm);
      await farm.add(1, await lp0.getAddress());
      await expect(farm.set(0, 4)).to.emit(farm, "AllocPointSet").withArgs(0, 1, 4);
      expect(await farm.totalAllocPoint()).to.equal(4n);
      await expect(farm.setRewardPerBlock(RPB * 2n))
        .to.emit(farm, "RewardPerBlockSet")
        .withArgs(RPB, RPB * 2n);
      // Lazy, so each call is only created when it's awaited.
      for (const call of [
        () => farm.set(9, 1),
        () => farm.updatePool(9),
        () => farm.pendingReward(9, ethers.ZeroAddress),
        () => farm.deposit(9, 1),
        () => farm.withdraw(9, 0),
        () => farm.harvest(9),
        () => farm.emergencyWithdraw(9),
      ]) {
        await expect(call()).to.be.revertedWithCustomError(farm, "MasterFarm__InvalidPool");
      }
    });
  });

  describe("single pool", () => {
    it("stake, mine N blocks: pending = rewardPerBlock·N; harvest pays and zeroes it; withdraw pays and returns the LP", async () => {
      const { farm, aeth, lp0, alice } = await loadFixture(deployFarm);
      await farm.add(1, await lp0.getAddress());
      const stake = 100n * E18;
      await expect(farm.connect(alice).deposit(0, stake))
        .to.emit(farm, "Deposit")
        .withArgs(alice.address, 0, stake);
      expect(await farm.pendingReward(0, alice.address)).to.equal(0n);

      const N = 10n;
      await mine(N);
      expect(await farm.pendingReward(0, alice.address)).to.equal(RPB * N);

      // The harvest tx is mined one block later, so it pays N + 1 blocks.
      await expect(farm.connect(alice).harvest(0))
        .to.emit(farm, "Harvest")
        .withArgs(alice.address, 0, RPB * (N + 1n));
      expect(await aeth.balanceOf(alice.address)).to.equal(RPB * (N + 1n));
      expect(await farm.pendingReward(0, alice.address)).to.equal(0n);

      await mine(4);
      const lpBefore = await lp0.balanceOf(alice.address);
      await expect(farm.connect(alice).withdraw(0, stake))
        .to.emit(farm, "Withdraw")
        .withArgs(alice.address, 0, stake);
      expect(await aeth.balanceOf(alice.address)).to.equal(RPB * (N + 1n + 5n));
      expect(await lp0.balanceOf(alice.address)).to.equal(lpBefore + stake);
      expect((await farm.userInfo(0, alice.address)).amount).to.equal(0n);
      expect((await farm.poolInfo(0)).totalStaked).to.equal(0n);
    });

    it("deposit(0) acts as a harvest; withdraw(0) too; over-withdrawing reverts", async () => {
      const { farm, aeth, lp0, alice } = await loadFixture(deployFarm);
      await farm.add(1, await lp0.getAddress());
      await farm.connect(alice).deposit(0, E18);
      await farm.connect(alice).deposit(0, 0); // +1 block
      expect(await aeth.balanceOf(alice.address)).to.equal(RPB);
      await farm.connect(alice).withdraw(0, 0); // +1 block
      expect(await aeth.balanceOf(alice.address)).to.equal(RPB * 2n);
      await expect(farm.connect(alice).withdraw(0, E18 + 1n)).to.be.revertedWithCustomError(
        farm,
        "MasterFarm__InsufficientStake",
      );
      // Harvesting with nothing staked is a no-op.
      await farm.connect(alice).withdraw(0, E18);
      await expect(farm.connect(alice).harvest(0)).to.not.emit(farm, "Harvest");
    });

    it("blocks with nothing staked emit nothing (rewards don't pile up for the next staker)", async () => {
      const { farm, lp0, alice } = await loadFixture(deployFarm);
      await farm.add(1, await lp0.getAddress());
      await mine(20);
      await farm.connect(alice).deposit(0, E18);
      await mine(3);
      expect(await farm.pendingReward(0, alice.address)).to.equal(RPB * 3n);
    });
  });

  describe("two stakers", () => {
    it("split rewards by share; a mid-stream joiner doesn't dilute earlier blocks", async () => {
      const { farm, lp0, alice, bob } = await loadFixture(deployFarm);
      await farm.add(1, await lp0.getAddress());

      await farm.connect(alice).deposit(0, 100n * E18);
      const a = await blockNumber();
      await mine(4);
      await farm.connect(bob).deposit(0, 300n * E18);
      const b = await blockNumber();

      // Right after Bob joins, Alice has all of blocks a..b and nothing was taken back.
      expect(await farm.pendingReward(0, alice.address)).to.equal(RPB * (b - a));
      expect(await farm.pendingReward(0, bob.address)).to.equal(0n);

      await mine(8);
      const t = await blockNumber();
      expect(await farm.pendingReward(0, alice.address)).to.equal(
        RPB * (b - a) + (RPB * (t - b)) / 4n,
      );
      expect(await farm.pendingReward(0, bob.address)).to.equal((RPB * (t - b) * 3n) / 4n);
    });
  });

  describe("two pools", () => {
    it("allocPoints 3:1, then set() flips them: each period is priced with its own weights", async () => {
      const { farm, lp0, lp1, alice, bob, start } = await loadFixture(deployFarmDelayed);
      await farm.add(3, await lp0.getAddress());
      await farm.add(1, await lp1.getAddress());
      await farm.connect(alice).deposit(0, 100n * E18);
      await farm.connect(bob).deposit(1, 100n * E18);

      // Nothing accrues before startBlock.
      await mine(start - (await blockNumber()));
      expect(await blockNumber()).to.equal(start);
      expect(await farm.pendingReward(0, alice.address)).to.equal(0n);
      expect(await farm.pendingReward(1, bob.address)).to.equal(0n);

      await mine(8);
      expect(await farm.pendingReward(0, alice.address)).to.equal((RPB * 8n * 3n) / 4n);
      expect(await farm.pendingReward(1, bob.address)).to.equal((RPB * 8n) / 4n);

      // Flip to 1:3, with both set() calls in the same block S.
      await ethers.provider.send("evm_setAutomine", [false]);
      try {
        await farm.set(0, 1);
        await farm.set(1, 3);
        await mine(1);
      } finally {
        await ethers.provider.send("evm_setAutomine", [true]);
      }
      const s = await blockNumber();
      await mine(12);
      const t = await blockNumber();

      expect(await farm.pendingReward(0, alice.address)).to.equal(
        (RPB * (s - start) * 3n) / 4n + (RPB * (t - s) * 1n) / 4n,
      );
      expect(await farm.pendingReward(1, bob.address)).to.equal(
        (RPB * (s - start) * 1n) / 4n + (RPB * (t - s) * 3n) / 4n,
      );
    });

    it("setRewardPerBlock only affects blocks after it", async () => {
      const { farm, lp0, alice } = await loadFixture(deployFarm);
      await farm.add(1, await lp0.getAddress());
      await farm.connect(alice).deposit(0, E18);
      const d = await blockNumber();
      await mine(5);
      await farm.setRewardPerBlock(RPB * 3n);
      const s = await blockNumber();
      await mine(4);
      const t = await blockNumber();
      expect(await farm.pendingReward(0, alice.address)).to.equal(
        RPB * (s - d) + RPB * 3n * (t - s),
      );
    });

    it("pools with total allocPoint 0 accrue nothing (no division by zero)", async () => {
      const { farm, lp0, alice } = await loadFixture(deployFarm);
      await farm.add(0, await lp0.getAddress());
      await farm.connect(alice).deposit(0, E18);
      await mine(5);
      expect(await farm.pendingReward(0, alice.address)).to.equal(0n);
      await farm.massUpdatePools();
      expect(await farm.pendingReward(0, alice.address)).to.equal(0n);
    });
  });

  describe("startBlock", () => {
    it("deposits before startBlock accrue nothing until it passes", async () => {
      const { farm, lp0, alice, start } = await loadFixture(deployFarmDelayed);
      await farm.add(1, await lp0.getAddress());
      expect((await farm.poolInfo(0)).lastRewardBlock).to.equal(start);
      await farm.connect(alice).deposit(0, E18);
      await mine(start - 1n - (await blockNumber()));
      expect(await farm.pendingReward(0, alice.address)).to.equal(0n);
      await farm.updatePool(0); // mined at startBlock: still nothing
      expect(await farm.pendingReward(0, alice.address)).to.equal(0n);
      await mine(3);
      expect(await farm.pendingReward(0, alice.address)).to.equal(RPB * 3n);
    });
  });

  describe("emergencyWithdraw", () => {
    it("returns the LP, forfeits pending reward, and leaves everyone else's accounting exact", async () => {
      const { farm, farmAddress, aeth, lp0, alice, bob } = await loadFixture(deployFarm);
      await farm.add(1, await lp0.getAddress());
      await farm.connect(alice).deposit(0, 100n * E18);
      const a = await blockNumber();
      await farm.connect(bob).deposit(0, 100n * E18);
      const b = await blockNumber();
      await mine(6);

      const lpBefore = await lp0.balanceOf(alice.address);
      await expect(farm.connect(alice).emergencyWithdraw(0))
        .to.emit(farm, "EmergencyWithdraw")
        .withArgs(alice.address, 0, 100n * E18);
      const e = await blockNumber();

      expect(await lp0.balanceOf(alice.address)).to.equal(lpBefore + 100n * E18);
      expect(await aeth.balanceOf(alice.address)).to.equal(0n); // forfeited
      expect(await farm.pendingReward(0, alice.address)).to.equal(0n);
      expect(await farm.userInfo(0, alice.address)).to.deep.equal([0n, 0n]);

      // Bob earned exactly half of every block from his deposit up to the emergency block,
      // and must not pick up Alice's forfeited share of those blocks.
      const bobAtE = (RPB * (e - b)) / 2n;
      expect(await farm.pendingReward(0, bob.address)).to.equal(bobAtE);
      // From then on he's the only staker and earns the full rate.
      await mine(5);
      expect(await farm.pendingReward(0, bob.address)).to.equal(bobAtE + RPB * 5n);

      const pool = await farm.poolInfo(0);
      expect(pool.totalStaked).to.equal(100n * E18);
      expect(await lp0.balanceOf(farmAddress)).to.equal(pool.totalStaked);
      expect(a).to.be.lessThan(b);
    });
  });

  describe("funding", () => {
    it("an underfunded farm pays what it has and emits RewardShortfall", async () => {
      const { farm, farmAddress, aeth, lp0, alice } = await loadFixture(deployFarmUnderfunded);
      await farm.add(1, await lp0.getAddress());
      await farm.connect(alice).deposit(0, E18);
      await mine(2);
      // Harvest at deposit+3: requests 3 blocks of reward, the farm only has 5 AETH.
      await expect(farm.connect(alice).harvest(0))
        .to.emit(farm, "RewardShortfall")
        .withArgs(alice.address, RPB * 3n, 5n * E18)
        .and.to.emit(farm, "Harvest")
        .withArgs(alice.address, 0, 5n * E18);
      expect(await aeth.balanceOf(alice.address)).to.equal(5n * E18);
      expect(await aeth.balanceOf(farmAddress)).to.equal(0n);
      // The shortfall is forfeited, not owed: pending restarts from zero.
      expect(await farm.pendingReward(0, alice.address)).to.equal(0n);
      // With an empty farm, harvests pay nothing but still report the shortfall.
      await mine(1);
      await expect(farm.connect(alice).harvest(0))
        .to.emit(farm, "RewardShortfall")
        .withArgs(alice.address, RPB * 2n, 0n);
    });
  });

  describe("randomised (100 ops, 3 pools, 4 users)", () => {
    const SEED = Number(process.env.AETHER_FUZZ_SEED ?? 0xfa53);

    it(`total paid never exceeds rewardPerBlock × elapsed blocks (seed 0x${SEED.toString(16)})`, async () => {
      const f = await loadFixture(deployFarm);
      const { farm, farmAddress, aeth } = f;
      const lps = [f.lp0, f.lp1, f.lp2];
      const users = [f.alice, f.bob, f.carol, f.dave];
      for (const [i, lp] of lps.entries()) await farm.add(i + 1, await lp.getAddress()); // 1:2:3
      const emissionStart = await blockNumber(); // pools exist from here on
      const rnd = prng(SEED);
      let paid = 0n;
      const counts = { deposit: 0, withdraw: 0, harvest: 0 };

      for (let i = 0; i < 100; i++) {
        const user = at(users, rnd.int(users.length));
        const pid = rnd.int(lps.length);
        const staked = (await farm.userInfo(pid, user.address)).amount;
        const before = await aeth.balanceOf(user.address);
        const op = staked === 0n ? 0 : rnd.int(3);
        if (op === 0) {
          await farm.connect(user).deposit(pid, rnd.bigint(E18, 1_000n * E18));
          counts.deposit++;
        } else if (op === 1) {
          await farm.connect(user).withdraw(pid, (staked * BigInt(1 + rnd.int(100))) / 100n);
          counts.withdraw++;
        } else {
          await farm.connect(user).harvest(pid);
          counts.harvest++;
        }
        if (rnd.int(4) === 0) await mine(1 + rnd.int(5)); // let time pass sometimes

        paid += (await aeth.balanceOf(user.address)) - before;
        const emitted = RPB * ((await blockNumber()) - emissionStart);
        const ctx = `op #${i} seed 0x${SEED.toString(16)}`;
        expect(paid, ctx).to.be.lessThanOrEqual(emitted);
        expect(await aeth.balanceOf(farmAddress), ctx).to.equal(FUNDING - paid);
        // Each pool's totalStaked matches the LP the farm actually holds.
        const pool = await farm.poolInfo(pid);
        expect(await at(lps, pid).balanceOf(farmAddress), ctx).to.equal(pool.totalStaked);
      }

      // Paid + still-pending can't exceed emission either.
      let pending = 0n;
      for (let pid = 0; pid < lps.length; pid++) {
        for (const u of users) pending += await farm.pendingReward(pid, u.address);
      }
      expect(paid + pending).to.be.lessThanOrEqual(RPB * ((await blockNumber()) - emissionStart));
      expect(counts.deposit).to.be.greaterThan(10);
      expect(counts.withdraw).to.be.greaterThan(10);
      expect(counts.harvest).to.be.greaterThan(10);
      console.log(`      ops: ${JSON.stringify(counts)}, paid ${ethers.formatEther(paid)} AETH`);
    });
  });
});
