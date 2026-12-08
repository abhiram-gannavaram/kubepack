import { calculateAllocatable } from '../allocatable/index.js';
import { estimateSubnetCidr } from '../cni/aws-vpc-cni.js';
import { calculateMonthlyCosts } from '../costs/calculator.js';
import { buildInstanceWarnings, buildWorkloadWarnings } from '../diagnostics/warnings.js';
import type {
  BottleneckType,
  CloudPricingDefaults,
  ClusterConfig,
  DaemonSetSpec,
  HiddenCostConfig,
  InstanceSimulationResult,
  RegionPricingOption,
  ScheduledPodSlice,
  SimulatedNode,
  VmInstance,
  WorkloadSpec,
} from '../types.js';

interface PodUnit {
  workloadId: string;
  workloadName: string;
  podIndex: number;
  cpuMillicores: number;
  memoryMiB: number;
  dominantScore: number;
}

const DEFAULT_GENERIC_PRICING: CloudPricingDefaults = {
  region: 'on-prem',
  controlPlaneHourlyUsd: 0,
  diskMonthlyPerGbUsd: 0,
  natGatewayHourlyUsd: 0,
  natGatewayPerGbUsd: 0,
  crossAzPerGbUsd: 0,
  loadBalancerHourlyUsd: 0,
};

export function resolveEffectiveWorkloads(
  workloads: WorkloadSpec[],
  clusterConfig: Pick<ClusterConfig, 'hpaScenario' | 'includeCoreDnsDeployment'>,
): WorkloadSpec[] {
  const resolved = workloads.map((w) => {
    let replicas = w.replicas;
    if (clusterConfig.hpaScenario === 'min' && w.hpaMinReplicas !== undefined) {
      replicas = w.hpaMinReplicas;
    } else if (clusterConfig.hpaScenario === 'max' && w.hpaMaxReplicas !== undefined) {
      replicas = w.hpaMaxReplicas;
    }
    return replicas === w.replicas ? w : { ...w, replicas };
  });

  if (clusterConfig.includeCoreDnsDeployment) {
    resolved.push({
      id: 'sys-coredns',
      name: 'coredns (Deployment)',
      kind: 'Deployment',
      replicas: 2,
      cpuRequestMillicores: 100,
      memoryRequestMiB: 70,
      memoryLimitMiB: 170,
      hasMissingRequests: false,
      hasMissingMemoryLimits: false,
      qosClass: 'Burstable',
    });
  }

  return resolved;
}

export const MAX_TOTAL_SIMULATED_PODS = 10_000;

