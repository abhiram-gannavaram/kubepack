import type { AllocatableBreakdown, GenericClusterOverrides, VmInstance } from '../types.js';

export function calculateGenericAllocatable(
  instance: VmInstance,
  overrides: GenericClusterOverrides,
): AllocatableBreakdown {
  const capacityCpuMillicores = Math.round(instance.vcpus * 1000);
  const capacityMemoryMiB = Math.round(instance.memoryMiB);

  const allocatableCpuMillicores = Math.max(
    0,
    capacityCpuMillicores -
      overrides.kubeReservedCpuMillicores -
      overrides.systemReservedCpuMillicores,
  );
  const allocatableMemoryMiB = Math.max(
    0,
    capacityMemoryMiB -
      overrides.kubeReservedMemoryMiB -
      overrides.systemReservedMemoryMiB -
      overrides.evictionMemoryMiB,
  );

  return {
    capacityCpuMillicores,
    capacityMemoryMiB,
    kubeReservedCpuMillicores: overrides.kubeReservedCpuMillicores,
    kubeReservedMemoryMiB: overrides.kubeReservedMemoryMiB,
    systemReservedCpuMillicores: overrides.systemReservedCpuMillicores,
    systemReservedMemoryMiB: overrides.systemReservedMemoryMiB,
    evictionMemoryMiB: overrides.evictionMemoryMiB,
    allocatableCpuMillicores,
    allocatableMemoryMiB,
    maxPods: Math.max(1, overrides.maxPods),
    maxVpcIpPods: Math.max(1, overrides.maxPods),
    notes: [
      `Generic K8s overrides: ${overrides.kubeReservedCpuMillicores + overrides.systemReservedCpuMillicores}m CPU, ${overrides.kubeReservedMemoryMiB + overrides.systemReservedMemoryMiB} MiB RAM + ${overrides.evictionMemoryMiB} MiB eviction.`,
    ],
  };
}
