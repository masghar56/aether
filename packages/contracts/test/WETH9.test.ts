import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { getSigners } from "./helpers";

describe("WETH9", () => {
  async function deployWeth() {
    const [user] = await getSigners(1);
    const weth = await ethers.deployContract("WETH9", ["Wrapped Ether", "WETH"]);
    return { weth, user };
  }

  it("has the given name/symbol and 18 decimals", async () => {
    const { weth } = await loadFixture(deployWeth);
    expect(await weth.name()).to.equal("Wrapped Ether");
    expect(await weth.symbol()).to.equal("WETH");
    expect(await weth.decimals()).to.equal(18n);
  });

  it("deposit -> withdraw round-trips native currency 1:1", async () => {
    const { weth, user } = await loadFixture(deployWeth);
    const amount = ethers.parseEther("1.5");
    const wethAddress = await weth.getAddress();

    await expect(weth.deposit({ value: amount }))
      .to.emit(weth, "Deposit")
      .withArgs(user.address, amount);
    expect(await weth.balanceOf(user.address)).to.equal(amount);
    expect(await weth.totalSupply()).to.equal(amount);
    expect(await ethers.provider.getBalance(wethAddress)).to.equal(amount);

    // Async matchers can't be chained, so assert the event and the balance changes separately
    // on the same transaction.
    const tx = weth.withdraw(amount);
    await expect(tx).to.emit(weth, "Withdrawal").withArgs(user.address, amount);
    await expect(tx).to.changeEtherBalances([user, weth], [amount, -amount]);
    expect(await weth.balanceOf(user.address)).to.equal(0n);
    expect(await weth.totalSupply()).to.equal(0n);
  });

  it("sending native currency directly wraps it (receive)", async () => {
    const { weth, user } = await loadFixture(deployWeth);
    await user.sendTransaction({ to: await weth.getAddress(), value: 42n });
    expect(await weth.balanceOf(user.address)).to.equal(42n);
  });

  it("cannot withdraw more than the balance", async () => {
    const { weth } = await loadFixture(deployWeth);
    await weth.deposit({ value: 1n });
    await expect(weth.withdraw(2n)).to.be.revertedWithCustomError(
      weth,
      "WETH9__InsufficientBalance",
    );
  });

  it("approve / transferFrom / allowance, including the max-allowance and owner shortcuts", async () => {
    const { weth, user } = await loadFixture(deployWeth);
    const [, spender, receiver] = await getSigners(3);
    await weth.deposit({ value: 10n });

    await expect(weth.approve(spender.address, 4n))
      .to.emit(weth, "Approval")
      .withArgs(user.address, spender.address, 4n);
    await expect(weth.connect(spender).transferFrom(user.address, receiver.address, 3n))
      .to.emit(weth, "Transfer")
      .withArgs(user.address, receiver.address, 3n);
    expect(await weth.allowance(user.address, spender.address)).to.equal(1n);
    await expect(
      weth.connect(spender).transferFrom(user.address, receiver.address, 2n),
    ).to.be.revertedWithCustomError(weth, "WETH9__InsufficientAllowance");

    await weth.approve(spender.address, ethers.MaxUint256);
    await weth.connect(spender).transferFrom(user.address, receiver.address, 1n);
    expect(await weth.allowance(user.address, spender.address)).to.equal(ethers.MaxUint256);

    // The owner moving its own tokens via transferFrom needs no allowance.
    await weth.transferFrom(user.address, receiver.address, 1n);
    await weth.transfer(receiver.address, 1n);
    expect(await weth.balanceOf(receiver.address)).to.equal(6n);
    expect(await weth.balanceOf(user.address)).to.equal(4n);
    await expect(weth.transfer(receiver.address, 5n)).to.be.revertedWithCustomError(
      weth,
      "WETH9__InsufficientBalance",
    );
  });

  it("withdraw reverts if the native payout to the caller fails", async () => {
    const { weth } = await loadFixture(deployWeth);
    const rejecter = await ethers.deployContract("EtherRejecter");
    await expect(
      rejecter.depositAndWithdraw(await weth.getAddress(), { value: 1n }),
    ).to.be.revertedWithCustomError(weth, "WETH9__NativeTransferFailed");
  });
});
