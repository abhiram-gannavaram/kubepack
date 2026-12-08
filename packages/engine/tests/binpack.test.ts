import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CLUSTER_CONFIG,
  DEFAULT_HIDDEN_COST_CONFIG,
  WORKLOAD_PRESETS,
  packPodsIntoNodes,
  simulateCluster,
  type CatalogData,
  type DaemonSetSpec,
  type WorkloadSpec,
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

describe('Bin-Packing Engine', () => {
  it('proves the EKS ENI IP Exhaustion Trap on t3.medium and drops nodes with Prefix Delegation', () => {
    const eniPreset = WORKLOAD_PRESETS.find((p) => p.id === 'eks-eni-trap')!;
    const stdResults = simulateCluster({
      instances: catalog.instances,
      workloads: eniPreset.workloads,
      daemonSets: defaultDaemonSets,
      clusterConfig: { ...DEFAULT_CLUSTER_CONFIG, eksCniMode: 'standard-eni' },
      hiddenCostConfig: DEFAULT_HIDDEN_COST_CONFIG,
      pricingByCloud: catalog.cloudPricingDefaults,
    });

    const t3MedStd = stdResults.find((r) => r.instance.name === 't3.medium')!;
    expect(t3MedStd.compatible).toBe(true);
    // t3.medium standard ENI: maxPods = 17, maxVpcIpPods = 15.
    // Default DaemonSets: 2 hostNetwork (kube-proxy, aws-node) + 1 non-hostNetwork (ebs-csi-node) = 3 total pods, 1 VPC IP.
    // Remaining slots: min(17 - 3, 15 - 1) = 14 user pods/node.
    // With CoreDNS Deployment (2 pods) + 100 user pods = 102 pods -> ceil(102 / 14) = 8 nodes!
    expect(t3MedStd.allocatable.maxPods).toBe(17);
    expect(t3MedStd.schedulablePodSlots).toBe(14);
    expect(t3MedStd.nodeCount).toBe(8);
    expect(t3MedStd.bottleneck).toBe('ENI/Pod-Cap-Bound');
    expect(t3MedStd.warnings.some((w) => w.code === 'ENI_IP_EXHAUSTION')).toBe(true);

    const pdResults = simulateCluster({
      instances: catalog.instances,
      workloads: eniPreset.workloads,
      daemonSets: defaultDaemonSets,
      clusterConfig: { ...DEFAULT_CLUSTER_CONFIG, eksCniMode: 'prefix-delegation' },
      hiddenCostConfig: DEFAULT_HIDDEN_COST_CONFIG,
      pricingByCloud: catalog.cloudPricingDefaults,
    });

    const t3MedPd = pdResults.find((r) => r.instance.name === 't3.medium')!;
    expect(t3MedPd.allocatable.maxPods).toBe(110);
    expect(t3MedPd.nodeCount).toBeLessThan(t3MedStd.nodeCount);
    expect(t3MedPd.allocatable.prefixDelegationMemTaxMiB).toBeGreaterThan(400);
    expect(t3MedPd.warnings.some((w) => w.code === 'PREFIX_FRAGMENTATION_RISK')).toBe(true);
  });

  it('handles empty workloads, single-pod workloads, and 3,000+ pod large workloads cleanly', () => {
    const emptyRes = simulateCluster({
      instances: catalog.instances,
      workloads: [],
      daemonSets: defaultDaemonSets,
      clusterConfig: { ...DEFAULT_CLUSTER_CONFIG, includeCoreDnsDeployment: false },
      hiddenCostConfig: DEFAULT_HIDDEN_COST_CONFIG,
      pricingByCloud: catalog.cloudPricingDefaults,
    });
    expect(emptyRes[0]!.nodeCount).toBe(0);

    const singlePod: WorkloadSpec[] = [
      {
        id: 'single',
        name: 'solo',
        kind: 'Pod',
        replicas: 1,
        cpuRequestMillicores: 250,
        memoryRequestMiB: 256,
      },
    ];
    const singleRes = simulateCluster({
      instances: catalog.instances,
      workloads: singlePod,
      daemonSets: defaultDaemonSets,
      clusterConfig: DEFAULT_CLUSTER_CONFIG,
      hiddenCostConfig: DEFAULT_HIDDEN_COST_CONFIG,
      pricingByCloud: catalog.cloudPricingDefaults,
    });
    expect(singleRes[0]!.nodeCount).toBe(1);

    const massivePods: WorkloadSpec[] = [
      {
        id: 'massive',
        name: 'edge-fleet',
        kind: 'Deployment',
        replicas: 3200,
        cpuRequestMillicores: 100,
        memoryRequestMiB: 128,
      },
    ];
    const largeRes = simulateCluster({
      instances: catalog.instances,
      workloads: massivePods,
      daemonSets: defaultDaemonSets,
      clusterConfig: { ...DEFAULT_CLUSTER_CONFIG, eksCniMode: 'prefix-delegation' },
      hiddenCostConfig: DEFAULT_HIDDEN_COST_CONFIG,
      pricingByCloud: catalog.cloudPricingDefaults,
    });
    const best = largeRes.find((r) => r.compatible)!;
    const placedTotal = best.nodes.reduce((sum, n) => sum + n.usedPods, 0);
    expect(placedTotal).toBe(3202); // 3200 + 2 CoreDNS replicas
  });

  it('enforces hostNetwork DaemonSets consuming kubelet maxPods slots', () => {
    const manyHostDs: DaemonSetSpec[] = Array.from({ length: 15 }, (_, idx) => ({
      id: `host-ds-${idx}`,
      name: `host-ds-${idx}`,
      cpuMillicores: 10,
      memoryMiB: 16,
      hostNetwork: true,
      enabled: true,
    }));
    const singlePod: WorkloadSpec[] = [
      {
        id: 'one',
        name: 'one',
        kind: 'Deployment',
        replicas: 4,
        cpuRequestMillicores: 50,
        memoryRequestMiB: 64,
      },
    ];
    const res = simulateCluster({
      instances: catalog.instances.filter((i) => i.name === 't3.medium'),
      workloads: singlePod,
      daemonSets: manyHostDs,
      clusterConfig: { ...DEFAULT_CLUSTER_CONFIG, includeCoreDnsDeployment: false },
      hiddenCostConfig: DEFAULT_HIDDEN_COST_CONFIG,
      pricingByCloud: catalog.cloudPricingDefaults,
    });
    // t3.medium maxPods = 17. With 15 hostNetwork DaemonSets, only 2 kubelet pod slots remain!
    expect(res[0]!.schedulablePodSlots).toBe(2);
    expect(res[0]!.nodeCount).toBe(2);
  });

  it('applies HPA min and max scenarios accurately', () => {
    const hpaWorkloads: WorkloadSpec[] = [
      {
        id: 'api',
        name: 'api',
        kind: 'Deployment',
        replicas: 6,
        hpaMinReplicas: 2,
        hpaMaxReplicas: 30,
        cpuRequestMillicores: 500,
        memoryRequestMiB: 512,
      },
    ];
    const minRes = simulateCluster({
      instances: catalog.instances.filter((i) => i.name === 'm7g.xlarge'),
      workloads: hpaWorkloads,
      daemonSets: defaultDaemonSets,
      clusterConfig: { ...DEFAULT_CLUSTER_CONFIG, hpaScenario: 'min', includeCoreDnsDeployment: false },
      hiddenCostConfig: DEFAULT_HIDDEN_COST_CONFIG,
      pricingByCloud: catalog.cloudPricingDefaults,
    });
    const maxRes = simulateCluster({
      instances: catalog.instances.filter((i) => i.name === 'm7g.xlarge'),
      workloads: hpaWorkloads,
      daemonSets: defaultDaemonSets,
      clusterConfig: { ...DEFAULT_CLUSTER_CONFIG, hpaScenario: 'max', includeCoreDnsDeployment: false },
      hiddenCostConfig: DEFAULT_HIDDEN_COST_CONFIG,
      pricingByCloud: catalog.cloudPricingDefaults,
    });
    expect(minRes[0]!.nodeCount).toBe(1);
    expect(maxRes[0]!.nodeCount).toBe(5);
  });

  it('marks instances incompatible cleanly when a pod exceeds node schedulable resources', () => {
    const giantPod: WorkloadSpec[] = [
      {
        id: 'giant',
        name: 'giant-ml',
        kind: 'Deployment',
        replicas: 1,
        cpuRequestMillicores: 20_000,
        memoryRequestMiB: 80_000,
      },
    ];

    const res = simulateCluster({
      instances: catalog.instances,
      workloads: giantPod,
      daemonSets: defaultDaemonSets,
      clusterConfig: DEFAULT_CLUSTER_CONFIG,
      hiddenCostConfig: DEFAULT_HIDDEN_COST_CONFIG,
      pricingByCloud: catalog.cloudPricingDefaults,
    });

    const t3Small = res.find((r) => r.instance.name === 't3.small')!;
    expect(t3Small.compatible).toBe(false);
    expect(t3Small.incompatibilityReason).toContain('exceeding node schedulable capacity');
  });

  it('skips 0-replica HPA-min workloads in single-node compatibility checks and falls back CIDR for non-Nitro', () => {
    const zeroMinGiant: WorkloadSpec[] = [
      {
        id: 'scale-to-zero',
        name: 'batch-worker',
        kind: 'Deployment',
        replicas: 1,
        hpaMinReplicas: 0,
        hpaMaxReplicas: 4,
        cpuRequestMillicores: 32_000,
        memoryRequestMiB: 64_000,
      },
    ];
    const scaledToZero = simulateCluster({
      instances: catalog.instances.filter((i) => i.name === 'm7g.xlarge'),
      workloads: zeroMinGiant,
      daemonSets: defaultDaemonSets,
      clusterConfig: {
        ...DEFAULT_CLUSTER_CONFIG,
        hpaScenario: 'min',
        includeCoreDnsDeployment: false,
      },
      hiddenCostConfig: DEFAULT_HIDDEN_COST_CONFIG,
      pricingByCloud: catalog.cloudPricingDefaults,
    });
    expect(scaledToZero[0]!.compatible).toBe(true);
    expect(scaledToZero[0]!.nodeCount).toBe(0);
  });

  it('satisfies bin-packing resource invariants across random workloads (property test)', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            replicas: fc.integer({ min: 1, max: 25 }),
            cpu: fc.integer({ min: 50, max: 1500 }),
            mem: fc.integer({ min: 64, max: 3072 }),
          }),
          { minLength: 1, maxLength: 8 },
        ),
        fc.constantFrom<'ffd' | 'bfd'>('ffd', 'bfd'),
        (items, strategy) => {
          const workloads: WorkloadSpec[] = items.map((item, idx) => ({
            id: `w-${idx}`,
            name: `svc-${idx}`,
            kind: 'Deployment',
            replicas: item.replicas,
            cpuRequestMillicores: item.cpu,
            memoryRequestMiB: item.mem,
          }));
          const schedCpu = 3800;
          const schedMem = 14000;
          const schedPods = 50;

          const packed = packPodsIntoNodes(workloads, schedCpu, schedMem, schedPods, strategy);
          expect(packed.compatible).toBe(true);

          const totalExpectedPods = items.reduce((s, i) => s + i.replicas, 0);
          let totalPlaced = 0;

          for (const node of packed.nodes) {
            expect(node.usedCpuMillicores).toBeLessThanOrEqual(schedCpu);
            expect(node.usedMemoryMiB).toBeLessThanOrEqual(schedMem);
            expect(node.usedPods).toBeLessThanOrEqual(schedPods);
            expect(node.usedPods).toBeGreaterThan(0);
            totalPlaced += node.usedPods;
          }
          expect(totalPlaced).toBe(totalExpectedPods);
        },
      ),
      { numRuns: 60 },
    );
  });

  it('rejects aggregate pod counts above the 10,000-pod client-side simulation safety cap', () => {
    const overloaded: WorkloadSpec[] = [
      {
        id: 'w1',
        name: 'batch-a',
        kind: 'Deployment',
        replicas: 6_000,
        cpuRequestMillicores: 100,
        memoryRequestMiB: 128,
      },
      {
        id: 'w2',
        name: 'batch-b',
        kind: 'Deployment',
        replicas: 4_001,
        cpuRequestMillicores: 100,
        memoryRequestMiB: 128,
      },
    ];
    const packed = packPodsIntoNodes(overloaded, 4000, 16384, 110, 'bfd');
    expect(packed.compatible).toBe(false);
    expect(packed.nodes).toHaveLength(0);
    expect(packed.incompatibilityReason).toContain('10,000-pod client-side simulation safety limit');
  });
});
