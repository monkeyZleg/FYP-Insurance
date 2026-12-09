"use client";
import { useEffect, useState } from "react";
import {
  ArrowCircleDownRegular,
  ArrowCircleUpRegular,
  ArrowDownloadRegular,
  BuildingBankRegular,
  ReceiptMoneyRegular,
  VaultRegular,
} from "@fluentui/react-icons";
import { apiFetch } from "@/lib/api";
import { useRole } from "@/hooks/useRole";
import PageHeader from "@/components/ui/PageHeader";
import InfoBar from "@/components/ui/InfoBar";
import StatCard from "@/components/ui/StatCard";
import EmptyState from "@/components/ui/EmptyState";
import type { Claim } from "@/types";

interface PoolSummary {
  poolAddress: string;
  feeAddress: string;
  totalPremiumsRM: number;
  totalFundedRM: number;
  totalPaidOutRM: number;
  totalFeesRM: number;
  totalWithdrawnRM: number;
  expectedBalanceRM: number;
  actualBalanceRM: number;
  reconciled: boolean;
}

interface PoolTx {
  type: "PremiumDeposited" | "PoolFunded" | "ClaimPaid" | "Withdrawn";
  txHash: string;
  at: string;
  amountRM: number;
  policyId?: string;
  claimId?: string;
  feeRM?: number;
}

const LABEL: Record<PoolTx["type"], string> = {
  PremiumDeposited: "Premium in",
  PoolFunded: "Insurer funding",
  ClaimPaid: "Claim payout",
  Withdrawn: "Withdrawn to bank",
};

const rm = (n: number) => `RM ${n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function reference(t: PoolTx) {
  if (t.policyId) return `Policy #${t.policyId}`;
  if (t.claimId) return `Claim #${t.claimId}${t.feeRM ? ` · fee ${rm(t.feeRM)}` : ""}`;
  return "—";
}

export default function PoolAuditPage() {
  const { token } = useRole();
  const [summary, setSummary] = useState<PoolSummary | null>(null);
  const [txs, setTxs] = useState<PoolTx[]>([]);
  const [pendingPayout, setPendingPayout] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!token) return;
    Promise.all([apiFetch("/api/pool/summary", {}, token), apiFetch("/api/pool/transactions", {}, token), apiFetch("/api/claims/all", {}, token)])
      .then(([s, t, c]) => {
        setSummary(s);
        setTxs((t.transactions || []).reverse());
        setPendingPayout(
          (c.claims || []).filter((x: Claim) => x.status === "Approved").reduce((sum: number, x: Claim) => sum + (x.approved_payout || 0), 0)
        );
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load the claim pool"));
  }, [token]);

  function exportCSV() {
    if (!summary) return;
    const lines = [
      "Section,Item,Amount (RM),Reference,Tx hash,Time",
      `Summary,Total premiums,${summary.totalPremiumsRM},,,`,
      `Summary,Insurer funding,${summary.totalFundedRM},,,`,
      `Summary,Payouts out,${summary.totalPaidOutRM},,,`,
      `Summary,Service charges,${summary.totalFeesRM},,,`,
      `Summary,Expected pool,${summary.expectedBalanceRM},,,`,
      `Summary,Actual pool,${summary.actualBalanceRM},${summary.reconciled ? "MATCH" : "MISMATCH"},,`,
      ...txs.map((t) => `Transaction,${LABEL[t.type]},${t.amountRM},${reference(t)},${t.txHash},${t.at}`),
    ];
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "claim_pool_audit.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  const solvent = summary ? summary.actualBalanceRM >= pendingPayout : true;

  return (
    <div>
      <PageHeader
        title="Claim pool"
        description="Premiums and insurer reserves held as MYRT, a simulated MYR stablecoin (1 MYRT = RM 1). Every movement has a transaction hash."
        actions={
          <button onClick={exportCSV} className="btn" disabled={!summary}>
            <ArrowDownloadRegular /> Export report
          </button>
        }
      />

      {error && (
        <InfoBar severity="error" className="mb-4" onDismiss={() => setError("")}>
          {error}
        </InfoBar>
      )}

      {summary && (
        <>
          <div className="enter enter-1 mb-3 grid gap-3 md:grid-cols-2">
            <InfoBar severity={summary.reconciled ? "success" : "error"} title={summary.reconciled ? "Reconciled" : "Does not reconcile"}>
              Expected (premiums + funding − payouts − fees) {rm(summary.expectedBalanceRM)}; the pool actually holds {rm(summary.actualBalanceRM)}.
            </InfoBar>
            <InfoBar severity={solvent ? "success" : "warning"} title={solvent ? "Solvent" : "Not enough to pay approved claims"}>
              Approved claims awaiting payout: {rm(pendingPayout)}. Pool balance: {rm(summary.actualBalanceRM)}.
            </InfoBar>
          </div>

          <div className="enter enter-2 mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Premiums in" value={rm(summary.totalPremiumsRM)} icon={ArrowCircleDownRegular} tone="var(--success)" />
            <StatCard label="Insurer funding" value={rm(summary.totalFundedRM)} icon={BuildingBankRegular} />
            <StatCard label="Payouts out" value={rm(summary.totalPaidOutRM)} icon={ArrowCircleUpRegular} tone="var(--caution)" />
            <StatCard label="Service charges" value={rm(summary.totalFeesRM)} icon={ReceiptMoneyRegular} hint={`Paid to ${summary.feeAddress.slice(0, 10)}…`} />
          </div>
        </>
      )}

      <div className="card enter enter-3 overflow-hidden">
        {txs.length === 0 ? (
          <EmptyState compact icon={VaultRegular} title="No pool transactions yet" body="Premium payments, funding and payouts will appear here." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Movement</th>
                  <th className="text-right">Amount</th>
                  <th className="hidden sm:table-cell">Reference</th>
                  <th className="hidden md:table-cell">Tx hash</th>
                  <th className="hidden sm:table-cell">Time</th>
                </tr>
              </thead>
              <tbody>
                {txs.map((t) => (
                  <tr key={`${t.txHash}-${t.type}`}>
                    <td className="t-body-strong text-fg">{LABEL[t.type]}</td>
                    <td className="whitespace-nowrap text-right tabular-nums text-fg">
                      {t.type === "PremiumDeposited" || t.type === "PoolFunded" ? "+" : "−"}
                      {rm(t.amountRM)}
                    </td>
                    <td className="hidden text-fg-2 sm:table-cell">{reference(t)}</td>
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
