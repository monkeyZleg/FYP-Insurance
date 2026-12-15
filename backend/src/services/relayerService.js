const { ethers } = require("ethers");

/*
 * Backend relayer wallet (smart-contract-spec-hybrid.md Section 1).
 * Policyholders never hold a wallet in this model — every on-chain write
 * that would otherwise be "signed by the policyholder" is instead signed
 * by this server-held key and attributed to the caller's pseudonymous
 * holderId. Keep RELAYER_PRIVATE_KEY secret (env var only, never committed).
 */

const POLICY_REGISTRY_ABI = [
  "function createPolicy(bytes32 holderId, uint8 policyType, uint32 planId, uint8 mode, uint8 instalments, uint256 premium) external returns (uint256)",
  "function recordPayment(uint256 policyId, uint256 amount, bytes32 refHash) external",
  "function renewPolicy(uint256 oldPolicyId, uint8 mode, uint8 instalments, uint256 premium) external returns (uint256)",
  "function effectiveStatus(uint256 policyId) external view returns (uint8)",
  "function isEligible(uint256 policyId, bytes32 holderId, uint8 claimType, uint64 incidentDate) external view returns (bool ok, uint8 reason)",
  "function getPolicy(uint256 policyId) external view returns (tuple(bytes32 holderId, uint8 policyType, uint32 planId, uint64 startDate, uint64 endDate, uint8 mode, uint8 totalInstalments, uint8 paidInstalments, uint64 payDeadline, uint256 previousPolicyId, uint256 premium) policy)",
  "function grantRole(bytes32 role, address account) external",
  "event PolicyCreated(uint256 indexed policyId, bytes32 indexed holderId, uint8 policyType, uint8 mode)",
  "event PaymentRecorded(uint256 indexed policyId, uint256 amount, bytes32 refHash, uint8 instalmentNumber)",
  "event PolicyRenewed(uint256 indexed oldPolicyId, uint256 indexed newPolicyId, uint8 mode)",
  "error PolicyNotFound()",
  "error PayLaterNotAllowedOnCreate()",
  "error PolicyLapsedOrExpired()",
  "error RenewalNotEligible()",
  "error InvalidInstalmentCount()",
];

const CLAIM_REGISTRY_ABI = [
  "function submitClaim(bytes32 holderId, uint256 policyId, uint8 claimType, uint64 incidentDate, bytes32[] docHashes, bytes32 detailsHash, uint256 claimedAmount) external returns (uint256)",
  "function getClaim(uint256 claimId) external view returns (tuple(bytes32 holderId, uint256 policyId, uint8 claimType, uint64 incidentDate, uint64 submittedAt, bytes32 detailsHash, bytes32[] docHashes, address assignedVerifier, address decidedBy, uint64 decidedAt, bytes32 remarkHash, uint8 reasonCode, bool flagged, uint8 status, uint256 claimedAmount, uint256 approvedPayout, uint256 serviceCharge, uint256 netPayout) claim)",
  "function verifyDocument(uint256 claimId, bytes32 docHash) external view returns (bool)",
  "function serviceCharge() external view returns (bool flat, uint16 rateBps, uint256 flatFee, uint256 minFee, uint256 maxFee, bool policyholderPays)",
  "function quoteServiceCharge(uint256 payout) external view returns (uint256 charge, uint256 net)",
  "function totalServiceCharges() external view returns (uint256)",
  "event ClaimSubmitted(uint256 indexed claimId, uint256 indexed policyId, bytes32 indexed holderId, bytes32[] docHashes, bytes32 detailsHash, uint256 claimedAmount)",
  "event VerifierAssigned(uint256 indexed claimId, address indexed verifier)",
  "event ClaimDecided(uint256 indexed claimId, bool approve, address indexed verifier, uint8 reasonCode, bytes32 remarkHash, uint256 approvedPayout)",
  "event ClaimSettled(uint256 indexed claimId, bytes32 payoutRefHash, uint256 approvedPayout, uint256 serviceCharge, uint256 netPayout)",
  "event ClaimFlagged(uint256 indexed claimId, address indexed auditor, bytes32 findingHash)",
  "event DocumentReused(bytes32 indexed docHash, uint256 oldClaimId, uint256 newClaimId)",
  "event ServiceChargeUpdated(bool flat, uint16 rateBps, uint256 flatFee, uint256 minFee, uint256 maxFee, bool policyholderPays, address indexed updatedBy)",
  "error EmptyDocHashes()",
  "error TooManyDocHashes()",
  "error EmptyHash()",
  "error DuplicateDocument(bytes32 docHash, uint256 existingClaimId)",
  "error DuplicateClaimKey(bytes32 claimKey, uint256 existingClaimId)",
  "error NotEligible(uint8 reason)",
  "error ClaimNotFound()",
  "error NotAssignedVerifier()",
  "error InvalidVerifier()",
  "error InvalidStatus()",
  "error InvalidPayout()",
  "error PayoutExceedsClaim(uint256 approvedPayout, uint256 claimedAmount)",
  "error InvalidServiceCharge()",
];

