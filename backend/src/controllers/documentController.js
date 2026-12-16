const db = require("../services/db");
const { downloadFile } = require("../services/storageService");

/**
 * GET /api/documents/:claimId — the document list of a claim (no file bytes;
 * the files are in Cloud Storage). A policyholder may only list their own claim.
 */
async function getDocumentsByClaim(req, res) {
  const { claimId } = req.params;

  if (req.user.role === "policyholder") {
    const claim = await db.getById("claims", claimId);
    if (!claim || claim.holder_id !== req.user.holderId) return res.status(404).json({ error: "Claim not found" });
  }

  const docs = await db.findWhere("documents", { claim_id: claimId }, { orderBy: "uploaded_at", desc: true });
  res.json({ documents: docs.map(({ storage_path, ...listing }) => listing) });
}

/**
 * GET /api/documents/:claimId/:docId/file — the file's bytes, for the in-page
 * preview. Same access rule as the list: a policyholder only for their own claim.
 */
async function getDocumentFile(req, res) {
  const { claimId, docId } = req.params;

  if (req.user.role === "policyholder") {
    const claim = await db.getById("claims", claimId);
    if (!claim || claim.holder_id !== req.user.holderId) return res.status(404).json({ error: "Claim not found" });
  }

  const doc = await db.getById("documents", docId);
  const data = doc && doc.claim_id === claimId && (await downloadFile(doc.storage_path));
  if (!data) return res.status(404).json({ error: "File not found" });
  res.set("Content-Type", doc.mime_type || "application/octet-stream").set("Cache-Control", "no-store").send(data);
}

module.exports = { getDocumentsByClaim, getDocumentFile };
