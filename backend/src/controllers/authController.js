const crypto = require("crypto");
const { promisify } = require("util");
const db = require("../services/db");
const jwt = require("jsonwebtoken");
const { deriveHolderId } = require("../services/holderIdService");

const STAFF_ROLES = ["verifier", "admin", "auditor"];
const scrypt = promisify(crypto.scrypt);

/** Passwords (every role) are stored as "salt:hash" (scrypt, built into Node). */
async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  return `${salt}:${(await scrypt(password, salt, 64)).toString("hex")}`;
}

async function checkPassword(password, stored) {
  const [salt, hash] = String(stored || "").split(":");
  if (!salt || !hash) return false;
  const actual = await scrypt(password, salt, 64);
  return crypto.timingSafeEqual(actual, Buffer.from(hash, "hex"));
}

/* ---- Login: every role signs in with email + password ---- */

const ROLES = ["policyholder", ...STAFF_ROLES];
const ROLE_LABEL = { policyholder: "Policyholder", verifier: "Verifier", admin: "Admin", auditor: "Auditor" };

/**
 * POST /api/auth/login  { email, password, role }
 * The login page asks which role you're signing in as; the account must
 * hold that role. Staff still keep a wallet_address: it isn't used to sign
 * in any more, only to sign their on-chain actions with MetaMask.
 */
async function login(req, res) {
  const { email, password, role } = req.body;
  if (!email || !password || !role)
    return res.status(400).json({ error: "email, password and role are required" });
  if (!ROLES.includes(role))
    return res.status(400).json({ error: "Invalid role" });

  const user = await db.findOne("users", { email: String(email).toLowerCase() });
  if (!user || !(await checkPassword(password, user.password_hash)))
    return res.status(401).json({ error: "Invalid email or password" });

  // The password was right, so naming the account's actual role leaks nothing.
  if (user.role !== role)
    return res.status(403).json({
      error: `This is a${user.role === "admin" || user.role === "auditor" ? "n" : ""} ${ROLE_LABEL[user.role]} account. Choose ${ROLE_LABEL[user.role]} to sign in.`,
    });

  if (user.is_active === false)
    return res.status(403).json({ error: "This account has been deactivated" });

  const claims = { userId: user.id, role: user.role, name: user.full_name };
  if (user.role === "policyholder") claims.holderId = user.holder_id;
  const token = jwt.sign(claims, process.env.JWT_SECRET, { expiresIn: "8h" });

  res.json({
    token,
    role: user.role,
    name: user.full_name,
    userId: user.id,
    holderId: user.holder_id || undefined,
    walletAddress: user.wallet_address || undefined,
  });
}

/* ---- Admin: create a staff account (email + password, plus the wallet that signs on-chain) ---- */

async function register(req, res) {
  const { walletAddress, fullName, email, password, role } = req.body;

  if (!email || !password || !role || !walletAddress)
    return res.status(400).json({ error: "email, password, role and walletAddress are required" });

  if (!STAFF_ROLES.includes(role))
    return res
      .status(400)
      .json({ error: "This endpoint creates staff only (verifier, admin, auditor) — policyholders register themselves" });

  const id = db.newId();
  const email_ = String(email).toLowerCase();
  const wallet = walletAddress.toLowerCase();
  const user = {
    wallet_address: wallet,
    password_hash: await hashPassword(password),
    holder_id: null,
    full_name: fullName ?? null,
    email: email_,
    role,
    is_active: true,
    created_at: db.now(),
  };
  try {
    await db.createWithUniques("users", id, user, [
      ["email", email_],
      ["wallet", wallet],
    ]);
    res.status(201).json({ user: publicUser({ id, ...user, created_at: user.created_at.toDate() }) });
  } catch (err) {
    if (db.isAlreadyExists(err)) return res.status(400).json({ error: "An account with this email or wallet already exists" });
    res.status(400).json({ error: err.message || "Failed to register user" });
  }
}

/* ---- Policyholder self-registration ---- */

/** An account without its password hash. */
function publicUser(u) {
  const { password_hash, ...rest } = u;
  return {
    id: rest.id,
    wallet_address: rest.wallet_address ?? null,
    holder_id: rest.holder_id ?? null,
    full_name: rest.full_name ?? null,
    email: rest.email ?? null,
    role: rest.role,
    is_active: rest.is_active !== false,
    created_at: rest.created_at ?? null,
  };
}

async function registerPolicyholder(req, res) {
  const { email, password, fullName } = req.body;
  if (!email || !password || !fullName)
    return res.status(400).json({ error: "email, password and fullName are required" });

  // The account id is made here so the holderId can be derived from it.
  const id = crypto.randomUUID();
  const email_ = String(email).toLowerCase();
  const user = {
    wallet_address: null,
    password_hash: await hashPassword(password),
    holder_id: deriveHolderId(id),
    full_name: fullName,
    email: email_,
    role: "policyholder",
    is_active: true,
    created_at: db.now(),
  };
  try {
    await db.createWithUniques("users", id, user, [["email", email_]]);
    const { wallet_address, ...profile } = publicUser({ id, ...user, created_at: user.created_at.toDate() });
    res.status(201).json({ user: profile });
  } catch (err) {
    if (db.isAlreadyExists(err)) return res.status(400).json({ error: "An account with this email already exists" });
    res.status(400).json({ error: err.message || "Failed to create account" });
  }
}

/* ---- Admin: user management (both staff and policyholders) ---- */

async function getUsers(req, res) {
  try {
    const users = await db.findWhere("users", {}, { orderBy: "created_at", desc: true });
    res.json({ users: users.map(publicUser) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

async function updateUser(req, res) {
  const { id } = req.params;
  const { role, isActive } = req.body;

  const updates = {};
  if (role !== undefined) {
    const validRoles = ["policyholder", "verifier", "admin", "auditor"];
    if (!validRoles.includes(role))
      return res.status(400).json({ error: "Invalid role" });

    const existing = await db.getById("users", id);
    const crossesBoundary =
      existing && ((existing.role === "policyholder") !== (role === "policyholder"));
    if (crossesBoundary)
      return res.status(400).json({
        error:
          "Cannot change role across the policyholder/staff boundary — policyholders are identified on-chain by a holder ID, staff by their wallet. Create a new account instead.",
      });
    updates.role = role;
  }
  if (isActive !== undefined) updates.is_active = isActive;

  try {
    const current = await db.getById("users", id);
    if (!current) return res.status(404).json({ error: "User not found" });
    if (Object.keys(updates).length) await db.col("users").doc(id).update(updates);
    res.json({ user: publicUser({ ...current, ...updates }) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

module.exports = {
  login,
  register,
  registerPolicyholder,
  getUsers,
  updateUser,
};
