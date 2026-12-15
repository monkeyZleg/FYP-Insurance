const { ethers } = require("ethers");
const { getClaimPool, getClaimPoolReadOnly, getMyrtReadOnly, decodeContractError } = require("./relayerService");

/*
 * ClaimPool reads and the relayer-signed "withdraw to bank". Everything here
 * comes from the chain; the database holds nothing about money.
 * Amounts are stored on-chain in sen and returned here in RM.
 */

const toRM = (sen) => Number(sen) / 100;

class ChainError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

async function getPoolSummary() {
  const pool = getClaimPoolReadOnly();
  const myrt = await getMyrtReadOnly();
  const [premiums, funded, paidOut, fees, withdrawn, [expected, actual, matches], feeAddress] = await Promise.all([
    pool.totalPremiums(),
    pool.totalFunded(),
    pool.totalPaidOut(),
    pool.totalFees(),
    pool.totalWithdrawn(),
    pool.reconciliation(),
    pool.feeAddress(),
  ]);
  return {
    poolAddress: await pool.getAddress(),
    tokenAddress: await myrt.getAddress(),
    feeAddress,
    feeBalanceRM: toRM(await myrt.balanceOf(feeAddress)),
    totalPremiumsRM: toRM(premiums),
    totalFundedRM: toRM(funded),
    totalPaidOutRM: toRM(paidOut),
    totalFeesRM: toRM(fees),
    totalWithdrawnRM: toRM(withdrawn),
    expectedBalanceRM: toRM(expected),
    actualBalanceRM: toRM(actual),
    reconciled: matches,
  };
}

/** Every money movement through the pool, oldest first, read from events only. */
async function getPoolTransactions(holderId) {
  const pool = getClaimPoolReadOnly();
  const filters = holderId
    ? [pool.filters.ClaimPaid(null, holderId), pool.filters.Withdrawn(holderId)]
    : [pool.filters.PremiumDeposited(), pool.filters.PoolFunded(), pool.filters.ClaimPaid(), pool.filters.Withdrawn()];
  const events = (await Promise.all(filters.map((f) => pool.queryFilter(f)))).flat();

  const rows = await Promise.all(
    events.map(async (e) => {
      const a = e.args;
      const base = { type: e.fragment.name, txHash: e.transactionHash, blockNumber: e.blockNumber };
      const at = new Date((await e.getBlock()).timestamp * 1000).toISOString();
      switch (base.type) {
        case "PremiumDeposited":
          return { ...base, at, amountRM: toRM(a.amountSen), policyId: a.policyId.toString() };
        case "PoolFunded":
          return { ...base, at, amountRM: toRM(a.amountSen), by: a.by };
        case "ClaimPaid":
          return {
            ...base,
            at,
            claimId: a.claimId.toString(),
            approvedRM: toRM(a.approvedSen),
            feeRM: toRM(a.feeSen),
            amountRM: toRM(a.netSen),
          };
        default: // Withdrawn
          return { ...base, at, amountRM: toRM(a.amountSen) };
      }
    })
  );
  return rows.sort((x, y) => x.blockNumber - y.blockNumber);
}

async function getHolderPayouts(holderId) {
  const pool = getClaimPoolReadOnly();
  const payoutAddress = await pool.payoutAddressOf(holderId);
  const [balance, history] = await Promise.all([
    getMyrtReadOnly().then((m) => m.balanceOf(payoutAddress)),
    getPoolTransactions(holderId),
  ]);
  return { payoutAddress, balanceRM: toRM(balance), history };
}

/** Simulated bank withdrawal: burns MYRT from the holder's payout address. */
async function withdrawToBank(holderId, amountRM) {
  const pool = getClaimPool();
  try {
    const tx = await pool.withdrawToBank(holderId, Math.round(amountRM * 100), ethers.hexlify(ethers.randomBytes(32)));
    return { txHash: (await tx.wait()).hash };
  } catch (err) {
    const decoded = decodeContractError(err, pool);
    if (decoded) throw new ChainError(decoded.code, `withdrawToBank reverted: ${decoded.code}`);
    throw err;
  }
}

module.exports = { getPoolSummary, getPoolTransactions, getHolderPayouts, withdrawToBank, ChainError };
