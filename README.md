# ChainIns — Blockchain-Enhanced Insurance Claim Verification System

**Student:** Leong Seng Khuan (TP070856) | **Program:** BSc (Hons) Computer Science | **APU**

## Overview

ChainIns is a web-based blockchain-enhanced insurance claim verification system that replaces centralized, opaque claim records with a tamper-proof, independently verifiable audit trail on the Ethereum blockchain.

It also includes a policyholder Policy Module (buy, renew, pay for a policy — simulated payments) that gates claim eligibility, per `policyholder-policy-module.md` and `smart-contract-spec-hybrid.md`.

## Hybrid Signing Model (Option B)

Not every user has a crypto wallet, so the contracts separate **who acts** from **who signs**:

| Actor | Login | Signs blockchain transactions with |
|---|---|---|
| Policyholder | Email + password (hashed with scrypt in the `users` table) | **Backend relayer wallet**, on their behalf. Represented on-chain by a pseudonymous `holderId`, never a wallet address. |
| Verifier / Admin / Auditor | Email + password (accounts created by an admin) | Their own wallet in MetaMask (`VERIFIER_ROLE` / `ADMIN_ROLE` / `AUDITOR_ROLE`), connected from the dashboard only when they act on-chain |

Two contracts: `PolicyRegistry.sol` ("is this policy valid?") and `ClaimRegistry.sol` ("what happened to this claim?", calls `PolicyRegistry.isEligible()` before accepting a claim). See `smart-contract-spec-hybrid.md` for the full spec, permission matrix and security considerations.

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | Next.js + React + Tailwind CSS |
| Backend | Node.js + Express.js (relayer wallet for policyholder actions) |
| Blockchain | Solidity + Hardhat + OpenZeppelin AccessControl + Ethers.js v6 |
| Wallet | MetaMask (staff, for signing on-chain actions only) |
| Auth | Email/password with scrypt + JWT for every role; the login page asks which role you're signing in as |
| Database | Firebase Cloud Firestore (Admin SDK, backend only): accounts, policy links, claim form text, eKYC details |
| File Storage | Firebase Cloud Storage: claim documents and eKYC images; Firestore keeps each file's path and SHA-256 hash |

## Project Structure

```
beicvs/
├── contracts/          # Solidity smart contracts
├── scripts/            # Hardhat deployment scripts
├── test/               # Smart contract tests
├── backend/            # Node.js + Express API
├── frontend/           # Next.js app
├── database/           # SQL schema files
└── hardhat.config.js
```

## Quick Start

### 1. Install Dependencies

```bash
# Root (Hardhat)
npm install

# Backend
cd backend && npm install

# Frontend
cd frontend && npm install
```

### 2. Configure Environment

Copy `.env.example` files and fill in your values:
- `backend/.env` — `FIREBASE_SERVICE_ACCOUNT` (path to the service account key JSON), `FIREBASE_PROJECT_ID`, `FIREBASE_STORAGE_BUCKET`, `HOLDER_ID_SALT` (pseudonymous holder ID salt — generate once, never change after policyholders register), `RELAYER_PRIVATE_KEY` (backend-held wallet that signs every policyholder action), `POLICY_REGISTRY_ADDRESS` / `CLAIM_REGISTRY_ADDRESS` / `CLAIM_POOL_ADDRESS` (from step 4), JWT secret
- `frontend/.env.local` — `NEXT_PUBLIC_CLAIM_REGISTRY_ADDRESS` / `NEXT_PUBLIC_CLAIM_POOL_ADDRESS` (staff MetaMask calls)

### 3. Set Up Database

The database is the Firebase project `fyp-insurance-62fb6`: Cloud Firestore for records and Cloud Storage for files. Only the backend talks to Firebase, through the Admin SDK with a service account key (Firebase console > Project settings > Service accounts > Generate new private key; save it as `backend/firebase-service-account.json`, which is gitignored). Firestore and Cloud Storage must both be enabled in the Firebase console. The rules in `firebase/` deny every browser request.

Firestore needs no schema. For the demo accounts on an empty project run `npm run seed:firebase` in `backend` (all use password `Demo@12345`: `admin@beicvs.demo`, `verifier@beicvs.demo`, `auditor@beicvs.demo`, `demo@beicvs.demo`). To copy an existing Aiven PostgreSQL database instead, put its `DATABASE_URL` / `DATABASE_CA_CERT` in `backend/.env` and run `npm run migrate:firebase -- --dry-run`, then `npm run migrate:firebase`.

**The blockchain is the record of every claim and policy transaction.** Claim and policy status, assigned verifier, decision, approved payout, service charge, net payout, flags, payments and the audit trail are read from the contracts, never copied into the database. The database keeps only what a public, permanent chain shouldn't hold: login accounts, the claim form the policyholder filled in, uploaded files and the verifier's written remark (the chain stores the hashes, and the server re-hashes the stored data on every claim view to detect tampering).

