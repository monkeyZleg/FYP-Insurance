# UI spec: verify eKYC before buying or paying for insurance

**Rule:** a policyholder can't buy, renew or pay for a policy until their eKYC is **verified**.
The UI checks this up front and sends them through eKYC, then brings them back to the plan
they picked. The backend enforces the same rule, so the UI check is for a smooth journey, not
for security.

Branch: `ekyc-test-1`. Status markers: ✅ built on this branch · 🔲 to build.

---

## 1. Where the gate applies

| Entry point | URL | Backend call that needs eKYC |
|---|---|---|
| Buy a plan (Plans page → plan card) | `/dashboard/policyholder/policies/purchase?planId=<id>` | `POST /api/policies` |
| Pay an unpaid / instalment policy (My policies) | `/dashboard/policyholder/policies/purchase?payId=<id>` | `POST /api/policies/:id/pay` |
| Renew (My policies) | `/dashboard/policyholder/policies/purchase?renewId=<id>` | `POST /api/policies/:id/renew` |

All three land on the same purchase page, so **the gate lives in one place: the purchase page**.
Browsing plans, quotes and My policies stays open to everyone.

---

## 2. User flow

```mermaid
flowchart TD
    A[Plans page / My policies] -->|Buy, Pay or Renew| B[Purchase page loads]
    B --> C{GET /api/ekyc/me<br/>verified?}
    C -->|checking| L[Loading skeleton]
    C -->|request failed| E[Error: couldn't check identity<br/>Retry button]
    C -->|not verified| G[Gate screen:<br/>Verify your identity first]
    C -->|verified| P[Normal purchase steps:<br/>Configure → Review → Payment]
    G -->|Verify now| K[eKYC page<br/>?next=purchase URL]
    K --> S[MyKad details → face scan → verifying]
    S -->|failed| F[Verification failed dialog<br/>retry on the spot]
    F --> S
    S -->|verified| V[Identity verified card]
    V -->|Continue to payment| B
    P -->|backend says 403 EKYC_REQUIRED| G
```

---

## 3. Screens

### 3.1 Plans page: early notice 🔲

If the user isn't verified, show an info bar above the plan grid so they aren't surprised later.
Plan cards stay clickable.

- **Component:** `InfoBar severity="info"`
- **Title:** "Verify your identity before you buy"
- **Body:** "You'll need your MyKad and a quick face scan. It takes about a minute."
- **Action:** link button **"Verify now"** → `/dashboard/policyholder/ekyc?next=/dashboard/policyholder/policies/plans`
- Hidden when verified, and while the status is loading (no flash).

### 3.2 Purchase page: the gate ✅ (return link 🔲)

The purchase page calls `GET /api/ekyc/me` on load, alongside the plan and policy requests.

| State | What the user sees |
|---|---|
| Checking | The existing `PurchaseSkeleton` |
| Verified | The normal steps (Configure → Review → Payment), unchanged |
| Not verified | The gate screen below; no payment steps, no amounts to pay |
| Status request failed 🔲 | `InfoBar severity="error"`: "We couldn't check your identity status." + **Retry** button. Don't show the gate: the user may already be verified. |

**Gate screen** (`EmptyState`, built):

- **Icon:** `ShieldCheckmarkRegular`
- **Title:** "Verify your identity first"
- **Body:** "You need a verified eKYC (MyKad + face scan) before you can buy, renew or pay for a policy."
- **Primary action:** **"Verify now"** → `/dashboard/policyholder/ekyc?next=<current purchase URL, encoded>` 🔲
  (built today as "Go to eKYC" without `next`).
- **Secondary action** 🔲: **"Back to plans"** → `/dashboard/policyholder/policies/plans`.

**Fallback from the backend** 🔲: if `createPolicy`, `payPolicy` or `renewPolicy` fails with
`403` and `code: "EKYC_REQUIRED"` (for example the status changed in another tab), switch to the
gate screen instead of showing the raw error. The error body is on `err.body` (see `frontend/lib/api.ts`).

### 3.3 eKYC page: send them back ✅ (return 🔲)

The verification flow itself is built: MyKad details → face scan dialog → "Verifying your identity"
→ verified card or "Verification failed" dialog. Only the exit changes:

