"use client";
import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { BackspaceRegular, DismissRegular } from "@fluentui/react-icons";
import Spinner from "@/components/ui/Spinner";

const WIDTH = 360;
const MAX_DIGITS = 8; // up to RM 999,999.99

const KEY =
  "h-14 rounded-xl border border-[var(--card-stroke)] flex items-center justify-center transition-colors duration-[120ms] ease-out cursor-pointer disabled:cursor-default disabled:opacity-50";
const DIGIT_KEY = `${KEY} bg-[var(--subtle-fill-secondary)] hover:bg-[var(--subtle-fill-tertiary)] active:bg-[var(--control-fill-tertiary)] font-mono text-[20px] leading-7 font-semibold text-fg tabular-nums`;

/**
 * Floating, draggable number pad for the simulated payment. Digits fill from the
 * cents up (6 3 3 3 -> 63.33); Enter pays only when the amount equals `amountDue`.
 */
export default function PaymentNumPad({
  amountDue,
  processing,
  onConfirm,
  onClose,
}: {
  amountDue: number;
  processing: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const ref = useRef<HTMLElement>(null);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const [pos, setPos] = useState(() => ({ x: Math.max(8, (window.innerWidth - WIDTH) / 2), y: Math.max(8, window.innerHeight * 0.15) }));
  const [digits, setDigits] = useState("");
  const [status, setStatus] = useState<"entered" | "mismatch" | null>(null);

  const dueCents = Math.round(amountDue * 100);
  const shown = digits ? (Number(digits) / 100).toFixed(2) : "—";

  useEffect(() => {
    ref.current?.focus();
  }, []);

  function press(d: string) {
    if (processing) return;
    setStatus(null);
    setDigits((v) => (v.length >= MAX_DIGITS || (v === "" && d === "0") ? v : v + d));
  }
  function backspace() {
    if (processing) return;
    setStatus(null);
    setDigits((v) => v.slice(0, -1));
  }
  function enter() {
    if (processing || !digits) return;
    const ok = Number(digits) === dueCents;
    setStatus(ok ? "entered" : "mismatch");
    if (ok) onConfirm();
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (/^[0-9]$/.test(e.key)) press(e.key);
    else if (e.key === "Backspace") backspace();
    else if (e.key === "Enter") enter();
    else if (e.key === "Escape" && !processing) onClose();
    else return;
    e.preventDefault();
  }

  // Drag by the header; keep the window on screen.
  function startDrag(e: ReactPointerEvent) {
    if ((e.target as HTMLElement).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y };
  }
  function moveDrag(e: ReactPointerEvent) {
    if (!drag.current) return;
    const w = ref.current?.offsetWidth ?? WIDTH;
    setPos({
      x: Math.min(Math.max(0, e.clientX - drag.current.dx), window.innerWidth - w),
      y: Math.min(Math.max(0, e.clientY - drag.current.dy), window.innerHeight - 64),
    });
  }

  // Portal: an animated (transformed) ancestor would otherwise make `fixed` relative to itself.
  return createPortal(
    <section
      ref={ref}
      role="dialog"
      aria-labelledby={titleId}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      style={{ left: pos.x, top: pos.y, width: WIDTH }}
      className="fixed z-50 flex max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-2xl border border-[var(--surface-stroke-flyout)] bg-[var(--solid-base)] shadow-dialog outline-none"
    >
      <header
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        className="flex cursor-move touch-none select-none items-center justify-between gap-4 border-b border-[var(--card-stroke)] px-6 pb-4 pt-6"
      >
        <div className="flex flex-col gap-1">
          <h2 id={titleId} className="text-[16px] font-semibold leading-6 text-fg">
            Enter amount
          </h2>
          <p className="t-caption text-fg-2">Amount due RM {amountDue.toFixed(2)}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={processing}
          aria-label="Close dialog"
          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-fg-2 transition-colors duration-[120ms] hover:bg-[var(--subtle-fill-secondary)] hover:text-fg"
        >
          <DismissRegular fontSize={16} aria-hidden />
        </button>
      </header>

      <div className="flex flex-col gap-4 p-6">
        <div className="flex w-full items-center justify-between gap-2 rounded-xl border border-[var(--card-stroke)] bg-[var(--subtle-fill-secondary)] p-4">
          <span className="min-h-[28px] font-mono text-[20px] font-semibold leading-7 tracking-widest text-fg tabular-nums" aria-live="polite">
            {shown}
          </span>
          {status && (
            <span
              className={`rounded-full px-2 py-1 text-[12px] font-medium leading-4 ${
                status === "entered" ? "bg-[var(--success-bg)] text-[var(--success)]" : "bg-[var(--critical-bg)] text-[var(--critical)]"
              }`}
              role={status === "mismatch" ? "alert" : undefined}
            >
              {status === "entered" ? "Entered" : `Must be ${amountDue.toFixed(2)}`}
            </span>
          )}
        </div>

        <div className="grid grid-cols-3 gap-2" role="group" aria-label="Number pad">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
            <button key={d} type="button" onClick={() => press(d)} disabled={processing} className={DIGIT_KEY}>
              {d}
            </button>
          ))}
          <button
            type="button"
            onClick={backspace}
            disabled={processing}
            aria-label="Backspace"
            className={`${KEY} bg-[var(--solid-base)] text-fg-2 hover:bg-[var(--subtle-fill-secondary)] active:bg-[var(--subtle-fill-tertiary)]`}
          >
            <BackspaceRegular fontSize={20} aria-hidden />
          </button>
          <button type="button" onClick={() => press("0")} disabled={processing} className={DIGIT_KEY}>
            0
          </button>
          <button
            type="button"
            onClick={enter}
            disabled={processing || !digits}
            className={`${KEY} gap-1 border-transparent bg-[var(--accent-fill)] text-[14px] font-semibold leading-5 text-white hover:bg-[var(--accent-fill-secondary)]`}
          >
            {processing ? <Spinner /> : "Enter"}
          </button>
        </div>
      </div>
    </section>,
    document.body
  );
}
