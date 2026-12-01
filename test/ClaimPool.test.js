const { expect } = require("chai");
const { ethers } = require("hardhat");

const HOLDER_ID = ethers.keccak256(ethers.toUtf8Bytes("pool-holder-1"));
const REF = ethers.keccak256(ethers.toUtf8Bytes("ref"));
const DOC = ethers.keccak256(ethers.toUtf8Bytes("pool-doc-1"));
const PREMIUM = 12000; // RM 120.00
const PAYOUT = 710000; // RM 7,100.00 -> 2% fee = 14200, net = 695800

describe("MYRT + ClaimPool", function () {
  let myrt, policyRegistry, claimRegistry, pool;
  let deployer, relayer, admin, verifier, insurer, other;

  beforeEach(async function () {
    [deployer, relayer, admin, verifier, insurer, other] = await ethers.getSigners();

    myrt = await (await ethers.getContractFactory("MYRT")).deploy();
    policyRegistry = await (await ethers.getContractFactory("PolicyRegistry")).deploy();
    claimRegistry = await (await ethers.getContractFactory("ClaimRegistry")).deploy(await policyRegistry.getAddress());
    pool = await (await ethers.getContractFactory("ClaimPool")).deploy(
      await myrt.getAddress(),
      await policyRegistry.getAddress(),
      await claimRegistry.getAddress(),
      insurer.address
    );
    const poolAddr = await pool.getAddress();

    // Same wiring as scripts/deploy.js
    await myrt.grantRole(await myrt.MINTER_ROLE(), poolAddr);
    await policyRegistry.grantRole(await policyRegistry.RELAYER_ROLE(), poolAddr);
    await policyRegistry.grantRole(await policyRegistry.RELAYER_ROLE(), relayer.address);
    await claimRegistry.grantRole(await claimRegistry.SETTLER_ROLE(), poolAddr);
    await claimRegistry.grantRole(await claimRegistry.RELAYER_ROLE(), relayer.address);
    await claimRegistry.grantRole(await claimRegistry.ADMIN_ROLE(), admin.address);
    await claimRegistry.grantRole(await claimRegistry.VERIFIER_ROLE(), verifier.address);
    await pool.grantRole(await pool.RELAYER_ROLE(), relayer.address);
    await pool.grantRole(await pool.ADMIN_ROLE(), admin.address);
  });

  async function newPolicy() {
    await policyRegistry.connect(relayer).createPolicy(HOLDER_ID, 1, 1, 0, 1, PREMIUM);
    return await policyRegistry.policyCount();
  }

  async function approvedClaim(payout = PAYOUT) {
    const policyId = await newPolicy();
    await pool.connect(relayer).depositPremium(policyId, PREMIUM, REF);
    const { timestamp } = await ethers.provider.getBlock("latest");
    await claimRegistry.connect(relayer).submitClaim(HOLDER_ID, policyId, 1, timestamp, [DOC], REF, 0);
    const claimId = await claimRegistry.claimCount();
    await claimRegistry.connect(admin).assignVerifier(claimId, verifier.address);
    await claimRegistry.connect(verifier).decideClaim(claimId, true, 0, REF, payout);
    return claimId;
  }

  it("MYRT has 2 decimals and only the minter can mint", async function () {
    expect(await myrt.decimals()).to.equal(2);
    await expect(myrt.connect(other).mint(other.address, 1)).to.be.revertedWithCustomError(
      myrt,
      "AccessControlUnauthorizedAccount"
    );
  });

  it("depositPremium records the payment and mints into the pool in one tx", async function () {
    const policyId = await newPolicy();
    await expect(pool.connect(relayer).depositPremium(policyId, PREMIUM, REF))
      .to.emit(pool, "PremiumDeposited")
      .withArgs(policyId, PREMIUM, REF)
      .and.to.emit(policyRegistry, "PaymentRecorded");

    expect(await myrt.balanceOf(await pool.getAddress())).to.equal(PREMIUM);
    expect(await policyRegistry.effectiveStatus(policyId)).to.equal(1); // Active
    expect(await pool.totalPremiums()).to.equal(PREMIUM);
  });

  it("only the relayer deposits premiums, only admin funds the pool", async function () {
    const policyId = await newPolicy();
    await expect(pool.connect(other).depositPremium(policyId, PREMIUM, REF)).to.be.reverted;
    await expect(pool.connect(other).fundPool(100)).to.be.reverted;
    await expect(pool.connect(admin).fundPool(0)).to.be.revertedWithCustomError(pool, "ZeroAmount");
  });

  it("settleClaim pays net to the holder's payout address and the fee to the insurer", async function () {
    const claimId = await approvedClaim();
    await pool.connect(admin).fundPool(1_000_000);
    const to = await pool.payoutAddressOf(HOLDER_ID);

    await expect(pool.connect(admin).settleClaim(claimId, REF))
      .to.emit(pool, "ClaimPaid")
      .withArgs(claimId, HOLDER_ID, to, PAYOUT, 14200, 695800)
      .and.to.emit(claimRegistry, "ClaimSettled");

    expect(await myrt.balanceOf(to)).to.equal(695800);
    expect(await myrt.balanceOf(insurer.address)).to.equal(14200);
    expect((await claimRegistry.getClaim(claimId)).status).to.equal(4); // Settled

    const [expected, actual, matches] = await pool.reconciliation();
    expect(expected).to.equal(PREMIUM + 1_000_000 - PAYOUT);
    expect(actual).to.equal(expected);
    expect(matches).to.equal(true);
  });

  it("settleClaim reverts and leaves the claim Approved when the pool is short", async function () {
    const claimId = await approvedClaim();
    await expect(pool.connect(admin).settleClaim(claimId, REF))
      .to.be.revertedWithCustomError(pool, "InsufficientPool")
      .withArgs(PREMIUM, PAYOUT);
    expect((await claimRegistry.getClaim(claimId)).status).to.equal(2); // Approved
  });

  it("admin cannot bypass the pool by settling on ClaimRegistry directly", async function () {
    const claimId = await approvedClaim();
    await expect(claimRegistry.connect(admin).settleClaim(claimId, REF)).to.be.revertedWithCustomError(
      claimRegistry,
      "AccessControlUnauthorizedAccount"
    );
  });

  it("withdrawToBank burns from the payout address; cannot withdraw more than held", async function () {
    const claimId = await approvedClaim();
    await pool.connect(admin).fundPool(1_000_000);
    await pool.connect(admin).settleClaim(claimId, REF);
    const to = await pool.payoutAddressOf(HOLDER_ID);

    await expect(pool.connect(relayer).withdrawToBank(HOLDER_ID, 95800, REF))
      .to.emit(pool, "Withdrawn")
      .withArgs(HOLDER_ID, 95800, REF);
    expect(await myrt.balanceOf(to)).to.equal(600000);
    expect(await pool.totalWithdrawn()).to.equal(95800);

    await expect(pool.connect(relayer).withdrawToBank(HOLDER_ID, 600001, REF)).to.be.revertedWithCustomError(
      myrt,
      "ERC20InsufficientBalance"
    );
    // Withdrawals leave the pool's own books untouched.
    expect((await pool.reconciliation()).matches).to.equal(true);
  });

  it("reconciliation shows a mismatch when MYRT reaches the pool outside its own functions", async function () {
    // Give `other` minting rights to simulate an untracked transfer into the pool.
    await myrt.grantRole(await myrt.MINTER_ROLE(), other.address);
    await myrt.connect(other).mint(await pool.getAddress(), 500);
    const [expected, actual, matches] = await pool.reconciliation();
    expect(expected).to.equal(0);
    expect(actual).to.equal(500);
    expect(matches).to.equal(false);
  });
});