export function packPodsIntoNodes(
  workloads: WorkloadSpec[],
  schedulableCpu: number,
  schedulableMem: number,
  schedulablePods: number,
  strategy: ClusterConfig['strategy'],
  schedulableVpcIps?: number,
): { compatible: boolean; incompatibilityReason?: string; nodes: SimulatedNode[] } {
  const effectivePodCeiling =
    schedulableVpcIps !== undefined
      ? Math.min(schedulablePods, schedulableVpcIps)
      : schedulablePods;

  if (effectivePodCeiling < 1 || schedulableCpu <= 0 || schedulableMem <= 0) {
    return {
      compatible: false,
      incompatibilityReason:
        'Node has <= 0 schedulable CPU, RAM, or pod/VPC-IP slots after system & DaemonSet reservations.',
      nodes: [],
    };
  }

  let totalPods = 0;
  for (const w of workloads) {
    totalPods += Math.max(0, Math.min(10_000, Math.floor(w.replicas)));
  }
  if (totalPods > MAX_TOTAL_SIMULATED_PODS) {
    return {
      compatible: false,
      incompatibilityReason: `Total pod count (${totalPods}) exceeds the ${MAX_TOTAL_SIMULATED_PODS.toLocaleString('en-US')}-pod client-side simulation safety limit.`,
      nodes: [],
    };
  }

  const units: PodUnit[] = [];
  for (const w of workloads) {
    const replicas = Math.max(0, Math.min(10000, Math.floor(w.replicas)));
    if (replicas === 0) continue;
    const reqCpu = Math.max(1, w.cpuRequestMillicores);
    const reqMem = Math.max(1, w.memoryRequestMiB);

    if (reqCpu > schedulableCpu || reqMem > schedulableMem) {
      return {
        compatible: false,
        incompatibilityReason: `Workload "${w.name}" requires ${reqCpu}m CPU / ${reqMem} MiB RAM, exceeding node schedulable capacity (${schedulableCpu}m CPU / ${schedulableMem} MiB RAM).`,
        nodes: [],
      };
    }

    const dominantScore = Math.max(reqCpu / schedulableCpu, reqMem / schedulableMem);
    for (let i = 1; i <= replicas; i += 1) {
      units.push({
        workloadId: w.id,
        workloadName: w.name,
        podIndex: i,
        cpuMillicores: w.cpuRequestMillicores,
        memoryMiB: w.memoryRequestMiB,
        dominantScore,
      });
    }
  }

  units.sort((a, b) => b.dominantScore - a.dominantScore);

  const nodes: SimulatedNode[] = [];

  for (const pod of units) {
    const reqCpu = Math.max(0, pod.cpuMillicores);
    const reqMem = Math.max(0, pod.memoryMiB);

    let chosenNodeIdx = -1;
    let bestRemainderScore = Number.POSITIVE_INFINITY;

    for (let nIdx = 0; nIdx < nodes.length; nIdx += 1) {
      const node = nodes[nIdx];
      if (!node) continue;
      const fitsCpu = node.usedCpuMillicores + reqCpu <= schedulableCpu;
      const fitsMem = node.usedMemoryMiB + reqMem <= schedulableMem;
      const fitsPod = node.usedPods + 1 <= effectivePodCeiling;

      if (!fitsCpu || !fitsMem || !fitsPod) {
        continue;
      }

      if (strategy === 'ffd') {
        chosenNodeIdx = nIdx;
        break;
      }

      const remCpuFrac = (schedulableCpu - (node.usedCpuMillicores + reqCpu)) / schedulableCpu;
      const remMemFrac = (schedulableMem - (node.usedMemoryMiB + reqMem)) / schedulableMem;
      const remScore = remCpuFrac + remMemFrac;
      if (remScore < bestRemainderScore) {
        bestRemainderScore = remScore;
        chosenNodeIdx = nIdx;
      }
    }

    const slice: ScheduledPodSlice = {
      workloadId: pod.workloadId,
      workloadName: pod.workloadName,
      podIndex: pod.podIndex,
      cpuMillicores: pod.cpuMillicores,
      memoryMiB: pod.memoryMiB,
    };

    if (chosenNodeIdx === -1) {
      nodes.push({
        nodeIndex: nodes.length + 1,
        usedCpuMillicores: reqCpu,
        usedMemoryMiB: reqMem,
        usedPods: 1,
        usedVpcIps: 1,
        pods: [slice],
      });
    } else {
      const target = nodes[chosenNodeIdx];
      if (target) {
        target.usedCpuMillicores += reqCpu;
        target.usedMemoryMiB += reqMem;
        target.usedPods += 1;
        target.usedVpcIps += 1;
        target.pods.push(slice);
      }
    }
  }

  return { compatible: true, nodes };
}

export function determineBottleneck(
  cpuUtilPct: number,
  memUtilPct: number,
  podUtilPct: number,
): BottleneckType {
  const maxUtil = Math.max(cpuUtilPct, memUtilPct, podUtilPct);
  if (maxUtil === 0) return 'Balanced';
  if (podUtilPct >= cpuUtilPct && podUtilPct >= memUtilPct && podUtilPct >= 75) {
    return 'ENI/Pod-Cap-Bound';
  }
  if (Math.abs(cpuUtilPct - memUtilPct) <= 5 && podUtilPct < 85) {
    return 'Balanced';
  }
  return memUtilPct > cpuUtilPct ? 'Memory-Bound' : 'CPU-Bound';
}

