const { bucket } = require("./firebase");

/*
 * Cloud Storage for uploaded files. The bucket is private: files are only
 * reached through this backend, which checks the caller's role first.
 *
 *   claims/<claimId>/<documentId>                    claim documents
 *   ekyc/<userId>/<submissionId>/<ic-front|ic-back|selfie>
 */

async function uploadFile(path, buffer, contentType) {
  await bucket.file(path).save(buffer, {
    resumable: false,
    contentType,
    metadata: { cacheControl: "private, no-store" },
  });
  return path;
}

/** The file's bytes, or null if it doesn't exist. */
async function downloadFile(path) {
  if (!path) return null;
  try {
    const [buffer] = await bucket.file(path).download();
    return buffer;
  } catch (err) {
    if (err.code === 404) return null;
    throw err;
  }
}

/** Remove files, ignoring ones already gone (used to clean up after a failed save). */
async function deleteFiles(paths) {
  await Promise.all(paths.filter(Boolean).map((p) => bucket.file(p).delete({ ignoreNotFound: true }).catch(() => {})));
}

module.exports = { uploadFile, downloadFile, deleteFiles };
