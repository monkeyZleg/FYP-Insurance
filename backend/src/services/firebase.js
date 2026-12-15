const fs = require("fs");
const path = require("path");
const { initializeApp, cert, getApps } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { getStorage } = require("firebase-admin/storage");

/*
 * Firebase Admin SDK.
 *   Firestore       every record that used to live in PostgreSQL
 *                   (users, policies, claims, documents, ekyc_submissions)
 *   Cloud Storage   the uploaded files: claim documents and eKYC images
 *
 * The backend signs in with a service account key, which is not limited by
 * Firestore / Storage security rules. Those rules (firebase/*.rules) deny
 * every browser request: the frontend never talks to Firebase directly,
 * only to this API, so the existing login and role checks protect the data.
 *
 * FIREBASE_SERVICE_ACCOUNT  path to the service account JSON key
 * FIREBASE_STORAGE_BUCKET   e.g. your-project.firebasestorage.app
 */

function loadCredential() {
  const keyPath = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!keyPath) return undefined; // GOOGLE_APPLICATION_CREDENTIALS or the local emulators
  const full = path.resolve(keyPath);
  if (!fs.existsSync(full)) throw new Error(`FIREBASE_SERVICE_ACCOUNT file not found: ${full}`);
  return cert(JSON.parse(fs.readFileSync(full, "utf8")));
}

if (!getApps().length) {
  const credential = loadCredential();
  initializeApp({
    ...(credential && { credential }),
    projectId: process.env.FIREBASE_PROJECT_ID || undefined,
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET,
  });
}

const firestore = getFirestore();
// Optional fields (e.g. ic_back on an eKYC submission) are simply left out.
firestore.settings({ ignoreUndefinedProperties: true });

if (!process.env.FIREBASE_STORAGE_BUCKET)
  throw new Error("FIREBASE_STORAGE_BUCKET is not set in backend/.env (e.g. your-project-id.firebasestorage.app)");
const bucket = getStorage().bucket();

module.exports = { firestore, bucket };
