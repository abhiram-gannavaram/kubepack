import { calculateEksMaxPods } from '../cni/aws-vpc-cni.js';
import type { AllocatableBreakdown, EksCniMode, VmInstance } from '../types.js';

/**
 * Official AWS EKS CPU kube-reserved formula:
 * - 6% of 1st core
 * - 1% of 2nd core
 * - 0.5% of cores 3-4
 * - 0.25% of cores >4
 */
export function calculateEksCpuReservedMillicores(vcpus: number): number {
  if (vcpus <= 0) return 0;
  let reserved = 0;
  const c1 = Math.min(vcpus, 1);
  reserved += c1 * 60;

  if (vcpus > 1) {
    const c2 = Math.min(vcpus - 1, 1);
    reserved += c2 * 10;
  }
  if (vcpus > 2) {
    const c34 = Math.min(vcpus - 2, 2);
    reserved += c34 * 5;
  }
  if (vcpus > 4) {
    const cRest = vcpus - 4;
    reserved += cRest * 2.5;
  }
  return Math.round(reserved);
}

/**
 * Official AWS EKS Memory kube-reserved formula:
 * 255 MiB + (11 MiB * maxPods)
 */
export function calculateEksMemoryReservedMiB(maxPods: number): number {
  return 255 + 11 * Math.max(0, maxPods);
}

export function calculateEksAllocatable(
  instance: VmInstance,
  cniMode: EksCniMode,
  options?: {
    customMaxPods?: number;
    reservedEnis?: number;
  },
): AllocatableBreakdown {
  const capacityCpuMillicores = Math.round(instance.vcpus * 1000);
  const capacityMemoryMiB = Math.round(instance.memoryMiB);

  const podResult = calculateEksMaxPods(instance, cniMode, options);
  const kubeReservedCpuMillicores = calculateEksCpuReservedMillicores(instance.vcpus);
  const kubeReservedMemoryMiB = calculateEksMemoryReservedMiB(podResult.maxPods);
  const standardKubeReservedMemMiB = calculateEksMemoryReservedMiB(podResult.standardEniMaxPods);
  const prefixDelegationMemTaxMiB =
    podResult.effectiveMode === 'prefix-delegation'
      ? Math.max(0, kubeReservedMemoryMiB - standardKubeReservedMemMiB)
      : 0;

  const evictionMemoryMiB = 100;
  const systemReservedCpuMillicores = 0;
  const systemReservedMemoryMiB = 0;

  const allocatableCpuMillicores = Math.max(
    0,
    capacityCpuMillicores - kubeReservedCpuMillicores - systemReservedCpuMillicores,
  );
  const allocatableMemoryMiB = Math.max(
    0,
    capacityMemoryMiB - kubeReservedMemoryMiB - systemReservedMemoryMiB - evictionMemoryMiB,
  );

  const notes = [
    podResult.note,
    `EKS kube-reserved: ${kubeReservedCpuMillicores}m CPU, ${kubeReservedMemoryMiB} MiB RAM + 100 MiB eviction-hard.`,
  ];

  if (prefixDelegationMemTaxMiB > 0) {
    notes.push(
      `Prefix Delegation raises maxPods (${podResult.standardEniMaxPods} -> ${podResult.maxPods}), adding +${prefixDelegationMemTaxMiB} MiB to kube-reserved RAM.`,
    );
  }

  return {
    capacityCpuMillicores,
    capacityMemoryMiB,
    kubeReservedCpuMillicores,
    kubeReservedMemoryMiB,
    systemReservedCpuMillicores,
    systemReservedMemoryMiB,
    evictionMemoryMiB,
    allocatableCpuMillicores,
    allocatableMemoryMiB,
    maxPods: podResult.maxPods,
    maxVpcIpPods: podResult.maxVpcIpPods,
    standardEniMaxPods: podResult.standardEniMaxPods,
    prefixDelegationMemTaxMiB,
    notes,
  };
}
