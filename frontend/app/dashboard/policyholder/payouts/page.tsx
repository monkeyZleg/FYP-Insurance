"use client";
import { useCallback, useEffect, useState } from "react";
import { BuildingBankRegular, WalletRegular } from "@fluentui/react-icons";
import { apiFetchAuth } from "@/lib/api";
import { useRole } from "@/hooks/useRole";
import PageHeader from "@/components/ui/PageHeader";
import InfoBar from "@/components/ui/InfoBar";
import EmptyState from "@/components/ui/EmptyState";
import Spinner from "@/components/ui/Spinner";
import CopyButton from "@/components/ui/CopyButton";

interface PayoutTx {
  type: "ClaimPaid" | "Withdrawn";
  txHash: string;
  at: string;
  amountRM: number;
  claimId?: string;
  approvedRM?: number;
  feeRM?: number;
}

const rm = (n: number) => `RM ${n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function MyPayoutsPage() {
  const { token } = useRole();
  const [data, setData] = useState<{ payoutAddress: string; balanceRM: number; history: PayoutTx[] } | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const [message, setMessage] = useState<{ severity: "success" | "error"; text: string } | null>(null);

  const load = useCallback(() => {
    if (!token) return;
    apiFetchAuth("/api/pool/my", {}, token)
      .then(setData)
      .catch((err) => setMessage({ severity: "error", text: err.message }));
  }, [token]);

  useEffect(load, [load]);

  async function withdrawAll() {
    setWithdrawing(true);
    setMessage(null);
    try {
      const r = await apiFetchAuth("/api/pool/withdraw", { method: "POST", body: "{}" }, token);
      setMessage({ severity: "success", text: `${rm(r.amountRM)} sent to your bank (simulated). Tx ${r.txHash.slice(0, 10)}…` });
      load();
    } catch (err) {
      setMessage({ severity: "error", text: err instanceof Error ? err.message : "Withdrawal failed" });
    } finally {
      setWithdrawing(false);
    }
  }

  return (
    <div>
      <PageHeader title="My payouts" description="Settled claims are paid in MYRT, a simulated MYR stablecoin (1 MYRT = RM 1). You don't need a crypto wallet." />

      {message && (
        <InfoBar severity={message.severity} className="mb-4" onDismiss={() => setMessage(null)}>
          {message.text}
        </InfoBar>
      )}

      <div className="card enter enter-1 mb-5 flex flex-wrap items-center gap-4 p-5">
        <span className="grid h-10 w-10 place-items-center rounded-full bg-[var(--accent-subtle)]">
          <WalletRegular fontSize={22} className="text-[var(--accent-text)]" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="t-body text-fg-2">Payout balance</p>
          <p className="font-display text-[32px] font-semibold leading-10 tabular-nums text-fg">{data ? rm(data.balanceRM) : "—"}</p>
          {data && (
            <p className="mt-1 flex items-center gap-1 t-caption text-fg-3">
              Receive-only address <span className="font-mono">{data.payoutAddress.slice(0, 10)}…</span>
              <CopyButton value={data.payoutAddress} label="Copy address" />
            </p>
          )}
        </div>
        <button onClick={withdrawAll} disabled={!data || data.balanceRM <= 0 || withdrawing} className="btn btn-accent ml-auto">
          {withdrawing ? <Spinner /> : <BuildingBankRegular />} Withdraw to bank
        </button>
      </div>

      <div className="card enter enter-2 overflow-hidden">
        {!data || data.history.length === 0 ? (
          <EmptyState compact icon={WalletRegular} title="No payouts yet" body="When an approved claim is settled, the payout appears here." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Activity</th>
                  <th className="text-right">Amount</th>
                  <th className="hidden md:table-cell">Tx hash</th>
                  <th className="hidden sm:table-cell">Time</th>
                </tr>
              </thead>
              <tbody>
                {[...data.history].reverse().map((t) => (
                  <tr key={`${t.txHash}-${t.type}`}>
                    <td>
                      <span className="block t-body-strong text-fg">{t.type === "ClaimPaid" ? `Claim #${t.claimId} paid` : "Withdrawn to bank"}</span>
                      {t.type === "ClaimPaid" && t.approvedRM != null && (
                        <span className="block t-caption text-fg-3">
                          Approved {rm(t.approvedRM)} · service charge {rm(t.feeRM || 0)}
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap text-right tabular-nums text-fg">
                      {t.type === "ClaimPaid" ? "+" : "−"}
                      {rm(t.amountRM)}
                    </td>
                    <td className="hidden font-mono text-[12.5px] text-fg-2 md:table-cell" title={t.txHash}>
                      {t.txHash.slice(0, 10)}…
                    </td>
                    <td className="hidden whitespace-nowrap text-fg-2 tabular-nums sm:table-cell">{new Date(t.at).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
