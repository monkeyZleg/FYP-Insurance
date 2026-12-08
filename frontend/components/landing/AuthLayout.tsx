"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import Logo from "@/components/ui/Logo";
import WaveMesh from "@/components/landing/WaveMesh";
import { ThemeCycleButton } from "@/components/ui/ThemeSwitcher";

/**
 * Sign-in layout: one floating card, form on the left, illustration on the right.
 * `swapped` puts the form on the right and the illustration on the left, with a slide.
 */
export default function AuthLayout({ children, swapped = false }: { children: ReactNode; swapped?: boolean }) {
  const slide = "transition-transform duration-700 ease-[cubic-bezier(0.65,0,0.35,1)] motion-reduce:transition-none";
  return (
    <main className="mica relative flex min-h-screen flex-col">
      <div className="flex items-center justify-between p-4 sm:p-6">
        <Link href="/" className="rounded-[var(--radius-control)]">
          <Logo size={24} />
        </Link>
        <ThemeCycleButton />
      </div>

      <div className="flex flex-1 flex-col items-center justify-center px-4 pb-10 sm:px-6">
        <div className="enter grid w-full max-w-[1040px] overflow-hidden rounded-[24px] border border-[var(--card-stroke)] bg-[var(--solid-quarternary)] p-3 shadow-[var(--shadow-dialog)] lg:grid-cols-2">
          <div className={`flex items-center justify-center px-1 py-8 sm:px-10 sm:py-10 ${slide} ${swapped ? "lg:translate-x-full" : ""}`}>
            {children}
          </div>
          <AuthScene className={`${slide} ${swapped ? "lg:-translate-x-full" : ""}`} />
        </div>
        <p className="mt-6 t-caption text-fg-3">Student project — all data is simulated. Demonstration only.</p>
      </div>
    </main>
  );
}

/** Animated wave-mesh panel in the Glacier Night / Ice Blue / Alpenglow palette. */
function AuthScene({ className }: { className: string }) {
  return (
    <div aria-hidden className={`relative z-10 hidden min-h-[560px] overflow-hidden rounded-[16px] lg:block ${className}`}>
      <WaveMesh className="absolute inset-0 h-full w-full" />
      {/* <div className="absolute inset-x-0 top-0 bg-gradient-to-b from-[#0a1a3f] via-[#0a1a3f]/70 to-transparent p-8 pb-16 text-white">
        <p className="font-display text-[28px] font-semibold leading-[1.1] tracking-[-0.02em]">Every claim, on the record.</p>
        <p className="mt-2 t-body text-white/75">Status changes on Ethereum, documents fingerprinted with SHA-256.</p>
      </div> */}
    </div>
  );
}
