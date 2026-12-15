const db = require("../services/db");
const { uploadFile, downloadFile, deleteFiles } = require("../services/storageService");
const { runChecks, verifyIdentity, maskIc, hashIc } = require("../services/ekycService");

/*
 * eKYC submissions live in Firestore (ekyc_submissions) and the three images
 * in Cloud Storage under ekyc/<userId>/<submissionId>/. Only the paths are
 * kept in Firestore, and the images are only served to staff.
 *
 * "One live submission per account and per IC number" (the old partial
 * UNIQUE indexes) is enforced with two unique_keys documents created in the
 * same atomic batch as the submission. They are removed when a submission
 * is rejected, so the policyholder can try again.
 */
const LIVE_USER = "ekyc_user";
const LIVE_IC = "ekyc_ic";

/** What the API returns for a submission: never the image paths or bytes. */
function summary(row, account) {
  return {
    id: row.id,
    user_id: row.user_id,
    full_name: row.full_name,
    ic_number_masked: row.ic_number_masked,
    date_of_birth: row.date_of_birth,
    gender: row.gender ?? null,
    has_ic_back: Boolean(row.ic_back_path),
    ic_front_hash: row.ic_front_hash,
    ic_back_hash: row.ic_back_hash ?? null,
    selfie_hash: row.selfie_hash,
    checks: row.checks || {},
    status: row.status,
    reject_reason: row.reject_reason ?? null,
    reviewed_at: row.reviewed_at ?? null,
    submitted_at: row.submitted_at,
    account: account ? { full_name: account.full_name, email: account.email } : null,
  };
}

/** summary() for many rows, with each owner's account looked up in one read. */
async function summaries(rows) {
  const ids = [...new Set(rows.map((r) => r.user_id))];
  const accounts = new Map((await db.getManyById("users", ids)).filter(Boolean).map((u) => [u.id, u]));
  return rows.map((r) => summary(r, accounts.get(r.user_id)));
}

const formatIc = (d) => `${d.slice(0, 6)}-${d.slice(6, 8)}-${d.slice(8)}`;

/** The 12 digits OCR read off the card: the matched number, else its best candidate. */
const cardIc = (idc) => (idc?.on_card || idc?.candidates?.find((c) => /^\d{12}/.test(c)) || "").slice(0, 12) || null;
const num = (v, dp) => (typeof v === "number" ? v.toFixed(dp) : "?");

/**
 * One eKYC service reason (ekyc/ekyc_core.py decide()) -> { code, severity, message } for the eKYC page.
 * severity "error" = negative evidence (decide()'s hard fails and missing faces), "warning" = not established.
 */
function toFailure(reason, checks) {
  const idc = checks?.id_number;
  const face = checks?.face || {};
  const band = `${num(face.review_floor, 2)}–${num(face.threshold, 2)}`;
  switch (reason) {
    case "id_number_unreadable":
      return { code: "ic_number", severity: "error", message: "MyKad number: we couldn't read the number on the card" };
    case "id_number_mismatch": {
      const read = cardIc(idc);
      return {
        code: "ic_number",
        severity: "error",
        message: read ? `MyKad number: you typed ${idc.claimed}, the card reads ${read}` : `MyKad number: you typed ${idc?.claimed}, which isn't on the card`,
      };
    }
    case "name_mismatch":
    case "name_partial":
      return {
        code: "name",
        severity: "warning",
        message: `Name on card does not ${reason === "name_partial" ? "fully " : ""}match what you typed (score ${num(checks?.name?.score, 3)})`,
      };
    case "no_face_on_card":
      return { code: "no_face_ic", severity: "error", message: "No face found on your MyKad photo" };
    case "no_face_in_selfie":
      return { code: "no_face_selfie", severity: "warning", message: "No face found in your face scan" };
    case "face_low_confidence":
      return { code: "face", severity: "warning", message: `Face match ${num(face.similarity, 3)} is inside the review band ${band}` };
    case "face_mismatch":
      return { code: "face", severity: "error", message: `Face match ${num(face.similarity, 3)} is below ${num(face.review_floor, 2)}: not the person on the MyKad` };
    default:
      return { code: reason, severity: "error", message: "We couldn't confirm your identity" };
  }
}

const BORDERLINE_REASONS = ["face_low_confidence", "name_mismatch", "name_partial"];
const MIN_NAME_SCORE = 0.2;

/**
 * IC number matched and nothing failed outright: the face sits in the review band
 * and/or the name only partly matches (name score >= 0.2). Both scores must exist.
 */
