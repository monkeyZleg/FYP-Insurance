"use client";
import { Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowRightRegular,
  CameraRegular,
  CheckmarkCircleFilled,
  ClockRegular,
  ContactCardRegular,
  ContactCardRibbonRegular,
  DismissRegular,
  ShieldCheckmarkFilled,
  ShieldCheckmarkRegular,
} from "@fluentui/react-icons";
import { apiFetchAuth } from "@/lib/api";
import { useRole } from "@/hooks/useRole";
import PageHeader from "@/components/ui/PageHeader";
import InfoBar from "@/components/ui/InfoBar";
import Dialog from "@/components/ui/Dialog";
import Spinner from "@/components/ui/Spinner";
import ToneBadge from "@/components/ui/ToneBadge";

type EkycStatus = "pending" | "verified" | "rejected";

interface EkycSubmission {
  id: string;
  full_name: string;
  ic_number_masked: string;
  date_of_birth: string;
  gender: "male" | "female";
  status: EkycStatus;
  reject_reason: string | null;
  submitted_at: string;
  reviewed_at: string | null;
}

type CardKey = "icFront" | "icBack";

const CARD_FIELDS: { key: CardKey; label: string; hint: string; Icon: typeof ContactCardRegular }[] = [
  { key: "icFront", label: "Section 1 · MyKad — front", hint: "All four corners visible, no glare.", Icon: ContactCardRegular },
  { key: "icBack", label: "Section 2 · MyKad — back (optional)", hint: "Helps the reviewer confirm the card.", Icon: ContactCardRibbonRegular },
];

/** Formats digits as YYMMDD-PB-####. */
function formatIc(v: string) {
  const d = v.replace(/\D/g, "").slice(0, 12);
  return [d.slice(0, 6), d.slice(6, 8), d.slice(8)].filter(Boolean).join("-");
}

interface Failure {
  code: string;
  severity: "error" | "warning";
  message: string;
}
interface FailureDetails {
  icMatch: boolean;
  nameScore: number | null;
  similarity: number | null;
  threshold: number | null;
}
type Phase = "form" | "scan" | "verifying" | { failures: Failure[]; details?: FailureDetails };

// Failures a new face scan can fix; anything else needs the MyKad or details changed.
const SCAN_FAILURES = ["face", "spoof", "no_face_selfie"];

// What to try next, per failure code (backend toFailure()).
const TIPS: Record<string, string[]> = {
  ic_number: ["Type the 12 digits exactly as printed on the card", "Make sure you uploaded the front, not the back", "Avoid glare — the number must stay legible"],
  name: ["Type your name exactly as printed on the MyKad"],
  no_face_ic: ["Retake the MyKad photo so the photo on the card is clear"],
  face: ["Keep your face centred inside the camera outline", "Face a bright light source with no harsh shadows", "Remove glasses, hats, or anything covering your face"],
  no_face_selfie: ["Keep your face centred inside the camera outline", "Face a bright light source with no harsh shadows"],
};

const fixed = (v: number | null, dp: number) => (v === null ? "n/a" : v.toFixed(dp));

/** Only accept a return path inside the policyholder dashboard: never a full URL or //host (open redirect). */
function safeNext(next: string | null) {
  return next && next.startsWith("/dashboard/policyholder/") ? next : null;
}

export default function EkycPage() {
  return (
    <Suspense fallback={null}>
      <EkycFlow />
    </Suspense>
  );
}

