import { useState, type ChangeEvent } from 'react';
import { FileUp, ShieldCheck, Sparkles } from 'lucide-react';
import {
  SAMPLE_K8S_YAML,
  parseKubernetesYaml,
  type DaemonSetSpec,
  type ParsedYamlResult,
  type WorkloadSpec,
} from '@kubepack/engine';

interface YamlInputProps {
  parseYaml?: (text: string) => Promise<ParsedYamlResult>;
  onImport: (workloads: WorkloadSpec[], daemonSets: DaemonSetSpec[], redactedCount: number) => void;
}

export function YamlInput({ parseYaml, onImport }: YamlInputProps) {
  const [yamlText, setYamlText] = useState(SAMPLE_K8S_YAML);
  const [parsing, setParsing] = useState(false);
  const [status, setStatus] = useState<{
    error?: string;
    redactedCount?: number;
    importedCount?: number;
    ignoredKinds?: string[];
    warnings?: string[];
  } | null>(null);

  const handleParse = async (textToParse = yamlText) => {
    setParsing(true);
    try {
      const parsed = parseYaml ? await parseYaml(textToParse) : parseKubernetesYaml(textToParse);
      if (parsed.error) {
        setStatus({ error: parsed.error });
        return;
      }
      setStatus({
        redactedCount: parsed.redactedCount,
        importedCount: parsed.workloads.length,
        ignoredKinds: parsed.ignoredKinds,
        warnings: parsed.warnings,
      });
      onImport(parsed.workloads, parsed.daemonSetsFound, parsed.redactedCount);
    } finally {
      setParsing(false);
    }
  };

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setStatus({ error: 'File exceeds 2 MB safety limit.' });
      return;
    }
    const text = await file.text();
    setYamlText(text);
    await handleParse(text);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor="yaml-input-area" className="text-xs font-semibold uppercase tracking-wide text-[var(--kp-muted)]">
          Paste Kubernetes YAML (Deployment, StatefulSet, DaemonSet, Job, CronJob, List)
        </label>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setYamlText(SAMPLE_K8S_YAML);
              void handleParse(SAMPLE_K8S_YAML);
            }}
            className="inline-flex items-center gap-1 rounded border border-[var(--kp-border)] px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--kp-surface-2)] cursor-pointer min-h-[34px]"
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            Load Sample YAML
          </button>
          <label className="inline-flex items-center gap-1 rounded border border-[var(--kp-border)] px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--kp-surface-2)] cursor-pointer min-h-[34px]">
            <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Open .yaml</span>
            <input
              type="file"
              accept=".yaml,.yml,.json"
              onChange={(e) => {
                void handleFileUpload(e);
              }}
              className="sr-only"
            />
          </label>
        </div>
      </div>

      <textarea
        id="yaml-input-area"
        value={yamlText}
        onChange={(e) => setYamlText(e.target.value)}
        rows={9}
        spellCheck={false}
        placeholder="Paste `kubectl get deploy,sts -o yaml` or Helm template output here..."
        className="w-full rounded-lg border border-[var(--kp-border)] bg-[var(--kp-bg)] p-3 font-mono text-xs text-[var(--kp-text)] focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/30"
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-xs text-[var(--kp-muted)]">
          <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
          <span>Secrets, ConfigMaps, env vars, args &amp; image tags are stripped locally before simulation.</span>
        </p>
        <button
          type="button"
          onClick={() => {
            void handleParse();
          }}
          disabled={parsing}
          className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-700 focus:outline-none focus:ring-2 focus:ring-sky-500 disabled:opacity-60 cursor-pointer min-h-[40px]"
        >
          {parsing ? 'Parsing...' : 'Parse & Simulate YAML'}
        </button>
      </div>

      {status?.error && (
        <div
          role="alert"
          className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
        >
          {status.error}
        </div>
      )}

      {status && !status.error && (
        <div
          role="status"
          data-testid="yaml-parse-status"
          className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200 space-y-1"
        >
          <p className="font-medium">
            Imported {status.importedCount} workload(s). Ignored {status.redactedCount ?? 0} sensitive fields / Secret objects locally.
            {status.ignoredKinds && status.ignoredKinds.length > 0
              ? ` Skipped kinds: ${status.ignoredKinds.join(', ')}.`
              : ''}
          </p>
          {status.warnings && status.warnings.length > 0 && (
            <ul className="list-disc pl-4 text-amber-700 dark:text-amber-300">
              {status.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
