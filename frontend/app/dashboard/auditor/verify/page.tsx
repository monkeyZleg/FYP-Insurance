"use client";
import { useState } from "react";
import { apiFetch } from "@/lib/api";
import { useRole } from "@/hooks/useRole";
import CopyButton from "@/components/ui/CopyButton";
import {
  CubeRegular,
  DatabaseRegular,
  FingerprintRegular,
  ShieldCheckmarkFilled,
  ShieldErrorFilled,
} from "@fluentui/react-icons";
import PageHeader from "@/components/ui/PageHeader";
import Spinner from "@/components/ui/Spinner";
import { useErrorToast } from "@/lib/notify";

export default function HashIntegrityCheckerPage() {
  const { token } = useRole();
  const [claimId, setClaimId] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  useErrorToast(error, "Verification failed");
  const [result, setResult] = useState<{
    offChainHash: string;
    onChainHash: string;
    match: boolean;
    documentsMatch: boolean;
    recordedAt: string;
  } | null>(null);

  async function handleCheck(e?: React.FormEvent) {
    e?.preventDefault();
    if (!claimId.trim()) return;
    setLoading(true);
    setError("");
    setResult(null);
    try {
      // The server recomputes the hash of the stored form details and files and
      // compares them with the hashes the contract recorded at submission.
      const id = await resolveClaimId(claimId, token);
      const { claim } = await apiFetch(`/api/claims/${encodeURIComponent(id)}`, {}, token);
      if (!claim.on_chain_claim_id || !claim.integrity) throw new Error("This claim has not been recorded on-chain yet.");

      setResult({
        offChainHash: claim.integrity.offChainDetailsHash,
        onChainHash: claim.integrity.onChainDetailsHash,
        match: claim.integrity.detailsMatch && claim.integrity.documentsMatch,
        documentsMatch: claim.integrity.documentsMatch,
        recordedAt: new Date(claim.submitted_at).toLocaleString(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="max-w-3xl">
      <PageHeader
        title="Hash integrity checker"
        description="Compare a claim's off-chain details hash with the one its smart contract recorded."
      />

      <form onSubmit={handleCheck} className="card enter enter-2 p-5 sm:p-6">
        <label htmlFor="claim-id" className="field-label">
          Claim ID
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <FingerprintRegular fontSize={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-2" aria-hidden />
            <input
              id="claim-id"
              value={claimId}
              onChange={(e) => setClaimId(e.target.value)}
              placeholder="Claim ID, e.g. #e7e91f5c from the audit trail"
              className="textbox textbox-mono pl-10"
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <button type="submit" disabled={loading || !claimId.trim()} className="btn btn-accent sm:w-32">
            {loading && <Spinner />}
            {loading ? "Checking…" : "Verify"}
          </button>
        </div>
      </form>

      {result && (
        <section className="card pop-in mt-6 overflow-hidden" aria-live="polite">
          <div
            className="flex items-center gap-4 p-5 sm:p-6"
            style={{ background: result.match ? "var(--success-bg)" : "var(--critical-bg)" }}
          >
            {result.match ? (
              <ShieldCheckmarkFilled fontSize={40} className="shrink-0 text-[var(--success)]" aria-hidden />
            ) : (
              <ShieldErrorFilled fontSize={40} className="shrink-0 text-[var(--critical)]" aria-hidden />
            )}
            <div>
              <p className="t-subtitle text-fg">{result.match ? "Match" : "Mismatch"}</p>
              <p className="t-body text-fg-2">
                {result.match
                  ? "The stored details and files match what was recorded on-chain."
                  : result.documentsMatch
                    ? "The stored claim details differ from the on-chain hash — flag for investigation."
                    : "The stored files differ from the on-chain hashes — flag for investigation."}
              </p>
            </div>
          </div>
          <div className="space-y-5 p-5 sm:p-6">
            <HashRow icon={DatabaseRegular} label="Stored details, re-hashed now (database)" hash={result.offChainHash} other={result.onChainHash} />
            <HashRow icon={CubeRegular} label="Hash recorded on-chain at submission" hash={result.onChainHash} other={result.offChainHash} />
            <div className="flex flex-wrap justify-between gap-2 border-t border-[var(--divider-stroke)] pt-4 t-body">
              <span className="text-fg-2">Recorded on-chain at</span>
              <span className="text-fg tabular-nums">{result.recordedAt}</span>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

function HashRow({
  icon: Icon,
  label,
  hash,
  other,
}: {
  icon: typeof CubeRegular;
  label: string;
  hash: string;
  other: string;
}) {
  return (
    <div>
      <p className="mb-1.5 flex items-center gap-2 t-caption font-semibold text-fg-2">
        <Icon fontSize={14} aria-hidden /> {label}
      </p>
      <div className="flex items-start gap-2">
        <code className="hash-chip flex-1 !block !py-2 !text-[12.5px]">
          {hash
            ? Array.from(hash).map((ch, i) => (
                <span key={i} style={other && other[i] !== ch ? { color: "var(--critical)", fontWeight: 700 } : undefined}>
                  {ch}
                </span>
              ))
            : "—"}
        </code>
        {hash && (
          <span className="pt-1">
            <CopyButton value={hash} label="Copy hash" />
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * The audit trail shows claims as "#" + the first 8 characters of their ID, so
 * accept that: a short ID is looked up among all claims (auditors can list them).
 */
async function resolveClaimId(input: string, token: string | null | undefined) {
  const typed = input.trim().replace(/^#/, "");
  if (typed.length >= 20) return typed; // a full Firestore ID
  const { claims } = await apiFetch("/api/claims/all", {}, token ?? undefined);
  const matches = (claims as { id: string }[]).filter((c) => c.id.toLowerCase().startsWith(typed.toLowerCase()));
  if (matches.length === 0) throw new Error(`No claim found with ID #${typed}`);
  if (matches.length > 1) throw new Error(`#${typed} matches ${matches.length} claims; type more of the ID`);
  return matches[0].id;
}