- Read `next` from the query string.
- On the **Identity verified** card, the button becomes:
  - **"Continue to payment"** → `next`, when `next` is present and valid;
  - **"Continue to policy"** → `/dashboard/policyholder/policies/plans` otherwise (today's behaviour).
- **Accept `next` only if it starts with `/dashboard/policyholder/`.** Anything else (full URLs,
  `//evil.com`, other roles' pages) is ignored and the user goes to the plans page. This stops the
  page being used as an open redirect.
- A user who is **already verified** and opens the eKYC page with `next` sees the verified card with
  "Continue to payment", so the link works both ways.

### 3.4 Side menu 🔲 (optional)

Next to **Identity (eKYC)** in `AppShell`, show a small badge while not verified: "Required" in the
caution tone. Hide it once verified.

---

## 4. API contract the UI relies on

| Call | Response used by the UI |
|---|---|
| `GET /api/ekyc/me` | `{ submission, verified: boolean }`. `verified` is the only field the gate reads. |
| `POST /api/ekyc` (multipart) | `201` verified and saved · `422 { failures: [{ code, message }] }` failed, nothing saved · `400 { errors }` form errors · `409` already verified, or IC linked to another account · `503` AI service unavailable |
| `POST /api/policies`, `/:id/pay`, `/:id/renew` | `403 { error, code: "EKYC_REQUIRED" }` when not verified (`requireEkyc` middleware) |

Failed eKYC attempts are not stored, so "not verified" covers both "never tried" and "tried and
failed". There is no pending or admin-review state.

---

## 5. Copy

| Where | Text |
|---|---|
| Plans info bar title | Verify your identity before you buy |
| Plans info bar body | You'll need your MyKad and a quick face scan. It takes about a minute. |
| Gate title | Verify your identity first |
| Gate body | You need a verified eKYC (MyKad + face scan) before you can buy, renew or pay for a policy. |
| Gate buttons | Verify now · Back to plans |
| Status error | We couldn't check your identity status. · Retry |
| Verified card button (with `next`) | Continue to payment |
| Verified card button (no `next`) | Continue to policy |

---

## 6. Accessibility

- The gate is a page state, not a modal: focus moves to the gate's heading when it replaces the
  steps, so screen readers announce it.
- Info bars use the existing `InfoBar` roles (`status` for info, `alert` for errors).
- "Verify now" is a link (`<Link>`), not a button that navigates in script, so it opens in a new
  tab and shows its target.
- Status isn't shown by colour alone: the badge has the word "Required".

---

## 7. Acceptance checklist

- [ ] Unverified user, Plans page: info bar shown; cards still open the purchase page.
- [ ] Unverified user, `purchase?planId=…`: gate shown, no payment step or amount visible.
- [ ] Same for `purchase?payId=…` and `purchase?renewId=…`.
- [ ] "Verify now" opens the eKYC page with `next` set to the purchase URL.
- [ ] After a successful eKYC, "Continue to payment" returns to the same plan, now showing the Configure step.
- [ ] A failed eKYC keeps the user on the eKYC page with the failure dialog; nothing is saved.
- [ ] `next=https://example.com` or `next=//example.com` is ignored, and the button goes to the plans page.
- [ ] `/api/ekyc/me` failing shows the error with Retry, not the gate.
- [ ] Calling `POST /api/policies` directly without eKYC returns `403 EKYC_REQUIRED`, and the purchase page switches to the gate.
- [ ] Verified user: no info bar, no gate, purchase works as before.

---

## 8. Files to change

| File | Change |
|---|---|
| `frontend/app/dashboard/policyholder/policies/purchase/page.tsx` | `next` on the gate link, "Back to plans", status-error state with Retry, `EKYC_REQUIRED` fallback |
| `frontend/app/dashboard/policyholder/ekyc/page.tsx` | Read and validate `next`; "Continue to payment" |
| `frontend/app/dashboard/policyholder/policies/plans/page.tsx` | Info bar when not verified |
| `frontend/components/layout/AppShell.tsx` | Optional "Required" badge |
| `backend/src/routes/policyRoutes.js` | None: `requireEkyc` is already on create, pay and renew ✅ |
