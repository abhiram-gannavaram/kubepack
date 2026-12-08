import {
  simulateCluster,
  type CloudPricingDefaults,
  type ClusterConfig,
  type DaemonSetSpec,
  type HiddenCostConfig,
  type InstanceSimulationResult,
  type RegionPricingOption,
  type VmInstance,
  type WorkloadSpec,
} from '@kubepack/engine';

export interface SimulationWorkerRequest {
  requestId: number;
  instances: VmInstance[];
  workloads: WorkloadSpec[];
  daemonSets: DaemonSetSpec[];
  clusterConfig: ClusterConfig;
  hiddenCostConfig: HiddenCostConfig;
  pricingByCloud: Record<ClusterConfig['cloud'], CloudPricingDefaults>;
  regionsByCloud: Record<ClusterConfig['cloud'], RegionPricingOption[]>;
}

export interface SimulationWorkerResponse {
  requestId: number;
  results: InstanceSimulationResult[];
}

self.addEventListener('message', (event: MessageEvent<SimulationWorkerRequest>) => {
  const {
    requestId,
    instances,
    workloads,
    daemonSets,
    clusterConfig,
    hiddenCostConfig,
    pricingByCloud,
    regionsByCloud,
  } = event.data;

  const results = simulateCluster({
    instances,
    workloads,
    daemonSets,
    clusterConfig,
    hiddenCostConfig,
    pricingByCloud,
    regionsByCloud,
  });

  const response: SimulationWorkerResponse = { requestId, results };
  self.postMessage(response);
});
