// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/access/AccessControl.sol";
import "./MYRT.sol";
import "./PolicyRegistry.sol";
import "./ClaimRegistry.sol";

/// @title ClaimPool
/// @notice Holds premiums and insurer reserves as MYRT (simulated MYR
///         stablecoin, amounts in sen) and pays settled claims out of them,
///         so every ringgit in and out has a transaction hash.
/// @dev Needs: MINTER_ROLE on MYRT, RELAYER_ROLE on PolicyRegistry and
///      SETTLER_ROLE on ClaimRegistry. Fee and net payout are never passed
///      in: they are read from ClaimRegistry after it settles the claim.
contract ClaimPool is AccessControl {
    bytes32 public constant RELAYER_ROLE = keccak256("RELAYER_ROLE");
    bytes32 public constant ADMIN_ROLE = keccak256("ADMIN_ROLE");

    MYRT public immutable token;
    PolicyRegistry public immutable policyRegistry;
    ClaimRegistry public immutable claimRegistry;

    /// @notice Insurer address that receives service charges.
    address public feeAddress;

    uint256 public totalPremiums;  // premiums deposited
    uint256 public totalFunded;    // insurer capital added
    uint256 public totalPaidOut;   // net payouts sent to policyholders
    uint256 public totalFees;      // service charges sent to feeAddress
    uint256 public totalWithdrawn; // payouts policyholders "withdrew to bank" (burned)

    error ZeroAmount();
    error ZeroAddress();
    error InsufficientPool(uint256 balance, uint256 needed);

    event PremiumDeposited(uint256 indexed policyId, uint256 amountSen, bytes32 paymentRef);
    event PoolFunded(address indexed by, uint256 amountSen);
    event ClaimPaid(
        uint256 indexed claimId,
        bytes32 indexed holderId,
        address payoutAddress,
        uint256 approvedSen,
        uint256 feeSen,
        uint256 netSen
    );
    event Withdrawn(bytes32 indexed holderId, uint256 amountSen, bytes32 bankRef);
    event FeeAddressUpdated(address feeAddress);

    constructor(MYRT token_, PolicyRegistry policyRegistry_, ClaimRegistry claimRegistry_, address feeAddress_) {
        if (feeAddress_ == address(0)) revert ZeroAddress();
        token = token_;
        policyRegistry = policyRegistry_;
        claimRegistry = claimRegistry_;
        feeAddress = feeAddress_;
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
    }

    /// @notice Receive-only address that holds a policyholder's payouts.
    /// @dev Derived from a hash, so no private key exists for it: the
    ///      policyholder needs no wallet, and nobody can move the tokens
    ///      except through withdrawToBank.
    function payoutAddressOf(bytes32 holderId) public pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked("MYRT payout", holderId)))));
    }

    // ---------------------------------------------------------------
    // Money in
    // ---------------------------------------------------------------

    /// @notice Record a premium payment on the policy and mint the same
    ///         amount of MYRT into the pool, in one transaction.
    function depositPremium(uint256 policyId, uint256 amountSen, bytes32 paymentRef)
        external
        onlyRole(RELAYER_ROLE)
    {
        if (amountSen == 0) revert ZeroAmount();
        policyRegistry.recordPayment(policyId, amountSen, paymentRef);
        totalPremiums += amountSen;
        token.mint(address(this), amountSen);
        emit PremiumDeposited(policyId, amountSen, paymentRef);
    }

    /// @notice Insurer capital top-up when the pool runs low.
    function fundPool(uint256 amountSen) external onlyRole(ADMIN_ROLE) {
        if (amountSen == 0) revert ZeroAmount();
        totalFunded += amountSen;
        token.mint(address(this), amountSen);
        emit PoolFunded(msg.sender, amountSen);
    }

    // ---------------------------------------------------------------
    // Money out
    // ---------------------------------------------------------------

    /// @notice Settle an approved claim and pay it from the pool: net payout
    ///         to the policyholder's payout address, service charge to the
    ///         insurer. Reverts (and nothing is settled) if the pool is short.
    function settleClaim(uint256 claimId, bytes32 payoutRefHash) external onlyRole(ADMIN_ROLE) {
        claimRegistry.settleClaim(claimId, payoutRefHash);
        ClaimRegistry.Claim memory c = claimRegistry.getClaim(claimId);

        uint256 needed = c.netPayout + c.serviceCharge;
        uint256 balance = token.balanceOf(address(this));
        if (balance < needed) revert InsufficientPool(balance, needed);

        address to = payoutAddressOf(c.holderId);
        totalPaidOut += c.netPayout;
        totalFees += c.serviceCharge;
        if (c.netPayout > 0) token.transfer(to, c.netPayout);
        if (c.serviceCharge > 0) token.transfer(feeAddress, c.serviceCharge);

        emit ClaimPaid(claimId, c.holderId, to, c.approvedPayout, c.serviceCharge, c.netPayout);
    }

    /// @notice Simulated "withdraw to bank": burns MYRT from the
    ///         policyholder's payout address. Called by the backend relayer.
    function withdrawToBank(bytes32 holderId, uint256 amountSen, bytes32 bankRef)
        external
        onlyRole(RELAYER_ROLE)
    {
        if (amountSen == 0) revert ZeroAmount();
        totalWithdrawn += amountSen;
        token.burn(payoutAddressOf(holderId), amountSen);
        emit Withdrawn(holderId, amountSen, bankRef);
    }

    function setFeeAddress(address feeAddress_) external onlyRole(ADMIN_ROLE) {
        if (feeAddress_ == address(0)) revert ZeroAddress();
        feeAddress = feeAddress_;
        emit FeeAddressUpdated(feeAddress_);
    }

    // ---------------------------------------------------------------
    // Audit views
    // ---------------------------------------------------------------

    /// @notice Reconciliation: what the pool should hold from its own
    ///         running totals, against what MYRT says it actually holds.
    function reconciliation() external view returns (uint256 expected, uint256 actual, bool matches) {
        expected = totalPremiums + totalFunded - totalPaidOut - totalFees;
        actual = token.balanceOf(address(this));
        matches = expected == actual;
    }
}
