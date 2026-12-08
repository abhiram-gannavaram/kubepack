import {
  formatHourlyPrice,
  formatMonthlyCompute,
  formatMonthlyTotal,
} from '../costs/calculator.js';
import type { ClusterConfig, HiddenCostConfig, InstanceSimulationResult } from '../types.js';

export function exportMarkdownReport(
  results: InstanceSimulationResult[],
  selectedResult: InstanceSimulationResult,
  clusterConfig: ClusterConfig,
  hiddenConfig: HiddenCostConfig,
): string {
  const topCompatible = results.filter((r) => r.compatible).slice(0, 5);
  const rows = topCompatible
    .map((r) => {
      const marker = r.instance.id === selectedResult.instance.id ? '**Selected**' : '';
      const computeCell = formatMonthlyCompute(
        r.costs.computeMonthlyUsd,
        r.priceProvenance.status,
        0,
      );
      const totalCell = formatMonthlyTotal(r.costs.totalMonthlyUsd, r.priceProvenance.status, 0);
      return `| \`${r.instance.name}\` ${marker} | ${r.instance.arch} | ${r.nodeCount} | ${r.allocatable.maxPods} | ${r.cpuUtilizationPct}% / ${r.memoryUtilizationPct}% | ${r.bottleneck} | ${computeCell} | ${totalCell} |`;
    })
    .join('\n');

  const prov = selectedResult.priceProvenance;
  const hourlySummary = formatHourlyPrice(prov.effectiveHourlyUsd, prov.status, prov.currency);
  const monthlySummaryLine = !selectedResult.compatible
    ? `- **Estimated Monthly Cost:** **N/A** (Incompatible instance)`
    : prov.status === 'unavailable'
      ? `- **Estimated Monthly Cost:** **N/A** (Compute pricing unavailable; non-compute infra $${selectedResult.costs.hiddenTotalMonthlyUsd.toFixed(2)}/mo = fixed infra $${selectedResult.costs.publishedRatesTotalUsd.toFixed(2)} + estimated usage $${selectedResult.costs.estimatedUsageTotalUsd.toFixed(2)})`
      : `- **Estimated Monthly Cost:** **$${selectedResult.costs.totalMonthlyUsd.toFixed(2)}/mo** (Published rates $${selectedResult.costs.publishedRatesTotalUsd.toFixed(2)} + Estimated usage $${selectedResult.costs.estimatedUsageTotalUsd.toFixed(2)})`;

  const lines = [
    `### KubePack Sizing & Cloud Cost Estimate (${clusterConfig.cloud.toUpperCase()} / ${prov.region})`,
    '',
    `- **Selected Instance:** \`${selectedResult.instance.name}\` × **${selectedResult.nodeCount} nodes** (${prov.pricingModel}, ${clusterConfig.strategy.toUpperCase()} packing, ${hiddenConfig.operatingHoursPerMonth} hrs/mo)`,
    `- **Pricing Provenance:** ${prov.status.toUpperCase()} (${hourlySummary}, ${prov.source}, updated ${prov.updatedAt})`,
    `- **Schedulable Per Node:** ${selectedResult.schedulableCpuMillicores}m CPU, ${selectedResult.schedulableMemoryMiB} MiB RAM, ${selectedResult.schedulablePodSlots} kubelet pod slots / ${selectedResult.schedulableVpcIpSlots} VPC IP slots`,
    `- **Cluster Utilization:** ${selectedResult.cpuUtilizationPct}% CPU | ${selectedResult.memoryUtilizationPct}% RAM | ${selectedResult.podUtilizationPct}% Pod Slots (${selectedResult.bottleneck})`,
    `- **Subnet Sizing:** Minimum \`${selectedResult.cidr.recommendedCidr}\` (${selectedResult.cidr.requiredPrivateIps} IPs incl. ${selectedResult.cidr.warmBufferIps} warm buffer)`,
    monthlySummaryLine,
  ];

  if (selectedResult.costs.natEndpointSavingsUsd > 0) {
    lines.push(
      `- **Estimated VPC Gateway Endpoint Reduction:** -$${selectedResult.costs.natEndpointSavingsUsd.toFixed(2)}/mo on assumed NAT S3/DynamoDB traffic`,
    );
  }
  if (hiddenConfig.enableAzAwareRouting && selectedResult.costs.azAwareSavingsUsd > 0) {
    lines.push(
      `- **Estimated AZ-Aware Routing Reduction:** -$${selectedResult.costs.azAwareSavingsUsd.toFixed(2)}/mo on assumed Cross-AZ transfer`,
    );
  }

  lines.push(
    '',
    '| Instance | Arch | Nodes | Max Pods | CPU / RAM Util | Bottleneck | Compute/mo | Total/mo |',
    '|---|---|---:|---:|---|---|---:|---:|',
    rows,
    '',
    `_${selectedResult.costs.excludedCostsNote}_`,
    '_Simulated locally with [KubePack](https://kubepack.abhiram.top) — 0 bytes uploaded._',
  );

  return lines.join('\n');
}