export function simulateInstance(params: {
  instance: VmInstance;
  workloads: WorkloadSpec[];
  daemonSets: DaemonSetSpec[];
  clusterConfig: ClusterConfig;
  hiddenCostConfig: HiddenCostConfig;
  pricingDefaults: CloudPricingDefaults;
  regionOption?: RegionPricingOption;
  workloadWarnings: ReturnType<typeof buildWorkloadWarnings>;
}): InstanceSimulationResult {
  const {
    instance,
    workloads,
    daemonSets,
    clusterConfig,
    hiddenCostConfig,
    pricingDefaults,
    regionOption,
    workloadWarnings,
  } = params;

  const allocatable = calculateAllocatable(instance, clusterConfig);
  const enabledDaemonSets = daemonSets.filter((ds) => ds.enabled);
  const daemonSetCpuMillicores = enabledDaemonSets.reduce((acc, ds) => acc + ds.cpuMillicores, 0);
  const daemonSetMemoryMiB = enabledDaemonSets.reduce((acc, ds) => acc + ds.memoryMiB, 0);

  // Every DaemonSet pod (hostNetwork or not) consumes 1 kubelet pod slot out of maxPods.
  // Only non-hostNetwork DaemonSet pods consume secondary VPC IP slots out of maxVpcIpPods.
  const daemonSetTotalPods = enabledDaemonSets.length;
  const daemonSetVpcIpPods = enabledDaemonSets.filter((ds) => !ds.hostNetwork).length;

  const schedulableCpuMillicores = Math.max(
    0,
    allocatable.allocatableCpuMillicores - daemonSetCpuMillicores,
  );
  const schedulableMemoryMiB = Math.max(
    0,
    allocatable.allocatableMemoryMiB - daemonSetMemoryMiB,
  );
  const schedulablePodSlots = Math.max(0, allocatable.maxPods - daemonSetTotalPods);
  const schedulableVpcIpSlots = Math.max(0, allocatable.maxVpcIpPods - daemonSetVpcIpPods);
  const effectivePodSlots = Math.min(schedulablePodSlots, schedulableVpcIpSlots);

  const packResult = packPodsIntoNodes(
    workloads,
    schedulableCpuMillicores,
    schedulableMemoryMiB,
    schedulablePodSlots,
    clusterConfig.strategy,
    schedulableVpcIpSlots,
  );

  if (!packResult.compatible) {
    const { costs, provenance } = calculateMonthlyCosts(
      instance,
      0,
      clusterConfig,
      hiddenCostConfig,
      pricingDefaults,
      regionOption,
    );
    return {
      instance,
      compatible: false,
      incompatibilityReason: packResult.incompatibilityReason,
      allocatable,
      daemonSetCpuMillicores,
      daemonSetMemoryMiB,
      daemonSetTotalPods,
      daemonSetVpcIpPods,
      schedulableCpuMillicores,
      schedulableMemoryMiB,
      schedulablePodSlots,
      schedulableVpcIpSlots,
      nodeCount: 0,
      nodes: [],
      cpuUtilizationPct: 0,
      memoryUtilizationPct: 0,
      podUtilizationPct: 0,
      bottleneck: 'Balanced',
      cidr: estimateSubnetCidr(
        0,
        0,
        clusterConfig.cloud === 'aws' && !instance.nitro
          ? 'standard-eni'
          : clusterConfig.eksCniMode,
        clusterConfig.cloud,
        clusterConfig.eksWarmPrefixTarget,
        { aksCniMode: clusterConfig.aksCniMode },
      ),
      priceProvenance: provenance,
      costs,
      warnings: workloadWarnings,
    };
  }

  const nodeCount = packResult.nodes.length;
  const totalScheduledCpu = packResult.nodes.reduce((s, n) => s + n.usedCpuMillicores, 0);
  const totalScheduledMem = packResult.nodes.reduce((s, n) => s + n.usedMemoryMiB, 0);
  const totalScheduledPods = packResult.nodes.reduce((s, n) => s + n.usedPods, 0);

  const totalAvailCpu = nodeCount * schedulableCpuMillicores;
  const totalAvailMem = nodeCount * schedulableMemoryMiB;
  const totalAvailPods = nodeCount * effectivePodSlots;

  const cpuUtilizationPct =
    totalAvailCpu > 0 ? Math.round((totalScheduledCpu / totalAvailCpu) * 100) : 0;
  const memoryUtilizationPct =
    totalAvailMem > 0 ? Math.round((totalScheduledMem / totalAvailMem) * 100) : 0;
  const podUtilizationPct =
    totalAvailPods > 0 ? Math.round((totalScheduledPods / totalAvailPods) * 100) : 0;

  const bottleneck = determineBottleneck(
    cpuUtilizationPct,
    memoryUtilizationPct,
    podUtilizationPct,
  );
  const effectiveEksCniMode =
    clusterConfig.cloud === 'aws' && !instance.nitro ? 'standard-eni' : clusterConfig.eksCniMode;
  const cidr = estimateSubnetCidr(
    nodeCount,
    totalScheduledPods + nodeCount * daemonSetVpcIpPods,
    effectiveEksCniMode,
    clusterConfig.cloud,
    clusterConfig.eksWarmPrefixTarget,
    {
      aksCniMode: clusterConfig.aksCniMode,
      perNodeVpcIpCounts: packResult.nodes.map((n) => n.usedVpcIps + daemonSetVpcIpPods),
    },
  );
  const { costs, provenance } = calculateMonthlyCosts(
    instance,
    nodeCount,
    clusterConfig,
    hiddenCostConfig,
    pricingDefaults,
    regionOption,
  );

  const instanceWarnings = buildInstanceWarnings({
    instance,
    clusterConfig,
    allocatable,
    cpuUtilizationPct,
    memoryUtilizationPct,
    bottleneck,
    cidr,
  });

  return {
    instance,
    compatible: true,
    allocatable,
    daemonSetCpuMillicores,
    daemonSetMemoryMiB,
    daemonSetTotalPods,
    daemonSetVpcIpPods,
    schedulableCpuMillicores,
    schedulableMemoryMiB,
    schedulablePodSlots,
    schedulableVpcIpSlots,
    nodeCount,
    nodes: packResult.nodes,
    cpuUtilizationPct,
    memoryUtilizationPct,
    podUtilizationPct,
    bottleneck,
    cidr,
    priceProvenance: provenance,
    costs,
    warnings: [...instanceWarnings, ...workloadWarnings],
  };
}

