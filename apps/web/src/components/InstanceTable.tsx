import { useState } from 'react';
import {
  formatMonthlyCompute,
  formatMonthlyTotal,
  type InstanceSimulationResult,
} from '@kubepack/engine';

interface InstanceTableProps {
  results: InstanceSimulationResult[];
  selectedInstanceId: string;
  onSelect: (instanceId: string) => void;
}

const BOTTLENECK_BADGE: Record<InstanceSimulationResult['bottleneck'], string> = {
  'ENI/Pod-Cap-Bound': 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
  'Memory-Bound': 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30',
  'CPU-Bound': 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
  Balanced: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/30',
};

export function InstanceTable({ results, selectedInstanceId, onSelect }: InstanceTableProps) {
  const [showIncompatible, setShowIncompatible] = useState(false);

  const compatible = results.filter((r) => r.compatible);
  const incompatible = results.filter((r) => !r.compatible);
  const visible = showIncompatible ? results : compatible.slice(0, 15);

  return (
    <div className="space-y-2.5" data-testid="instance-table">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--kp-muted)]">
          Instance Comparison ({compatible.length} compatible)
        </h3>
        {incompatible.length > 0 && (
          <button
            type="button"
            onClick={() => setShowIncompatible((v) => !v)}
            className="text-xs font-medium text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
          >
            {showIncompatible
              ? 'Hide incompatible VMs'
              : `Show ${incompatible.length} incompatible VMs`}
          </button>
        )}
      </div>

      <div className="overflow-x-auto rounded-lg border border-[var(--kp-border)]">
        <table className="w-full text-left text-xs">
          <thead className="bg-[var(--kp-surface-2)] text-[11px] uppercase tracking-wide text-[var(--kp-muted)]">
            <tr>
              <th className="px-3 py-2">Instance</th>
              <th className="px-2 py-2">Arch</th>
              <th className="px-2 py-2 text-right">Nodes</th>
              <th className="px-2 py-2 text-right">MaxPods</th>
              <th className="px-2 py-2 text-right">CPU / RAM</th>
              <th className="px-2 py-2">Bottleneck</th>
              <th className="px-2 py-2 text-right">Compute/mo</th>
              <th className="px-3 py-2 text-right">Total/mo</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--kp-border)] bg-[var(--kp-surface)]">
            {visible.map((r) => {
              const isSelected = r.instance.id === selectedInstanceId;
              return (
                <tr
                  key={r.instance.id}
                  onClick={() => onSelect(r.instance.id)}
                  className={`cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-sky-500/10'
                      : 'hover:bg-[var(--kp-surface-2)]/60'
                  } ${!r.compatible ? 'opacity-60' : ''}`}
                >
                  <td className="px-3 py-2 font-mono font-semibold text-[var(--kp-text)] whitespace-nowrap">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelect(r.instance.id);
                      }}
                      className="text-left hover:underline cursor-pointer"
                    >
                      {r.instance.name}
                    </button>
                    <span className="ml-1.5 text-[10px] font-normal text-[var(--kp-muted)]">
                      {r.instance.vcpus}c/{Math.round(r.instance.memoryMiB / 1024)}G
                    </span>
                  </td>
                  <td className="px-2 py-2 font-mono text-[11px] text-[var(--kp-muted)]">
                    {r.instance.arch === 'arm64' ? 'arm64' : 'x86'}
                  </td>
                  <td className="px-2 py-2 text-right font-mono font-semibold">
                    {r.compatible ? r.nodeCount : '—'}
                  </td>
                  <td className="px-2 py-2 text-right font-mono">{r.allocatable.maxPods}</td>
                  <td className="px-2 py-2 text-right font-mono whitespace-nowrap">
                    {r.compatible ? `${r.cpuUtilizationPct}% / ${r.memoryUtilizationPct}%` : '—'}
                  </td>
                  <td className="px-2 py-2 whitespace-nowrap">
                    {r.compatible ? (
                      <span
                        className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-semibold ${BOTTLENECK_BADGE[r.bottleneck]}`}
                      >
                        {r.bottleneck}
                      </span>
                    ) : (
                      <span className="text-[11px] text-rose-600 dark:text-rose-400">
                        Too small
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-2 text-right font-mono">
                    {!r.compatible
                      ? '—'
                      : formatMonthlyCompute(
                          r.costs.computeMonthlyUsd,
                          r.priceProvenance.status,
                          0,
                        )}
                  </td>
                  <td className="px-3 py-2 text-right font-mono font-semibold whitespace-nowrap">
                    {!r.compatible ? (
                      '—'
                    ) : r.priceProvenance.status === 'unavailable' ? (
                      <span className="text-rose-700 dark:text-rose-300">
                        {formatMonthlyTotal(r.costs.totalMonthlyUsd, r.priceProvenance.status, 0)}
                      </span>
                    ) : (
                      <>
                        {formatMonthlyTotal(r.costs.totalMonthlyUsd, r.priceProvenance.status, 0)}
                        {r.deltaVsBestPct !== undefined && r.deltaVsBestPct > 0 && (
                          <span className="ml-1 text-[10px] font-normal text-[var(--kp-muted)]">
                            (+{r.deltaVsBestPct}%)
                          </span>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
