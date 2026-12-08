export type CloudProvider = 'aws' | 'gcp' | 'azure' | 'generic';

export type CpuArch = 'x86_64' | 'arm64';

export type VmCategory =
  | 'burstable'
  | 'general-purpose'
  | 'compute-optimized'
  | 'memory-optimized';

export type PriceStatus = 'verified' | 'estimated' | 'manual' | 'unavailable';

export interface RegionPricingOption {
  id: string;
  label: string;
  multiplier: number;
  priceStatus: PriceStatus;
  sourceNote: string;
}

export interface VmInstance {
  id: string;
  cloud: Exclude<CloudProvider, 'generic'>;
  name: string;
  slug: string;
  family: string;
  category: VmCategory;
  vcpus: number;
  memoryMiB: number;
  arch: CpuArch;
  nitro: boolean;
  maxENIs?: number;
  ipsPerENI?: number;
  hourlyOnDemandUsd: number;
  spotDiscountPct: number;
  sharedCore?: boolean;
  currency?: string;
  priceStatus?: PriceStatus;
  priceSource?: string;
  priceUpdatedAt?: string;
}

export interface DaemonSetSpec {
  id: string;
  name: string;
  cpuMillicores: number;
  memoryMiB: number;
  hostNetwork: boolean;
  enabled: boolean;
  description?: string;
}

export interface CatalogDaemonSetPreset {
  id: string;
  name: string;
  cpuMillicores: number;
  memoryMiB: number;
  hostNetwork: boolean;
  enabledByDefault: boolean;
  description: string;
}

export interface CloudPricingDefaults {
  region: string;
  controlPlaneHourlyUsd: number;
  eksExtendedSupportHourlyUsd?: number;
  publicIpv4HourlyUsd?: number;
  diskMonthlyPerGbUsd: number;
  natGatewayHourlyUsd: number;
  natGatewayPerGbUsd: number;
  crossAzPerGbUsd: number;
  loadBalancerHourlyUsd: number;
}

export interface CatalogData {
  schemaVersion: string;
  updatedAt: string;
  sources: Record<string, string>;
  regions: Record<CloudProvider, RegionPricingOption[]>;
  cloudPricingDefaults: Record<CloudProvider, CloudPricingDefaults>;
  daemonSets: CatalogDaemonSetPreset[];
  instances: VmInstance[];
}

export type QosClass = 'Guaranteed' | 'Burstable' | 'BestEffort';

export type HpaScenario = 'current' | 'min' | 'max';

export interface WorkloadSchedulingConstraints {
  nodeSelectorKeys: string[];
  hasNodeAffinity: boolean;
  hasPodAffinity: boolean;
  hasPodAntiAffinity: boolean;
  tolerationKeys: string[];
  hasTopologySpread: boolean;
  gpuCount: number;
  ephemeralStorageMiB: number;
  hasPersistentVolume: boolean;
  isTransientJob: boolean;
  hasNativeSidecars: boolean;
  podOverheadApplied: boolean;
  hasPodLevelResources: boolean;
  nonGuaranteedContainer?: boolean;
}

export interface WorkloadSpec {
  id: string;
  name: string;
  kind: 'Deployment' | 'StatefulSet' | 'DaemonSet' | 'Job' | 'CronJob' | 'Pod';
  replicas: number;
  hpaMinReplicas?: number;
  hpaMaxReplicas?: number;
  cpuRequestMillicores: number;
  memoryRequestMiB: number;
  cpuLimitMillicores?: number;
  memoryLimitMiB?: number;
  hasMissingRequests?: boolean;
  hasMissingMemoryLimits?: boolean;
  qosClass?: QosClass;
  constraints?: WorkloadSchedulingConstraints;
}

export type EksCniMode = 'standard-eni' | 'prefix-delegation';
export type GkeOsMode = 'cos' | 'ubuntu';
export type AksCniMode = 'azure-cni-overlay' | 'azure-cni-node-subnet' | 'kubenet';
export type BinPackStrategy = 'ffd' | 'bfd';

export interface GenericClusterOverrides {
  kubeReservedCpuMillicores: number;
  kubeReservedMemoryMiB: number;
  systemReservedCpuMillicores: number;
  systemReservedMemoryMiB: number;
  evictionMemoryMiB: number;
  maxPods: number;
}

export interface ClusterConfig {
  cloud: CloudProvider;
  region: string;
  strategy: BinPackStrategy;
  useSpot: boolean;
  spotDiscountOverridePct?: number;
  customHourlyPriceUsd?: number;
  hpaScenario: HpaScenario;
  includeCoreDnsDeployment: boolean;
  eksCniMode: EksCniMode;
  eksReservedEnis: number;
  eksWarmPrefixTarget: number;
  eksCustomMaxPods?: number;
  gkeOs: GkeOsMode;
  gkeMaxPodsPerNode: number;
  aksCniMode: AksCniMode;
  genericOverrides: GenericClusterOverrides;
  archFilter: 'all' | CpuArch;
}