function isBorderline(ai) {
  const c = ai.checks || {};
  const reasons = ai.reasons || [];
  return (
    ai.decision === "review" &&
    c.id_number?.match === true &&
    reasons.length > 0 &&
    reasons.every((r) => BORDERLINE_REASONS.includes(r)) &&
    typeof c.face?.similarity === "number" &&
    typeof c.name?.score === "number" &&
    c.name.score >= MIN_NAME_SCORE
  );
}

/** The raw numbers behind the failures, for the one-line summary on the eKYC page. */
const failureDetails = (checks) => ({
  icMatch: !!checks?.id_number?.match,
  nameScore: checks?.name?.score ?? null,
  similarity: checks?.face?.similarity ?? null,
  threshold: checks?.face?.threshold ?? null,
});

/**
 * POST /api/ekyc — policyholder submits IC details, MyKad photos and a live
 * selfie (multipart). The AI service checks first: the IC number and name read
 * off the card must match what was typed, the selfie must be a live face
 * matching the card's photo. A pass (or borderline pass) is saved as pending
 * for a verifier's second review (PATCH /:id/review); a failure is answered
 * 422 and nothing is stored.
 */
async function submitEkyc(req, res) {
  const { fullName, icNumber } = req.body;
  const f = req.files || {};
  const files = { icFront: f.icFront?.[0], icBack: f.icBack?.[0], selfie: f.selfie?.[0] };

  const userId = req.user.userId;
  const done = (await db.findWhere("ekyc_submissions", { user_id: userId })).find((s) => ["pending", "verified"].includes(s.status));
  if (done)
    return res.status(409).json({ error: done.status === "verified" ? "Your eKYC is already verified" : "Your eKYC is already waiting for review" });

  const account = await db.getById("users", userId);
  const { errors, checks, parsed, hashes } = runChecks({ fullName, icNumber, accountName: account?.full_name, files });
  if (errors.length) return res.status(400).json({ error: errors[0], errors, checks });

  const ai = await verifyIdentity({ ...files, icNumber: parsed.digits, fullName: fullName.trim() });
  if (ai.error)
    return res.status(503).json({ error: `The identity check service is unavailable (${ai.error}). Please try again shortly.` });

  // A "review" that is only a borderline face and/or a close name is accepted, but
  // flagged for the verifier's second review; any other non-pass is refused.
  const flagged = ai.decision !== "pass" && isBorderline(ai);
  if (ai.decision !== "pass" && !flagged) {
    const failures = (ai.reasons || []).map((r) => toFailure(r, ai.checks));
    if (!failures.length) failures.push(toFailure("unknown"));
    return res.status(422).json({ error: failures[0].message, failures, details: failureDetails(ai.checks) });
  }

  checks.ocr = { icNumberMatches: true, nameScore: ai.checks.name.score };
  checks.faceMatch = { similarity: ai.checks.face.similarity, threshold: ai.checks.face.threshold };
  if (flagged) checks.reviewFlags = ai.reasons;

  const id = db.newId();
  const icHash = hashIc(parsed.digits);
  const base = `ekyc/${userId}/${id}`;
  const uploaded = [];
  try {
    for (const [kind, file] of [["ic-front", files.icFront], ["ic-back", files.icBack], ["selfie", files.selfie]]) {
      if (file) uploaded.push(await uploadFile(`${base}/${kind}`, file.buffer, file.mimetype));
    }
    await db.createWithUniques(
      "ekyc_submissions",
      id,
      {
        user_id: userId,
        full_name: fullName.trim(),
        ic_number_masked: maskIc(parsed.digits),
        ic_hash: icHash,
        date_of_birth: parsed.dob,
        gender: parsed.gender,
        ic_front_path: `${base}/ic-front`,
        ic_front_mime: files.icFront.mimetype,
        ic_front_hash: hashes.icFront,
        ic_back_path: files.icBack ? `${base}/ic-back` : null,
        ic_back_mime: files.icBack?.mimetype ?? null,
        ic_back_hash: hashes.icBack ?? null,
        selfie_path: `${base}/selfie`,
        selfie_mime: files.selfie.mimetype,
        selfie_hash: hashes.selfie,
        checks,
        status: "pending",
        reject_reason: null,
        reviewed_by: null,
        reviewed_at: null,
        submitted_at: db.now(),
      },
      [
        [LIVE_USER, userId],
        [LIVE_IC, icHash],
      ]
    );
    res.status(201).json({ submission: { id, status: "pending" }, checks });
  } catch (err) {
    await deleteFiles(uploaded);
    if (db.isAlreadyExists(err)) {
      // Which reservation was taken: this account's, or the IC number's by someone else.
      const ownTaken = (await db.uniqueRef(LIVE_USER, userId).get()).exists;
      return res.status(409).json({
        error: ownTaken ? "Your eKYC is already waiting for review" : "This IC number is already linked to another account",
      });
    }
    throw err;
  }
}

