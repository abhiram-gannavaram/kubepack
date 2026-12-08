export * from './eks.js';
export * from './gke.js';
export * from './aks.js';
export * from './generic.js';

import { calculateAksAllocatable } from './aks.js';
import { calculateEksAllocatable } from './eks.js';
import { calculateGenericAllocatable } from './generic.js';
import { calculateGkeAllocatable } from './gke.js';
import type { AllocatableBreakdown, ClusterConfig, VmInstance } from '../types.js';

export function calculateAllocatable(
  instance: VmInstance,
  config: ClusterConfig,
): AllocatableBreakdown {
  switch (config.cloud) {
    case 'aws':
      return calculateEksAllocatable(instance, config.eksCniMode, {
        customMaxPods: config.eksCustomMaxPods,
        reservedEnis: config.eksReservedEnis,
      });
    case 'gcp':
      return calculateGkeAllocatable(instance, config.gkeOs, config.gkeMaxPodsPerNode);
    case 'azure':
      return calculateAksAllocatable(instance, config.aksCniMode);
    case 'generic':
      return calculateGenericAllocatable(instance, config.genericOverrides);
  }
}
