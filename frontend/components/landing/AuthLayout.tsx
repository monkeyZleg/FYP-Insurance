"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import Logo from "@/components/ui/Logo";
import { ThemeCycleButton } from "@/components/ui/ThemeSwitcher";

/**
 * Sign-in layout: one floating card, form on the left, illustration on the right.
 * Shared by /login and /register through app/(auth)/layout.tsx, so it stays
 * mounted between them and the two halves can swap sides with a slide.
 */
export default function AuthLayout({ children }: { children: ReactNode }) {
  const swapped = usePathname() === "/register";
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
            {/* Re-keyed so the new form fades in while the panels pass each other. */}
            <div key={swapped ? "register" : "login"} className="enter flex w-full justify-center">
              {children}
            </div>
          </div>
          <AuthScene className={`${slide} ${swapped ? "lg:-translate-x-full" : ""}`} />
        </div>
        <p className="mt-6 t-caption text-fg-3">Student project — all data is simulated. Demonstration only.</p>
      </div>
    </main>
  );
}

/** Night landscape in the brand blues, drawn inline so it needs no image asset. */
function AuthScene({ className }: { className: string }) {
  return (
    <div aria-hidden className={`relative z-10 hidden min-h-[560px] overflow-hidden rounded-[16px] lg:block ${className}`}>
      <svg viewBox="0 0 500 640" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full">
        <defs>
          <linearGradient id="as-sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#0e1d52" />
            <stop offset="0.55" stopColor="#3a63e0" />
            <stop offset="1" stopColor="#b9cbff" />
          </linearGradient>
          <linearGradient id="as-water" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#6f8ff0" />
            <stop offset="1" stopColor="#1f3c9c" />
          </linearGradient>
          <radialGradient id="as-glow">
            <stop offset="0" stopColor="#fff" stopOpacity="0.55" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </radialGradient>
        </defs>
        <rect width="500" height="640" fill="url(#as-sky)" />
        {[[60, 200], [140, 170], [220, 290], [450, 170], [470, 300], [100, 320], [250, 220], [30, 260]].map(([x, y]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r="1.4" fill="#fff" opacity="0.7" />
        ))}
        <circle cx="330" cy="250" r="110" fill="url(#as-glow)" />
        <circle cx="330" cy="250" r="42" fill="#eef3ff" />
        <path d="M0 360 L90 290 L160 335 L250 255 L345 330 L420 280 L500 320 V420 H0Z" fill="#5476e6" opacity="0.7" />
        <path d="M0 395 L70 350 L150 380 L230 330 L320 375 L410 340 L500 370 V430 H0Z" fill="#2f52c8" />
        <rect y="420" width="500" height="220" fill="url(#as-water)" />
        <ellipse cx="330" cy="460" rx="60" ry="6" fill="#eef3ff" opacity="0.5" />
        <ellipse cx="330" cy="482" rx="38" ry="4" fill="#eef3ff" opacity="0.35" />
        <ellipse cx="330" cy="500" rx="20" ry="3" fill="#eef3ff" opacity="0.25" />
        <path d="M0 520 C80 500 150 515 210 540 C260 560 300 600 320 640 H0Z" fill="#142a73" />
        {[[40, 470, 1], [80, 455, 1.3], [125, 478, 0.9], [170, 495, 0.8]].map(([x, y, s]) => (
          <g key={x} transform={`translate(${x} ${y}) scale(${s})`} fill="#0b1640">
            <rect x="-2" y="40" width="4" height="22" />
            <path d="M0 0 L16 26 H8 L20 44 H-20 L-8 26 H-16Z" />
          </g>
        ))}
      </svg>
      <div className="absolute inset-x-0 top-0 p-8 text-white">
        <p className="font-display text-[28px] font-semibold leading-[1.1] tracking-[-0.02em]">Every claim, on the record.</p>
        <p className="mt-2 t-body text-white/75">Status changes on Ethereum, documents fingerprinted with SHA-256.</p>
      </div>
    </div>
  );
}
