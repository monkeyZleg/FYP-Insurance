"use client";
import { useEffect, useState } from "react";
import { CheckmarkRegular, DismissRegular, EyeRegular, ShieldCheckmarkRegular } from "@fluentui/react-icons";
import { apiFetch } from "@/lib/api";
import { useRole } from "@/hooks/useRole";
import PageHeader from "@/components/ui/PageHeader";
import EmptyState from "@/components/ui/EmptyState";
import InfoBar from "@/components/ui/InfoBar";
import Dialog from "@/components/ui/Dialog";
import Spinner from "@/components/ui/Spinner";

const API_URL = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:5000";

interface Submission {
  id: string;
  full_name: string;
  ic_number_masked: string;
  date_of_birth: string;
  has_ic_back: boolean;
  // Older rows saved faceMatch in other shapes (a string, { error }, ...), so nothing here is guaranteed.
  checks: {
    faceMatch?: { similarity?: unknown; threshold?: unknown };
    ocr?: { nameScore?: unknown };
    reviewFlags?: unknown; // AI reasons when it was accepted as borderline (face in review band / close name)
  } | null;
  submitted_at: string;
  account: { full_name: string; email: string };
}

const date = (iso: string) => new Date(iso).toLocaleDateString("en-MY", { day: "2-digit", month: "short", year: "numeric" });
const age = (dob: string) => Math.floor((Date.now() - new Date(dob).getTime()) / 31_557_600_000);
const borderline = (s: Submission) => Array.isArray(s.checks?.reviewFlags) && s.checks.reviewFlags.length > 0;
function firstPass(s: Submission) {
  const fm = s.checks?.faceMatch;
  const face =
    typeof fm?.similarity === "number" ? `face similarity ${fm.similarity.toFixed(2)}${typeof fm.threshold === "number" ? `, needs ≥ ${fm.threshold}` : ""}` : "";
  if (borderline(s)) {
    const ns = s.checks?.ocr?.nameScore;
    return `Borderline: ${[face, typeof ns === "number" ? `name score ${ns.toFixed(2)}` : ""].filter(Boolean).join(", ")}`;
  }
  return face ? `Passed (${face})` : "Passed";
}

