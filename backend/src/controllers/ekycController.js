const db = require("../services/db");
const { runChecks, verifyIdentity, maskIc, hashIc } = require("../services/ekycService");

// Never send the image bytes in a listing.
const SUMMARY = `
  SELECT e.id, e.user_id, e.full_name, e.ic_number_masked, e.date_of_birth, e.gender,
         e.ic_back IS NOT NULL AS has_ic_back, e.ic_front_hash, e.ic_back_hash, e.selfie_hash,
         e.checks, e.status, e.reject_reason, e.reviewed_at, e.submitted_at,
         json_build_object('full_name', u.full_name, 'email', u.email) AS account
  FROM ekyc_submissions e JOIN users u ON u.id = e.user_id`;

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

  const done = await db.one("SELECT status FROM ekyc_submissions WHERE user_id = $1 AND status IN ('pending','verified')", [req.user.userId]);
  if (done)
    return res.status(409).json({ error: done.status === "verified" ? "Your eKYC is already verified" : "Your eKYC is already waiting for review" });

  const account = await db.one("SELECT full_name FROM users WHERE id = $1", [req.user.userId]);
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

  try {
    // Only rejected rows can be left here (pending/verified were refused above).
    await db.query("DELETE FROM ekyc_submissions WHERE user_id = $1 AND status = 'rejected'", [req.user.userId]);
    const row = await db.one(
      `INSERT INTO ekyc_submissions
         (user_id, full_name, ic_number_masked, ic_hash, date_of_birth, gender,
          ic_front, ic_front_mime, ic_front_hash, ic_back, ic_back_mime, ic_back_hash,
          selfie, selfie_mime, selfie_hash, checks, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'pending')
       RETURNING id, status`,
      [
        req.user.userId,
        fullName.trim(),
        maskIc(parsed.digits),
        hashIc(parsed.digits),
        parsed.dob,
        parsed.gender,
        files.icFront.buffer,
        files.icFront.mimetype,
        hashes.icFront,
        files.icBack?.buffer ?? null,
        files.icBack?.mimetype ?? null,
        hashes.icBack ?? null,
        files.selfie.buffer,
        files.selfie.mimetype,
        hashes.selfie,
        checks,
      ]
    );
    res.status(201).json({ submission: row, checks });
  } catch (err) {
    if (err.code === "23505")
      return res.status(409).json({ error: "This IC number is already linked to another account" });
    throw err;
  }
}

/** GET /api/ekyc/me — the policyholder's latest submission (or null). */
async function getMyEkyc(req, res) {
  const row = await db.one(`${SUMMARY} WHERE e.user_id = $1 ORDER BY e.submitted_at DESC LIMIT 1`, [req.user.userId]);
  res.json({ submission: row, verified: row?.status === "verified" });
}

// Second-review queue: AI-passed (or legacy pending) submissions no person has reviewed yet.
const AWAITING_REVIEW = "e.reviewed_by IS NULL AND e.status <> 'rejected'";

/** GET /api/ekyc?status=verified | ?review=pending — staff review queue. */
async function listEkyc(req, res) {
  const { status, review } = req.query;
  const rows = review === "pending"
    ? await db.query(`${SUMMARY} WHERE ${AWAITING_REVIEW} ORDER BY e.submitted_at`)
    : status
    ? await db.query(`${SUMMARY} WHERE e.status = $1 ORDER BY e.submitted_at`, [status])
    : await db.query(`${SUMMARY} ORDER BY e.submitted_at DESC`);
  res.json({ submissions: rows });
}

const FILE_COLUMNS = { "ic-front": "ic_front", "ic-back": "ic_back", selfie: "selfie" };

/** GET /api/ekyc/:id/file/:kind — admin views one image (ic-front | ic-back | selfie). */
async function getEkycFile(req, res) {
  const col = FILE_COLUMNS[req.params.kind];
  if (!col) return res.status(400).json({ error: "kind must be ic-front, ic-back or selfie" });
  const row = await db.one(`SELECT ${col} AS data, ${col}_mime AS mime FROM ekyc_submissions WHERE id = $1`, [req.params.id]);
  if (!row?.data) return res.status(404).json({ error: "File not found" });
  res.set("Content-Type", row.mime).set("Cache-Control", "no-store").send(row.data);
}

/** PATCH /api/ekyc/:id/review — verifier/admin approves or declines on second review. Body: { decision, reason? } */
async function reviewEkyc(req, res) {
  const { decision, reason } = req.body;
  if (!["verified", "rejected"].includes(decision))
    return res.status(400).json({ error: "decision must be 'verified' or 'rejected'" });
  if (decision === "rejected" && !String(reason || "").trim())
    return res.status(400).json({ error: "A reason is required when rejecting" });

  const row = await db.one(
    `UPDATE ekyc_submissions
       SET status = $2, reject_reason = $3, reviewed_by = $4, reviewed_at = now()
     WHERE id = $1 AND reviewed_by IS NULL AND status <> 'rejected'
     RETURNING id, status, reject_reason, reviewed_at`,
    [req.params.id, decision, decision === "rejected" ? reason.trim() : null, req.user.id]
  );
  if (!row) return res.status(404).json({ error: "No submission awaiting review with that id" });
  res.json({ submission: row });
}

/**
 * Middleware: only let verified policyholders through. Put it after
 * policyholderAuth on any route that should need eKYC, e.g.
 *   router.post("/", policyholderAuth, requireEkyc, createPolicy);
 */
async function requireEkyc(req, res, next) {
  const row = await db.one("SELECT 1 FROM ekyc_submissions WHERE user_id = $1 AND status = 'verified'", [req.user.userId]);
  if (!row) return res.status(403).json({ error: "Please complete eKYC identity verification first", code: "EKYC_REQUIRED" });
  next();
}

module.exports = { isBorderline, toFailure, submitEkyc, getMyEkyc, listEkyc, getEkycFile, reviewEkyc, requireEkyc };
