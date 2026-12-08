import type { AksCniMode, AllocatableBreakdown, VmInstance } from '../types.js';

/**
 * Official Azure AKS CPU kube-reserved formula (Microsoft Learn):
 * 1 -> 60m, 2 -> 100m, 4 -> 140m, 8 -> 180m, 16 -> 260m, 32 -> 420m, 64 -> 740m.
 * Piecewise linear:
 * - <=1 core: 60 * vcpus
 * - 1..2 cores: 60 + 40 * (vcpus - 1)
 * - 2..4 cores: 100 + 20 * (vcpus - 2)
 * - >4 cores: 140 + 10 * (vcpus - 4)
 */
export function calculateAksCpuReservedMillicores(vcpus: number): number {
  if (vcpus <= 0) return 0;
  if (vcpus <= 1) return Math.round(60 * vcpus);
  if (vcpus <= 2) return Math.round(60 + 40 * (vcpus - 1));
  if (vcpus <= 4) return Math.round(100 + 20 * (vcpus - 2));
  return Math.round(140 + 10 * (vcpus - 4));
}

export function getAksDefaultMaxPods(cniMode: AksCniMode): number {
  switch (cniMode) {
    case 'azure-cni-overlay':
      return 250;
    case 'azure-cni-node-subnet':
      return 30;
    case 'kubenet':
      return 110;
  }
}

/**
 * Official Azure AKS v1.29+ Memory reservation:
 * min((20 MB * maxPods + 50 MB), 25% of total system memory), plus 100 MiB eviction-hard.
 */
export function calculateAksMemoryReservedMiB(memoryMiB: number, maxPods: number): number {
  const totalMemoryMB = (memoryMiB * 1048576) / 1_000_000;
  const formulaMB = Math.min(20 * maxPods + 50, 0.25 * totalMemoryMB);
  return Math.round((formulaMB * 1_000_000) / 1048576);
}

export function calculateAksAllocatable(
  instance: VmInstance,
  cniMode: AksCniMode,
): AllocatableBreakdown {
  const capacityCpuMillicores = Math.round(instance.vcpus * 1000);
  const capacityMemoryMiB = Math.round(instance.memoryMiB);
  const maxPods = getAksDefaultMaxPods(cniMode);

  const kubeReservedCpuMillicores = calculateAksCpuReservedMillicores(instance.vcpus);
  const kubeReservedMemoryMiB = calculateAksMemoryReservedMiB(capacityMemoryMiB, maxPods);
  const evictionMemoryMiB = 100;

  const allocatableCpuMillicores = Math.max(0, capacityCpuMillicores - kubeReservedCpuMillicores);
  const allocatableMemoryMiB = Math.max(
    0,
    capacityMemoryMiB - kubeReservedMemoryMiB - evictionMemoryMiB,
  );

  return {
    capacityCpuMillicores,
    capacityMemoryMiB,
    kubeReservedCpuMillicores,
    kubeReservedMemoryMiB,
    systemReservedCpuMillicores: 0,
    systemReservedMemoryMiB: 0,
    evictionMemoryMiB,
    allocatableCpuMillicores,
    allocatableMemoryMiB,
    maxPods,
    maxVpcIpPods: maxPods,
    notes: [
      `AKS v1.29+ (${cniMode}, ${maxPods} maxPods): kube-reserved ${kubeReservedCpuMillicores}m CPU, ${kubeReservedMemoryMiB} MiB RAM + 100 MiB eviction.`,
    ],
  };
}
