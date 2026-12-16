/*
 * Buys one policy for each demo policyholder made by seed-demo-policyholders.js
 * (holder01…holder50@beicvs.demo), cycling through all 12 plans and mixing
 * Pay now with 3/6/12-month instalments. It goes through the running API, the
 * same calls the purchase page makes (create, then pay), so every policy and
 * payment is recorded on-chain by the relayer exactly like a real purchase.
 *
 * Needs the backend (and Hardhat node) running. Users who already have a
 * policy are skipped, so it is safe to re-run.
 *
 * Usage (from the backend folder): node scripts/seed-demo-policies.js
 */
require("dotenv").config();

const API = process.env.SEED_API_URL || `http://localhost:${process.env.PORT || 5000}`;
const COUNT = 50;
const PASSWORD = "123456";
const INSTALMENTS = [3, 6, 12];

async function call(path, { token, body } = {}) {
  const res = await fetch(`${API}${path}`, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path}: ${data.error || res.status}`);
  return data;
}

async function main() {
  const { plans } = await call("/api/policies/plans");
  let bought = 0;
  for (let i = 1; i <= COUNT; i++) {
    const email = `holder${String(i).padStart(2, "0")}@beicvs.demo`;
    try {
      const { token } = await call("/api/auth/login", { body: { email, password: PASSWORD, role: "policyholder" } });
      const { policies } = await call("/api/policies/my", { token });
      if (policies?.length) {
        console.log(`skipped ${email} (already has ${policies.length} policy)`);
        continue;
      }

      const plan = plans[(i - 1) % plans.length];
      // Every 4th user pays by instalments; the rest pay in full.
      const instalments = i % 4 === 0 ? INSTALMENTS[(i / 4) % INSTALMENTS.length] : null;
      const { policy } = await call("/api/policies", {
        token,
        body: { planId: plan.planId, paymentMode: instalments ? "Instalment" : "PayNow", instalmentCount: instalments ?? undefined },
      });
      await call(`/api/policies/${policy.id}/pay`, { token, body: {} }); // full premium, or the first instalment

      bought++;
      console.log(`${email}  ${plan.name} (RM ${plan.premiumRM})  ${instalments ? `${instalments} instalments, 1st paid` : "paid in full"}`);
    } catch (err) {
      console.log(`FAILED ${email}: ${err.message}`);
    }
  }
  console.log(`\n${bought} policies bought.`);
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error("Seed failed:", err.message);
    process.exit(1);
  }
);
