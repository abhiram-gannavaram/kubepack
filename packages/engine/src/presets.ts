import { classifyWorkloadQos } from './diagnostics/qos.js';
import type { ClusterConfig, HiddenCostConfig, WorkloadSpec } from './types.js';

export interface WorkloadPreset {
  id: string;
  name: string;
  description: string;
  suggestedCloud: ClusterConfig['cloud'];
  suggestedEksCniMode?: ClusterConfig['eksCniMode'];
  workloads: WorkloadSpec[];
  hiddenCost?: Partial<HiddenCostConfig>;
}

function makeWorkload(
  id: string,
  name: string,
  replicas: number,
  cpuRequestMillicores: number,
  memoryRequestMiB: number,
  cpuLimitMillicores?: number,
  memoryLimitMiB?: number,
): WorkloadSpec {
  const w: WorkloadSpec = {
    id,
    name,
    kind: 'Deployment',
    replicas,
    cpuRequestMillicores,
    memoryRequestMiB,
    cpuLimitMillicores,
    memoryLimitMiB,
    hasMissingRequests: cpuRequestMillicores === 0 && memoryRequestMiB === 0,
    hasMissingMemoryLimits: !memoryLimitMiB,
  };
  w.qosClass = classifyWorkloadQos(w);
  return w;
}

export const DEFAULT_CLUSTER_CONFIG: ClusterConfig = {
  cloud: 'aws',
  region: 'us-east-1',
  strategy: 'bfd',
  useSpot: false,
  hpaScenario: 'current',
  includeCoreDnsDeployment: true,
  eksCniMode: 'standard-eni',
  eksReservedEnis: 0,
  eksWarmPrefixTarget: 1,
  gkeOs: 'cos',
  gkeMaxPodsPerNode: 110,
  aksCniMode: 'azure-cni-overlay',
  genericOverrides: {
    kubeReservedCpuMillicores: 100,
    kubeReservedMemoryMiB: 512,
    systemReservedCpuMillicores: 100,
    systemReservedMemoryMiB: 256,
    evictionMemoryMiB: 100,
    maxPods: 110,
  },
  archFilter: 'all',
};

export const DEFAULT_HIDDEN_COST_CONFIG: HiddenCostConfig = {
  includeControlPlane: true,
  eksExtendedSupport: false,
  aksFreeTier: false,
  operatingHoursPerMonth: 730,
  rootDiskGbPerNode: 50,
  natGatewayCount: 2,
  natTrafficGbPerMonth: 1500,
  s3DynamoTrafficSharePct: 60,
  enableVpcGatewayEndpoint: false,
  crossAzTrafficGbPerMonth: 800,
  enableAzAwareRouting: false,
  loadBalancerCount: 1,
  publicIpv4Count: 2,
};

export const WORKLOAD_PRESETS: WorkloadPreset[] = [
  {
    id: 'eks-eni-trap',
    name: 'EKS ENI IP Exhaustion Trap',
    description:
      '100 lightweight Go/sidecar microservices (50m CPU, 64 MiB RAM) that hit VPC CNI ENI pod limits long before exhausting CPU or RAM.',
    suggestedCloud: 'aws',
    suggestedEksCniMode: 'standard-eni',
    workloads: [
      makeWorkload('eni-api-gw', 'edge-gateway', 25, 50, 64, undefined, 128),
      makeWorkload('eni-auth', 'auth-worker', 25, 50, 64, undefined, 128),
      makeWorkload('eni-webhook', 'webhook-relay', 30, 50, 64, undefined, 128),
      makeWorkload('eni-cron', 'metrics-poller', 20, 50, 64, undefined, 128),
    ],
    hiddenCost: {
      natGatewayCount: 2,
      natTrafficGbPerMonth: 2000,
      crossAzTrafficGbPerMonth: 1000,
    },
  },
  {
    id: 'saas-microservices',
    name: 'Production SaaS Microservices',
    description:
      'Mixed API, background workers, Redis cache, and ingress pods with realistic resource asymmetry.',
    suggestedCloud: 'aws',
    suggestedEksCniMode: 'prefix-delegation',
    workloads: [
      makeWorkload('saas-api', 'core-api', 12, 500, 1024, undefined, 1536),
      makeWorkload('saas-worker', 'async-worker', 8, 750, 2048, undefined, 3072),
      makeWorkload('saas-web', 'web-ssr', 6, 250, 512, undefined, 1024),
      makeWorkload('saas-cache', 'redis-cluster', 3, 1000, 4096, 1000, 4096),
    ],
  },
  {
    id: 'memory-data-stack',
    name: 'Memory-Heavy Data & Kafka Stack',
    description:
      'Stateful JVM/Kafka/ClickHouse-style pods demonstrating memory-bound packing and QoS risk.',
    suggestedCloud: 'aws',
    suggestedEksCniMode: 'prefix-delegation',
    workloads: [
      makeWorkload('data-kafka', 'kafka-broker', 3, 1500, 8192, 1500, 8192),
      makeWorkload('data-flink', 'stream-processor', 6, 1000, 6144, undefined, 12288),
      makeWorkload('data-query', 'query-engine', 4, 2000, 12288, undefined, 16384),
    ],
  },
  {
    id: 'lean-startup',
    name: 'Lean Startup Cluster',
    description:
      'Compact 10-pod workload suited for 2-node high-availability general-purpose or ARM64 instances.',
    suggestedCloud: 'aws',
    suggestedEksCniMode: 'standard-eni',
    workloads: [
      makeWorkload('lean-api', 'backend-api', 4, 250, 512, undefined, 768),
      makeWorkload('lean-worker', 'job-runner', 3, 250, 512, undefined, 768),
      makeWorkload('lean-web', 'frontend', 3, 100, 256, undefined, 512),
    ],
    hiddenCost: {
      natGatewayCount: 1,
      natTrafficGbPerMonth: 300,
      crossAzTrafficGbPerMonth: 150,
    },
  },
];

export const SAMPLE_K8S_YAML = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: checkout-api
spec:
  replicas: 12
  template:
    spec:
      containers:
        - name: api
          image: ghcr.io/example/checkout-api:v2.4.1
          env:
            - name: STRIPE_SECRET_KEY
              value: sk_live_example_redacted
          resources:
            requests:
              cpu: 250m
              memory: 512Mi
            limits:
              memory: 1Gi
---
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: event-consumer
spec:
  replicas: 6
  template:
    spec:
      containers:
        - name: consumer
          image: ghcr.io/example/consumer:v1.9.0
          resources:
            requests:
              cpu: "1"
              memory: 2Gi
            limits:
              cpu: "1"
              memory: 2Gi
---
apiVersion: v1
kind: Secret
metadata:
  name: db-credentials
type: Opaque
stringData:
  DATABASE_URL: postgres://admin:supersecret@db.internal:5432/prod
`;
