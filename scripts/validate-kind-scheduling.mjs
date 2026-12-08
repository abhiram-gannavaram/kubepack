#!/usr/bin/env node
/**
 * Compares @kubepack/engine's packPodsIntoNodes() scheduling behavior against
 * real Kubernetes kube-scheduler placement inside an ephemeral single-node kind cluster.
 *
 * Scope: validates CPU, memory, pod-slot limits, and unschedulable handling.
 * Does NOT claim kind reproduces cloud-specific AWS VPC CNI, GKE, or AKS reservations.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { packPodsIntoNodes, parseCpuToMillicores, parseMemoryToMiB } from '../packages/engine/dist/index.js';

function kubectl(args, stdinText) {
  return execFileSync('kubectl', args, {
    input: stdinText,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

function getSingleNodeCapacityAndUsed() {
  const nodesJson = JSON.parse(kubectl(['get', 'nodes', '-o', 'json']));
  const node = nodesJson.items[0];
  if (!node) throw new Error('No Kubernetes node found in kind cluster');

  const allocCpu = parseCpuToMillicores(node.status.allocatable.cpu);
  const allocMem = parseMemoryToMiB(node.status.allocatable.memory);
  const allocPods = Number(node.status.allocatable.pods);

  const podsJson = JSON.parse(kubectl(['get', 'pods', '--all-namespaces', '-o', 'json']));
  let usedCpu = 0;
  let usedMem = 0;
  let usedPods = 0;
  for (const pod of podsJson.items) {
    if (pod.status?.phase === 'Succeeded' || pod.status?.phase === 'Failed') continue;
    if (!pod.spec?.nodeName) continue;
    usedPods += 1;
    for (const c of pod.spec.containers ?? []) {
      usedCpu += parseCpuToMillicores(c.resources?.requests?.cpu ?? 0);
      usedMem += parseMemoryToMiB(c.resources?.requests?.memory ?? 0);
    }
  }

  return {
    nodeName: node.metadata.name,
    schedulableCpu: Math.max(0, allocCpu - usedCpu),
    schedulableMem: Math.max(0, allocMem - usedMem),
    schedulablePods: Math.max(0, allocPods - usedPods),
  };
}

export function evaluateDeploymentPods(pods, expectedReplicas) {
  const activePods = pods.filter((p) => !p.metadata?.deletionTimestamp);
  if (activePods.length !== expectedReplicas) {
    return null;
  }

  const settled = activePods.every((p) => {
    if (p.spec?.nodeName) return true;
    const cond = (p.status?.conditions ?? []).find((c) => c.type === 'PodScheduled');
    return cond?.status === 'False' && cond?.reason === 'Unschedulable';
  });
  if (!settled) {
    return null;
  }

  const scheduled = activePods.filter((p) => Boolean(p.spec?.nodeName)).length;
  const pendingUnschedulable = activePods.length - scheduled;
  return { scheduled, pendingUnschedulable };
}

function waitForDeploymentSettled(ns, name, expectedReplicas, timeoutMs = 45_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const pods = JSON.parse(kubectl(['get', 'pods', '-n', ns, '-l', `app=${name}`, '-o', 'json'])).items;
    const decision = evaluateDeploymentPods(pods, expectedReplicas);
    if (decision) {
      return decision;
    }
    spawnSync('sleep', ['1']);
  }
  throw new Error(
    `Timed out waiting for deployment ${name} scheduler decisions (expectedReplicas=${expectedReplicas})`,
  );
}

function waitForDeploymentPodsGone(ns, name, timeoutMs = 30_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const pods = JSON.parse(kubectl(['get', 'pods', '-n', ns, '-l', `app=${name}`, '-o', 'json'])).items;
    if (pods.length === 0) {
      return;
    }
    spawnSync('sleep', ['1']);
  }
  throw new Error(`Timed out waiting for deleted deployment ${name} pods to terminate`);
}

function runScenario(ns, name, replicas, cpuReq, memReq, cap) {
  const manifest = `
apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${name}
  namespace: ${ns}
spec:
  replicas: ${replicas}
  selector:
    matchLabels:
      app: ${name}
  template:
    metadata:
      labels:
        app: ${name}
    spec:
      terminationGracePeriodSeconds: 0
      containers:
        - name: pause
          image: registry.k8s.io/pause:3.10
          imagePullPolicy: IfNotPresent
          resources:
            requests:
              cpu: ${cpuReq}
              memory: ${memReq}
`;
  kubectl(['apply', '-f', '-'], manifest);
  const k8sActual = waitForDeploymentSettled(ns, name, replicas);

  const engineReqCpu = parseCpuToMillicores(cpuReq);
  const engineReqMem = parseMemoryToMiB(memReq);
  const sim = packPodsIntoNodes(
    [
      {
        id: name,
        name,
        kind: 'Deployment',
        replicas,
        cpuRequestMillicores: engineReqCpu,
        memoryRequestMiB: engineReqMem,
      },
    ],
    cap.schedulableCpu,
    cap.schedulableMem,
    cap.schedulablePods,
    'bfd',
  );

  const engineSingleNodeCapable = sim.compatible ? sim.nodes[0]?.usedPods ?? 0 : 0;
  console.log(
    JSON.stringify({
      scenario: name,
      replicas,
      cpuReq,
      memReq,
      nodeSchedulable: cap,
      kubeSchedulerActual: k8sActual,
      kubepackSingleNodeFit: engineSingleNodeCapable,
      kubepackMultiNodeTotal: sim.compatible ? sim.nodes.length : 'incompatible',
    }),
  );

  kubectl(['delete', 'deployment', name, '-n', ns, '--wait=true']);
  waitForDeploymentPodsGone(ns, name);

  if (sim.compatible) {
    if (k8sActual.scheduled !== engineSingleNodeCapable) {
      throw new Error(
        `Mismatch on ${name}: kube-scheduler placed ${k8sActual.scheduled} on 1 node, KubePack placed ${engineSingleNodeCapable}`,
      );
    }
  } else if (k8sActual.scheduled !== 0 || k8sActual.pendingUnschedulable !== replicas) {
    throw new Error(
      `Mismatch on unschedulable ${name}: expected 0 scheduled / ${replicas} Pending, got ${JSON.stringify(k8sActual)}`,
    );
  }
}

function main() {
  const ns = 'kubepack-validation';
  kubectl(['create', 'namespace', ns]);
  try {
    const cap = getSingleNodeCapacityAndUsed();
    console.log('Measured single-node remaining capacity:', cap);

    // 1. CPU-bound scenario: request ~35% of node schedulable CPU -> expects exactly 2 pods on 1 node
    const cpuEach = Math.max(200, Math.floor(cap.schedulableCpu * 0.35));
    runScenario(ns, 'cpu-bound-check', 2, `${cpuEach}m`, '32Mi', cap);

    // 2. Memory-bound scenario: request ~35% of node schedulable RAM -> expects exactly 2 pods on 1 node
    const memEach = Math.max(128, Math.floor(cap.schedulableMem * 0.35));
    runScenario(ns, 'mem-bound-check', 2, '50m', `${memEach}Mi`, cap);

    // 3. Unschedulable oversized pod scenario: >100% node CPU -> expects 0 scheduled, 1 Pending (Unschedulable)
    const oversizeCpu = cap.schedulableCpu + 1000;
    runScenario(ns, 'unschedulable-check', 1, `${oversizeCpu}m`, '32Mi', cap);

    console.log('[PASS] Real kube-scheduler decisions match @kubepack/engine single-node CPU, memory, and unschedulable limits.');
    console.log('[NOTE] Unsupported kube-scheduler constraints (affinity, topologySpreadConstraints, taints, GPUs, PVCs) are intentionally outside scope and flagged with warnings in UI.');
  } finally {
    kubectl(['delete', 'namespace', ns, '--ignore-not-found=true']);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
