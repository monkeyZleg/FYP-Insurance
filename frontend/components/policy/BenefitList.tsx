"use client";
import { useId, useState } from "react";
import { InfoRegular } from "@fluentui/react-icons";
import type { PlanBenefit } from "@/constants/policyPlans";

/** Benefit name with an (i) tooltip on the left, the most it pays on the right. */
export default function BenefitList({ benefits }: { benefits: PlanBenefit[] }) {
  return (
    <dl className="space-y-2">
      {benefits.map((b) => (
        <div key={b.name} className="flex items-start justify-between gap-3 t-body">
          <dt className="text-fg">
            {b.name}
            <InfoTip label={b.name} text={b.info} />
          </dt>
          <dd className="shrink-0 text-right font-semibold text-fg tabular-nums">{b.amount}</dd>
        </div>
      ))}
    </dl>
  );
}

// Opens on hover or keyboard focus, and on tap for touch screens.
function InfoTip({ label, text }: { label: string; text: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <span className="relative ml-1.5 inline-flex align-[-3px]" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        aria-label={`About ${label}`}
        aria-describedby={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
        className="inline-flex rounded-full text-accent-text"
      >
        <InfoRegular fontSize={16} aria-hidden />
      </button>
      {open && (
        <span
          role="tooltip"
          id={id}
          className="surface-flyout absolute bottom-full left-1/2 z-20 mb-1.5 w-56 -translate-x-1/2 rounded-md px-3 py-2 t-caption font-normal text-fg"
        >
          {text}
        </span>
      )}
    </span>
  );
}
