/*
 * 50 demo policyholders for testing: holder01@beicvs.demo … holder50@beicvs.demo,
 * every one with password 123456 and an eKYC submission already "verified",
 * so they can buy policies and claim straight away.
 *
 * The eKYC rows are marked seeded (checks.seeded) and have no MyKad/selfie
 * images, so the verifier's eKYC page shows "Couldn't load image" for them.
 * Safe to re-run: accounts that already exist are skipped.
 *
 * Usage (from the backend folder): node scripts/seed-demo-policyholders.js
 */
require("dotenv").config();
const crypto = require("crypto");
const db = require("../src/services/db");
const { deriveHolderId } = require("../src/services/holderIdService");
const { parseMyKad, maskIc, hashIc } = require("../src/services/ekycService");

const COUNT = 50;
const PASSWORD = "123456";

const FIRST = {
  male: ["Ahmad", "Muhammad", "Hafiz", "Wei Jie", "Jun Hao", "Kumar", "Arjun", "Daniel", "Faiz", "Ken"],
  female: ["Nur Aisyah", "Siti", "Farah", "Mei Ling", "Xin Yi", "Priya", "Kavitha", "Sarah", "Aina", "Hui Min"],
};
const LAST = ["bin Ismail", "Tan", "Lim", "Wong", "a/l Rajan", "Abdullah", "Lee", "Ng", "Chong", "Krishnan"];

// Same "salt:hash" scrypt format as authController.hashPassword.
const hashPassword = (pw) => {
  const salt = crypto.randomBytes(16).toString("hex");
  return `${salt}:${crypto.scryptSync(pw, salt, 64).toString("hex")}`;
};

/** A valid-looking MyKad: born 1965–2003, place code 14 (KL), last digit odd for male. */
function makeIc(i, gender) {
  const dob = new Date(Date.UTC(1965 + (i * 7) % 39, (i * 5) % 12, 1 + (i * 11) % 28));
  const yymmdd = dob.toISOString().slice(2, 10).replace(/-/g, "");
  const serial = String(100 + i * 17).padStart(3, "0").slice(-3);
  const last = (i % 5) * 2 + (gender === "male" ? 1 : 0);
  return `${yymmdd}14${serial}${last}`;
}

async function main() {
  let created = 0;
  for (let i = 1; i <= COUNT; i++) {
    const n = String(i).padStart(2, "0");
    const gender = i % 2 ? "male" : "female";
    const last = LAST[(i * 3) % 10];
    const fullName = `${FIRST[gender][i % 10]} ${gender === "female" ? last.replace("bin ", "binti ").replace("a/l ", "a/p ") : last}`;
    const email = `holder${n}@beicvs.demo`;
    const ic = parseMyKad(makeIc(i, gender));
    if (ic.error) throw new Error(`${email}: generated IC is invalid (${ic.error})`);

    const id = crypto.randomUUID();
    try {
      await db.createWithUniques(
        "users",
        id,
        {
          wallet_address: null,
          password_hash: hashPassword(PASSWORD),
          holder_id: deriveHolderId(id),
          full_name: fullName,
          email,
          role: "policyholder",
          is_active: true,
          created_at: db.now(),
        },
        [["email", email]]
      );
    } catch (err) {
      if (!db.isAlreadyExists(err)) throw err;
      console.log(`skipped ${email} (already exists)`);
      continue;
    }

    const icHash = hashIc(ic.digits);
    await db.createWithUniques(
      "ekyc_submissions",
      db.newId(),
      {
        user_id: id,
        full_name: fullName,
        ic_number_masked: maskIc(ic.digits),
        ic_hash: icHash,
        date_of_birth: ic.dob,
        gender: ic.gender,
        ic_front_path: null,
        ic_front_mime: null,
        ic_front_hash: null,
        ic_back_path: null,
        ic_back_mime: null,
        ic_back_hash: null,
        selfie_path: null,
        selfie_mime: null,
        selfie_hash: null,
        checks: { seeded: true },
        status: "verified",
        reject_reason: null,
        reviewed_by: "seed-script",
        reviewed_at: db.now(),
        submitted_at: db.now(),
      },
      // Same reservations a real submission makes (one live eKYC per account and per IC).
      [
        ["ekyc_user", id],
        ["ekyc_ic", icHash],
      ]
    );
    created++;
    console.log(`created ${email}  ${fullName}  IC ${maskIc(ic.digits)}`);
  }
  console.log(`\n${created} created. Sign in as policyholder with holderNN@beicvs.demo / ${PASSWORD}`);
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error("Seed failed:", err.message);
    process.exit(1);
  }
);
