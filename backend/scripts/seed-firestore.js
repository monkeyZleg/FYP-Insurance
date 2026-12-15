/*
 * Demo accounts for a fresh, empty Firestore (the same ones as the old
 * database/seed.sql). Not needed if you ran migrate-aiven-to-firebase.js.
 *
 * Every account signs in with password Demo@12345. The staff wallets are the
 * Hardhat test accounts that scripts/deploy.js grants ADMIN_ROLE /
 * VERIFIER_ROLE / AUDITOR_ROLE; import their private keys into MetaMask.
 * The demo policyholder's holder_id was derived with the HOLDER_ID_SALT the
 * project used before; if your salt differs, register a new policyholder.
 *
 * Usage (from the backend folder): node scripts/seed-firestore.js
 */
require("dotenv").config();
const db = require("../src/services/db");

const ACCOUNTS = [
  {
    id: "7c3b9a52-1f0e-4d1a-9b6e-2a4f1c0d0a01",
    wallet_address: "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc",
    password_hash:
      "d0e4a0cea069e802e296936d8aa6c4f6:181c21b5a10c626d533f611756777ebd021fe72e9df94120bd5e2aa9aaef66886573fa6a3430c36f0c2c08f5312aee6d316700ff89ad2989ec89000523d99daf",
    full_name: "Demo Admin",
    email: "admin@beicvs.demo",
    role: "admin",
  },
  {
    id: "7c3b9a52-1f0e-4d1a-9b6e-2a4f1c0d0a02",
    wallet_address: "0x90f79bf6eb2c4f870365e785982e1f101e93b906",
    password_hash:
      "551b5e241f568db0d52e43840127cd59:a582543e271607570289a03bf486c47337f356f1d6cb51cabc41786a9d19b4d660fcd73dbe143b864fbb0acd305892203bfa54381bb0deabaaca712e7ca60175",
    full_name: "Demo Verifier",
    email: "verifier@beicvs.demo",
    role: "verifier",
  },
  {
    id: "7c3b9a52-1f0e-4d1a-9b6e-2a4f1c0d0a03",
    wallet_address: "0x15d34aaf54267db7d7c367839aaf71a00a2c6a65",
    password_hash:
      "4e02684b4ba5a0fcd671a084479b49b6:cbc719e2263730e0d8a6f8d5e18835651f5f0b81225a1611abc05077ce99ecfaddb3812d131c92e7c0e76204f6d6055cfb0aa607005d6043825649e1235dff4a",
    full_name: "Demo Auditor",
    email: "auditor@beicvs.demo",
    role: "auditor",
  },
  {
    id: "e673e632-d8c9-4247-be14-47777e21abe7",
    holder_id: "0x8e5fd0ab85cad1397c2dc060e7f68cfa019e71beb7326b4cb005cfd647945f14",
    password_hash:
      "87e8ceb0e0debe97e912b3dc2a9c9d74:2523581eec4eacd105a47542b94111c5785622cdefac8b3c3d08e90ee99bfaa3116ec84e90e9fad221e7f0640f4c82f145d5ae3f13a46881ca5db41a04cd5068",
    full_name: "Demo Policyholder",
    email: "demo@beicvs.demo",
    role: "policyholder",
  },
];

async function main() {
  for (const { id, ...a } of ACCOUNTS) {
    const user = { wallet_address: null, holder_id: null, is_active: true, created_at: db.now(), ...a };
    const uniques = [["email", user.email]];
    if (user.wallet_address) uniques.push(["wallet", user.wallet_address]);
    try {
      await db.createWithUniques("users", id, user, uniques);
      console.log(`created ${user.email}`);
    } catch (err) {
      if (!db.isAlreadyExists(err)) throw err;
      console.log(`skipped ${user.email} (already exists)`);
    }
  }
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error("Seed failed:", err.message);
    process.exit(1);
  }
);