/** GET /api/ekyc/me — the policyholder's latest submission (or null). */
async function getMyEkyc(req, res) {
  const [latest] = await db.findWhere("ekyc_submissions", { user_id: req.user.userId }, { orderBy: "submitted_at", desc: true });
  const submission = latest ? (await summaries([latest]))[0] : null;
  res.json({ submission, verified: submission?.status === "verified" });
}

// Second-review queue: AI-passed (or legacy pending) submissions no person has reviewed yet.
const awaitingReview = (r) => !r.reviewed_by && r.status !== "rejected";

/** GET /api/ekyc?status=verified | ?review=pending — staff review queue. */
async function listEkyc(req, res) {
  const { status, review } = req.query;
  let rows;
  if (review === "pending")
    rows = (await db.findWhere("ekyc_submissions", {}, { orderBy: "submitted_at" })).filter(awaitingReview);
  else if (status) rows = await db.findWhere("ekyc_submissions", { status }, { orderBy: "submitted_at" });
  else rows = await db.findWhere("ekyc_submissions", {}, { orderBy: "submitted_at", desc: true });
  res.json({ submissions: await summaries(rows) });
}

const FILE_KINDS = { "ic-front": "ic_front", "ic-back": "ic_back", selfie: "selfie" };

/** GET /api/ekyc/:id/file/:kind — staff view one image (ic-front | ic-back | selfie). */
async function getEkycFile(req, res) {
  const field = FILE_KINDS[req.params.kind];
  if (!field) return res.status(400).json({ error: "kind must be ic-front, ic-back or selfie" });
  const row = await db.getById("ekyc_submissions", req.params.id);
  const data = row && (await downloadFile(row[`${field}_path`]));
  if (!data) return res.status(404).json({ error: "File not found" });
  res.set("Content-Type", row[`${field}_mime`]).set("Cache-Control", "no-store").send(data);
}

/** PATCH /api/ekyc/:id/review — verifier/admin approves or declines on second review. Body: { decision, reason? } */
async function reviewEkyc(req, res) {
  const { decision, reason } = req.body;
  if (!["verified", "rejected"].includes(decision))
    return res.status(400).json({ error: "decision must be 'verified' or 'rejected'" });
  if (decision === "rejected" && !String(reason || "").trim())
    return res.status(400).json({ error: "A reason is required when rejecting" });

  const update = {
    status: decision,
    reject_reason: decision === "rejected" ? reason.trim() : null,
    reviewed_by: req.user.id,
    reviewed_at: db.now(),
  };
  // A transaction, so two reviewers can't both decide the same submission.
  const current = await db.getById("ekyc_submissions", req.params.id); // also rejects ids Firestore can't use
  if (!current) return res.status(404).json({ error: "No submission awaiting review with that id" });
  const ref = db.col("ekyc_submissions").doc(current.id);
  const done = await db.firestore.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !awaitingReview(snap.data())) return false;
    tx.update(ref, update);
    if (decision === "rejected") {
      // Free the reservations so the policyholder (and this IC) can submit again.
      tx.delete(db.uniqueRef(LIVE_USER, snap.get("user_id")));
      tx.delete(db.uniqueRef(LIVE_IC, snap.get("ic_hash")));
    }
    return true;
  });
  if (!done) return res.status(404).json({ error: "No submission awaiting review with that id" });
  res.json({ submission: { id: req.params.id, status: update.status, reject_reason: update.reject_reason, reviewed_at: update.reviewed_at.toDate() } });
}

/**
 * Middleware: only let verified policyholders through. Put it after
 * policyholderAuth on any route that should need eKYC, e.g.
 *   router.post("/", policyholderAuth, requireEkyc, createPolicy);
 */
async function requireEkyc(req, res, next) {
  const rows = await db.findWhere("ekyc_submissions", { user_id: req.user.userId });
  if (!rows.some((r) => r.status === "verified")) return res.status(403).json({ error: "Please complete eKYC identity verification first", code: "EKYC_REQUIRED" });
  next();
}

module.exports = { isBorderline, toFailure, submitEkyc, getMyEkyc, listEkyc, getEkycFile, reviewEkyc, requireEkyc };
