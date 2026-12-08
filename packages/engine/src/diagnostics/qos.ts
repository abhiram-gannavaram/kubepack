import type { QosClass, WorkloadSpec } from '../types.js';

export function classifyWorkloadQos(workload: WorkloadSpec): QosClass {
  const hasCpuReq = workload.cpuRequestMillicores > 0;
  const hasMemReq = workload.memoryRequestMiB > 0;
  const hasCpuLim = (workload.cpuLimitMillicores ?? 0) > 0;
  const hasMemLim = (workload.memoryLimitMiB ?? 0) > 0;

  if (!hasCpuReq && !hasMemReq && !hasCpuLim && !hasMemLim) {
    return 'BestEffort';
  }

  if (
    !workload.constraints?.nonGuaranteedContainer &&
    hasCpuReq &&
    hasMemReq &&
    hasCpuLim &&
    hasMemLim &&
    workload.cpuRequestMillicores === workload.cpuLimitMillicores &&
    workload.memoryRequestMiB === workload.memoryLimitMiB
  ) {
    return 'Guaranteed';
  }

  return 'Burstable';
}