function EkycFlow() {
  const next = safeNext(useSearchParams().get("next"));
  const { token, userName } = useRole();
  const [submission, setSubmission] = useState<EkycSubmission | null>(null);
  const [loading, setLoading] = useState(true);
  // null until the user edits it: prefill from the account name.
  const [nameInput, setFullName] = useState<string | null>(null);
  const fullName = nameInput ?? userName ?? "";
  const [icNumber, setIcNumber] = useState("");
  const [files, setFiles] = useState<Partial<Record<CardKey, File>>>({});
  const [previews, setPreviews] = useState<Partial<Record<CardKey, string>>>({});
  const [errors, setErrors] = useState<string[]>([]);
  const [phase, setPhase] = useState<Phase>("form");

  useEffect(() => {
    if (!token) return;
    apiFetchAuth("/api/ekyc/me", {}, token)
      .then((d) => setSubmission(d.submission))
      .catch(() => setSubmission(null))
      .finally(() => setLoading(false));
  }, [token]);

  // Free the preview URLs when the page closes; pickFile frees each one it replaces.
  const previewsRef = useRef(previews);
  useEffect(() => {
    previewsRef.current = previews;
  }, [previews]);
  useEffect(() => () => Object.values(previewsRef.current).forEach((u) => u && URL.revokeObjectURL(u)), []);

  function pickFile(key: CardKey, file?: File) {
    if (previews[key]) URL.revokeObjectURL(previews[key]!);
    setFiles((f) => ({ ...f, [key]: file }));
    const url = file ? URL.createObjectURL(file) : undefined;
    setPreviews((p) => ({ ...p, [key]: url }));
  }

  function toScan(e: FormEvent) {
    e.preventDefault();
    const missing: string[] = [];
    if (!fullName.trim()) missing.push("Full name is required");
    if (icNumber.replace(/\D/g, "").length !== 12) missing.push("IC number must be 12 digits");
    if (!files.icFront) missing.push("MyKad front photo is required");
    setErrors(missing);
    if (!missing.length) setPhase("scan");
  }

  async function verify(selfie: File) {
    const body = new FormData();
    body.append("fullName", fullName);
    body.append("icNumber", icNumber);
    if (files.icFront) body.append("icFront", files.icFront);
    if (files.icBack) body.append("icBack", files.icBack);
    body.append("selfie", selfie);

    setPhase("verifying");
    try {
      await apiFetchAuth("/api/ekyc", { method: "POST", body }, token || undefined);
      const d = await apiFetchAuth("/api/ekyc/me", {}, token || undefined);
      setSubmission(d.submission);
      setPhase("form");
    } catch (err) {
      const { failures, details } = (err as { body?: { failures?: Failure[]; details?: FailureDetails } }).body ?? {};
      if (failures) return setPhase({ failures, details });
      setErrors([err instanceof Error ? err.message : "Submission failed"]);
      setPhase("form");
    }
  }

  if (phase === "verifying") return <Verifying />;
  if (submission?.status === "verified" || submission?.status === "pending") return <Status s={submission} next={next} />;

  const showForm = !loading;

  return (
    <div className="max-w-[720px]">
      <PageHeader
        title="Identity verification (eKYC)"
        description="Verify your identity with your MyKad and a face scan before buying a policy or making a claim. Your IC number is stored masked and never written to the blockchain."
      />

      {loading && <div className="skeleton h-32" aria-busy />}

      {!loading && submission?.status === "rejected" && (
        <InfoBar severity="error" title="Your last eKYC was declined" className="mb-4">
          {submission.reject_reason ? `${submission.reject_reason}. ` : ""}Please verify again.
        </InfoBar>
      )}

      {showForm && (
        <form onSubmit={toScan} noValidate className="card enter enter-2 space-y-5 p-5">
          {errors.length > 0 && (
            <InfoBar severity="error" title="Please fix the following">
              <ul className="list-disc pl-5">
                {errors.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            </InfoBar>
          )}

          <div>
            <label htmlFor="fullName" className="field-label">
              Full name (as on MyKad)
            </label>
            <input id="fullName" className="textbox" value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" />
          </div>

          <div>
            <label htmlFor="icNumber" className="field-label">
              MyKad number
            </label>
            <input
              id="icNumber"
              className="textbox tabular-nums"
              inputMode="numeric"
              placeholder="990101-14-5678"
              value={icNumber}
              onChange={(e) => setIcNumber(formatIc(e.target.value))}
              autoComplete="off"
            />
            <p className="field-hint">Your date of birth is read from the first six digits. You must be 18 or older.</p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {CARD_FIELDS.map((f) => (
              <div key={f.key}>
                <label htmlFor={f.key} className="field-label">
                  {f.label}
                </label>
                {files[f.key] ? (
                  <div className="card flex items-center gap-3 p-2.5">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={previews[f.key]} alt={`${f.label} preview`} className="h-14 w-14 shrink-0 rounded-[var(--radius-control)] object-cover" />
                    <div className="min-w-0">
                      <p className="truncate t-body-strong text-fg" title={files[f.key]!.name}>
                        {files[f.key]!.name}
                      </p>
                      <button type="button" className="t-body text-[var(--accent-text)] hover:underline" onClick={() => pickFile(f.key)}>
                        Remove
                      </button>
                    </div>
                  </div>
                ) : (
                  <label
                    htmlFor={f.key}
                    className="card-interactive grid aspect-[16/10] cursor-pointer place-items-center overflow-hidden rounded-[var(--radius-control)] border border-dashed"
                  >
                    <span className="grid justify-items-center gap-2 t-caption text-fg-2">
                      <f.Icon fontSize={24} aria-hidden />
                      Tap to upload
                    </span>
                  </label>
                )}
                <input
                  id={f.key}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  capture="environment"
                  className="sr-only"
                  onClick={(e) => (e.currentTarget.value = "")} // so picking the same file again after Remove still fires onChange
                  onChange={(e) => pickFile(f.key, e.target.files?.[0])}
                />
                <p className="field-hint">{f.hint}</p>
              </div>
            ))}
          </div>

          <button type="submit" className="btn btn-accent btn-lg btn-block">
            Next <ArrowRightRegular />
          </button>
        </form>
      )}

      {phase === "scan" && <FaceScan onCancel={() => setPhase("form")} onCapture={verify} />}

      {typeof phase === "object" && (
        <FailedDialog
          failures={phase.failures}
          details={phase.details}
          onReupload={() => {
            CARD_FIELDS.forEach((f) => pickFile(f.key));
            setPhase("form");
          }}
          onRetry={() => setPhase(phase.failures.every((f) => SCAN_FAILURES.includes(f.code)) ? "scan" : "form")}
          onClose={() => setPhase("form")}
        />
      )}
    </div>
  );
}

/**
 * Live camera selfie. A frame from the camera at full resolution matches more
 * reliably than an old gallery photo, and can't be a picture picked from files.
 */
function FaceScan({ onCancel, onCapture }: { onCancel: () => void; onCapture: (f: File) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const [camError, setCamError] = useState("");
  // 3, 2, 1 before the frame is taken, so the user can settle into the circle.
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    let stream: MediaStream | undefined;
    let stopped = false;
    // mediaDevices is undefined outside https/localhost; the TypeError lands in catch.
    Promise.resolve()
      .then(() => navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }))
      .then((s) => {
        if (stopped) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        if (video.current) video.current.srcObject = s;
      })
      .catch((e) =>
        setCamError(
          e?.name === "NotAllowedError"
            ? "Camera access was blocked. Allow the camera in your browser's address bar and try again."
            : e?.name === "NotFoundError"
              ? "No camera found on this device."
              : "This browser can't open the camera here (open the site on https or localhost)."
        )
      );
    return () => {
      stopped = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  function capture() {
    const v = video.current;
    if (!v?.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext("2d")!.drawImage(v, 0, 0);
    canvas.toBlob((b) => b && onCapture(new File([b], "selfie.jpg", { type: "image/jpeg" })), "image/jpeg", 0.92);
  }

  useEffect(() => {
    if (count === null) return;
    const t = setTimeout(() => {
      if (count > 1) return setCount(count - 1);
      setCount(null);
      capture();
    }, 1000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count]);

  return (
    <Dialog
      title={
        <>
          Face scan verification
          <span className="block t-caption font-normal text-fg-2">Keep your face at the centre of the outline in good light.</span>
        </>
      }
      onClose={onCancel}
      width={520}
      footer={
        <>
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn btn-accent" onClick={() => setCount(3)} disabled={!ready || count !== null}>
            <CameraRegular /> {count !== null ? `Scanning in ${count}…` : "Scan & verify"}
          </button>
        </>
      }
    >
      <div className="relative aspect-[4/3] overflow-hidden rounded-[var(--radius-control)] bg-[#1f2329]">
        {camError ? (
          <p role="alert" className="grid h-full place-items-center p-6 text-center t-body text-white">
            {camError}
          </p>
        ) : (
          <>
            {/* Mirrored like a mirror; the captured frame is not. */}
            <video ref={video} autoPlay playsInline muted onLoadedData={() => setReady(true)} className="h-full w-full -scale-x-100 object-cover" />
            {/* Circle guide; the huge shadow dims everything outside it. */}
            <div
              className="pointer-events-none absolute left-1/2 top-1/2 grid aspect-square h-[72%] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-dashed border-white/70 shadow-[0_0_0_9999px_rgba(0,0,0,0.5)]"
              aria-hidden
            >
              {!ready && (
                <svg viewBox="0 0 100 100" className="h-3/4 w-3/4" fill="none" stroke="white" strokeOpacity="0.7" strokeWidth="1.5" strokeDasharray="4 4">
                  <circle cx="50" cy="32" r="16" />
                  <circle cx="44" cy="30" r="1.5" fill="white" stroke="none" />
                  <circle cx="56" cy="30" r="1.5" fill="white" stroke="none" />
                  <path d="M44 38q6 5 12 0" strokeDasharray="none" />
                  <path d="M22 92q0-28 28-28t28 28" />
                </svg>
              )}
            </div>
            {count !== null && (
              <span
                key={count}
                className="pop-in absolute left-1/2 top-1/2 grid h-20 w-20 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-white/80 bg-black/30 text-[40px] font-semibold text-white"
              >
                {count}
              </span>
            )}
            <span className="sr-only" aria-live="assertive">
              {count !== null ? `Scanning in ${count}` : ""}
            </span>
            <span className="absolute left-1/2 top-3 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-black/60 px-3 py-1 t-caption text-white">
              <span className={`h-2 w-2 rounded-full ${ready ? "bg-[#3ccf6e]" : "bg-white/50"}`} aria-hidden />
              {ready ? "Camera active" : "Starting camera…"}
            </span>
            <span className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-black/60 px-3 py-1 t-caption text-white">
              <span className="h-2 w-2 rounded-full bg-white/50" aria-hidden />
              Place face in centre
            </span>
          </>
        )}
      </div>
      <p className="mt-3 text-center t-caption text-[var(--critical)]">No hat, mask, or sunglasses. Look straight at the camera.</p>
    </Dialog>
  );
}

function FailedDialog({
  failures,
  details,
  onReupload,
  onRetry,
  onClose,
}: {
  failures: Failure[];
  details?: FailureDetails;
  onReupload: () => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const tips = [...new Set(failures.flatMap((f) => TIPS[f.code] ?? []))];
  const scanOnly = failures.every((f) => SCAN_FAILURES.includes(f.code));
  return (
    <Dialog
      title={
        <span className="block text-center">
          <button type="button" onClick={onClose} aria-label="Close" className="absolute right-4 top-4 grid h-8 w-8 place-items-center rounded-[var(--radius-control)] text-fg-2 hover:bg-[var(--subtle-fill-secondary)]">
            <DismissRegular fontSize={16} />
          </button>
          <span className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-full bg-[var(--critical-bg)] text-[24px] font-bold text-[var(--critical)]" aria-hidden>
            !
          </span>
          Verification failed
          <span className="block t-body font-normal text-fg-2">
            {failures.length} check{failures.length === 1 ? "" : "s"} did not pass.
          </span>
        </span>
      }
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-lg" onClick={onReupload}>
            Re-upload MyKad
          </button>
          <button type="button" className="btn btn-accent btn-lg" onClick={onRetry}>
            {scanOnly ? "Retry face scan" : "Fix details and retry"}
          </button>
        </>
      }
    >
      <p className="mb-3 rounded-[var(--radius-control)] border border-[var(--card-stroke)] bg-[var(--solid-base)] p-3 t-body">
        Each failed check is listed below. Fix the details you control (MyKad number, name) first, then retry the scan.
      </p>
      <ul className="mb-3 space-y-2">
        {failures.map((f) => (
          <li key={f.message} className="flex items-start gap-2.5 rounded-[var(--radius-control)] border border-[var(--card-stroke)] bg-[var(--solid-base)] p-3 t-body">
            <span
              className={`mt-[7px] h-2 w-2 shrink-0 rounded-full ${f.severity === "error" ? "bg-[var(--critical)]" : "bg-[var(--caution-solid)]"}`}
              aria-label={f.severity === "error" ? "Failed" : "Needs attention"}
              role="img"
            />
            {f.message}
          </li>
        ))}
      </ul>
      {details && (
        <p className="mb-3 rounded-[var(--radius-control)] border border-dashed border-[var(--card-stroke)] p-3 font-mono text-[12.5px] text-fg">
          id match {details.icMatch ? "yes" : "no"} · name {fixed(details.nameScore, 3)} · similarity {fixed(details.similarity, 3)} (threshold{" "}
          {fixed(details.threshold, 2)})
        </p>
      )}
      {tips.length > 0 && (
        <ul className="space-y-1.5 t-body text-fg-2">
          {tips.map((t) => (
            <li key={t} className="flex items-start gap-2.5">
              <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--control-stroke-secondary)]" aria-hidden />
              {t}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

function Verifying() {
  const steps = [
    ["MyKad document check", true],
    ["Live face scan capture", true],
    ["Reading IC number and name (OCR)", false],
    ["Biometric face match", false],
  ] as const;
  return (
    <div className="card pop-in mx-auto mt-10 max-w-lg p-8 text-center" aria-busy>
      <div className="relative mx-auto mb-4 grid h-16 w-16 place-items-center text-[var(--accent-fill)]">
        <Spinner className="absolute inset-0 h-16 w-16" />
        <ShieldCheckmarkRegular fontSize={24} aria-hidden />
      </div>
      <h2 className="t-title text-fg">Verifying your identity</h2>
      <p className="mt-2 t-body text-fg-2">We are checking your MyKad details and matching them with your face scan. This usually takes a few seconds.</p>
      <ul className="mt-6 space-y-3 rounded-[var(--radius-control)] bg-[var(--accent-subtle)] p-4 text-left t-body" role="status">
        {steps.map(([label, done]) => (
          <li key={label} className="flex items-center gap-2">
            {done ? <CheckmarkCircleFilled className="text-[var(--success)]" aria-hidden /> : <Spinner className="text-[var(--accent-fill)]" />}
            <span className="flex-1 text-fg">{label}</span>
            <span className={`t-caption font-semibold ${done ? "text-[var(--success)]" : "text-[var(--accent-fill)]"}`}>{done ? "Complete" : "In progress"}</span>
          </li>
        ))}
      </ul>
      <p className="mt-6 t-caption text-fg-2">Please do not close or refresh this page while verification is in progress.</p>
    </div>
  );
}

/** After submitting: pending until a verifier's second review, then verified. */
function Status({ s, next }: { s: EkycSubmission; next: string | null }) {
  const pending = s.status === "pending";
  const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" });
  const rows = [
    ["Full name", s.full_name],
    ["MyKad number", s.ic_number_masked],
    [
      "eKYC status",
      pending ? (
        <ToneBadge key="b" tone="caution" dot>
          Pending review
        </ToneBadge>
      ) : (
        <ToneBadge key="b" tone="success">
          Verified
        </ToneBadge>
      ),
    ],
    pending ? ["Submitted on", day(s.submitted_at)] : ["Verified on", day(s.reviewed_at || s.submitted_at)],
  ] as const;
  return (
    <div className="card pop-in mx-auto mt-10 max-w-lg p-8 text-center">
      <div
        className={`mx-auto mb-4 grid h-16 w-16 place-items-center rounded-full ${pending ? "bg-[var(--caution-bg)] text-[var(--caution)]" : "bg-[var(--success-bg)] text-[var(--success)]"}`}
      >
        {pending ? <ClockRegular fontSize={32} aria-hidden /> : <ShieldCheckmarkFilled fontSize={32} aria-hidden />}
      </div>
      <h2 className="t-title text-fg">{pending ? "Verification submitted" : "Identity verified"}</h2>
      <p className="mt-2 t-body text-fg-2">
        {pending
          ? "Your MyKad and face scan passed the automatic check and are now with a verifier for a second review. You can buy a policy once it's approved."
          : "Your MyKad and face scan match. Your IC number remains masked and is never written to the blockchain."}
      </p>
      <dl className="mt-6 divide-y divide-[var(--divider-stroke)] rounded-[var(--radius-control)] bg-[var(--accent-subtle)] px-4 text-left">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-center justify-between py-2.5">
            <dt className="t-caption text-fg-2">{k}</dt>
            <dd className="t-body-strong text-fg tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      {pending ? (
        <Link href="/dashboard/policyholder" className="btn btn-lg btn-block mt-6">
          Back to dashboard
        </Link>
      ) : (
        <Link href={next ?? "/dashboard/policyholder/policies/plans"} className="btn btn-accent btn-lg btn-block mt-6">
          {next ? "Continue to payment" : "Continue to policy"} <ArrowRightRegular />
        </Link>
      )}
    </div>
  );
}
