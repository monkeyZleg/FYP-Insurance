import type { ReactNode } from "react";
import AuthLayout from "@/components/landing/AuthLayout";

export default function AuthGroupLayout({ children }: { children: ReactNode }) {
  return <AuthLayout>{children}</AuthLayout>;
}
