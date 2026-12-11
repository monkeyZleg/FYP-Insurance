/*
 * One-time copy of every record from Aiven PostgreSQL into Firebase.
 *
 *   PostgreSQL table      ->  Firestore collection   (+ Cloud Storage files)
 *   users                 ->  users                  (+ unique_keys: email, wallet)
 *   policies              ->  policies
 *   policy_purchases      ->  policy_purchases
 *   claims                ->  claims
 *   documents             ->  documents              (file_data -> claims/<claimId>/<docId>)
 *   ekyc_submissions      ->  ekyc_submissions       (images -> ekyc/<userId>/<id>/...)
 *                                                    (+ unique_keys for live submissions)
 *
 * Document ids stay the same UUIDs, so every reference still matches and each
 * policyholder's on-chain holderId (derived from their user id) still works.
 * It only reads from PostgreSQL, and writes with set(), so it is safe to run
 * again: a second run overwrites the same documents with the same data.
 *
 * Usage (from the backend folder, with .env holding BOTH the old DATABASE_URL /
 * DATABASE_CA_CERT and the new FIREBASE_* settings):
 *   node scripts/migrate-aiven-to-firebase.js --dry-run   count rows only
 *   node scripts/migrate-aiven-to-firebase.js             copy everything
 */
require("dotenv").config();
const fs = require("fs");
const { Pool, types } = require("pg");
const { Timestamp } = require("firebase-admin/firestore");
const { firestore } = require("../src/services/firebase");
const { uploadFile } = require("../src/services/storageService");
const { uniqueRef } = require("../src/services/db");

const DRY_RUN = process.argv.includes("--dry-run");

// DATE stays "YYYY-MM-DD", BIGINT becomes a number (as the old backend did).
types.setTypeParser(1082, (v) => v);
types.setTypeParser(20, (v) => Number(v));

function connect() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL (the old Aiven service URI) is not set in .env");
  const caPath = process.env.DATABASE_CA_CERT;
  return new Pool({
    connectionString: process.env.DATABASE_URL.replace(/[?&]sslmode=[^&]*/, ""),
    ssl: caPath ? { ca: fs.readFileSync(caPath, "utf8") } : { rejectUnauthorized: false },
  });
}

/** Dates become Firestore Timestamps; everything else is copied as is. */
function convert(row, skip = []) {
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    if (k === "id" || skip.includes(k)) continue;
    out[k] = v instanceof Date ? Timestamp.fromDate(v) : v === undefined ? null : v;
  }
  return out;
}

async function tableExists(pool, name) {
  const { rows } = await pool.query("SELECT to_regclass($1) AS t", [`public.${name}`]);
  return rows[0].t !== null;
}

async function main() {
  const pool = connect();
  const counts = {};

  /* users */
  const { rows: users } = await pool.query("SELECT * FROM users");
  counts.users = users.length;
  if (!DRY_RUN)
    for (const u of users) {
      await firestore.collection("users").doc(u.id).set({ is_active: true, ...convert(u) });
      if (u.email) await uniqueRef("email", u.email).set({ collection: "users", record_id: u.id });
      if (u.wallet_address) await uniqueRef("wallet", u.wallet_address).set({ collection: "users", record_id: u.id });
    }
  console.log(`users: ${users.length}`);

  /* policies */
  const { rows: policies } = await pool.query("SELECT * FROM policies");
  counts.policies = policies.length;
  if (!DRY_RUN) for (const p of policies) await firestore.collection("policies").doc(p.id).set(convert(p));
  console.log(`policies: ${policies.length}`);

  /* policy_purchases (added after the first schema, so it may be missing) */
  let purchases = [];
  if (await tableExists(pool, "policy_purchases")) ({ rows: purchases } = await pool.query("SELECT * FROM policy_purchases"));
  counts.policy_purchases = purchases.length;
  if (!DRY_RUN) for (const b of purchases) await firestore.collection("policy_purchases").doc(String(b.id)).set(convert(b));
  console.log(`policy_purchases: ${purchases.length}`);

  /* claims */
  const { rows: claims } = await pool.query("SELECT * FROM claims");
  counts.claims = claims.length;
  if (!DRY_RUN)
    for (const c of claims) await firestore.collection("claims").doc(c.id).set({ details: {}, ...convert(c) });
  console.log(`claims: ${claims.length}`);

  /* documents: the bytes move to Cloud Storage */
  const { rows: documents } = await pool.query("SELECT * FROM documents");
  counts.documents = documents.length;
  if (!DRY_RUN)
    for (const d of documents) {
      const storagePath = await uploadFile(`claims/${d.claim_id}/${d.id}`, d.file_data, d.mime_type || "application/octet-stream");
      await firestore
        .collection("documents")
        .doc(d.id)
        .set({ ...convert(d, ["file_data"]), storage_path: storagePath });
    }
  console.log(`documents: ${documents.length}${DRY_RUN ? "" : " (files copied to Cloud Storage)"}`);

  /* ekyc_submissions: the images move to Cloud Storage */
  let ekyc = [];
  if (await tableExists(pool, "ekyc_submissions")) ({ rows: ekyc } = await pool.query("SELECT * FROM ekyc_submissions"));
  counts.ekyc_submissions = ekyc.length;
  if (!DRY_RUN)
    for (const e of ekyc) {
      const base = `ekyc/${e.user_id}/${e.id}`;
      const paths = {};
      for (const [col, kind] of [["ic_front", "ic-front"], ["ic_back", "ic-back"], ["selfie", "selfie"]]) {
        paths[`${col}_path`] = e[col] ? await uploadFile(`${base}/${kind}`, e[col], e[`${col}_mime`]) : null;
      }
      await firestore
        .collection("ekyc_submissions")
        .doc(e.id)
        .set({ ...convert(e, ["ic_front", "ic_back", "selfie"]), ...paths });
      if (["pending", "verified"].includes(e.status)) {
        await uniqueRef("ekyc_user", e.user_id).set({ collection: "ekyc_submissions", record_id: e.id });
        await uniqueRef("ekyc_ic", e.ic_hash).set({ collection: "ekyc_submissions", record_id: e.id });
      }
    }
  console.log(`ekyc_submissions: ${ekyc.length}${DRY_RUN ? "" : " (images copied to Cloud Storage)"}`);

  await pool.end();
  console.log(DRY_RUN ? "\nDry run: nothing was written." : "\nDone. Every record is now in Firebase.");
  return counts;
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error("Migration failed:", err.message);
    process.exit(1);
  }
);
