import { useEffect, useState } from 'react';
import { AlertTriangle, Check, Copy, X } from 'lucide-react';
import {
  exportKarpenterNodePool,
  exportMarkdownReport,
  exportTerraformHcl,
  type ClusterConfig,
  type HiddenCostConfig,
  type InstanceSimulationResult,
} from '@kubepack/engine';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  results: InstanceSimulationResult[];
  selectedResult: InstanceSimulationResult;
  clusterConfig: ClusterConfig;
  hiddenConfig: HiddenCostConfig;
  shareUrl: string;
}

type ExportTab = 'terraform' | 'karpenter' | 'markdown' | 'share';

export function ExportModal({
  open,
  onClose,
  results,
  selectedResult,
  clusterConfig,
  hiddenConfig,
  shareUrl,
}: ExportModalProps) {
  const [tab, setTab] = useState<ExportTab>('terraform');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const content =
    tab === 'terraform'
      ? exportTerraformHcl(selectedResult, clusterConfig, hiddenConfig)
      : tab === 'karpenter'
        ? exportKarpenterNodePool(selectedResult, clusterConfig, hiddenConfig)
        : tab === 'markdown'
          ? exportMarkdownReport(results, selectedResult, clusterConfig, hiddenConfig)
          : shareUrl;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored in headless environments without clipboard permission
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl rounded-xl border border-[var(--kp-border)] bg-[var(--kp-surface)] p-5 shadow-2xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 id="export-modal-title" className="text-base font-bold text-[var(--kp-text)]">
              Export Sizing &amp; Infrastructure Code
            </h2>
            <p className="text-xs text-[var(--kp-muted)]">
              Target: {selectedResult.nodeCount}&times; {selectedResult.instance.name} ({selectedResult.priceProvenance.region}) &bull; Generated locally
            </p>
          </div>
          <button
            type="button"
            aria-label="Close export modal"
            onClick={onClose}
            className="rounded-lg border border-[var(--kp-border)] p-2 hover:bg-[var(--kp-surface-2)] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex flex-wrap gap-2 border-b border-[var(--kp-border)] pb-2 text-xs">
          {(
            [
              ['terraform', 'Terraform / OpenTofu'],
              ['karpenter', 'Karpenter NodePool'],
              ['markdown', 'Markdown PR Report'],
              ['share', 'Shareable URL (#state)'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setTab(id);
                setCopied(false);
              }}
              className={`rounded-md px-3 py-1.5 font-medium cursor-pointer min-h-[36px] ${
                tab === id
                  ? 'bg-sky-700 text-white'
                  : 'bg-[var(--kp-surface-2)] text-[var(--kp-muted)] hover:text-[var(--kp-text)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {(tab === 'terraform' || tab === 'karpenter') && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              <strong>Starter Template:</strong> Requires your VPC/subnet selectors, IAM roles, and production review before running <code className="font-mono">terraform apply</code> or <code className="font-mono">kubectl apply</code>.
            </span>
          </div>
        )}

        {tab === 'share' && (
          <div className="flex items-start gap-2 rounded-lg border border-sky-500/35 bg-sky-500/10 px-3 py-2 text-xs text-sky-900 dark:text-sky-200">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              <strong>Sharing Notice:</strong> Although Secrets/env vars are stripped and the <code className="font-mono">#state=</code> fragment is never sent to servers, <strong>anyone possessing this URL can decode the workload names and resource numbers inside it</strong>.
            </span>
          </div>
        )}

        <pre
          data-testid="export-preview"
          className="max-h-[340px] overflow-auto rounded-lg border border-[var(--kp-border)] bg-[var(--kp-bg)] p-3 font-mono text-xs text-[var(--kp-text)] whitespace-pre-wrap break-all"
        >
          {content}
        </pre>

        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-[var(--kp-muted)]">
            100% browser-generated output &bull; No server state stored
          </span>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800 cursor-pointer min-h-[40px]"
          >
            {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
            {copied ? 'Copied!' : 'Copy Output'}
          </button>
        </div>
      </div>
    </div>
  );
}
