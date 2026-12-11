const crypto = require("crypto");
const { Timestamp } = require("firebase-admin/firestore");
const { firestore } = require("./firebase");

/*
 * Firestore data access. Collections mirror the old PostgreSQL tables:
 *
 *   users              one document per account (id = the old users.id UUID)
 *   policies           link between an on-chain policy and its owner
 *   claims             the case file of a claim
 *   documents          metadata of a claim document (the file is in Storage)
 *   ekyc_submissions   eKYC details (the images are in Storage)
 *   unique_keys        one document per value that must be unique
 *                      (email, wallet, live eKYC per user / per IC)
 *
 * Document ids are kept as UUIDs, the same ids PostgreSQL used. That matters:
 * a policyholder's on-chain holderId is derived from their user id.
 *
 * Firestore has no JOINs and no UNIQUE constraints, so joins are done here
 * with batched reads, and uniqueness with unique_keys documents created in
 * the same atomic batch as the record they protect.
 */

const col = (name) => firestore.collection(name);
const newId = () => crypto.randomUUID();
const now = () => Timestamp.now();

/** Firestore Timestamps become JS Dates, so JSON responses keep ISO strings. */
function toPlain(snap) {
  if (!snap.exists) return null;
  const data = snap.data();
  for (const [k, v] of Object.entries(data)) if (v instanceof Timestamp) data[k] = v.toDate();
  return { id: snap.id, ...data };
}

/** A Firestore document id can't be empty or contain "/". */
const validId = (id) => typeof id === "string" && id.length > 0 && id.length <= 1500 && !id.includes("/");

async function getById(collection, id) {
  if (!validId(id)) return null;
  return toPlain(await col(collection).doc(id).get());
}

/** Several documents by id, returned in the same order (missing ones as null). */
async function getManyById(collection, ids) {
  const wanted = ids.filter(validId);
  if (wanted.length === 0) return [];
  const snaps = await firestore.getAll(...wanted.map((id) => col(collection).doc(id)));
  return snaps.map(toPlain);
}

/**
 * Documents matching equality filters, e.g. findWhere("claims", { holder_id }).
 * Sorting is done here rather than in Firestore so no composite indexes have
 * to be created; the data set of this system is small.
 */
async function findWhere(collection, filters = {}, { orderBy, desc = false } = {}) {
  let q = col(collection);
  for (const [field, value] of Object.entries(filters)) q = q.where(field, "==", value);
  const rows = (await q.get()).docs.map(toPlain);
  if (orderBy) rows.sort((a, b) => compare(a[orderBy], b[orderBy]) * (desc ? -1 : 1));
  return rows;
}

async function findOne(collection, filters) {
  let q = col(collection);
  for (const [field, value] of Object.entries(filters)) q = q.where(field, "==", value);
  const snap = await q.limit(1).get();
  return snap.empty ? null : toPlain(snap.docs[0]);
}

/** Documents whose field is one of the values (Firestore allows 30 per "in" query). */
async function findIn(collection, field, values) {
  const unique = [...new Set(values)];
  const rows = [];
  for (let i = 0; i < unique.length; i += 30) {
    const snap = await col(collection).where(field, "in", unique.slice(i, i + 30)).get();
    rows.push(...snap.docs.map(toPlain));
  }
  return rows;
}

function compare(a, b) {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  if (a instanceof Date) a = a.getTime();
  if (b instanceof Date) b = b.getTime();
  return a < b ? -1 : a > b ? 1 : 0;
}

/* ---- Uniqueness ---- */

/** The unique_keys document reserving a value, e.g. uniqueRef("email", "a@b.com"). */
function uniqueRef(kind, value) {
  const key = crypto.createHash("sha256").update(String(value).toLowerCase()).digest("hex");
  return col("unique_keys").doc(`${kind}_${key}`);
}

/** Firestore's error when batch.create() hits a document that already exists. */
const isAlreadyExists = (err) => err?.code === 6 || /ALREADY_EXISTS/.test(err?.message || "");

/**
 * Atomically create a record together with the unique_keys documents that
 * reserve its unique values. Throws (isAlreadyExists) if any value is taken,
 * in which case nothing is written.
 */
async function createWithUniques(collection, id, data, uniques = []) {
  const batch = firestore.batch();
  for (const [kind, value] of uniques) batch.create(uniqueRef(kind, value), { collection, record_id: id });
  batch.create(col(collection).doc(id), data);
  await batch.commit();
}

module.exports = {
  firestore,
  col,
  newId,
  now,
  Timestamp,
  toPlain,
  getById,
  getManyById,
  findWhere,
  findOne,
  findIn,
  uniqueRef,
  isAlreadyExists,
  createWithUniques,
};
