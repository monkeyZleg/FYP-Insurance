"use client";
import { ethers } from "ethers";
import { useMetaMask } from "./useMetaMask";

const CLAIM_REGISTRY_ADDRESS =
  process.env.NEXT_PUBLIC_CLAIM_REGISTRY_ADDRESS || ethers.ZeroAddress;

const ClaimRegistryABI = [
  "function assignVerifier(uint256 claimId, address verifier) external",
  "function decideClaim(uint256 claimId, bool approve, uint8 reasonCode, bytes32 remarkHash, uint256 approvedPayout) external",
  "function settleClaim(uint256 claimId, bytes32 payoutRefHash) external",
  "function setServiceCharge(bool flat, uint16 rateBps, uint256 flatFee, uint256 minFee, uint256 maxFee, bool policyholderPays) external",
  "function serviceCharge() external view returns (bool flat, uint16 rateBps, uint256 flatFee, uint256 minFee, uint256 maxFee, bool policyholderPays)",
  "function quoteServiceCharge(uint256 payout) external view returns (uint256 charge, uint256 net)",
  "function totalServiceCharges() external view returns (uint256)",
  "function flagClaim(uint256 claimId, bytes32 findingHash) external",
  "function getClaim(uint256 claimId) external view returns (tuple(bytes32 holderId, uint256 policyId, uint8 claimType, uint64 incidentDate, uint64 submittedAt, bytes32 detailsHash, bytes32[] docHashes, address assignedVerifier, address decidedBy, uint64 decidedAt, bytes32 remarkHash, uint8 reasonCode, bool flagged, uint8 status, uint256 claimedAmount, uint256 approvedPayout, uint256 serviceCharge, uint256 netPayout))",
  "function verifyDocument(uint256 claimId, bytes32 docHash) external view returns (bool)",
  "event ClaimSubmitted(uint256 indexed claimId, uint256 indexed policyId, bytes32 indexed holderId, bytes32[] docHashes, bytes32 detailsHash, uint256 claimedAmount)",
  "event VerifierAssigned(uint256 indexed claimId, address indexed verifier)",
  "event ClaimDecided(uint256 indexed claimId, bool approve, address indexed verifier, uint8 reasonCode, bytes32 remarkHash, uint256 approvedPayout)",
  "event ClaimSettled(uint256 indexed claimId, bytes32 payoutRefHash, uint256 approvedPayout, uint256 serviceCharge, uint256 netPayout)",
  "event ClaimFlagged(uint256 indexed claimId, address indexed auditor, bytes32 findingHash)",
];

const CLAIM_POOL_ADDRESS = process.env.NEXT_PUBLIC_CLAIM_POOL_ADDRESS || ethers.ZeroAddress;

// Settlement goes through the pool so the MYRT payout moves in the same tx;
// ClaimRegistry.settleClaim only accepts calls from the pool.
const ClaimPoolABI = [
  "function settleClaim(uint256 claimId, bytes32 payoutRefHash) external",
  "function fundPool(uint256 amountSen) external",
  "error InsufficientPool(uint256 balance, uint256 needed)",
];

// Amounts live on-chain in sen (RM x 100).
export const toSen = (rm: number) => BigInt(Math.round(rm * 100));
export const toRM = (sen: bigint) => Number(sen) / 100;

/** Staff-only (verifier / admin / auditor): signs ClaimRegistry writes with their own MetaMask wallet. */
export function useClaimRegistry() {
  const { signer } = useMetaMask();

  function getContract() {
    if (!signer) throw new Error("Wallet not connected");
    return new ethers.Contract(
      CLAIM_REGISTRY_ADDRESS,
      ClaimRegistryABI,
      signer
    );
  }

  function hashText(text: string): string {
    return ethers.keccak256(ethers.toUtf8Bytes(text));
  }

  function randomRefHash(): string {
    return ethers.hexlify(ethers.randomBytes(32));
  }

  async function assignVerifier(claimId: string | number, verifierAddress: string) {
    const contract = getContract();
    const tx = await contract.assignVerifier(claimId, verifierAddress);
    return await tx.wait();
  }

  async function decideClaim(
    claimId: string | number,
    approve: boolean,
    reasonCode: number,
    remark: string,
    approvedPayoutRM = 0
  ) {
    const contract = getContract();
    const remarkHash = remark ? hashText(remark) : randomRefHash();
    // The contract requires a payout above 0 to approve and exactly 0 to reject.
    const payout = approve ? toSen(approvedPayoutRM) : BigInt(0);
    const tx = await contract.decideClaim(claimId, approve, reasonCode, remarkHash, payout);
    return { receipt: await tx.wait(), remarkHash };
  }

  function getPool() {
    if (!signer) throw new Error("Wallet not connected");
    return new ethers.Contract(CLAIM_POOL_ADDRESS, ClaimPoolABI, signer);
  }

  /** Settle and pay from the ClaimPool: net to the policyholder, service charge to the insurer. */
  async function settleClaim(claimId: string | number, payoutRefHash?: string) {
    const hash = payoutRefHash || randomRefHash();
    const pool = getPool();
    try {
      const tx = await pool.settleClaim(claimId, hash);
      return { receipt: await tx.wait(), payoutRefHash: hash };
    } catch (err) {
      // ethers doesn't always fill err.revert for estimateGas failures, so decode the raw data.
      const data = (err as { data?: string }).data;
      let revert: ethers.ErrorDescription | null = null;
      try {
        revert = data ? pool.interface.parseError(data) : null;
      } catch {}
      if (revert?.name === "InsufficientPool")
        throw new Error(`Pool has RM ${toRM(revert.args[0]).toFixed(2)} but this payout needs RM ${toRM(revert.args[1]).toFixed(2)}. Fund the pool first.`);
      throw err;
    }
  }

  /** Admin top-up of insurer reserves (mints MYRT into the pool). */
  async function fundPool(amountRM: number) {
    const tx = await getPool().fundPool(toSen(amountRM));
    return await tx.wait();
  }

  /** Service charge and net payout (RM) the contract would apply to this payout right now. */
  async function quoteServiceCharge(payoutRM: number) {
    const contract = getContract();
    const [charge, net] = await contract.quoteServiceCharge(toSen(payoutRM));
    return { serviceCharge: toRM(charge), net: toRM(net) };
  }

  async function flagClaim(claimId: string | number, findingText?: string) {
    const contract = getContract();
    const findingHash = findingText ? hashText(findingText) : randomRefHash();
    const tx = await contract.flagClaim(claimId, findingHash);
    return { receipt: await tx.wait(), findingHash };
  }

  async function getClaim(claimId: string | number) {
    const contract = getContract();
    return await contract.getClaim(claimId);
  }

  async function verifyDocument(claimId: string | number, docHash: string) {
    const contract = getContract();
    return await contract.verifyDocument(claimId, docHash);
  }

  return {
    assignVerifier,
    decideClaim,
    settleClaim,
    fundPool,
    quoteServiceCharge,
    flagClaim,
    getClaim,
    verifyDocument,
    hashText,
    randomRefHash,
    getContract,
  };
}
