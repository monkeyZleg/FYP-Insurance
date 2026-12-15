const express = require("express");
const router = express.Router();
const policyholderAuth = require("../middleware/policyholderAuth");
const { requireEkyc } = require("../controllers/ekycController");
const {
  listPlans,
  createPolicy,
  recordPayment,
  renewPolicy,
  getMyPolicies,
  getPayments,
  getEligibility,
} = require("../controllers/policyController");

router.get("/plans", listPlans);
router.get("/my", policyholderAuth, getMyPolicies);
router.post("/", policyholderAuth, requireEkyc, createPolicy);
router.post("/:id/pay", policyholderAuth, requireEkyc, recordPayment);
router.post("/:id/renew", policyholderAuth, requireEkyc, renewPolicy);
router.get("/:id/payments", policyholderAuth, getPayments);
router.get("/:id/eligibility", policyholderAuth, getEligibility);

module.exports = router;