// ClaimPool holds premiums and reserves as MYRT (simulated MYR stablecoin, sen).
// depositPremium calls PolicyRegistry.recordPayment, so its errors are listed too.
const CLAIM_POOL_ABI = [
  "function depositPremium(uint256 policyId, uint256 amountSen, bytes32 paymentRef) external",
  "function withdrawToBank(bytes32 holderId, uint256 amountSen, bytes32 bankRef) external",
  "function payoutAddressOf(bytes32 holderId) external pure returns (address)",
  "function reconciliation() external view returns (uint256 expected, uint256 actual, bool matches)",
  "function totalPremiums() external view returns (uint256)",
  "function totalFunded() external view returns (uint256)",
  "function totalPaidOut() external view returns (uint256)",
  "function totalFees() external view returns (uint256)",
  "function totalWithdrawn() external view returns (uint256)",
  "function feeAddress() external view returns (address)",
  "function token() external view returns (address)",
  "event PremiumDeposited(uint256 indexed policyId, uint256 amountSen, bytes32 paymentRef)",
  "event PoolFunded(address indexed by, uint256 amountSen)",
  "event ClaimPaid(uint256 indexed claimId, bytes32 indexed holderId, address payoutAddress, uint256 approvedSen, uint256 feeSen, uint256 netSen)",
  "event Withdrawn(bytes32 indexed holderId, uint256 amountSen, bytes32 bankRef)",
  "error ZeroAmount()",
  "error InsufficientPool(uint256 balance, uint256 needed)",
  "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
  "error PolicyNotFound()",
  "error PolicyLapsedOrExpired()",
];

const MYRT_ABI = ["function balanceOf(address account) external view returns (uint256)"];

/**
 * Decodes a thrown ethers ContractError against a contract's interface into
 * {code, args} (e.g. {code: "NotEligible", args: [3]}), or null if the
 * revert reason couldn't be decoded (a plain require() string, network
 * error, etc.) — callers fall back to err.message in that case.
 */
function decodeContractError(err, contract) {
  const data = err?.data || err?.error?.data || err?.info?.error?.data;
  if (!data) return null;
  try {
    const parsed = contract.interface.parseError(data);
    if (!parsed) return null;
    return { code: parsed.name, args: parsed.args };
  } catch {
    return null;
  }
}

// cacheTimeout -1: ethers otherwise reuses identical RPC answers for 250 ms,
// so two relayer transactions sent back to back would get the same nonce
// ("Nonce too low" on the local Hardhat node).
const provider = new ethers.JsonRpcProvider(process.env.RPC_URL, undefined, { cacheTimeout: -1 });
const relayerWallet = new ethers.Wallet(process.env.RELAYER_PRIVATE_KEY, provider);

function getPolicyRegistry() {
  return new ethers.Contract(
    process.env.POLICY_REGISTRY_ADDRESS || ethers.ZeroAddress,
    POLICY_REGISTRY_ABI,
    relayerWallet
  );
}

function getClaimRegistry() {
  return new ethers.Contract(
    process.env.CLAIM_REGISTRY_ADDRESS || ethers.ZeroAddress,
    CLAIM_REGISTRY_ABI,
    relayerWallet
  );
}

/** Read-only instance for anyone (no relayer signer needed) — used by public reads. */
function getPolicyRegistryReadOnly() {
  return new ethers.Contract(process.env.POLICY_REGISTRY_ADDRESS || ethers.ZeroAddress, POLICY_REGISTRY_ABI, provider);
}

function getClaimRegistryReadOnly() {
  return new ethers.Contract(process.env.CLAIM_REGISTRY_ADDRESS || ethers.ZeroAddress, CLAIM_REGISTRY_ABI, provider);
}

// Unset, a payment would be sent to address 0: it "succeeds" and records nothing.
function claimPoolAddress() {
  if (!process.env.CLAIM_POOL_ADDRESS) throw new Error("CLAIM_POOL_ADDRESS is not set in backend/.env (see the deploy script's output)");
  return process.env.CLAIM_POOL_ADDRESS;
}

function getClaimPool() {
  return new ethers.Contract(claimPoolAddress(), CLAIM_POOL_ABI, relayerWallet);
}

function getClaimPoolReadOnly() {
  return new ethers.Contract(claimPoolAddress(), CLAIM_POOL_ABI, provider);
}

/** MYRT token, at the address the pool reports (no separate env var needed). */
async function getMyrtReadOnly() {
  return new ethers.Contract(await getClaimPoolReadOnly().token(), MYRT_ABI, provider);
}

module.exports = {
  provider,
  relayerWallet,
  getPolicyRegistry,
  getClaimRegistry,
  getPolicyRegistryReadOnly,
  getClaimRegistryReadOnly,
  getClaimPool,
  getClaimPoolReadOnly,
  getMyrtReadOnly,
  decodeContractError,
};