export function simulateCluster(params: {
  instances: VmInstance[];
  workloads: WorkloadSpec[];
  daemonSets: DaemonSetSpec[];
  clusterConfig: ClusterConfig;
  hiddenCostConfig: HiddenCostConfig;
  pricingByCloud: Record<ClusterConfig['cloud'], CloudPricingDefaults>;
  regionsByCloud?: Record<ClusterConfig['cloud'], RegionPricingOption[]>;
}): InstanceSimulationResult[] {
  const {
    instances,
    workloads,
    daemonSets,
    clusterConfig,
    hiddenCostConfig,
    pricingByCloud,
    regionsByCloud,
  } = params;

  const targetCloud = clusterConfig.cloud === 'generic' ? 'aws' : clusterConfig.cloud;
  const filtered = instances.filter((vm) => {
    if (vm.cloud !== targetCloud) return false;
    if (clusterConfig.archFilter !== 'all' && vm.arch !== clusterConfig.archFilter) return false;
    return true;
  });

  const pricingDefaults = pricingByCloud[clusterConfig.cloud] ?? DEFAULT_GENERIC_PRICING;
  const regionList = regionsByCloud?.[clusterConfig.cloud];
  const regionOption = regionList?.find((r) => r.id === clusterConfig.region) ?? regionList?.[0];

  const effectiveWorkloads = resolveEffectiveWorkloads(workloads, clusterConfig);
  const workloadWarnings = buildWorkloadWarnings(effectiveWorkloads);

  const results = filtered.map((instance) =>
    simulateInstance({
      instance,
      workloads: effectiveWorkloads,
      daemonSets,
      clusterConfig,
      hiddenCostConfig,
      pricingDefaults,
      regionOption,
      workloadWarnings,
    }),
  );

  const compatibleResults = results.filter((r) => r.compatible);
  compatibleResults.sort((a, b) => {
    const aUnpriced = a.priceProvenance.status === 'unavailable' ? 1 : 0;
    const bUnpriced = b.priceProvenance.status === 'unavailable' ? 1 : 0;
    if (aUnpriced !== bUnpriced) {
      return aUnpriced - bUnpriced;
    }
    if (aUnpriced === 0 && a.costs.totalMonthlyUsd !== b.costs.totalMonthlyUsd) {
      return a.costs.totalMonthlyUsd - b.costs.totalMonthlyUsd;
    }
    const aEff = (a.cpuUtilizationPct + a.memoryUtilizationPct) / 2;
    const bEff = (b.cpuUtilizationPct + b.memoryUtilizationPct) / 2;
    if (aEff !== bEff) {
      return bEff - aEff;
    }
    return a.nodeCount - b.nodeCount;
  });

  const bestPriced = compatibleResults.find((r) => r.priceProvenance.status !== 'unavailable');
  const bestCost = bestPriced?.costs.totalMonthlyUsd ?? 0;
  for (const res of compatibleResults) {
    if (res.priceProvenance.status === 'unavailable') {
      res.deltaVsBestPct = undefined;
    } else {
      res.deltaVsBestPct =
        bestCost > 0 ? Math.round(((res.costs.totalMonthlyUsd - bestCost) / bestCost) * 100) : 0;
    }
  }

  const incompatibleResults = results.filter((r) => !r.compatible);
  return [...compatibleResults, ...incompatibleResults];
}
