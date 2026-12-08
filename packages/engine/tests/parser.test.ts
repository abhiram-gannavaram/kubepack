import { describe, expect, it } from 'vitest';
import {
  MAX_YAML_ALIASES,
  MAX_YAML_BYTES,
  MAX_YAML_DOCS,
  MAX_YAML_MERGES,
  SAMPLE_K8S_YAML,
  buildWorkloadWarnings,
  parseCpuToMillicores,
  parseKubernetesYaml,
  parseMemoryToMiB,
} from '../src/index.js';

describe('Kubernetes YAML Unit Conversions', () => {
  it('parses CPU millicores and decimal cores accurately', () => {
    expect(parseCpuToMillicores('250m')).toBe(250);
    expect(parseCpuToMillicores('1')).toBe(1000);
    expect(parseCpuToMillicores(0.5)).toBe(500);
    expect(parseCpuToMillicores('1.25')).toBe(1250);
    expect(parseCpuToMillicores('bad')).toBe(0);
  });

  it('parses binary and decimal memory units into MiB', () => {
    expect(parseMemoryToMiB('512Mi')).toBe(512);
    expect(parseMemoryToMiB('2Gi')).toBe(2048);
    expect(parseMemoryToMiB('1024Ki')).toBe(1);
    expect(parseMemoryToMiB('1Ti')).toBe(1048576);
    expect(parseMemoryToMiB('1G')).toBe(954);
    expect(parseMemoryToMiB(536870912)).toBe(512);
    expect(parseMemoryToMiB('0')).toBe(0);
    expect(parseMemoryToMiB('0Mi')).toBe(0);
    expect(parseMemoryToMiB(0)).toBe(0);
  });
});

