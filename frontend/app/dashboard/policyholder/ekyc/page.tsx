"use client";
import { Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowClockwiseRegular,
  ArrowRightRegular,
  CameraRegular,
  CenterVerticalRegular,
  CheckmarkCircleFilled,
  ContactCardRegular,
  ContactCardRibbonRegular,
  ErrorCircleFilled,
  EyeOffRegular,
  ShieldCheckmarkFilled,
  ShieldCheckmarkRegular,
  WeatherSunnyRegular,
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

type Phase = "form" | "scan" | "verifying" | { failed: string[]; canRetryScan: boolean; reviewable: boolean };

// Failed attempts before a name-only mismatch may be sent to a verifier instead.
// shortcut: counted per page visit in the browser, move to the backend if retries must be enforced.
const MAX_ATTEMPTS = 3;

// Failures a new face scan can fix; anything else needs the MyKad or details changed.
const SCAN_FAILURES = ["face", "spoof", "no_face_selfie"];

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
  const [attempts, setAttempts] = useState(0);
  const lastSelfie = useRef<File | null>(null);

  useEffect(() => {
    if (!token) return;
    apiFetchAuth("/api/ekyc/me", {}, token)
      .then((d) => setSubmission(d.submission))
      .catch(() => setSubmission(null))
      .finally(() => setLoading(false));
  }, [token]);

  // Free the preview URLs when they change or the page closes.
  useEffect(() => () => Object.values(previews).forEach((u) => u && URL.revokeObjectURL(u)), [previews]);

  function pickFile(key: CardKey, file?: File) {
    setFiles((f) => ({ ...f, [key]: file }));
    setPreviews((p) => ({ ...p, [key]: file ? URL.createObjectURL(file) : undefined }));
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

  async function verify(selfie: File, manualReview = false) {
    lastSelfie.current = selfie;
    const body = new FormData();
    body.append("fullName", fullName);
    body.append("icNumber", icNumber);
    if (files.icFront) body.append("icFront", files.icFront);
    if (files.icBack) body.append("icBack", files.icBack);
    body.append("selfie", selfie);
    if (manualReview) body.append("manualReview", "1");

    setPhase("verifying");
    try {
      await apiFetchAuth("/api/ekyc", { method: "POST", body }, token || undefined);
      const d = await apiFetchAuth("/api/ekyc/me", {}, token || undefined);
      setSubmission(d.submission);
      setPhase("form");
    } catch (err) {
      const { failures, reviewable } = (err as { body?: { failures?: { code: string; message: string }[]; reviewable?: boolean } }).body ?? {};
      if (failures) {
        setAttempts((n) => n + 1);
        return setPhase({
          failed: failures.map((f) => f.message),
          canRetryScan: failures.every((f) => SCAN_FAILURES.includes(f.code)),
          reviewable: !!reviewable,
        });
      }
      setErrors([err instanceof Error ? err.message : "Submission failed"]);
      setPhase("form");
    }
  }

  if (phase === "verifying") return <Verifying />;
  if (submission?.status === "verified") return <Verified s={submission} next={next} />;

  const pending = submission?.status === "pending";
  const showForm = !loading && !pending;

  return (
    <div className="max-w-[720px]">
      <PageHeader
        title="Identity verification (eKYC)"
        description="Verify your identity with your MyKad and a face scan before buying a policy or making a claim. Your IC number is stored masked and never written to the blockchain."
      />

      {loading && <div className="skeleton h-32" aria-busy />}

      {pending && (
        <InfoBar severity="warning" title="Sent for manual review">
          Your MyKad and face scan matched, but the name needs a verifier to confirm it. You can buy a policy once it&apos;s approved.
        </InfoBar>
      )}
      {!loading && submission?.status === "rejected" && submission.reject_reason && (
        <InfoBar severity="error" title="Your last eKYC was declined" className="mb-4">
          {submission.reject_reason}. Please verify again.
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
                <label
                  htmlFor={f.key}
                  className="card-interactive grid aspect-[16/10] cursor-pointer place-items-center overflow-hidden rounded-[var(--radius-control)] border border-dashed"
                >
                  {previews[f.key] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={previews[f.key]} alt={`${f.label} preview`} className="h-full w-full object-cover" />
                  ) : (
                    <span className="grid justify-items-center gap-2 t-caption text-fg-2">
                      <f.Icon fontSize={24} aria-hidden />
                      Tap to upload
                    </span>
                  )}
                </label>
                <input
                  id={f.key}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  capture="environment"
                  className="sr-only"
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
        <Dialog
          title={
            <span className="flex items-center gap-3">
              <ErrorCircleFilled fontSize={28} className="shrink-0 text-[var(--critical)]" aria-hidden />
              <span>
                Verification failed
                <span className="block t-caption font-normal text-[var(--critical)]">We couldn&apos;t confirm your identity.</span>
              </span>
            </span>
          }
          onClose={() => setPhase("form")}
          footer={
            <>
              <button className="btn" onClick={() => setPhase("form")}>
                Re-upload MyKad
              </button>
              <button className="btn btn-accent" onClick={() => setPhase("scan")} disabled={!phase.canRetryScan}>
                <ArrowClockwiseRegular /> Retry face scan
              </button>
            </>
          }
        >
          <ul className="mb-3 list-disc space-y-1 pl-5 text-[var(--critical)]">
            {phase.failed.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
          {phase.reviewable &&
            (attempts >= MAX_ATTEMPTS ? (
              <div className="mb-3 rounded-[var(--radius-control)] bg-[var(--caution-bg)] p-3">
                <p className="mb-2 t-caption text-fg">
                  Your IC number and face matched; only the name differs slightly. You can send this to a verifier to check by hand.
                </p>
                <button className="btn btn-accent btn-block" onClick={() => lastSelfie.current && verify(lastSelfie.current, true)}>
                  Submit for manual review
                </button>
              </div>
            ) : (
              <p className="mb-3 t-caption text-fg-2">
                Attempt {attempts} of {MAX_ATTEMPTS}. If the name still doesn&apos;t match after {MAX_ATTEMPTS} tries, you can send it for manual review.
              </p>
            ))}
          <p className="mb-3 text-fg-2">Check the tips below before trying again:</p>
          <ul className="space-y-2 rounded-[var(--radius-control)] bg-[var(--accent-subtle)] p-3 t-caption">
            <li className="flex items-center gap-2">
              <CenterVerticalRegular aria-hidden /> Keep your face centred inside the camera outline
            </li>
            <li className="flex items-center gap-2">
              <WeatherSunnyRegular aria-hidden /> Face a bright light source with no harsh shadows
            </li>
            <li className="flex items-center gap-2">
              <EyeOffRegular aria-hidden /> Remove glasses, hats, or anything covering your face
            </li>
            {!phase.canRetryScan && (
              <li className="flex items-center gap-2">
                <ContactCardRegular aria-hidden /> Type your name and IC number exactly as printed, and retake the MyKad photo flat and sharp
              </li>
            )}
          </ul>
        </Dialog>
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
          <button className="btn btn-accent" onClick={capture} disabled={!ready}>
            <CameraRegular /> Scan &amp; verify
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
            <svg viewBox="0 0 400 300" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
              <ellipse cx="200" cy="140" rx="68" ry="90" fill="none" stroke="white" strokeWidth="2" strokeDasharray="6 6" />
              <path d="M110 60v-20h20M290 60v-20h-20M110 220v20h20M290 220v20h-20" fill="none" stroke="white" strokeWidth="3" />
            </svg>
            <span className="absolute left-1/2 top-3 -translate-x-1/2 rounded-full bg-black/60 px-3 py-1 t-caption text-white">
              {ready ? "● Camera active" : "Starting camera…"}
            </span>
            <span className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/60 px-3 py-1 t-caption text-white">
              Place face at centre
            </span>
          </>
        )}
      </div>
      <p className="mt-3 text-center t-caption text-[var(--critical)]">No hat, mask, or sunglasses. Look straight at the camera.</p>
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

function Verified({ s, next }: { s: EkycSubmission; next: string | null }) {
  const rows = [
    ["Full name", s.full_name],
    ["MyKad number", s.ic_number_masked],
    ["eKYC status", <ToneBadge key="b" tone="success">Verified</ToneBadge>],
    ["Verified on", new Date(s.reviewed_at || s.submitted_at).toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" })],
  ] as const;
  return (
    <div className="card pop-in mx-auto mt-10 max-w-lg p-8 text-center">
      <div className="mx-auto mb-4 grid h-16 w-16 place-items-center rounded-full bg-[var(--success-bg)] text-[var(--success)]">
        <ShieldCheckmarkFilled fontSize={32} aria-hidden />
      </div>
      <h2 className="t-title text-fg">Identity verified</h2>
      <p className="mt-2 t-body text-fg-2">Your MyKad and face scan match. Your IC number remains masked and is never written to the blockchain.</p>
      <dl className="mt-6 divide-y divide-[var(--divider-stroke)] rounded-[var(--radius-control)] bg-[var(--accent-subtle)] px-4 text-left">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-center justify-between py-2.5">
            <dt className="t-caption text-fg-2">{k}</dt>
            <dd className="t-body-strong text-fg tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      <Link href={next ?? "/dashboard/policyholder/policies/plans"} className="btn btn-accent btn-lg btn-block mt-6">
        {next ? "Continue to payment" : "Continue to policy"} <ArrowRightRegular />
      </Link>
    </div>
  );
}
