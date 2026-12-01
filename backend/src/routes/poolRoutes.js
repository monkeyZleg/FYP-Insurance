const express = require("express");
const router = express.Router();
const rbac = require("../middleware/rbacMiddleware");
const policyholderAuth = require("../middleware/policyholderAuth");
const { summary, transactions, myPayouts, withdraw } = require("../controllers/poolController");

router.get("/summary", rbac("admin", "auditor"), summary);
router.get("/transactions", rbac("admin", "auditor"), transactions);
router.get("/my", policyholderAuth, myPayouts);
router.post("/withdraw", policyholderAuth, withdraw);

module.exports = router;
