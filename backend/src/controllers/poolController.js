const { getPoolSummary, getPoolTransactions, getHolderPayouts, withdrawToBank, ChainError } = require("../services/poolService");

function chainReadFailed(res, err) {
  return res.status(503).json({ error: `Could not read the blockchain: ${err.shortMessage || err.message}` });
}

async function summary(req, res) {
  try {
    res.json(await getPoolSummary());
  } catch (err) {
    chainReadFailed(res, err);
  }
}

async function transactions(req, res) {
  try {
    res.json({ transactions: await getPoolTransactions() });
  } catch (err) {
    chainReadFailed(res, err);
  }
}

async function myPayouts(req, res) {
  try {
    res.json(await getHolderPayouts(req.user.holderId));
  } catch (err) {
    chainReadFailed(res, err);
  }
}

/** Body { amount } in RM; omit it to withdraw the whole balance. */
async function withdraw(req, res) {
  let amount = req.body.amount;
  if (amount == null) {
    try {
      amount = (await getHolderPayouts(req.user.holderId)).balanceRM;
    } catch (err) {
      return chainReadFailed(res, err);
    }
  }
  amount = Number(amount);
  if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: "Nothing to withdraw" });

  try {
    res.json({ ...(await withdrawToBank(req.user.holderId, amount)), amountRM: amount });
  } catch (err) {
    if (err instanceof ChainError) {
      const msg = err.code === "ERC20InsufficientBalance" ? "Amount is more than your payout balance" : err.code;
      return res.status(400).json({ error: msg });
    }
    res.status(500).json({ error: err.message });
  }
}

module.exports = { summary, transactions, myPayouts, withdraw };
