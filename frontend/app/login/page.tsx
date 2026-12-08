"use client";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRightRegular,
  CheckmarkCircleFilled,
  ClipboardTaskListLtrRegular,
  EyeOffRegular,
  EyeRegular,
  PeopleRegular,
  PersonRegular,
  ReceiptSearchRegular,
} from "@fluentui/react-icons";
import { authApi } from "@/api";
import AuthLayout from "@/components/landing/AuthLayout";
import Mascot from "@/components/mascot/Mascot";
import InfoBar from "@/components/ui/InfoBar";
import Spinner from "@/components/ui/Spinner";
import type { UserRole } from "@/types";

const ROLES: { role: UserRole; label: string; Icon: typeof PeopleRegular }[] = [
  { role: "policyholder", label: "Policyholder", Icon: PersonRegular },
  { role: "verifier", label: "Verifier", Icon: ClipboardTaskListLtrRegular },
  { role: "admin", label: "Admin", Icon: PeopleRegular },
  { role: "auditor", label: "Auditor", Icon: ReceiptSearchRegular },
];

type Mode = "login" | "register";

/**
 * Login and sign-up on one page. Switching only flips local state, so nothing
 * navigates or remounts: the panels slide and the two forms cross-fade.
 * /login?mode=register opens straight on the sign-up side.
 */
export default function LoginPage() {
  return (
    <Suspense>
      <AuthPage />
    </Suspense>
  );
}

function AuthPage() {
  const [mode, setModeState] = useState<Mode>(useSearchParams().get("mode") === "register" ? "register" : "login");
  function setMode(m: Mode) {
    setModeState(m);
    // Keep the address shareable without a navigation.
    window.history.replaceState(null, "", m === "register" ? "/login?mode=register" : "/login");
  }
  const pane = (m: Mode) =>
    `[grid-area:1/1] transition-opacity duration-300 ${
      mode === m ? "opacity-100 delay-300" : "pointer-events-none opacity-0"
    }`;

  return (
    <AuthLayout swapped={mode === "register"}>
      {/* Both forms stay mounted in one grid cell, so the card never changes height. */}
      <div className="grid w-full max-w-[420px]">
        <div className={pane("login")} inert={mode !== "login"}>
          <LoginForm onRegister={() => setMode("register")} />
        </div>
        <div className={`${pane("register")} self-center`} inert={mode !== "register"}>
          <RegisterForm onLogin={() => setMode("login")} />
        </div>
      </div>
    </AuthLayout>
  );
}

function LoginForm({ onRegister }: { onRegister: () => void }) {
  const router = useRouter();
  const [role, setRole] = useState<UserRole>("policyholder");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const roleLabel = ROLES.find((r) => r.role === role)!.label;

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");

    const result = await authApi.login(email, password, role);
    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }

    const data = result.data;
    localStorage.setItem("jwt", data.token);
    localStorage.setItem("role", data.role);
    localStorage.setItem("userName", data.name || "");
    localStorage.setItem("userId", data.userId || "");
    // Policyholders are a holder ID on-chain; staff keep the wallet that signs their actions.
    if (data.holderId) localStorage.setItem("holderId", data.holderId);
    else localStorage.removeItem("holderId");
    if (data.walletAddress) localStorage.setItem("wallet", data.walletAddress);
    else localStorage.removeItem("wallet");
    router.push(`/dashboard/${data.role}`);
  }

  return (
    <div className="w-full">
        <div className="enter">
          {/* <Mascot mood="neutral" className="mb-5 h-14 w-14" /> */}
          <h1 className="t-title text-fg">Welcome back</h1>
          <p className="mt-1 t-body text-fg-2">Choose your role, then sign in with your email and password.</p>
        </div>

        <fieldset className="enter enter-2 mt-6">
          <legend className="field-label">Sign in as</legend>
          <div role="radiogroup" aria-label="Sign in as" className="grid grid-cols-4 gap-2">
            {ROLES.map((r) => {
              const on = r.role === role;
              return (
                <button
                  key={r.role}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => {
                    setRole(r.role);
                    setError("");
                  }}
                  className={`card flex flex-col items-center gap-1.5 px-1 py-3 t-caption transition-[box-shadow,color,background-color] duration-200 ${
                    on
                      ? "bg-[var(--accent-subtle)] font-semibold text-accent-text shadow-[0_0_0_2px_var(--accent-fill)]"
                      : "card-interactive text-fg-2 hover:text-fg"
                  }`}
                >
                  <r.Icon fontSize={20} aria-hidden />
                  {r.label}
                </button>
              );
            })}
          </div>
        </fieldset>

        <form onSubmit={handleLogin} noValidate className="enter enter-3 mt-6 space-y-5">
          <div>
            <label htmlFor="email" className="field-label">
              Email
            </label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="textbox"
              placeholder="you@example.com"
              aria-invalid={error ? true : undefined}
            />
          </div>
          <div>
            <label htmlFor="password" className="field-label">
              Password
            </label>
            <div className="relative">
              <input
                id="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="textbox pr-10"
                placeholder="Enter your password"
                aria-invalid={error ? true : undefined}
              />
              {password && (
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  className="btn btn-subtle btn-icon btn-sm absolute right-1 top-1/2 -translate-y-1/2"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                >
                  {showPassword ? <EyeOffRegular /> : <EyeRegular />}
                </button>
              )}
            </div>
          </div>
          {error && <InfoBar severity="error" title="Couldn't sign in.">{error}</InfoBar>}
          <button type="submit" disabled={loading} className="btn btn-accent btn-lg btn-block nudge">
            {loading ? (
              <>
                <Spinner /> Signing in…
              </>
            ) : (
              <>
                Sign in as {roleLabel} <ArrowRightRegular />
              </>
            )}
          </button>
          <p className="pt-1 text-center t-body text-fg-2">
            {role === "policyholder" ? (
              <>
                New here?{" "}
                <button type="button" onClick={onRegister} className="link font-semibold">
                  Create an account
                </button>
              </>
            ) : (
              "Staff accounts are created by an admin."
            )}
          </p>
        </form>
    </div>
  );
}

