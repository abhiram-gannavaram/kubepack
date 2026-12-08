import { useMemo, useState } from 'react';
import type { InstanceSimulationResult } from '@kubepack/engine';

interface NodePackSvgProps {
  result: InstanceSimulationResult;
}

const POD_PALETTE = [
  { fill: '#0284c7', bgClass: 'bg-[#0284c7]', label: 'sky' },
  { fill: '#7c3aed', bgClass: 'bg-[#7c3aed]', label: 'violet' },
  { fill: '#0d9488', bgClass: 'bg-[#0d9488]', label: 'teal' },
  { fill: '#d97706', bgClass: 'bg-[#d97706]', label: 'amber' },
  { fill: '#db2777', bgClass: 'bg-[#db2777]', label: 'pink' },
  { fill: '#4f46e5', bgClass: 'bg-[#4f46e5]', label: 'indigo' },
];

const PALETTE_BG_CLASS: Record<string, string> = Object.fromEntries(
  POD_PALETTE.map((entry) => [entry.fill, entry.bgClass]),
);

export function NodePackSvg({ result }: NodePackSvgProps) {
  const [dimension, setDimension] = useState<'memory' | 'cpu'>('memory');
  const [showAllNodes, setShowAllNodes] = useState(false);

  const workloadColorMap = useMemo(() => {
    const map = new Map<string, string>();
    let idx = 0;
    for (const node of result.nodes) {
      for (const pod of node.pods) {
        if (!map.has(pod.workloadId)) {
          map.set(pod.workloadId, POD_PALETTE[idx % POD_PALETTE.length]!.fill);
          idx += 1;
        }
      }
    }
    return map;
  }, [result.nodes]);

  if (!result.compatible) {
    return (
      <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-800 dark:text-rose-200">
        <p className="font-semibold">Selected instance cannot schedule workloads</p>
        <p className="mt-1">{result.incompatibilityReason}</p>
      </div>
    );
  }

  if (result.nodes.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-[var(--kp-border)] p-6 text-center text-xs text-[var(--kp-muted)]">
        Add at least one pod replica to visualize node bin-packing.
      </div>
    );
  }

  const totalCapacity =
    dimension === 'memory'
      ? result.allocatable.capacityMemoryMiB
      : result.allocatable.capacityCpuMillicores;
  const sysReserved =
    dimension === 'memory'
      ? result.allocatable.kubeReservedMemoryMiB +
        result.allocatable.systemReservedMemoryMiB +
        result.allocatable.evictionMemoryMiB
      : result.allocatable.kubeReservedCpuMillicores +
        result.allocatable.systemReservedCpuMillicores;
  const dsReserved =
    dimension === 'memory' ? result.daemonSetMemoryMiB : result.daemonSetCpuMillicores;

  const visibleNodes = showAllNodes ? result.nodes : result.nodes.slice(0, 12);

  return (
    <div className="space-y-3" data-testid="node-pack-viz">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--kp-muted)]">
            Visual Bin-Packing ({result.nodeCount} &times; {result.instance.name})
          </h3>
          <p className="text-[11px] text-[var(--kp-muted)]">
            Showing {dimension === 'memory' ? 'Memory (MiB)' : 'CPU (millicores)'} allocation across{' '}
            {result.allocatable.maxPods} max pods/node
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-[var(--kp-border)] bg-[var(--kp-bg)] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setDimension('memory')}
            className={`rounded-md px-2.5 py-1 font-medium cursor-pointer ${
              dimension === 'memory'
                ? 'bg-sky-700 text-white'
                : 'text-[var(--kp-muted)] hover:text-[var(--kp-text)]'
            }`}
          >
            Memory
          </button>
          <button
            type="button"
            onClick={() => setDimension('cpu')}
            className={`rounded-md px-2.5 py-1 font-medium cursor-pointer ${
              dimension === 'cpu'
                ? 'bg-sky-700 text-white'
                : 'text-[var(--kp-muted)] hover:text-[var(--kp-text)]'
            }`}
          >
            CPU
          </button>
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--kp-muted)]">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-slate-500" aria-hidden="true"></span>
          kube-reserved + eviction
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-slate-700 dark:bg-slate-400" aria-hidden="true"></span>
          DaemonSets
        </span>
        {[...workloadColorMap.entries()].slice(0, 6).map(([id, color]) => {
          const sample = result.nodes.flatMap((n) => n.pods).find((p) => p.workloadId === id);
          return (
            <span key={id} className="inline-flex items-center gap-1.5">
              <span
                className={`h-2.5 w-2.5 rounded-sm ${PALETTE_BG_CLASS[color] ?? 'bg-[#0284c7]'}`}
                aria-hidden="true"
              ></span>
              {sample?.workloadName ?? id}
            </span>
          );
        })}
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm border border-dashed border-slate-400" aria-hidden="true"></span>
          Stranded/Free
        </span>
      </div>

      {/* SVG Bars */}
      <div className="space-y-2">
        {visibleNodes.map((node) => {
          const usedVal =
            dimension === 'memory' ? node.usedMemoryMiB : node.usedCpuMillicores;
          const pctUsed = Math.round(
            (usedVal /
              Math.max(
                1,
                dimension === 'memory'
                  ? result.schedulableMemoryMiB
                  : result.schedulableCpuMillicores,
              )) *
              100,
          );

          // Group pods by workload for crisp SVG rectangles when pod count is high
          const grouped = new Map<string, { name: string; totalVal: number; count: number; color: string }>();
          for (const p of node.pods) {
            const val = dimension === 'memory' ? p.memoryMiB : p.cpuMillicores;
            const prev = grouped.get(p.workloadId);
            if (prev) {
              prev.totalVal += val;
              prev.count += 1;
            } else {
              grouped.set(p.workloadId, {
                name: p.workloadName,
                totalVal: val,
                count: 1,
                color: workloadColorMap.get(p.workloadId) ?? '#0284c7',
              });
            }
          }

          let cursorX = 0;
          const sysW = (sysReserved / totalCapacity) * 100;
          const dsW = (dsReserved / totalCapacity) * 100;
          const sysX = cursorX;
          cursorX += sysW;
          const dsX = cursorX;
          cursorX += dsW;

          const segments = [...grouped.entries()].map(([id, g]) => {
            const width = (g.totalVal / totalCapacity) * 100;
            const x = cursorX;
            cursorX += width;
            return { id, ...g, x, width };
          });

          return (
            <div key={node.nodeIndex} className="space-y-1">
              <div className="flex items-center justify-between text-[11px] font-mono">
                <span className="font-semibold text-[var(--kp-text)]">
                  Node {node.nodeIndex}
                </span>
                <span className="text-[var(--kp-muted)]">
                  {node.usedPods}/{result.schedulablePodSlots} pods &bull; {pctUsed}% schedulable{' '}
                  {dimension === 'memory' ? 'RAM' : 'CPU'}
                </span>
              </div>
              <svg
                role="img"
                aria-label={`Node ${node.nodeIndex}: ${node.usedPods} pods scheduled, ${pctUsed}% utilization`}
                viewBox="0 0 100 7"
                preserveAspectRatio="none"
                className="h-6 w-full rounded border border-[var(--kp-border)] bg-[var(--kp-bg)]"
              >
                <rect x={sysX} y={0} width={sysW} height={7} fill="#64748b">
                  <title>{`System + kube-reserved + eviction: ${sysReserved}`}</title>
                </rect>
                <rect x={dsX} y={0} width={dsW} height={7} fill="#334155">
                  <title>{`DaemonSets: ${dsReserved}`}</title>
                </rect>
                {segments.map((seg) => (
                  <rect
                    key={seg.id}
                    x={seg.x}
                    y={0}
                    width={Math.max(0.25, seg.width)}
                    height={7}
                    fill={seg.color}
                    stroke="#0f172a"
                    strokeWidth={0.12}
                  >
                    <title>
                      {`${seg.name} ×${seg.count} (${seg.totalVal} ${dimension === 'memory' ? 'MiB' : 'm'})`}
                    </title>
                  </rect>
                ))}
              </svg>
            </div>
          );
        })}
      </div>

      {result.nodes.length > 12 && (
        <button
          type="button"
          onClick={() => setShowAllNodes((v) => !v)}
          className="text-xs font-medium text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
        >
          {showAllNodes
            ? 'Show first 12 nodes'
            : `Show all ${result.nodes.length} nodes (${result.nodes.length - 12} hidden)`}
        </button>
      )}
    </div>
  );
}
