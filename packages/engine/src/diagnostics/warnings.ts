import type {
  AllocatableBreakdown,
  BottleneckType,
  CidrEstimate,
  ClusterConfig,
  DiagnosticWarning,
  VmInstance,
  WorkloadSpec,
} from '../types.js';
import { classifyWorkloadQos } from './qos.js';

export function buildWorkloadWarnings(workloads: WorkloadSpec[]): DiagnosticWarning[] {
  const warnings: DiagnosticWarning[] = [];

  for (const w of workloads) {
    const qos = classifyWorkloadQos(w);

    if (w.hasMissingRequests || (w.cpuRequestMillicores === 0 && w.memoryRequestMiB === 0)) {
      warnings.push({
        id: `missing-req-${w.id}`,
        severity: 'critical',
        code: 'MISSING_REQUESTS',
        title: `${w.name}: Missing CPU/Memory requests (${qos})`,
        detail:
          'Pods without resource requests are invisible to the Kubernetes scheduler and get evicted first under node memory pressure.',
      });
    } else if (w.hasMissingMemoryLimits || !w.memoryLimitMiB) {
      warnings.push({
        id: `missing-mem-lim-${w.id}`,
        severity: 'warning',
        code: 'MISSING_MEM_LIMIT',
        title: `${w.name}: Missing memory limit (${qos})`,
        detail:
          'Unbounded memory allows a single leaking container to trigger node-wide OOMKills affecting neighboring pods.',
      });
    }

    if (
      w.memoryLimitMiB &&
      w.memoryRequestMiB > 0 &&
      w.memoryLimitMiB / w.memoryRequestMiB > 2.5
    ) {
      const ratio = (w.memoryLimitMiB / w.memoryRequestMiB).toFixed(1);
      warnings.push({
        id: `mem-overcommit-${w.id}`,
        severity: 'warning',
        code: 'HIGH_MEM_OVERCOMMIT',
        title: `${w.name}: High memory limit/request ratio (${ratio}x)`,
        detail:
          'Memory cannot be throttled like CPU; >2.5x overcommit increases unexpected node OOM eviction risk during traffic spikes.',
      });
    }

    if (w.cpuLimitMillicores && w.cpuLimitMillicores > 0 && qos !== 'Guaranteed') {
      warnings.push({
        id: `cpu-throttle-${w.id}`,
        severity: 'info',
        code: 'CPU_LIMIT_THROTTLE',
        title: `${w.name}: CPU limit set (${w.cpuLimitMillicores}m)`,
        detail:
          'Strict CPU limits can cause Linux CFS quota throttling on latency-sensitive services even when node CPU is idle.',
      });
    }

    const c = w.constraints;
    if (c) {
      const unsupported: string[] = [];
      if (c.nodeSelectorKeys.length > 0) {
        unsupported.push(`nodeSelector (${c.nodeSelectorKeys.join(', ')})`);
      }
      if (c.hasNodeAffinity) unsupported.push('nodeAffinity');
      if (c.hasPodAffinity) unsupported.push('podAffinity');
      if (c.hasPodAntiAffinity) unsupported.push('podAntiAffinity');
      if (c.tolerationKeys.length > 0) unsupported.push(`tolerations (${c.tolerationKeys.length})`);
      if (c.hasTopologySpread) unsupported.push('topologySpreadConstraints');
      if (c.hasPersistentVolume) unsupported.push('PersistentVolume AZ topology');
      if (c.gpuCount > 0) unsupported.push(`extended GPU resources (${c.gpuCount})`);
      if (c.ephemeralStorageMiB > 0) {
        unsupported.push(`ephemeral-storage (${c.ephemeralStorageMiB} MiB)`);
      }

      if (unsupported.length > 0) {
        warnings.push({
          id: `sched-unsupported-${w.id}`,
          severity: c.gpuCount > 0 || c.hasPodAntiAffinity || c.hasTopologySpread ? 'warning' : 'info',
          code: 'UNSUPPORTED_SCHEDULING_CONSTRAINT',
          title: `${w.name}: Scheduling constraints not modeled (${unsupported.join(', ')})`,
          detail:
            'KubePack FFD/BFD models CPU, RAM, and pod/ENI slots only. Constraints above may force extra nodes or spread across AZs in kube-scheduler/Karpenter.',
        });
      }

      if (c.isTransientJob) {
        warnings.push({
          id: `transient-job-${w.id}`,
          severity: 'info',
          code: 'TRANSIENT_JOB_ASSUMPTION',
          title: `${w.name} (${w.kind}): Transient workload modeled as steady-state`,
          detail:
            'Jobs and CronJobs run temporarily rather than 730 hrs/month; KubePack reserves steady capacity for peak concurrency/parallelism.',
        });
      }

      if (c.hasNativeSidecars) {
        warnings.push({
          id: `native-sidecar-${w.id}`,
          severity: 'info',
          code: 'KEP753_NATIVE_SIDECAR',
          title: `${w.name}: Native sidecar (KEP-753) calculation applied`,
          detail:
            'initContainers with restartPolicy: Always were summed alongside regular containers for steady-state and sequential init peak.',
        });
      }
    }
  }

  return warnings;
}