export interface HiddenCostConfig {
  includeControlPlane: boolean;
  eksExtendedSupport: boolean;
  aksFreeTier: boolean;
  operatingHoursPerMonth: number;
  rootDiskGbPerNode: number;
  natGatewayCount: number;
  natTrafficGbPerMonth: number;
  s3DynamoTrafficSharePct: number;
  enableVpcGatewayEndpoint: boolean;
  crossAzTrafficGbPerMonth: number;
  enableAzAwareRouting: boolean;
  loadBalancerCount: number;
  publicIpv4Count: number;
}

export interface AllocatableBreakdown {
  capacityCpuMillicores: number;
  capacityMemoryMiB: number;
  kubeReservedCpuMillicores: number;
  kubeReservedMemoryMiB: number;
  systemReservedCpuMillicores: number;
  systemReservedMemoryMiB: number;
  evictionMemoryMiB: number;
  allocatableCpuMillicores: number;
  allocatableMemoryMiB: number;
  maxPods: number;
  maxVpcIpPods: number;
  standardEniMaxPods?: number;
  prefixDelegationMemTaxMiB?: number;
  notes: string[];
}

export interface ScheduledPodSlice {
  workloadId: string;
  workloadName: string;
  podIndex: number;
  cpuMillicores: number;
  memoryMiB: number;
}

export interface SimulatedNode {
  nodeIndex: number;
  usedCpuMillicores: number;
  usedMemoryMiB: number;
  usedPods: number;
  usedVpcIps: number;
  pods: ScheduledPodSlice[];
}

export type BottleneckType = 'CPU-Bound' | 'Memory-Bound' | 'ENI/Pod-Cap-Bound' | 'Balanced';

export interface CidrEstimate {
  requiredPrivateIps: number;
  warmBufferIps: number;
  recommendedCidr: string;
  recommendedCidrUsableIps: number;
  exhaustsSlash24: boolean;
  prefixFragmentationRisk: boolean;
  note: string;
}

export interface PriceProvenance {
  cloud: CloudProvider;
  region: string;
  currency: string;
  pricingModel: 'On-Demand' | 'Spot (User Discount)' | 'Manual Override';
  effectiveHourlyUsd: number;
  status: PriceStatus;
  source: string;
  updatedAt: string;
}

export interface CostBreakdown {
  computeMonthlyUsd: number;
  controlPlaneMonthlyUsd: number;
  diskMonthlyUsd: number;
  natGatewayMonthlyUsd: number;
  natEndpointSavingsUsd: number;
  crossAzMonthlyUsd: number;
  azAwareSavingsUsd: number;
  loadBalancerMonthlyUsd: number;
  publicIpv4MonthlyUsd: number;
  hiddenTotalMonthlyUsd: number;
  totalMonthlyUsd: number;
  publishedRatesTotalUsd: number;
  estimatedUsageTotalUsd: number;
  excludedCostsNote: string;
}

export interface DiagnosticWarning {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  code: string;
  title: string;
  detail: string;
}

export interface InstanceSimulationResult {
  instance: VmInstance;
  compatible: boolean;
  incompatibilityReason?: string;
  allocatable: AllocatableBreakdown;
  daemonSetCpuMillicores: number;
  daemonSetMemoryMiB: number;
  daemonSetTotalPods: number;
  daemonSetVpcIpPods: number;
  schedulableCpuMillicores: number;
  schedulableMemoryMiB: number;
  schedulablePodSlots: number;
  schedulableVpcIpSlots: number;
  nodeCount: number;
  nodes: SimulatedNode[];
  cpuUtilizationPct: number;
  memoryUtilizationPct: number;
  podUtilizationPct: number;
  bottleneck: BottleneckType;
  cidr: CidrEstimate;
  priceProvenance: PriceProvenance;
  costs: CostBreakdown;
  deltaVsBestPct?: number;
  warnings: DiagnosticWarning[];
}

export interface ParsedYamlResult {
  workloads: WorkloadSpec[];
  daemonSetsFound: DaemonSetSpec[];
  hpaTargets: Array<{ name: string; minReplicas: number; maxReplicas: number }>;
  redactedCount: number;
  ignoredKinds: string[];
  warnings: string[];
  error?: string;
}

export interface ShareableState {
  v: 2;
  cloud: CloudProvider;
  region: string;
  strategy: BinPackStrategy;
  useSpot: boolean;
  hpaScenario: HpaScenario;
  includeCoreDnsDeployment: boolean;
  eksCniMode: EksCniMode;
  eksReservedEnis: number;
  eksWarmPrefixTarget: number;
  gkeOs: GkeOsMode;
  gkeMaxPodsPerNode: number;
  aksCniMode: AksCniMode;
  archFilter: 'all' | CpuArch;
  selectedInstanceId?: string;
  workloads: Array<{
    id: string;
    name: string;
    kind: WorkloadSpec['kind'];
    replicas: number;
    hpaMin?: number;
    hpaMax?: number;
    cpu: number;
    mem: number;
    cpuLim?: number;
    memLim?: number;
  }>;
  enabledDaemonSetIds: string[];
  hiddenCost: HiddenCostConfig;
}
