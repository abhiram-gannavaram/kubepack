import type { CloudProvider, CostBreakdown, HiddenCostConfig } from '@kubepack/engine';

interface HiddenCostPanelProps {
  cloud: CloudProvider;
  config: HiddenCostConfig;
  customHourlyPriceUsd?: number;
  costs?: CostBreakdown;
  priceUnavailable?: boolean;
  onChange: (next: HiddenCostConfig) => void;
  onCustomHourlyChange: (val?: number) => void;
}

export function HiddenCostPanel({
  cloud,
  config,
  customHourlyPriceUsd,
  costs,
  priceUnavailable = false,
  onChange,
  onCustomHourlyChange,
}: HiddenCostPanelProps) {
  const update = (patch: Partial<HiddenCostConfig>) => onChange({ ...config, ...patch });

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wide text-[var(--kp-muted)]">
          Hidden Cloud Costs &amp; Rate Overrides
        </span>
        {costs && (
          <span className="font-mono text-xs font-semibold text-amber-800 dark:text-amber-300">
            +${costs.hiddenTotalMonthlyUsd.toFixed(0)}/mo infra
          </span>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2.5 text-xs">
        <label className="space-y-1">
          <span className="block text-[11px] text-[var(--kp-muted)]">Operating Hrs / Mo</span>
          <input
            type="number"
            min={1}
            max={744}
            value={config.operatingHoursPerMonth}
            onChange={(e) =>
              update({
                operatingHoursPerMonth: Math.max(
                  1,
                  Math.min(744, Number(e.target.value) || 730),
                ),
              })
            }
            className="w-full rounded border border-[var(--kp-border)] bg-[var(--kp-bg)] px-2 py-1.5 font-mono text-xs"
          />
        </label>

        <label className="space-y-1">
          <span className="block text-[11px] text-[var(--kp-muted)]">
            Custom Node $/hr Override
          </span>
          <input
            type="number"
            min={0}
            step={0.01}
            placeholder="Catalog rate"
            value={customHourlyPriceUsd ?? ''}
            onChange={(e) => {
              const raw = e.target.value.trim();
              onCustomHourlyChange(raw === '' ? undefined : Math.max(0, Number(raw) || 0));
            }}
            className="w-full rounded border border-[var(--kp-border)] bg-[var(--kp-bg)] px-2 py-1.5 font-mono text-xs"
          />
        </label>

        <label className="flex items-center gap-2 rounded-lg border border-[var(--kp-border)] bg-[var(--kp-bg)] p-2.5 cursor-pointer col-span-2 sm:col-span-1">
          <input
            type="checkbox"
            checked={config.includeControlPlane}
            onChange={(e) => update({ includeControlPlane: e.target.checked })}
            className="h-4 w-4 rounded"
          />
          <span>Control Plane ($0.10/hr)</span>
        </label>

        {cloud === 'aws' && (
          <label className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5 cursor-pointer col-span-2 sm:col-span-1">
            <input
              type="checkbox"
              checked={config.eksExtendedSupport}
              disabled={!config.includeControlPlane}
              onChange={(e) => update({ eksExtendedSupport: e.target.checked })}
              className="h-4 w-4 rounded"
            />
            <span>EKS Extended Support ($0.60/hr)</span>
          </label>
        )}

        {cloud === 'azure' && (
          <label className="flex items-center gap-2 rounded-lg border border-[var(--kp-border)] bg-[var(--kp-bg)] p-2.5 cursor-pointer col-span-2 sm:col-span-1">
            <input
              type="checkbox"
              checked={config.aksFreeTier}
              onChange={(e) => update({ aksFreeTier: e.target.checked })}
              className="h-4 w-4 rounded"
            />
            <span>AKS Free Control Plane ($0)</span>
          </label>
        )}

        <label className="space-y-1">
          <span className="block text-[11px] text-[var(--kp-muted)]">Root Disk (GB/node)</span>
          <input
            type="number"
            min={0}
            max={2000}
            value={config.rootDiskGbPerNode}
            onChange={(e) =>
              update({ rootDiskGbPerNode: Math.max(0, Number(e.target.value) || 0) })
            }
            className="w-full rounded border border-[var(--kp-border)] bg-[var(--kp-bg)] px-2 py-1.5 font-mono text-xs"
          />
        </label>

        <label className="space-y-1">
          <span className="block text-[11px] text-[var(--kp-muted)]">Public IPv4s ($0.005/hr)</span>
          <input
            type="number"
            min={0}
            max={1000}
            value={config.publicIpv4Count}
            onChange={(e) => update({ publicIpv4Count: Math.max(0, Number(e.target.value) || 0) })}
            className="w-full rounded border border-[var(--kp-border)] bg-[var(--kp-bg)] px-2 py-1.5 font-mono text-xs"
          />
        </label>

        <label className="space-y-1">
          <span className="block text-[11px] text-[var(--kp-muted)]">NAT Gateways</span>
          <input
            type="number"
            min={0}
            max={10}
            value={config.natGatewayCount}
            onChange={(e) => update({ natGatewayCount: Math.max(0, Number(e.target.value) || 0) })}
            className="w-full rounded border border-[var(--kp-border)] bg-[var(--kp-bg)] px-2 py-1.5 font-mono text-xs"
          />
        </label>

        <label className="space-y-1">
          <span className="block text-[11px] text-[var(--kp-muted)]">NAT Traffic (GB/mo)</span>
          <input
            type="number"
            min={0}
            step={100}
            value={config.natTrafficGbPerMonth}
            onChange={(e) =>
              update({ natTrafficGbPerMonth: Math.max(0, Number(e.target.value) || 0) })
            }
            className="w-full rounded border border-[var(--kp-border)] bg-[var(--kp-bg)] px-2 py-1.5 font-mono text-xs"
          />
        </label>

        <label className="space-y-1">
          <span className="block text-[11px] text-[var(--kp-muted)]">Cross-AZ (GB/mo)</span>
          <input
            type="number"
            min={0}
            step={100}
            value={config.crossAzTrafficGbPerMonth}
            onChange={(e) =>
              update({ crossAzTrafficGbPerMonth: Math.max(0, Number(e.target.value) || 0) })
            }
            className="w-full rounded border border-[var(--kp-border)] bg-[var(--kp-bg)] px-2 py-1.5 font-mono text-xs"
          />
        </label>

        <label className="space-y-1">
          <span className="block text-[11px] text-[var(--kp-muted)]">Load Balancers</span>
          <input
            type="number"
            min={0}
            max={20}
            value={config.loadBalancerCount}
            onChange={(e) =>
              update({ loadBalancerCount: Math.max(0, Number(e.target.value) || 0) })
            }
            className="w-full rounded border border-[var(--kp-border)] bg-[var(--kp-bg)] px-2 py-1.5 font-mono text-xs"
          />
        </label>
      </div>

      <div className="space-y-2 pt-1">
        {cloud === 'aws' && (
          <label className="flex items-start justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-2.5 text-xs cursor-pointer">
            <div className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={config.enableVpcGatewayEndpoint}
                onChange={(e) => update({ enableVpcGatewayEndpoint: e.target.checked })}
                className="mt-0.5 h-4 w-4 rounded"
              />
              <div>
                <span className="font-semibold text-emerald-800 dark:text-emerald-200 block">
                  S3 / DynamoDB VPC Gateway Endpoint (Free)
                </span>
                <span className="text-[11px] text-[var(--kp-muted)]">
                  Estimated NAT reduction assuming {config.s3DynamoTrafficSharePct}% S3/DynamoDB traffic
                </span>
              </div>
            </div>
            {costs && costs.natEndpointSavingsUsd > 0 && (
              <span className="font-mono font-semibold text-emerald-800 dark:text-emerald-300 shrink-0">
                -${costs.natEndpointSavingsUsd.toFixed(0)}/mo
              </span>
            )}
          </label>
        )}

        <label className="flex items-start justify-between gap-2 rounded-lg border border-sky-500/30 bg-sky-500/5 p-2.5 text-xs cursor-pointer">
          <div className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={config.enableAzAwareRouting}
              onChange={(e) => update({ enableAzAwareRouting: e.target.checked })}
              className="mt-0.5 h-4 w-4 rounded"
            />
            <div>
              <span className="font-semibold text-sky-800 dark:text-sky-200 block">
                Topology-Aware Zone Routing
              </span>
              <span className="text-[11px] text-[var(--kp-muted)]">
                Modeled ~80% reduction in assumed Cross-AZ traffic
              </span>
            </div>
          </div>
          {costs && costs.azAwareSavingsUsd > 0 && (
            <span className="font-mono font-semibold text-sky-700 dark:text-sky-300 shrink-0">
              -${costs.azAwareSavingsUsd.toFixed(0)}/mo
            </span>
          )}
        </label>
      </div>

      {costs && (
        <div className="rounded-lg border border-[var(--kp-border)] bg-[var(--kp-bg)] p-2.5 text-[11px] text-[var(--kp-muted)] space-y-1">
          <div className="flex justify-between font-mono">
            <span>{priceUnavailable ? 'Published non-compute infra rates:' : 'Published fixed/hourly rates:'}</span>
            <strong className="text-[var(--kp-text)]">
              ${costs.publishedRatesTotalUsd.toFixed(2)}/mo{priceUnavailable ? ' (VM N/A)' : ''}
            </strong>
          </div>
          <div className="flex justify-between font-mono">
            <span>Estimated usage-based (NAT GB + Cross-AZ):</span>
            <strong className="text-[var(--kp-text)]">${costs.estimatedUsageTotalUsd.toFixed(2)}/mo</strong>
          </div>
          <p className="pt-1 opacity-90">{costs.excludedCostsNote}</p>
        </div>
      )}
    </div>
  );
}