export function buildInstanceWarnings(params: {
  instance: VmInstance;
  clusterConfig: ClusterConfig;
  allocatable: AllocatableBreakdown;
  cpuUtilizationPct: number;
  memoryUtilizationPct: number;
  bottleneck: BottleneckType;
  cidr: CidrEstimate;
}): DiagnosticWarning[] {
  const {
    instance,
    clusterConfig,
    allocatable,
    cpuUtilizationPct,
    memoryUtilizationPct,
    bottleneck,
    cidr,
  } = params;
  const warnings: DiagnosticWarning[] = [];

  if (
    bottleneck === 'ENI/Pod-Cap-Bound' &&
    (cpuUtilizationPct < 65 || memoryUtilizationPct < 65)
  ) {
    warnings.push({
      id: `eni-waste-${instance.id}`,
      severity: 'critical',
      code: 'ENI_IP_EXHAUSTION',
      title: `ENI/Pod ceiling hit (${allocatable.maxPods} max pods / ${allocatable.maxVpcIpPods} VPC IPs)`,
      detail: `${instance.name} hits its pod-per-node or VPC IP ceiling while only using ${cpuUtilizationPct}% CPU and ${memoryUtilizationPct}% RAM. Enable Prefix Delegation or pick a denser instance.`,
    });
  }

  if (
    clusterConfig.cloud === 'aws' &&
    clusterConfig.eksCniMode === 'prefix-delegation' &&
    (allocatable.prefixDelegationMemTaxMiB ?? 0) > 400
  ) {
    warnings.push({
      id: `pd-mem-tax-${instance.id}`,
      severity: 'info',
      code: 'PREFIX_DELEGATION_RAM_TAX',
      title: `Prefix Delegation adds +${allocatable.prefixDelegationMemTaxMiB} MiB kube-reserved RAM`,
      detail: `Raising maxPods (${allocatable.standardEniMaxPods} -> ${allocatable.maxPods}) increases EKS kube-reserved memory via 255 + 11×maxPods.`,
    });
  }

  if (cidr.prefixFragmentationRisk) {
    warnings.push({
      id: `pd-frag-${instance.id}`,
      severity: 'warning',
      code: 'PREFIX_FRAGMENTATION_RISK',
      title: 'Prefix Delegation requires contiguous /28 blocks',
      detail:
        'Available subnet IP count alone does not guarantee Prefix Delegation succeeds — fragmented subnets without free contiguous /28 (16-IP) blocks will fail prefix attachment.',
    });
  }

  if (cidr.exhaustsSlash24) {
    warnings.push({
      id: `cidr-24-${instance.id}`,
      severity: 'warning',
      code: 'SUBNET_CIDR_EXHAUSTION',
      title: `Standard /24 subnet exhausted (${cidr.requiredPrivateIps} IPs needed)`,
      detail: `Use at least a ${cidr.recommendedCidr} subnet (${cidr.recommendedCidrUsableIps} usable IPs) or secondary CGNAT CIDR (100.64.0.0/10).`,
    });
  }

  return warnings;
}