describe('Kubernetes YAML Parser & Secret Stripping', () => {
  it('parses multi-doc YAML, strips Secret and env vars, and computes QoS', () => {
    const parsed = parseKubernetesYaml(SAMPLE_K8S_YAML);
    expect(parsed.error).toBeUndefined();
    expect(parsed.workloads).toHaveLength(2);
    expect(parsed.ignoredKinds).toContain('Secret');
    expect(parsed.redactedCount).toBeGreaterThanOrEqual(4);

    const checkout = parsed.workloads.find((w) => w.name === 'checkout-api')!;
    expect(checkout.replicas).toBe(12);
    expect(checkout.cpuRequestMillicores).toBe(250);
    expect(checkout.memoryRequestMiB).toBe(512);
    expect(checkout.memoryLimitMiB).toBe(1024);
    expect(checkout.qosClass).toBe('Burstable');

    const consumer = parsed.workloads.find((w) => w.name === 'event-consumer')!;
    expect(consumer.qosClass).toBe('Guaranteed');

    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toContain('sk_live_example_redacted');
    expect(serialized).not.toContain('supersecret');
  });

  it('handles List, CronJob, DaemonSet, and initContainers max-rule', () => {
    const yamlText = `
apiVersion: v1
kind: List
items:
  - apiVersion: batch/v1
    kind: CronJob
    metadata:
      name: nightly-etl
    spec:
      jobTemplate:
        spec:
          template:
            spec:
              initContainers:
                - name: migrate
                  resources:
                    requests:
                      cpu: "2"
                      memory: 4Gi
              containers:
                - name: run
                  resources:
                    requests:
                      cpu: 500m
                      memory: 512Mi
  - apiVersion: apps/v1
    kind: DaemonSet
    metadata:
      name: custom-ebpf
    spec:
      template:
        spec:
          hostNetwork: true
          containers:
            - name: agent
              resources:
                requests:
                  cpu: 150m
                  memory: 256Mi
`;
    const parsed = parseKubernetesYaml(yamlText);
    expect(parsed.workloads).toHaveLength(1);
    expect(parsed.workloads[0]?.cpuRequestMillicores).toBe(2000);
    expect(parsed.workloads[0]?.memoryRequestMiB).toBe(4096);
    expect(parsed.daemonSetsFound).toHaveLength(1);
    expect(parsed.daemonSetsFound[0]?.hostNetwork).toBe(true);
  });

  it('rejects oversized inputs, YAML alias bombs, and prototype-pollution keys', () => {
    const huge = 'a'.repeat(MAX_YAML_BYTES + 10);
    expect(parseKubernetesYaml(huge).error).toContain('2 MB safety limit');

    const aliases = Array.from({ length: MAX_YAML_ALIASES + 5 }, () => '  - *x').join('\n');
    const bomb = `base: &x\n  a: 1\nlist:\n${aliases}`;
    expect(parseKubernetesYaml(bomb).error).toContain('YAML aliases');

    const proto = `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: evil\n__proto__:\n  polluted: true\n`;
    expect(parseKubernetesYaml(proto).error).toContain('forbidden key');
  });

  it('implements KEP-753 native sidecars, pod overhead, HPA linking, and scheduling constraint warnings', () => {
    const complexYaml = `
apiVersion: apps/v1
kind: Deployment
metadata:
  name: ml-api
spec:
  replicas: 4
  template:
    spec:
      nodeSelector:
        accelerator: nvidia
      topologySpreadConstraints:
        - maxSkew: 1
          topologyKey: topology.kubernetes.io/zone
          whenUnsatisfiable: DoNotSchedule
      overhead:
        cpu: 100m
        memory: 128Mi
      initContainers:
        - name: istio-proxy
          restartPolicy: Always
          resources:
            requests:
              cpu: 200m
              memory: 256Mi
        - name: db-migrate
          resources:
            requests:
              cpu: 1500m
              memory: 1024Mi
      containers:
        - name: app
          resources:
            requests:
              cpu: 500m
              memory: 512Mi
              nvidia.com/gpu: 1
            limits:
              memory: 1024Mi
---
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: ml-api-hpa
spec:
  scaleTargetRef:
    kind: Deployment
    name: ml-api
  minReplicas: 2
  maxReplicas: 16
`;
    const parsed = parseKubernetesYaml(complexYaml);
    expect(parsed.error).toBeUndefined();
    expect(parsed.workloads).toHaveLength(1);
    const w = parsed.workloads[0]!;
    // Phase A (Init peak): 1500m + 200m sidecar = 1700m; 1024Mi + 256Mi = 1280Mi
    // Phase B (Steady): 500m + 200m sidecar = 700m; 512Mi + 256Mi = 768Mi
    // Max(Phase A, Phase B) + Pod Overhead (100m, 128Mi) = 1800m CPU, 1408Mi RAM
    expect(w.cpuRequestMillicores).toBe(1800);
    expect(w.memoryRequestMiB).toBe(1408);
    expect(w.hpaMinReplicas).toBe(2);
    expect(w.hpaMaxReplicas).toBe(16);
    expect(w.constraints?.hasNativeSidecars).toBe(true);
    expect(w.constraints?.podOverheadApplied).toBe(true);
    expect(w.constraints?.gpuCount).toBe(1);

    const warnings = buildWorkloadWarnings(parsed.workloads);
    expect(warnings.some((x) => x.code === 'UNSUPPORTED_SCHEDULING_CONSTRAINT')).toBe(true);
    expect(warnings.some((x) => x.code === 'KEP753_NATIVE_SIDECAR')).toBe(true);
  });

  it('parses Pod, Job, pod-level resources, missing requests, and rejects deep nesting', () => {
    const mixedYaml = `
apiVersion: v1
kind: Pod
metadata:
  name: bare-pod
spec:
  resources:
    requests:
      cpu: 400m
      memory: 512Mi
    limits:
      cpu: 800m
      memory: 2048Mi
  containers:
    - name: app
---
apiVersion: batch/v1
kind: Job
metadata:
  name: data-backfill
spec:
  parallelism: 3
  template:
    spec:
      affinity:
        nodeAffinity:
          requiredDuringSchedulingIgnoredDuringExecution: {}
        podAntiAffinity:
          requiredDuringSchedulingIgnoredDuringExecution: []
      tolerations:
        - key: dedicated
          operator: Equal
      volumes:
        - name: vol
          persistentVolumeClaim:
            claimName: my-pvc
      containers:
        - name: runner
          resources:
            requests:
              cpu: 100m
              memory: 256Mi
              ephemeral-storage: 2Gi
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: no-req
spec:
  replicas: 1
  template:
    spec:
      containers:
        - name: app
`;
    const parsed = parseKubernetesYaml(mixedYaml);
    expect(parsed.workloads).toHaveLength(3);
    expect(parsed.warnings.length).toBeGreaterThan(0);

    const job = parsed.workloads.find((w) => w.name === 'data-backfill')!;
    expect(job.replicas).toBe(3);
    expect(job.constraints?.isTransientJob).toBe(true);
    expect(job.constraints?.hasNodeAffinity).toBe(true);
    expect(job.constraints?.hasPodAntiAffinity).toBe(true);
    expect(job.constraints?.hasPersistentVolume).toBe(true);
    expect(job.constraints?.ephemeralStorageMiB).toBe(2048);

    const warnings = buildWorkloadWarnings(parsed.workloads);
    expect(warnings.some((w) => w.code === 'MISSING_REQUESTS')).toBe(true);
    expect(warnings.some((w) => w.code === 'HIGH_MEM_OVERCOMMIT')).toBe(true);
    expect(warnings.some((w) => w.code === 'CPU_LIMIT_THROTTLE')).toBe(true);
    expect(warnings.some((w) => w.code === 'TRANSIENT_JOB_ASSUMPTION')).toBe(true);

    // Deeply nested YAML guard (>32 levels)
    let nested = 'a: 1';
    for (let i = 0; i < 40; i += 1) {
      nested = `k${i}:\n${nested
        .split('\n')
        .map((l) => '  ' + l)
        .join('\n')}`;
    }
    expect(parseKubernetesYaml(nested).error).toContain('nesting depth');
  });

  it('blocks Billion Laughs exponential alias expansion, circular refs, merge bombs, prototype keys, and excessive multi-docs', () => {
    // 1. Exponential DAG bomb under MAX_YAML_ALIASES (12 levels * 2 aliases = 24 aliases <= 25, > 2^13 nodes)
    const layers: string[] = ['l0: &l0 ["x", "y"]'];
    for (let i = 1; i <= 12; i += 1) {
      layers.push(`l${i}: &l${i} [*l${i - 1}, *l${i - 1}]`);
    }
    const start = performance.now();
    const billionLaughs = parseKubernetesYaml(layers.join('\n'));
    const elapsedMs = performance.now() - start;
    expect(billionLaughs.error).toContain('expanded node count');
    expect(elapsedMs).toBeLessThan(200);

    // 2. Circular YAML anchor reference
    const circular = 'root: &loop\n  name: self\n  child: *loop\n';
    expect(parseKubernetesYaml(circular).error).toContain('circular reference');

    // 3. Prototype pollution variants (constructor / prototype / __proto__)
    for (const key of ['__proto__', 'constructor', 'prototype']) {
      const payload = `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: p\n${key}:\n  isAdmin: true\n`;
      expect(parseKubernetesYaml(payload).error).toContain('forbidden key');
      expect((Object.prototype as Record<string, unknown>).isAdmin).toBeUndefined();
    }

    // 4. Excessive merge (<<) operations
    const merges = Array.from({ length: MAX_YAML_MERGES + 2 }, (_, idx) => `m${idx}:\n  <<: *base`).join('\n');
    const mergeBomb = `base: &base\n  a: 1\n${merges}`;
    expect(parseKubernetesYaml(mergeBomb).error).toContain('merge keys');

    // 5. Multi-document limit (> MAX_YAML_DOCS)
    const manyDocs = Array.from(
      { length: MAX_YAML_DOCS + 5 },
      (_, idx) => `---\napiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: cm-${idx}`,
    ).join('\n');
    expect(parseKubernetesYaml(manyDocs).error).toContain(`${MAX_YAML_DOCS} YAML documents`);

    // 6. Deep flow-collection nesting before parser recursion
    const deepFlow = '['.repeat(80) + '1' + ']'.repeat(80);
    expect(parseKubernetesYaml(deepFlow).error).toContain('flow nesting depth');
  });

  it('defaults requests from limits, preserves valid container requests when sibling omits them, checks initContainer QoS, and phases init GPUs', () => {
    const edgeYaml = `
apiVersion: apps/v1
kind: Deployment
metadata:
  name: multi-sidecar
spec:
  replicas: 2
  template:
    spec:
      initContainers:
        - name: gpu-init
          resources:
            requests:
              cpu: 100m
              memory: 128Mi
              nvidia.com/gpu: 1
            limits:
              cpu: 500m
              memory: 256Mi
              nvidia.com/gpu: 1
      containers:
        - name: app
          resources:
            requests:
              cpu: 1000m
              memory: 1024Mi
              nvidia.com/gpu: 1
            limits:
              cpu: 1000m
              memory: 1024Mi
              nvidia.com/gpu: 1
        - name: empty-sidecar
          image: busybox
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: limit-defaults
spec:
  replicas: 1
  template:
    spec:
      containers:
        - name: worker
          resources:
            limits:
              cpu: 750m
              memory: 1Gi
`;
    const parsed = parseKubernetesYaml(edgeYaml);
    expect(parsed.error).toBeUndefined();
    expect(parsed.workloads).toHaveLength(2);

    const multi = parsed.workloads.find((w) => w.name === 'multi-sidecar')!;
    // Must NOT wipe valid app requests (1000m / 1024Mi) when sibling container lacks requests
    expect(multi.cpuRequestMillicores).toBe(1000);
    expect(multi.memoryRequestMiB).toBe(1024);
    expect(multi.hasMissingRequests).toBe(true);
    // Init container had limit != request, so QoS must be Burstable (not Guaranteed)
    expect(multi.qosClass).toBe('Burstable');
    // Sequential init GPU (1) + steady GPU (1) take max(1, 1) = 1 rather than 2
    expect(multi.constraints?.gpuCount).toBe(1);

    const limOnly = parsed.workloads.find((w) => w.name === 'limit-defaults')!;
    // Missing requests default to limits when limits are specified -> Guaranteed
    expect(limOnly.cpuRequestMillicores).toBe(750);
    expect(limOnly.memoryRequestMiB).toBe(1024);
    expect(limOnly.hasMissingRequests).toBe(false);
    expect(limOnly.qosClass).toBe('Guaranteed');
  });
});
