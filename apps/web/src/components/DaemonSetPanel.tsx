import type { DaemonSetSpec } from '@kubepack/engine';

interface DaemonSetPanelProps {
  daemonSets: DaemonSetSpec[];
  onChange: (next: DaemonSetSpec[]) => void;
}

export function DaemonSetPanel({ daemonSets, onChange }: DaemonSetPanelProps) {
  const toggle = (id: string) => {
    onChange(
      daemonSets.map((ds) => (ds.id === id ? { ...ds, enabled: !ds.enabled } : ds)),
    );
  };

  const totalCpu = daemonSets.filter((d) => d.enabled).reduce((s, d) => s + d.cpuMillicores, 0);
  const totalMem = daemonSets.filter((d) => d.enabled).reduce((s, d) => s + d.memoryMiB, 0);

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold uppercase tracking-wide text-[var(--kp-muted)]">
          Per-Node DaemonSets
        </span>
        <span className="font-mono text-[var(--kp-muted)]">
          -{totalCpu}m / -{totalMem} MiB per node
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {daemonSets.map((ds) => (
          <label
            key={ds.id}
            className={`flex items-start gap-2.5 rounded-lg border p-2.5 text-xs cursor-pointer transition-colors ${
              ds.enabled
                ? 'border-sky-500/40 bg-sky-500/5'
                : 'border-[var(--kp-border)] bg-[var(--kp-bg)] opacity-80'
            }`}
          >
            <input
              type="checkbox"
              checked={ds.enabled}
              onChange={() => toggle(ds.id)}
              className="mt-0.5 h-4 w-4 rounded border-slate-400 text-sky-600 focus:ring-sky-500"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-1">
                <span className="font-medium text-[var(--kp-text)] truncate">{ds.name}</span>
                <span className="font-mono text-[11px] text-[var(--kp-muted)] shrink-0">
                  {ds.cpuMillicores}m/{ds.memoryMiB}Mi
                </span>
              </div>
              {ds.hostNetwork && (
                <span className="text-[10px] text-sky-700 dark:text-sky-300">hostNetwork</span>
              )}
            </div>
          </label>
        ))}
      </div>
    </div>
  );
}