function RegisterForm({ onLogin }: { onLogin: () => void }) {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    const result = await authApi.registerPolicyholder(email, password, fullName);
    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setDone(true);
  }

  return (
    <div className="w-full">
        {done ? (
          <div className="pop-in text-center">
            <Mascot mood="happy" className="mx-auto mb-5 h-20 w-20" />
            <h1 className="t-title text-fg">You&apos;re all set</h1>
            <p className="mt-2 t-body text-fg-2">Account created. You can now log in.</p>
            <button type="button" onClick={onLogin} className="btn btn-accent btn-lg btn-block nudge mt-8">
              Go to login <ArrowRightRegular />
            </button>
          </div>
        ) : (
          <>
            <div className="enter">
              <Mascot mood="neutral" className="mb-5 h-14 w-14" />
              <h1 className="t-title text-fg">Create your account</h1>
              <p className="mt-1 t-body text-fg-2">Register as a policyholder with your email and password.</p>
            </div>
            <form onSubmit={handleSubmit} noValidate className="enter enter-2 mt-8 space-y-5">
              <div>
                <label htmlFor="reg-name" className="field-label">
                  Full name
                </label>
                <input
                  id="reg-name"
                  autoComplete="name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="textbox"
                  placeholder="Jane Doe"
                />
              </div>
              <div>
                <label htmlFor="reg-email" className="field-label">
                  Email
                </label>
                <input
                  id="reg-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="textbox"
                  placeholder="you@example.com"
                />
              </div>
              <div>
                <label htmlFor="reg-password" className="field-label">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="reg-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="textbox pr-10"
                    placeholder="Choose a password"
                  />
                  {password && (
                    <button
                      type="button"
                      onClick={() => setShowPassword((s) => !s)}
                      className="btn btn-subtle btn-icon btn-sm absolute right-1 top-1/2 -translate-y-1/2"
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      aria-pressed={showPassword}
                    >
                      {showPassword ? <EyeOffRegular /> : <EyeRegular />}
                    </button>
                  )}
                </div>
              </div>
              {error && <InfoBar severity="error" title="Couldn't create account.">{error}</InfoBar>}
              <button type="submit" disabled={loading} className="btn btn-accent btn-lg btn-block">
                {loading ? (
                  <>
                    <Spinner /> Creating account…
                  </>
                ) : (
                  <>
                    <CheckmarkCircleFilled /> Create account
                  </>
                )}
              </button>
            </form>
          </>
        )}

        <p className="mt-8 text-center t-body text-fg-2">
          Already have an account?{" "}
          <button type="button" onClick={onLogin} className="link font-semibold">
            Log in
          </button>
        </p>
    </div>
  );
}
