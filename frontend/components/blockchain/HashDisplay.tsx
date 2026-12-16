import Link from "next/link";
import { OpenRegular } from "@fluentui/react-icons";
import { truncateHash } from "@/lib/hash";
import CopyButton from "@/components/ui/CopyButton";

export default function HashDisplay({
  hash,
  label,
  txLink,
  full = false,
}: {
  hash: string | null | undefined;
  label?: string;
  txLink?: boolean;
  full?: boolean;
}) {
  if (!hash) {
    return <span className="t-caption text-fg-3">Not recorded</span>;
  }

  return (
    <span className={`inline-flex max-w-full items-center gap-1 ${full ? "flex-wrap" : ""}`}>
      {label && <span className="mr-1 t-caption text-fg-2">{label}</span>}
      <code className="hash-chip" title={hash}>
        {full ? hash : truncateHash(hash)}
      </code>
      <CopyButton value={hash} label="Copy hash" />
      {txLink && (
        <Link href={`/dashboard/tx/${hash}`} className="link ml-1 inline-flex items-center gap-1 t-caption">
          View transaction
          <OpenRegular fontSize={12} aria-hidden />
        </Link>
      )}
    </span>
  );
}
