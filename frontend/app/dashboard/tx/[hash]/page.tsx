"use client";
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { useRole } from "@/hooks/useRole";
import PageHeader from "@/components/ui/PageHeader";
import Spinner from "@/components/ui/Spinner";
import HashDisplay from "@/components/blockchain/HashDisplay";

type Decoded = { contract?: string; name: string | null; args?: Record<string, string> };
type Tx = {
  hash: string;
  chainId: number;
  status: "Success" | "Failed" | "Pending";
  blockNumber: number | null;
  timestamp: string | null;
  from: string;
  to: string | null;
  toName: string | null;
  value: string;
  gasUsed: string | null;
  call: Decoded | null;
  events: (Decoded & { address: string })[];
};

const NETWORKS: Record<number, string> = { 31337: "Hardhat Local", 1337: "Hardhat Local", 11155111: "Sepolia", 1: "Ethereum Mainnet" };

/**
 * Block-explorer view of one transaction, read by the backend from the chain the
 * app actually uses. Etherscan can't see the local Hardhat node, so links go here.
 */
export default function TransactionPage() {
  const { hash } = useParams<{ hash: string }>();
  const router = useRouter();
  const { token } = useRole();
  const [tx, setTx] = useState<Tx>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!token) return;
    apiFetch(`/api/blockchain/tx/${hash}`, {}, token)
      .then(setTx)
      .catch((e: Error) => setError(e.message));
  }, [hash, token]);

  return (
    <div className="mx-auto max-w-4xl">
      <button type="button" onClick={() => router.back()} className="link mb-2 t-body">
        ← Back
      </button>
      <PageHeader title="Transaction details" description="Read directly from the blockchain this app records to." />

      {error ? (
        <p className="card px-5 py-6 t-body text-fg-2">{error}</p>
      ) : !tx ? (
        <div className="card grid h-40 place-items-center">
          <Spinner size={24} label="Loading transaction" />
        </div>
      ) : (
        <div className="grid gap-4">
          <section className="card enter overflow-hidden">
            <dl className="divide-y divide-[var(--divider-stroke)]">
              <Row label="Transaction hash" value={<HashDisplay hash={tx.hash} full />} />
              <Row
                label="Status"
                value={
                  <span style={{ color: tx.status === "Success" ? "var(--success)" : tx.status === "Failed" ? "var(--critical)" : undefined }}>
                    {tx.status}
                  </span>
                }
              />
              <Row label="Network" value={`${NETWORKS[tx.chainId] || "Chain"} (chain ID ${tx.chainId})`} />
              <Row label="Block" value={tx.blockNumber === null ? "Not mined yet" : `#${tx.blockNumber}`} />
              <Row label="Timestamp" value={tx.timestamp ? new Date(tx.timestamp).toLocaleString() : "—"} />
              <Row label="From" value={<HashDisplay hash={tx.from} full />} />
              <Row
                label="To"
                value={
                  <span className="flex flex-wrap items-center gap-2">
                    {tx.toName && <span className="t-body-strong">{tx.toName}</span>}
                    <HashDisplay hash={tx.to} full />
                  </span>
                }
              />
              <Row label="Value" value={`${tx.value} ETH`} />
              <Row label="Gas used" value={tx.gasUsed ?? "—"} />
            </dl>
          </section>

          <section className="card enter enter-2 overflow-hidden">
            <h2 className="border-b border-[var(--divider-stroke)] px-5 py-3.5 t-body-strong text-fg">
              Function called{tx.call && <code className="ml-2 font-mono font-normal">{tx.call.name}()</code>}
            </h2>
            {tx.call?.args ? <Args args={tx.call.args} /> : <p className="px-5 py-4 t-body text-fg-3">Not a call to one of this app&apos;s contracts.</p>}
          </section>

          <section className="card enter enter-3 overflow-hidden">
            <h2 className="border-b border-[var(--divider-stroke)] px-5 py-3.5 t-body-strong text-fg">Events emitted ({tx.events.length})</h2>
            {tx.events.length === 0 ? (
              <p className="px-5 py-4 t-body text-fg-3">No events.</p>
            ) : (
              <ul className="divide-y divide-[var(--divider-stroke)]">
                {tx.events.map((e, i) => (
                  <li key={i} className="py-2">
                    <p className="px-5 pt-1 t-body-strong text-fg">
                      <code className="font-mono">{e.name ?? "Unknown event"}</code>
                      {e.contract && <span className="ml-2 t-caption text-fg-2">from {e.contract}</span>}
                    </p>
                    {e.args && <Args args={e.args} />}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function Args({ args }: { args: Record<string, string> }) {
  return (
    <dl>
      {Object.entries(args).map(([k, v]) => (
        <Row key={k} label={k} value={<code className="font-mono text-[12.5px] break-all">{v}</code>} />
      ))}
    </dl>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(110px,30%)_1fr] gap-4 px-5 py-2.5 t-body">
      <dt className="text-fg-2">{label}</dt>
      <dd className="min-w-0 text-fg break-words">{value}</dd>
    </div>
  );
}
