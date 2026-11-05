import { ExternalLink } from "lucide-react";

/** Block-explorer link for an on-chain transaction. Renders nothing for off-chain records. */
export default function TxLink({ url, className = "" }) {
  if (!url) return null;
  return (
    <a href={url} target="_blank" rel="noreferrer noopener" className={`inline-flex items-center gap-1.5 text-xs font-medium text-mint hover:underline ${className}`}>
      View on block explorer
      <ExternalLink size={12} aria-hidden="true" />
    </a>
  );
}