export default function VerifierEkycPage() {
  const { token } = useRole();
  const [rows, setRows] = useState<Submission[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [viewing, setViewing] = useState<Submission | null>(null);
  const [declining, setDeclining] = useState<Submission | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    apiFetch("/api/ekyc?review=pending", {}, token)
      .then((d) => setRows(d.submissions || []))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [token]);

  async function decide(s: Submission, decision: "verified" | "rejected", reason?: string) {
    setBusy(s.id);
    setError("");
    try {
      await apiFetch(`/api/ekyc/${s.id}/review`, { method: "PATCH", body: JSON.stringify({ decision, reason }) }, token || undefined);
      setRows((r) => r.filter((x) => x.id !== s.id));
      setViewing(null);
      setDeclining(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Review failed");
    } finally {
      setBusy(null);
    }
  }

  const actions = (s: Submission) => (
    <>
      <button type="button" className="btn" onClick={() => setDeclining(s)} disabled={busy === s.id}>
        <DismissRegular /> Decline
      </button>
      <button type="button" className="btn btn-accent" onClick={() => decide(s, "verified")} disabled={busy === s.id}>
        {busy === s.id ? <Spinner /> : <CheckmarkRegular />} Approve
      </button>
    </>
  );

  return (
    <div>
      <PageHeader
        title="Verifier eKYC review"
        description="Second-pass verification queue. Inspect each applicant's MyKad photos and user details before approving or declining."
        actions={<span className="badge badge-accent">{rows.length} pending 2nd review</span>}
      />

      {error && (
        <InfoBar severity="error" className="mb-4">
          {error}
        </InfoBar>
      )}

      {loading && !!token ? (
        <div className="space-y-3" aria-busy>
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton h-20" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState icon={ShieldCheckmarkRegular} title="You're all caught up" body="No eKYC submissions are waiting for a second review." />
        </div>
      ) : (
        <ul className="stagger space-y-2">
          {rows.map((s) => (
            <li key={s.id} className="card flex flex-wrap items-center gap-x-5 gap-y-3 p-4 sm:p-5">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="t-body-strong text-fg">{s.full_name}</span>
                  <span className="font-mono text-[12.5px] text-fg-2">{s.ic_number_masked}</span>
                  <span className="badge badge-caution !h-5">Pending 2nd review</span>
                </p>
                <p className="mt-0.5 flex flex-wrap gap-x-3 t-caption text-fg-2">
                  <span>{s.account.email}</span>
                  <span>1st pass: {firstPass(s)}</span>
                  <span>Submitted {date(s.submitted_at)}</span>
                </p>
              </div>
              <button type="button" className="btn" onClick={() => setViewing(s)} aria-label={`View ${s.full_name}'s documents`}>
                <EyeRegular />
              </button>
              {actions(s)}
            </li>
          ))}
        </ul>
      )}

      {viewing && !declining && (
        <Dialog title={viewing.full_name} width={720} onClose={() => setViewing(null)} footer={actions(viewing)}>
          <p className="mb-4 text-fg-2">Second-pass MyKad and face scan inspection.</p>
          <dl className="card mb-4 grid grid-cols-2 gap-4 p-4">
            <div>
              <dt className="t-caption text-fg-2">MyKad number (masked)</dt>
              <dd className="font-mono">{viewing.ic_number_masked}</dd>
            </div>
            <div>
              <dt className="t-caption text-fg-2">Date of birth &amp; age</dt>
              <dd>
                {date(viewing.date_of_birth)} ({age(viewing.date_of_birth)} yr)
              </dd>
            </div>
            <div>
              <dt className="t-caption text-fg-2">Account</dt>
              <dd>
                {viewing.account.full_name} · {viewing.account.email}
              </dd>
            </div>
            <div>
              <dt className="t-caption text-fg-2">1st-pass biometric result</dt>
              <dd className={borderline(viewing) ? "text-[var(--caution)]" : "text-[var(--success)]"}>{firstPass(viewing)}</dd>
            </div>
          </dl>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <EkycImage id={viewing.id} kind="ic-front" label="MyKad — front" token={token} />
            {viewing.has_ic_back && <EkycImage id={viewing.id} kind="ic-back" label="MyKad — back" token={token} />}
            <EkycImage id={viewing.id} kind="selfie" label="Face scan selfie" token={token} />
          </div>
        </Dialog>
      )}

      {declining && <DeclineDialog s={declining} busy={busy === declining.id} onCancel={() => setDeclining(null)} onConfirm={(r) => decide(declining, "rejected", r)} />}
    </div>
  );
}

/** The image endpoint needs the Bearer token, so <img src> can't hit it directly: fetch it as a blob. */
function EkycImage({ id, kind, label, token }: { id: string; kind: string; label: string; token: string | null }) {
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let objectUrl: string | undefined;
    fetch(`${API_URL}/api/ekyc/${id}/file/${kind}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then((r) => (r.ok ? r.blob() : Promise.reject()))
      .then((b) => setUrl((objectUrl = URL.createObjectURL(b))))
      .catch(() => setFailed(true));
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id, kind, token]);

  return (
    <figure>
      <div className="grid aspect-[4/3] place-items-center overflow-hidden rounded-[var(--radius-control)] bg-[var(--subtle-fill-secondary)]">
        {url ? (
          <a href={url} target="_blank" rel="noreferrer" className="h-full w-full">
            {/* eslint-disable-next-line @next/next/no-img-element -- blob URL, next/image can't optimise it */}
            <img src={url} alt={label} className="h-full w-full object-cover" />
          </a>
        ) : failed ? (
          <span className="t-caption text-fg-2">Couldn&apos;t load image</span>
        ) : (
          <Spinner />
        )}
      </div>
      <figcaption className="mt-1 t-caption text-fg-2">{label}</figcaption>
    </figure>
  );
}

function DeclineDialog({ s, busy, onCancel, onConfirm }: { s: Submission; busy: boolean; onCancel: () => void; onConfirm: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  return (
    <Dialog
      title={`Decline ${s.full_name}?`}
      as="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (reason.trim()) onConfirm(reason.trim());
      }}
      onClose={onCancel}
      dismissible={!busy}
      footer={
        <>
          <button type="submit" className="btn btn-danger" disabled={busy || !reason.trim()}>
            {busy && <Spinner />} Decline
          </button>
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        </>
      }
    >
      <p className="mb-3 text-fg-2">Their eKYC will be revoked and they&apos;ll have to verify again before buying a policy or claiming.</p>
      <label htmlFor="decline-reason" className="field-label">
        Reason
      </label>
      <textarea id="decline-reason" className="textbox" value={reason} onChange={(e) => setReason(e.target.value)} required />
    </Dialog>
  );
}
