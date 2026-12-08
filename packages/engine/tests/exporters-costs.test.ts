import fs from 'node:fs';
import path from 'node:path';
import LZString from 'lz-string';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CLUSTER_CONFIG,
  DEFAULT_HIDDEN_COST_CONFIG,
  MAX_DECOMPRESSED_CHARS,
  WORKLOAD_PRESETS,
  calculateMonthlyCosts,
  classifyWorkloadQos,
  decodeShareState,
  decompressBoundedFromEncodedURIComponent,
  encodeShareState,
  exportKarpenterNodePool,
  exportMarkdownReport,
  exportTerraformHcl,
  formatHourlyPrice,
  formatMonthlyCompute,
  formatMonthlyTotal,
  isInstancePricingUnavailable,
  simulateCluster,
  type CatalogData,
  type DaemonSetSpec,
} from '../src/index.js';

const catalogPath = path.resolve(
  import.meta.dirname,
  '../../../apps/web/public/data/v1/catalog.json',
);
const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf-8')) as CatalogData;
const defaultDaemonSets: DaemonSetSpec[] = catalog.daemonSets.map((d) => ({
  id: d.id,
  name: d.name,
  cpuMillicores: d.cpuMillicores,
  memoryMiB: d.memoryMiB,
  hostNetwork: d.hostNetwork,
  enabled: d.enabledByDefault,
}));

describe('Hidden Costs & VPC Endpoint Savings', () => {
  it('calculates NAT Gateway S3/DynamoDB VPC Endpoint and AZ-aware savings accurately', () => {
    const vm = catalog.instances.find((i) => i.name === 'm7g.xlarge')!;
    const base = calculateMonthlyCosts(
      vm,
      4,
      DEFAULT_CLUSTER_CONFIG,
      {
        ...DEFAULT_HIDDEN_COST_CONFIG,
        natGatewayCount: 2,
        natTrafficGbPerMonth: 2000,
        s3DynamoTrafficSharePct: 60,
        enableVpcGatewayEndpoint: false,
        crossAzTrafficGbPerMonth: 1000,
        enableAzAwareRouting: false,
      },
      catalog.cloudPricingDefaults.aws,
    );

    const optimized = calculateMonthlyCosts(
      vm,
      4,
      DEFAULT_CLUSTER_CONFIG,
      {
        ...DEFAULT_HIDDEN_COST_CONFIG,
        natGatewayCount: 2,
        natTrafficGbPerMonth: 2000,
        s3DynamoTrafficSharePct: 60,
        enableVpcGatewayEndpoint: true,
        crossAzTrafficGbPerMonth: 1000,
        enableAzAwareRouting: true,
      },
      catalog.cloudPricingDefaults.aws,
    );

    // 2000 GB * $0.045 * 60% = $54 saved on NAT; 1000 * $0.02 * 80% = $16 saved on Cross-AZ
    expect(optimized.costs.natEndpointSavingsUsd).toBe(54);
    expect(optimized.costs.azAwareSavingsUsd).toBe(16);
    expect(optimized.costs.totalMonthlyUsd).toBeCloseTo(base.costs.totalMonthlyUsd - 70, 2);
  });

  it('supports EKS Extended Support, Public IPv4 charges, custom hourly override, and unavailable prices', () => {
    const vm = catalog.instances.find((i) => i.name === 'm7g.xlarge')!;
    const ext = calculateMonthlyCosts(
      vm,
      2,
      { ...DEFAULT_CLUSTER_CONFIG, customHourlyPriceUsd: 0.25 },
      { ...DEFAULT_HIDDEN_COST_CONFIG, eksExtendedSupport: true, publicIpv4Count: 4, operatingHoursPerMonth: 200 },
      catalog.cloudPricingDefaults.aws,
    );
    expect(ext.provenance.status).toBe('manual');
    expect(ext.costs.computeMonthlyUsd).toBe(2 * 0.25 * 200);
    expect(ext.costs.controlPlaneMonthlyUsd).toBe(0.6 * 200);
    expect(ext.costs.publicIpv4MonthlyUsd).toBe(4 * 0.005 * 200);

    const zeroVm = { ...vm, hourlyOnDemandUsd: 0 };
    const missing = calculateMonthlyCosts(
      zeroVm,
      2,
      DEFAULT_CLUSTER_CONFIG,
      DEFAULT_HIDDEN_COST_CONFIG,
      catalog.cloudPricingDefaults.aws,
    );
    expect(missing.provenance.status).toBe('unavailable');
    expect(missing.costs.computeMonthlyUsd).toBe(0);

    // Ensure unavailable/unpriced VMs never rank #1 ahead of priced VMs in cluster simulation
    const ranked = simulateCluster({
      instances: [zeroVm, vm],
      workloads: WORKLOAD_PRESETS[0]!.workloads,
      daemonSets: defaultDaemonSets,
      clusterConfig: DEFAULT_CLUSTER_CONFIG,
      hiddenCostConfig: DEFAULT_HIDDEN_COST_CONFIG,
      pricingByCloud: catalog.cloudPricingDefaults,
      regionsByCloud: catalog.regions,
    });
    expect(ranked[0]!.instance.id).toBe(vm.id);
    expect(ranked[1]!.priceProvenance.status).toBe('unavailable');
    expect(ranked[1]!.deltaVsBestPct).toBeUndefined();
  });
});

