const test = require("node:test");
const assert = require("node:assert");

// Stand-ins for Firestore, Storage and the chain, so this runs without any of them.
function stub(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

let chain = {}; // on-chain claim id -> submission tx hash
stub("../src/services/db", { findWhere: async () => [] });
stub("../src/services/storageService", {});
stub("../src/services/blockchainService", {
  getSubmitTxHashes: async () => new Map(Object.entries(chain)),
  getClaimsOnChain: async (ids) =>
    ids.map((id) => {
      assert.ok(chain[id], `claim ${id} is not on the chain and must not be read`);
      return { status: "Submitted", submittedAt: `2026-12-1${id}T00:00:00.000Z`, docHashes: ["0xdoc"], assignedVerifier: "0x0000000000000000000000000000000000000000" };
    }),
});
const { buildClaimViews } = require("../src/services/claimView");

const ids = async (rows) => (await buildClaimViews(rows)).map((c) => c.id);
const beforeFix = { id: "before-fix", on_chain_claim_id: 1 };
const oldChain = { id: "old-chain", on_chain_claim_id: 1, submit_tx_hash: "0xold" };
const first = { id: "first", on_chain_claim_id: 1, submit_tx_hash: "0xa" };
const second = { id: "second", on_chain_claim_id: 2, submit_tx_hash: "0xb" };

test("claims from a chain that was reset are skipped, not an error", async () => {
  chain = {};
  assert.deepStrictEqual(await ids([beforeFix, oldChain]), []);
});

test("a reused claim id shows only the claim that is really on this chain", async () => {
  chain = { 1: "0xa", 2: "0xb" };
  assert.deepStrictEqual(await ids([beforeFix, oldChain, first, second]), ["second", "first"]);
});
