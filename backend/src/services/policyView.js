const db = require("./db");
const { getPolicyOnChain, getPolicyCreateTxHashes } = require("./policyChainService");
const { getPlan } = require("../constants/policyPlans");

/*
 * A policy's terms, instalments, status and payments live only in
 * PolicyRegistry. The database keeps just the link to the account that owns
 * it and the display number (POL-CAR-2026-12345), which is not on-chain.
 * This joins the two into the policy object the frontend uses.
 */

function merge(row, chain, createTx, previousIds) {
  return {
    // database
    id: row.id,
    on_chain_policy_id: row.on_chain_policy_id,
    policyholder_id: row.policyholder_id,
    holder_id: row.holder_id,
    policy_number: row.policy_number,
    created_at: row.created_at,
    // blockchain
    policy_type: chain.policyType,
    plan_id: chain.planId,
    plan_name: getPlan(chain.planId)?.name ?? `Plan ${chain.planId}`,
    premium: chain.premiumRM,
    payment_mode: chain.paymentMode,
    total_instalments: chain.totalInstalments,
    paid_instalments: chain.paidInstalments,
    start_date: chain.startDate,
    end_date: chain.endDate,
    pay_deadline: chain.payDeadline,
    status: chain.status,
    previous_policy_id: chain.previousOnChainPolicyId ? previousIds.get(chain.previousOnChainPolicyId) ?? null : null,
    create_tx_hash: createTx ?? null,
  };
}

/**
 * Rows that still match the chain. A local Hardhat node forgets everything on
 * restart while Firestore keeps the rows, so an old row's on-chain id may be
 * gone (PolicyNotFound), belong to someone else, or be reused by a newer row.
 * Keeps the newest row per on-chain id whose holder matches; drops the rest.
 */
function currentRows(rows, results) {
  const newest = new Map();
  rows.forEach((row, i) => {
    const r = results[i];
    if (r.status === "rejected") {
      if (!/PolicyNotFound|CALL_EXCEPTION/.test(`${r.reason?.code} ${r.reason?.message}`)) throw r.reason; // RPC down etc.
      return;
    }
    if (String(r.value.holderId).toLowerCase() !== String(row.holder_id).toLowerCase()) return;
    const key = String(row.on_chain_policy_id);
    const seen = newest.get(key);
    if (!seen || new Date(row.created_at) > new Date(seen.row.created_at)) newest.set(key, { row, chain: r.value });
  });
  return rows.map((row) => newest.get(String(row.on_chain_policy_id))).filter((m, i) => m && m.row === rows[i]);
}

/** Joins database policy rows with their on-chain records, in the order given. */
async function buildPolicyViews(rows) {
  const candidates = rows.filter((r) => r.on_chain_policy_id != null);
  if (candidates.length === 0) return [];
  const results = await Promise.allSettled(candidates.map((r) => getPolicyOnChain(r.on_chain_policy_id)));
  const matched = currentRows(candidates, results);
  if (matched.length === 0) return [];
  const live = matched.map((m) => m.row);
  const chains = matched.map((m) => m.chain);
  const ids = live.map((r) => r.on_chain_policy_id);

  const txHashes = await getPolicyCreateTxHashes(ids);

  // Renewals point at the previous policy by its on-chain id; the app links by database id.
  const previousOnChain = [...new Set(chains.map((c) => c.previousOnChainPolicyId).filter(Boolean))];
  const previousIds = new Map();
  if (previousOnChain.length > 0) {
    const data = await db.findIn("policies", "on_chain_policy_id", previousOnChain.map(Number));
    // Oldest first, so a row from before a chain reset is overwritten by the current one.
    data.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    for (const p of data) previousIds.set(String(p.on_chain_policy_id), p.id);
  }

  return live.map((row, i) => merge(row, chains[i], txHashes.get(String(row.on_chain_policy_id)), previousIds));
}

module.exports = { buildPolicyViews, currentRows };