describe('QoS Classification & Exporters', () => {
  it('classifies Guaranteed, Burstable, and BestEffort correctly', () => {
    expect(
      classifyWorkloadQos({
        id: '1',
        name: 'g',
        kind: 'Deployment',
        replicas: 1,
        cpuRequestMillicores: 500,
        memoryRequestMiB: 512,
        cpuLimitMillicores: 500,
        memoryLimitMiB: 512,
      }),
    ).toBe('Guaranteed');
    expect(
      classifyWorkloadQos({
        id: '2',
        name: 'b',
        kind: 'Deployment',
        replicas: 1,
        cpuRequestMillicores: 500,
        memoryRequestMiB: 512,
      }),
    ).toBe('Burstable');
    expect(
      classifyWorkloadQos({
        id: '3',
        name: 'be',
        kind: 'Deployment',
        replicas: 1,
        cpuRequestMillicores: 0,
        memoryRequestMiB: 0,
      }),
    ).toBe('BestEffort');
  });

  it('generates valid Markdown, Terraform HCL (AWS/GCP/Azure), and Karpenter YAML exports', () => {
    const preset = WORKLOAD_PRESETS[1]!;
    const results = simulateCluster({
      instances: catalog.instances,
      workloads: preset.workloads,
      daemonSets: defaultDaemonSets,
      clusterConfig: DEFAULT_CLUSTER_CONFIG,
      hiddenCostConfig: { ...DEFAULT_HIDDEN_COST_CONFIG, enableVpcGatewayEndpoint: true },
      pricingByCloud: catalog.cloudPricingDefaults,
      regionsByCloud: catalog.regions,
    });
    const best = results.find((r) => r.compatible)!;

    const md = exportMarkdownReport(
      results,
      best,
      DEFAULT_CLUSTER_CONFIG,
      { ...DEFAULT_HIDDEN_COST_CONFIG, enableVpcGatewayEndpoint: true },
    );
    expect(md).toContain('KubePack Sizing & Cloud Cost Estimate');
    expect(md).toContain(best.instance.name);

    const tfAws = exportTerraformHcl(best, DEFAULT_CLUSTER_CONFIG, {
      ...DEFAULT_HIDDEN_COST_CONFIG,
      enableVpcGatewayEndpoint: true,
    });
    expect(tfAws).toContain('module "eks"');
    expect(tfAws).toContain('resource "aws_vpc_endpoint" "s3"');

    const gcpResults = simulateCluster({
      instances: catalog.instances,
      workloads: preset.workloads,
      daemonSets: defaultDaemonSets,
      clusterConfig: { ...DEFAULT_CLUSTER_CONFIG, cloud: 'gcp', region: 'us-central1' },
      hiddenCostConfig: DEFAULT_HIDDEN_COST_CONFIG,
      pricingByCloud: catalog.cloudPricingDefaults,
      regionsByCloud: catalog.regions,
    });
    const tfGcp = exportTerraformHcl(
      gcpResults.find((r) => r.compatible)!,
      { ...DEFAULT_CLUSTER_CONFIG, cloud: 'gcp', region: 'us-central1' },
      DEFAULT_HIDDEN_COST_CONFIG,
    );
    expect(tfGcp).toContain('google_container_node_pool');

    const azureResults = simulateCluster({
      instances: catalog.instances,
      workloads: preset.workloads,
      daemonSets: defaultDaemonSets,
      clusterConfig: { ...DEFAULT_CLUSTER_CONFIG, cloud: 'azure', region: 'eastus' },
      hiddenCostConfig: DEFAULT_HIDDEN_COST_CONFIG,
      pricingByCloud: catalog.cloudPricingDefaults,
      regionsByCloud: catalog.regions,
    });
    const tfAzure = exportTerraformHcl(
      azureResults.find((r) => r.compatible)!,
      { ...DEFAULT_CLUSTER_CONFIG, cloud: 'azure', region: 'eastus' },
      DEFAULT_HIDDEN_COST_CONFIG,
    );
    expect(tfAzure).toContain('azurerm_kubernetes_cluster_node_pool');
    expect(tfAzure).toContain('auto_scaling_enabled  = true');

    const karp = exportKarpenterNodePool(
      best,
      DEFAULT_CLUSTER_CONFIG,
      DEFAULT_HIDDEN_COST_CONFIG,
    );
    expect(karp).toContain('kind: NodePool');
    expect(karp).toContain('kind: EC2NodeClass');
    expect(karp).toContain('amiSelectorTerms:');
    expect(karp).toContain(best.instance.family);
  });

  it('round-trips compressed URL state and rejects tampered/oversized/zip-bomb payloads during decompression', () => {
    const preset = WORKLOAD_PRESETS[0]!;
    const encoded = encodeShareState({
      clusterConfig: DEFAULT_CLUSTER_CONFIG,
      hiddenCost: DEFAULT_HIDDEN_COST_CONFIG,
      workloads: preset.workloads,
      daemonSets: defaultDaemonSets,
      selectedInstanceId: 'aws:m7g.xlarge',
    });

    const decoded = decodeShareState(encoded);
    expect(decoded.valid).toBe(true);
    expect(decoded.workloads).toHaveLength(preset.workloads.length);
    expect(decoded.state?.selectedInstanceId).toBe('aws:m7g.xlarge');

    // Verify 16-bit Unicode compatibility
    const unicodeSample = 'kube-pack-🚀-αβγ-テスト';
    const unicodeCompressed = LZString.compressToEncodedURIComponent(unicodeSample);
    expect(decompressBoundedFromEncodedURIComponent(unicodeCompressed)).toBe(unicodeSample);

    // Compression bomb: 500 KB repeated string compresses to ~2 KB (< MAX_COMPRESSED_CHARS)
    const zipBombRaw = 'A'.repeat(MAX_DECOMPRESSED_CHARS + 100_000);
    const zipBombCompressed = LZString.compressToEncodedURIComponent(zipBombRaw);
    expect(zipBombCompressed.length).toBeLessThan(10_000);
    expect(decompressBoundedFromEncodedURIComponent(zipBombCompressed)).toBeNull();
    expect(decodeShareState(zipBombCompressed).valid).toBe(false);

    expect(decodeShareState('').valid).toBe(false);
    expect(decodeShareState('invalid-garbage-$$$').valid).toBe(false);
  });

  it('formats unavailable pricing consistently across helpers, exporters, partial-unpriced, all-unpriced, and incompatible scenarios', () => {
    const baseVm = catalog.instances.find((i) => i.name === 'm7g.xlarge')!;
    const largerVm = catalog.instances.find((i) => i.name === 'm7g.2xlarge')!;

    expect(isInstancePricingUnavailable({ hourlyOnDemandUsd: 0, priceStatus: 'verified' })).toBe(true);
    expect(isInstancePricingUnavailable({ hourlyOnDemandUsd: -1, priceStatus: 'verified' })).toBe(true);
    expect(isInstancePricingUnavailable({ hourlyOnDemandUsd: Number.NaN, priceStatus: 'verified' })).toBe(true);
    expect(isInstancePricingUnavailable({ hourlyOnDemandUsd: 0.1632, priceStatus: 'unavailable' })).toBe(true);
    expect(isInstancePricingUnavailable({ hourlyOnDemandUsd: 0.1632, priceStatus: 'verified' })).toBe(false);

    expect(formatHourlyPrice(0, 'unavailable', 'USD')).toBe('N/A');
    expect(formatHourlyPrice(0.1632, 'verified', 'USD')).toBe('USD $0.1632/hr');
    expect(formatMonthlyCompute(0, 'unavailable', 0)).toBe('Unpriced');
    expect(formatMonthlyCompute(238.27, 'verified', 0)).toBe('$238');
    expect(formatMonthlyTotal(100, 'unavailable', 0)).toBe('N/A');
    expect(formatMonthlyTotal(338.27, 'verified', 0)).toBe('$338');

    const zeroUnpricedVm = {
      ...baseVm,
      id: 'aws:m7g.xlarge-unpriced',
      name: 'm7g.xlarge-unpriced',
      slug: 'm7g-xlarge-unpriced',
      hourlyOnDemandUsd: 0,
    };
    const statusFlaggedUnpricedVm = {
      ...largerVm,
      id: 'aws:m7g.2xlarge-unpriced',
      name: 'm7g.2xlarge-unpriced',
      slug: 'm7g-2xlarge-unpriced',
      priceStatus: 'unavailable' as const,
    };

    // Mixed priced + unavailable VMs (both hourly=0 and priceStatus='unavailable' with positive price)
    const partialResults = simulateCluster({
      instances: [zeroUnpricedVm, statusFlaggedUnpricedVm, baseVm],
      workloads: WORKLOAD_PRESETS[0]!.workloads,
      daemonSets: defaultDaemonSets,
      clusterConfig: DEFAULT_CLUSTER_CONFIG,
      hiddenCostConfig: DEFAULT_HIDDEN_COST_CONFIG,
      pricingByCloud: catalog.cloudPricingDefaults,
      regionsByCloud: catalog.regions,
    });
    expect(partialResults[0]!.instance.id).toBe(baseVm.id);
    expect(partialResults[1]!.priceProvenance.status).toBe('unavailable');
    expect(partialResults[1]!.deltaVsBestPct).toBeUndefined();
    expect(partialResults[2]!.priceProvenance.status).toBe('unavailable');
    expect(partialResults[2]!.deltaVsBestPct).toBeUndefined();

    const mdMixedWithUnpricedSelected = exportMarkdownReport(
      partialResults,
      partialResults[1]!,
      DEFAULT_CLUSTER_CONFIG,
      DEFAULT_HIDDEN_COST_CONFIG,
    );
    expect(mdMixedWithUnpricedSelected).toContain('UNAVAILABLE (N/A,');
    expect(mdMixedWithUnpricedSelected).toContain('**Estimated Monthly Cost:** **N/A** (Compute pricing unavailable; non-compute infra');
    expect(mdMixedWithUnpricedSelected).toContain('| Unpriced | N/A |');
    expect(mdMixedWithUnpricedSelected).not.toContain('$0.0000/hr');
    expect(mdMixedWithUnpricedSelected).toContain(`$${partialResults[0]!.costs.computeMonthlyUsd.toFixed(0)}`);

    const karpUnpriced = exportKarpenterNodePool(
      partialResults[1]!,
      DEFAULT_CLUSTER_CONFIG,
      DEFAULT_HIDDEN_COST_CONFIG,
    );
    expect(karpUnpriced).toContain('compute pricing N/A (Unpriced)');
    expect(karpUnpriced).not.toContain('$0.00/mo compute');

    // All unavailable VMs: ranks by packing efficiency (not partial hidden infra cost) & exports N/A
    const allUnpricedResults = simulateCluster({
      instances: [zeroUnpricedVm, statusFlaggedUnpricedVm],
      workloads: WORKLOAD_PRESETS[0]!.workloads,
      daemonSets: defaultDaemonSets,
      clusterConfig: DEFAULT_CLUSTER_CONFIG,
      hiddenCostConfig: DEFAULT_HIDDEN_COST_CONFIG,
      pricingByCloud: catalog.cloudPricingDefaults,
      regionsByCloud: catalog.regions,
    });
    expect(allUnpricedResults.every((r) => r.priceProvenance.status === 'unavailable')).toBe(true);
    expect(allUnpricedResults.every((r) => r.deltaVsBestPct === undefined)).toBe(true);
    const eff0 = (allUnpricedResults[0]!.cpuUtilizationPct + allUnpricedResults[0]!.memoryUtilizationPct) / 2;
    const eff1 = (allUnpricedResults[1]!.cpuUtilizationPct + allUnpricedResults[1]!.memoryUtilizationPct) / 2;
    expect(eff0).toBeGreaterThanOrEqual(eff1);

    const mdAllUnpriced = exportMarkdownReport(
      allUnpricedResults,
      allUnpricedResults[0]!,
      DEFAULT_CLUSTER_CONFIG,
      DEFAULT_HIDDEN_COST_CONFIG,
    );
    expect(mdAllUnpriced).toContain('**Estimated Monthly Cost:** **N/A**');
    expect(mdAllUnpriced).toContain('UNAVAILABLE (N/A,');
    const rowLines = mdAllUnpriced.split('\n').filter((line) => line.startsWith('| `'));
    expect(rowLines.length).toBe(2);
    expect(rowLines.every((line) => line.endsWith('| Unpriced | N/A |'))).toBe(true);

    // Incompatible selected instance renders N/A (Incompatible instance)
    const incompatibleSelected = {
      ...partialResults[0]!,
      compatible: false,
    };
    const mdIncompatible = exportMarkdownReport(
      partialResults,
      incompatibleSelected,
      DEFAULT_CLUSTER_CONFIG,
      DEFAULT_HIDDEN_COST_CONFIG,
    );
    expect(mdIncompatible).toContain('**Estimated Monthly Cost:** **N/A** (Incompatible instance)');
  });
});
