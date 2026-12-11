const db = require("../services/db");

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

module.exports = { getDocumentsByClaim };
