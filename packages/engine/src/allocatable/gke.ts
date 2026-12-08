import type { AllocatableBreakdown, GkeOsMode, VmInstance } from '../types.js';
import { calculateEksCpuReservedMillicores } from './eks.js';

/**
 * Official GKE CPU reservation:
 * - Shared-core E2 (e2-micro, e2-small, e2-medium): flat 1060m
 * - Standard non-fractional VMs: tiered formula capped at 1000m (1 vCPU)
 */
export function calculateGkeCpuReservedMillicores(instance: Pick<VmInstance, 'vcpus' | 'sharedCore'>): number {
  if (instance.sharedCore) {
    return 1060;
  }
  return Math.min(1000, calculateEksCpuReservedMillicores(instance.vcpus));
}

/**
 * Official GKE legacy tiered memory reservation (EarlierMemoryReservation):
 * - < 1 GiB: 255 MiB
 * - First 4 GiB: 25%
 * - 4–8 GiB: 20%
 * - 8–16 GiB: 10%
 * - 16–128 GiB: 6%
 * - > 128 GiB: 2%
 */
export function calculateGkeEarlierMemoryReservedMiB(memoryMiB: number): number {
  const gib = memoryMiB / 1024;
  if (gib < 1) {
    return 255;
  }

  let reservedGiB = 0;
  reservedGiB += Math.min(gib, 4) * 0.25;
  if (gib > 4) {
    reservedGiB += Math.min(gib - 4, 4) * 0.2;
  }
  if (gib > 8) {
    reservedGiB += Math.min(gib - 8, 8) * 0.1;
  }
  if (gib > 16) {
    reservedGiB += Math.min(gib - 16, 112) * 0.06;
  }
  if (gib > 128) {
    reservedGiB += (gib - 128) * 0.02;
  }

  return Math.round(reservedGiB * 1024);
}

export function calculateGkeAllocatable(
  instance: VmInstance,
  osMode: GkeOsMode,
  maxPodsPerNode: number,
): AllocatableBreakdown {
  const capacityCpuMillicores = Math.round(instance.vcpus * 1000);
  const capacityMemoryMiB = Math.round(instance.memoryMiB);
  const clampedMaxPods = Math.max(8, Math.min(256, Math.round(maxPodsPerNode)));

  const kubeReservedCpuMillicores = calculateGkeCpuReservedMillicores(instance);
  const earlierMemMiB = calculateGkeEarlierMemoryReservedMiB(capacityMemoryMiB);
  const baseOverheadMiB = osMode === 'ubuntu' ? 700 : 500;
  const podDensityMemMiB = 15 * clampedMaxPods + baseOverheadMiB;

  const kubeReservedMemoryMiB = Math.min(earlierMemMiB, podDensityMemMiB);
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
    maxPods: clampedMaxPods,
    maxVpcIpPods: clampedMaxPods,
    notes: [
      `GKE ${osMode.toUpperCase()} reservation: min(tiered ${earlierMemMiB} MiB, 15×${clampedMaxPods} + ${baseOverheadMiB} = ${podDensityMemMiB} MiB) = ${kubeReservedMemoryMiB} MiB + 100 MiB eviction.`,
    ],
  };
}
