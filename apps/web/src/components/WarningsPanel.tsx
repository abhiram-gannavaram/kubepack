import { AlertOctagon, AlertTriangle, Info } from 'lucide-react';
import type { DiagnosticWarning } from '@kubepack/engine';

interface WarningsPanelProps {
  warnings: DiagnosticWarning[];
}

const STYLES = {
  critical: {
    box: 'border-rose-500/40 bg-rose-500/10 text-rose-900 dark:text-rose-200',
    Icon: AlertOctagon,
  },
  warning: {
    box: 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200',
    Icon: AlertTriangle,
  },
  info: {
    box: 'border-sky-500/35 bg-sky-500/10 text-sky-900 dark:text-sky-200',
    Icon: Info,
  },
};

export function WarningsPanel({ warnings }: WarningsPanelProps) {
  if (warnings.length === 0) {
    return (
      <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200">
        No ENI exhaustion, CIDR overflow, or workload QoS risks detected.
      </div>
    );
  }

  return (
    <div className="space-y-2" data-testid="warnings-panel">
      {warnings.map((w) => {
        const cfg = STYLES[w.severity];
        const Icon = cfg.Icon;
        return (
          <div
            key={w.id}
            data-warning-code={w.code}
            className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-xs ${cfg.box}`}
          >
            <Icon className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-0.5">
              <p className="font-semibold">{w.title}</p>
              <p className="opacity-90 leading-relaxed">{w.detail}</p>
            </div>
          </div>
        );
      })}
    </div>
  );
}
