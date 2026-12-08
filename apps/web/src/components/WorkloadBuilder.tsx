import { Plus, Trash2 } from 'lucide-react';
import { classifyWorkloadQos, type WorkloadSpec } from '@kubepack/engine';

interface WorkloadBuilderProps {
  workloads: WorkloadSpec[];
  onChange: (next: WorkloadSpec[]) => void;
}

const QOS_BADGE_CLASSES = {
  Guaranteed: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/30',
  Burstable: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30',
  BestEffort: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
};

export function WorkloadBuilder({ workloads, onChange }: WorkloadBuilderProps) {
  const updateItem = (id: string, patch: Partial<WorkloadSpec>) => {
    onChange(
      workloads.map((w) => {
        if (w.id !== id) return w;
        const updated: WorkloadSpec = {
          ...w,
          ...patch,
        };
        updated.hasMissingRequests =
          updated.cpuRequestMillicores === 0 && updated.memoryRequestMiB === 0;
        updated.hasMissingMemoryLimits = !updated.memoryLimitMiB;
        updated.qosClass = classifyWorkloadQos(updated);
        return updated;
      }),
    );
  };

  const addWorkload = () => {
    const idx = workloads.length + 1;
    const item: WorkloadSpec = {
      id: `custom-${Date.now()}-${idx}`,
      name: `service-${idx}`,
      kind: 'Deployment',
      replicas: 4,
      cpuRequestMillicores: 250,
      memoryRequestMiB: 512,
      memoryLimitMiB: 1024,
      hasMissingRequests: false,
      hasMissingMemoryLimits: false,
      qosClass: 'Burstable',
    };
    onChange([...workloads, item]);
  };

  const removeWorkload = (id: string) => {
    onChange(workloads.filter((w) => w.id !== id));
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-[var(--kp-muted)]">
          Workloads ({workloads.length}) &bull; {workloads.reduce((s, w) => s + w.replicas, 0)} Total Pods
        </span>
        <button
          type="button"
          onClick={addWorkload}
          className="inline-flex items-center gap-1 rounded-md bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-800 cursor-pointer min-h-[36px]"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add Workload
        </button>
      </div>

      {workloads.length === 0 ? (
        <p className="rounded-lg border border-dashed border-[var(--kp-border)] p-4 text-center text-xs text-[var(--kp-muted)]">
          No workloads configured. Click &ldquo;Add Workload&rdquo; or paste Kubernetes YAML.
        </p>
      ) : (
        <div className="space-y-2.5">
          {workloads.map((w) => {
            const qos = w.qosClass ?? classifyWorkloadQos(w);
            return (
              <div
                key={w.id}
                className="rounded-lg border border-[var(--kp-border)] bg-[var(--kp-bg)] p-3 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <input
                      type="text"
                      aria-label={`Workload name for ${w.name}`}
                      value={w.name}
                      onChange={(e) => updateItem(w.id, { name: e.target.value })}
                      className="w-full max-w-[180px] rounded border border-[var(--kp-border)] bg-[var(--kp-surface)] px-2 py-1 text-xs font-semibold text-[var(--kp-text)]"
                    />
                    <span
                      className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${QOS_BADGE_CLASSES[qos]}`}
                    >
                      {qos}
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove ${w.name}`}
                    onClick={() => removeWorkload(w.id)}
                    className="rounded p-1.5 text-[var(--kp-muted)] hover:bg-rose-500/10 hover:text-rose-600 cursor-pointer min-h-[34px] min-w-[34px] flex items-center justify-center"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <label className="space-y-1">
                    <span className="block text-[11px] text-[var(--kp-muted)]">Replicas</span>
                    <input
                      type="number"
                      min={0}
                      max={5000}
                      value={w.replicas}
                      onChange={(e) =>
                        updateItem(w.id, {
                          replicas: Math.max(0, Math.min(5000, Number(e.target.value) || 0)),
                        })
                      }
                      className="w-full rounded border border-[var(--kp-border)] bg-[var(--kp-surface)] px-2 py-1 font-mono text-xs"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[11px] text-[var(--kp-muted)]">CPU Req (m)</span>
                    <input
                      type="number"
                      min={0}
                      max={256000}
                      step={50}
                      value={w.cpuRequestMillicores}
                      onChange={(e) =>
                        updateItem(w.id, {
                          cpuRequestMillicores: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="w-full rounded border border-[var(--kp-border)] bg-[var(--kp-surface)] px-2 py-1 font-mono text-xs"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[11px] text-[var(--kp-muted)]">Mem Req (MiB)</span>
                    <input
                      type="number"
                      min={0}
                      max={1048576}
                      step={64}
                      value={w.memoryRequestMiB}
                      onChange={(e) =>
                        updateItem(w.id, {
                          memoryRequestMiB: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="w-full rounded border border-[var(--kp-border)] bg-[var(--kp-surface)] px-2 py-1 font-mono text-xs"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[11px] text-[var(--kp-muted)]">Mem Lim (MiB)</span>
                    <input
                      type="number"
                      min={0}
                      max={1048576}
                      step={64}
                      placeholder="none"
                      value={w.memoryLimitMiB ?? ''}
                      onChange={(e) => {
                        const val = e.target.value.trim();
                        updateItem(w.id, {
                          memoryLimitMiB: val === '' ? undefined : Math.max(0, Number(val) || 0),
                        });
                      }}
                      className="w-full rounded border border-[var(--kp-border)] bg-[var(--kp-surface)] px-2 py-1 font-mono text-xs"
                    />
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