`database/*.sql` describe the old PostgreSQL schema; they are kept only for reference and for the one-time migration.

### 3b. Start the eKYC face-match service

eKYC reads the IC number and name off the MyKad photo (RapidOCR) and matches the live selfie to the card photo (YuNet + ArcFace), then decides on the spot. Policyholders must pass eKYC before they can buy, renew or pay for a policy. Run it with `ekyc/start-server.cmd` (or `pip install -r ekyc/requirements.txt` then `python ekyc/server.py`) on port 8000, and set `EKYC_URL=http://127.0.0.1:8000` in `backend/.env`. See `ekyc/README.md`.

### 4. Compile & Deploy Contracts

```bash
npx hardhat compile

# Terminal 1 - start the local blockchain and leave it running
npm run node

# Terminal 2 - deploy both contracts to it
npm run deploy:local
```

`npm run node` prints 20 test accounts with their private keys. The deploy script uses account #1 as the relayer (put its private key in `backend/.env` as `RELAYER_PRIVATE_KEY`), #2 as admin, #3 as verifier and #4 as auditor (import those into MetaMask, network `http://127.0.0.1:8545`, chain ID `31337`). The node saves every transaction to `chain-data/localhost.jsonl` and replays them when it starts (`scripts/persist-chain.js`), so policies and claims survive a restart and you deploy only once. To start from an empty chain (needed after changing a contract), stop the node, delete that file, start it and deploy again.

`scripts/deploy.js` deploys `PolicyRegistry` then `ClaimRegistry`, grants `RELAYER_ROLE` on both to `RELAYER_ADDRESS` (falls back to a dev test account if unset — set it to the address matching your backend's `RELAYER_PRIVATE_KEY`), and grants `ADMIN_ROLE`/`VERIFIER_ROLE`/`AUDITOR_ROLE` to Hardhat test accounts for local demo purposes. It prints ready-to-paste lines for `backend/.env` and `frontend/.env.local` and saves the addresses to `deployments/localhost.json`.

### What the contracts cover

| Feature | On-chain |
|---|---|
| Insurance types | `PolicyType { Car, Motor, Travel, Health }` - the same four as the claim form and quote pages |
| Buy / renew / pay (pay now, instalments, pay later) | `PolicyRegistry.createPolicy` / `renewPolicy` / `recordPayment`; status computed from timestamps |
| Claim eligibility | `PolicyRegistry.isEligible` - owner, type, coverage dates, policy status |
| Tamper prevention | Document and claim-form hashes stored with the claim; `verifyDocument` |
| Duplicate claim detection | Same document hash, or same policy + type + incident date, is refused |
| Amount claimed | `claimedAmount` (sen) - the approved payout can never exceed it |
| Verifier decision | `decideClaim` with the approved payout |
| Service charge at payout | `settleClaim` computes the charge (default 2%, min RM 10, max RM 200) and stores payout, charge and net; admin can change it with `setServiceCharge` |
| Simulated MYR stablecoin (MYRT) | ERC-20, 2 decimals (1 unit = 1 sen), 1 MYRT = RM 1 by rule; local network only, no real value |
| Claim pool | `ClaimPool.depositPremium` records the payment and mints MYRT into the pool in one tx; admin `fundPool` adds reserves; admin `ClaimPool.settleClaim` settles on ClaimRegistry (only the pool holds `SETTLER_ROLE`) and pays net to the policyholder, fee to the insurer, or reverts if the pool is short |
| Policyholder payouts | Each holder gets a receive-only address derived from their holderId (no private key exists, no MetaMask needed); "withdraw to bank" burns the tokens via the relayer |
| Reconciliation | `ClaimPool.reconciliation()`: premiums + funding − payouts − fees vs the pool's real MYRT balance; shown on the auditor's Claim pool page with a solvency check |
| Audit trail | Every step emits an event; auditors can `flagClaim` |

Existing database: run `database/migrate-chain-v2.sql` once.

### 5. Run Tests

```bash
npx hardhat test
```

### 6. Start Development Servers

```bash
# Backend
cd backend && npm run dev

# Frontend
cd frontend && npm run dev
```

## User Roles

| Role | Login | Capabilities |
|---|---|---|
| Policyholder | Email + password | Buy/renew/pay for a policy, submit claims, upload documents, track status |
| Verifier | Email + password | Review assigned claims, approve/reject |
| Admin | Email + password | Manage users, assign claims to verifiers, settle approved claims |
| Auditor | Email + password | Read-only blockchain audit trail, hash verification, flag claims for investigation |

## License

MIT
