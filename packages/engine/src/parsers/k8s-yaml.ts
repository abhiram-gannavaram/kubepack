import yaml from 'js-yaml';
import { classifyWorkloadQos } from '../diagnostics/qos.js';
import type {
  DaemonSetSpec,
  ParsedYamlResult,
  WorkloadSchedulingConstraints,
  WorkloadSpec,
} from '../types.js';

export const MAX_YAML_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_YAML_ALIASES = 25;
export const MAX_YAML_ANCHORS = 25;
export const MAX_YAML_MERGES = 10;
export const MAX_YAML_DOCS = 500;
export const MAX_YAML_DEPTH = 32;
export const MAX_YAML_EXPANDED_NODES = 20_000;

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Parses Kubernetes CPU quantities into millicores:
 * - "500m" -> 500
 * - "1" or 1 -> 1000
 * - "0.25" or 0.25 -> 250
 */
export function parseCpuToMillicores(val: unknown): number {
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || val < 0) return 0;
    return Math.round(val * 1000);
  }
  if (typeof val !== 'string') return 0;
  const trimmed = val.trim();
  if (!trimmed) return 0;
  if (trimmed.endsWith('m')) {
    const num = Number(trimmed.slice(0, -1));
    return Number.isFinite(num) && num >= 0 ? Math.round(num) : 0;
  }
  const cores = Number(trimmed);
  return Number.isFinite(cores) && cores >= 0 ? Math.round(cores * 1000) : 0;
}

const MEMORY_MULTIPLIERS_MIB: Record<string, number> = {
  Ki: 1 / 1024,
  Mi: 1,
  Gi: 1024,
  Ti: 1024 * 1024,
  K: 1000 / 1048576,
  M: 1_000_000 / 1048576,
  G: 1_000_000_000 / 1048576,
  T: 1_000_000_000_000 / 1048576,
};

/**
 * Parses Kubernetes memory quantities into MiB.
 */
export function parseMemoryToMiB(val: unknown): number {
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || val < 0) return 0;
    if (val === 0) return 0;
    return Math.max(1, Math.round(val / 1048576));
  }
  if (typeof val !== 'string') return 0;
  const trimmed = val.trim();
  if (!trimmed) return 0;

  const match = /^([0-9]+(?:\.[0-9]+)?)\s*(Ki|Mi|Gi|Ti|K|M|G|T)?$/i.exec(trimmed);
  if (!match) return 0;
  const num = Number(match[1]);
  if (!Number.isFinite(num) || num < 0) return 0;
  if (num === 0) return 0;

  const rawUnit = match[2];
  if (!rawUnit) {
    return Math.max(1, Math.round(num / 1048576));
  }
  const normalizedUnit =
    rawUnit in MEMORY_MULTIPLIERS_MIB
      ? rawUnit
      : rawUnit.length === 2
        ? rawUnit[0]!.toUpperCase() + rawUnit[1]!.toLowerCase()
        : rawUnit.toUpperCase();

  const factor = MEMORY_MULTIPLIERS_MIB[normalizedUnit];
  if (!factor) return 0;
  return Math.max(1, Math.round(num * factor));
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Deeply validates parsed YAML objects against prototype-pollution keys,
 * circular references, exponential alias-expansion bombs, and excessive depth.
 */
function inspectObjectSafety(
  value: unknown,
  ancestors: Set<object>,
  counter: { visited: number },
  depth = 0,
): string | null {
  if (depth > MAX_YAML_DEPTH) {
    return `YAML rejected by security guard: nesting depth exceeds ${MAX_YAML_DEPTH}.`;
  }
  counter.visited += 1;
  if (counter.visited > MAX_YAML_EXPANDED_NODES) {
    return `YAML rejected by security guard: expanded node count exceeds ${MAX_YAML_EXPANDED_NODES}.`;
  }
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  if (ancestors.has(value)) {
    return 'YAML rejected by security guard: circular reference detected.';
  }

  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      for (const item of value) {
        const err = inspectObjectSafety(item, ancestors, counter, depth + 1);
        if (err) return err;
      }
      return null;
    }

    for (const key of Object.getOwnPropertyNames(value)) {
      if (DANGEROUS_KEYS.has(key)) {
        return `YAML rejected by security guard: forbidden key "${key}" detected.`;
      }
      const err = inspectObjectSafety(
        (value as Record<string, unknown>)[key],
        ancestors,
        counter,
        depth + 1,
      );
      if (err) return err;
    }
    return null;
  } finally {
    ancestors.delete(value);
  }
}

interface ContainerResourceSummary {
  cpuReq: number;
  memReq: number;
  cpuLim?: number;
  memLim?: number;
  hasMissingRequests: boolean;
  hasMissingMemoryLimits: boolean;
  redactedFields: number;
  constraints: WorkloadSchedulingConstraints;
}

function extractGpuCount(res: Record<string, unknown>): number {
  const req = isPlainRecord(res.requests) ? res.requests : {};
  const lim = isPlainRecord(res.limits) ? res.limits : {};
  let maxGpu = 0;
  for (const source of [req, lim]) {
    for (const [k, v] of Object.entries(source)) {
      if (k.includes('gpu') || k.startsWith('nvidia.com/') || k.startsWith('amd.com/')) {
        const parsed = typeof v === 'number' ? v : Number(v);
        if (Number.isFinite(parsed) && parsed > 0) {
          maxGpu = Math.max(maxGpu, parsed);
        }
      }
    }
  }
  return maxGpu;
}

function summarizePodSpec(
  podSpec: unknown,
  isTransientJob: boolean,
  hasVolumeClaimTemplates = false,
): ContainerResourceSummary {
  const baseConstraints: WorkloadSchedulingConstraints = {
    nodeSelectorKeys: [],
    hasNodeAffinity: false,
    hasPodAffinity: false,
    hasPodAntiAffinity: false,
    tolerationKeys: [],
    hasTopologySpread: false,
    gpuCount: 0,
    ephemeralStorageMiB: 0,
    hasPersistentVolume: hasVolumeClaimTemplates,
    isTransientJob,
    hasNativeSidecars: false,
    podOverheadApplied: false,
    hasPodLevelResources: false,
  };

  if (!isPlainRecord(podSpec)) {
    return {
      cpuReq: 0,
      memReq: 0,
      hasMissingRequests: true,
      hasMissingMemoryLimits: true,
      redactedFields: 0,
      constraints: baseConstraints,
    };
  }

  let redactedFields = 0;
  if (Array.isArray(podSpec.imagePullSecrets) && podSpec.imagePullSecrets.length > 0) {
    redactedFields += podSpec.imagePullSecrets.length;
  }

  // Detect scheduling constraints instead of silently ignoring them
  if (isPlainRecord(podSpec.nodeSelector)) {
    baseConstraints.nodeSelectorKeys = Object.keys(podSpec.nodeSelector).slice(0, 10);
  }
  if (isPlainRecord(podSpec.affinity)) {
    if (podSpec.affinity.nodeAffinity) baseConstraints.hasNodeAffinity = true;
    if (podSpec.affinity.podAffinity) baseConstraints.hasPodAffinity = true;
    if (podSpec.affinity.podAntiAffinity) baseConstraints.hasPodAntiAffinity = true;
  }
  if (Array.isArray(podSpec.tolerations)) {
    baseConstraints.tolerationKeys = podSpec.tolerations
      .map((t) => (isPlainRecord(t) && typeof t.key === 'string' ? t.key : 'wildcard'))
      .slice(0, 10);
  }
  if (Array.isArray(podSpec.topologySpreadConstraints) && podSpec.topologySpreadConstraints.length > 0) {
    baseConstraints.hasTopologySpread = true;
  }
  if (Array.isArray(podSpec.volumes)) {
    for (const vol of podSpec.volumes) {
      if (isPlainRecord(vol) && vol.persistentVolumeClaim) {
        baseConstraints.hasPersistentVolume = true;
      }
    }
  }

  // Regular containers
  let regCpuReq = 0;
  let regMemReq = 0;
  let regCpuLim = 0;
  let regMemLim = 0;
  let regEphReq = 0;
  let regGpu = 0;
  let hasAllCpuLimits = true;
  let hasAllMemLimits = true;
  let allContainersGuaranteed = true;
  let hasMissingRequests = false;
  let hasMissingMemoryLimits = false;
  let regCount = 0;

  if (Array.isArray(podSpec.containers)) {
    for (const c of podSpec.containers) {
      if (!isPlainRecord(c)) continue;
      regCount += 1;

      if (Array.isArray(c.env)) redactedFields += c.env.length;
      if (Array.isArray(c.envFrom)) redactedFields += c.envFrom.length;
      if (c.command !== undefined) redactedFields += 1;
      if (c.args !== undefined) redactedFields += 1;
      if (typeof c.image === 'string') redactedFields += 1;

      const res = isPlainRecord(c.resources) ? c.resources : {};
      const req = isPlainRecord(res.requests) ? res.requests : {};
      const lim = isPlainRecord(res.limits) ? res.limits : {};

      const cLimCpu = parseCpuToMillicores(lim.cpu);
      const cLimMem = parseMemoryToMiB(lim.memory);
      // In Kubernetes, if limits are set without explicit requests, requests default to limits.
      const hasCpuReqField = req.cpu !== undefined && req.cpu !== null;
      const hasMemReqField = req.memory !== undefined && req.memory !== null;
      const cReqCpu = hasCpuReqField ? parseCpuToMillicores(req.cpu) : cLimCpu;
      const cReqMem = hasMemReqField ? parseMemoryToMiB(req.memory) : cLimMem;
      const ephReq = parseMemoryToMiB(req['ephemeral-storage']);

      if (cReqCpu === 0 && cReqMem === 0) hasMissingRequests = true;
      if (cLimMem === 0) {
        hasMissingMemoryLimits = true;
        hasAllMemLimits = false;
      }
      if (cLimCpu === 0) hasAllCpuLimits = false;
      if (
        cLimCpu <= 0 ||
        cLimMem <= 0 ||
        cReqCpu !== cLimCpu ||
        cReqMem !== cLimMem
      ) {
        allContainersGuaranteed = false;
      }

      regCpuReq += cReqCpu;
      regMemReq += cReqMem;
      regCpuLim += cLimCpu;
      regMemLim += cLimMem;
      regEphReq += ephReq;
      regGpu += extractGpuCount(res);
    }
  }

  if (regCount === 0) {
    hasMissingRequests = true;
    hasMissingMemoryLimits = true;
    allContainersGuaranteed = false;
  }

  // Official Kubernetes KEP-753 Native Sidecars + Sequential Init Containers calculation:
  // - initContainers with restartPolicy === "Always" are native sidecars running throughout pod life.
  // - Phase A (Init peak): max over each init step i of (init_i + sum(sidecars <= i))
  // - Phase B (Steady-state): sum(regular containers) + sum(all native sidecars)
  let runningSidecarCpuReq = 0;
  let runningSidecarMemReq = 0;
  let runningSidecarCpuLim = 0;
  let runningSidecarMemLim = 0;
  let runningSidecarEphReq = 0;
  let runningSidecarGpu = 0;
  let peakInitCpuReq = 0;
  let peakInitMemReq = 0;
  let peakInitCpuLim = 0;
  let peakInitMemLim = 0;
  let peakInitEphReq = 0;
  let peakInitGpu = 0;

  if (Array.isArray(podSpec.initContainers)) {
    for (const ic of podSpec.initContainers) {
      if (!isPlainRecord(ic)) continue;
      if (Array.isArray(ic.env)) redactedFields += ic.env.length;
      if (Array.isArray(ic.envFrom)) redactedFields += ic.envFrom.length;
      if (ic.command !== undefined) redactedFields += 1;
      if (ic.args !== undefined) redactedFields += 1;
      if (typeof ic.image === 'string') redactedFields += 1;

      const res = isPlainRecord(ic.resources) ? ic.resources : {};
      const req = isPlainRecord(res.requests) ? res.requests : {};
      const lim = isPlainRecord(res.limits) ? res.limits : {};
      const icCpuLim = parseCpuToMillicores(lim.cpu);
      const icMemLim = parseMemoryToMiB(lim.memory);
      const icHasCpuReq = req.cpu !== undefined && req.cpu !== null;
      const icHasMemReq = req.memory !== undefined && req.memory !== null;
      const icCpuReq = icHasCpuReq ? parseCpuToMillicores(req.cpu) : icCpuLim;
      const icMemReq = icHasMemReq ? parseMemoryToMiB(req.memory) : icMemLim;
      const icEphReq = parseMemoryToMiB(req['ephemeral-storage']);
      const icGpu = extractGpuCount(res);

      if (
        icCpuLim <= 0 ||
        icMemLim <= 0 ||
        icCpuReq !== icCpuLim ||
        icMemReq !== icMemLim
      ) {
        allContainersGuaranteed = false;
      }

      const isNativeSidecar = ic.restartPolicy === 'Always';
      if (isNativeSidecar) {
        baseConstraints.hasNativeSidecars = true;
        runningSidecarCpuReq += icCpuReq;
        runningSidecarMemReq += icMemReq;
        runningSidecarCpuLim += icCpuLim;
        runningSidecarMemLim += icMemLim;
        runningSidecarEphReq += icEphReq;
        runningSidecarGpu += icGpu;
        peakInitCpuReq = Math.max(peakInitCpuReq, runningSidecarCpuReq);
        peakInitMemReq = Math.max(peakInitMemReq, runningSidecarMemReq);
        peakInitCpuLim = Math.max(peakInitCpuLim, runningSidecarCpuLim);
        peakInitMemLim = Math.max(peakInitMemLim, runningSidecarMemLim);
        peakInitEphReq = Math.max(peakInitEphReq, runningSidecarEphReq);
        peakInitGpu = Math.max(peakInitGpu, runningSidecarGpu);
      } else {
        peakInitCpuReq = Math.max(peakInitCpuReq, icCpuReq + runningSidecarCpuReq);
        peakInitMemReq = Math.max(peakInitMemReq, icMemReq + runningSidecarMemReq);
        peakInitCpuLim = Math.max(peakInitCpuLim, icCpuLim + runningSidecarCpuLim);
        peakInitMemLim = Math.max(peakInitMemLim, icMemLim + runningSidecarMemLim);
        peakInitEphReq = Math.max(peakInitEphReq, icEphReq + runningSidecarEphReq);
        peakInitGpu = Math.max(peakInitGpu, icGpu + runningSidecarGpu);
      }
    }
  }

  const steadyCpuReq = regCpuReq + runningSidecarCpuReq;
  const steadyMemReq = regMemReq + runningSidecarMemReq;
  const steadyCpuLim = regCpuLim + runningSidecarCpuLim;
  const steadyMemLim = regMemLim + runningSidecarMemLim;

  let finalCpuReq = Math.max(steadyCpuReq, peakInitCpuReq);
  let finalMemReq = Math.max(steadyMemReq, peakInitMemReq);
  let finalCpuLim = hasAllCpuLimits && steadyCpuLim > 0 ? Math.max(steadyCpuLim, peakInitCpuLim) : undefined;
  let finalMemLim = hasAllMemLimits && steadyMemLim > 0 ? Math.max(steadyMemLim, peakInitMemLim) : undefined;
  baseConstraints.ephemeralStorageMiB = Math.max(regEphReq + runningSidecarEphReq, peakInitEphReq);
  baseConstraints.gpuCount = Math.max(regGpu + runningSidecarGpu, peakInitGpu);
  if (!allContainersGuaranteed) {
    baseConstraints.nonGuaranteedContainer = true;
  }

  // Pod-level resources (K8s 1.32+ alpha/beta pod.spec.resources)
  if (isPlainRecord(podSpec.resources)) {
    const podReq = isPlainRecord(podSpec.resources.requests) ? podSpec.resources.requests : {};
    const podLim = isPlainRecord(podSpec.resources.limits) ? podSpec.resources.limits : {};
    const pCpu = parseCpuToMillicores(podReq.cpu);
    const pMem = parseMemoryToMiB(podReq.memory);
    if (pCpu > 0 || pMem > 0) {
      baseConstraints.hasPodLevelResources = true;
      finalCpuReq = Math.max(finalCpuReq, pCpu);
      finalMemReq = Math.max(finalMemReq, pMem);
      hasMissingRequests = false;
    }
    const pCpuLim = parseCpuToMillicores(podLim.cpu);
    const pMemLim = parseMemoryToMiB(podLim.memory);
    if (pCpuLim > 0) finalCpuLim = Math.max(finalCpuLim ?? 0, pCpuLim);
    if (pMemLim > 0) {
      finalMemLim = Math.max(finalMemLim ?? 0, pMemLim);
      hasMissingMemoryLimits = false;
    }
  }

  // Pod Overhead (RuntimeClass spec.overhead)
  if (isPlainRecord(podSpec.overhead)) {
    const ovCpu = parseCpuToMillicores(podSpec.overhead.cpu);
    const ovMem = parseMemoryToMiB(podSpec.overhead.memory);
    if (ovCpu > 0 || ovMem > 0) {
      baseConstraints.podOverheadApplied = true;
      finalCpuReq += ovCpu;
      finalMemReq += ovMem;
      if (finalCpuLim !== undefined) finalCpuLim += ovCpu;
      if (finalMemLim !== undefined) finalMemLim += ovMem;
    }
  }

  return {
    cpuReq: finalCpuReq,
    memReq: finalMemReq,
    cpuLim: finalCpuLim,
    memLim: finalMemLim,
    hasMissingRequests,
    hasMissingMemoryLimits,
    redactedFields,
    constraints: baseConstraints,
  };
}

function sanitizeName(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-._]/g, '-')
    .slice(0, 64);
  return cleaned || fallback;
}

function checkYamlSecurityGuards(yamlText: string): string | null {
  const aliasMatches = yamlText.match(/(?:^|[\s[:,{-])\*[A-Za-z0-9_-]+/g);
  if ((aliasMatches?.length ?? 0) > MAX_YAML_ALIASES) {
    return `YAML rejected by security guard: exceeded ${MAX_YAML_ALIASES} YAML aliases.`;
  }

  const anchorMatches = yamlText.match(/(?:^|[\s[:,{-])&[A-Za-z0-9_-]+/g);
  if ((anchorMatches?.length ?? 0) > MAX_YAML_ANCHORS) {
    return `YAML rejected by security guard: exceeded ${MAX_YAML_ANCHORS} YAML anchors.`;
  }

  const mergeMatches = yamlText.match(/(?:^|\s)<<\s*:/g);
  if ((mergeMatches?.length ?? 0) > MAX_YAML_MERGES) {
    return `YAML rejected by security guard: exceeded ${MAX_YAML_MERGES} YAML merge keys.`;
  }

  // Guard flow-collection nesting ([ / {) outside quoted strings before invoking parser
  let flowDepth = 0;
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let escaped = false;
  for (let i = 0; i < yamlText.length; i += 1) {
    const ch = yamlText[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inDoubleQuote) {
      if (ch === '\\') escaped = true;
      else if (ch === '"') inDoubleQuote = false;
      continue;
    }
    if (inSingleQuote) {
      if (ch === "'") inSingleQuote = false;
      continue;
    }
    if (ch === "'") inSingleQuote = true;
    else if (ch === '"') inDoubleQuote = true;
    else if (ch === '{' || ch === '[') {
      flowDepth += 1;
      if (flowDepth > MAX_YAML_DEPTH * 2) {
        return `YAML rejected by security guard: flow nesting depth exceeds ${MAX_YAML_DEPTH * 2}.`;
      }
    } else if (ch === '}' || ch === ']') {
      flowDepth = Math.max(0, flowDepth - 1);
    }
  }

  return null;
}

export function parseKubernetesYaml(input: string): ParsedYamlResult {
  const emptyResult: ParsedYamlResult = {
    workloads: [],
    daemonSetsFound: [],
    hpaTargets: [],
    redactedCount: 0,
    ignoredKinds: [],
    warnings: [],
  };

  if (!input.trim()) {
    return { ...emptyResult, error: 'YAML input is empty.' };
  }

  const byteLen = new TextEncoder().encode(input).length;
  if (byteLen > MAX_YAML_BYTES) {
    return {
      ...emptyResult,
      error: `YAML exceeds 2 MB safety limit (${(byteLen / 1048576).toFixed(2)} MB).`,
    };
  }

  const guardErr = checkYamlSecurityGuards(input);
  if (guardErr) {
    return {
      ...emptyResult,
      error: guardErr,
    };
  }

  const docs: unknown[] = [];
  try {
    yaml.loadAll(
      input,
      (doc) => {
        if (docs.length >= MAX_YAML_DOCS) {
          throw new Error(`Exceeded maximum ${MAX_YAML_DOCS} YAML documents.`);
        }
        if (doc !== null && doc !== undefined) {
          docs.push(doc);
        }
      },
      { schema: yaml.JSON_SCHEMA },
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid YAML syntax';
    return { ...emptyResult, error: `YAML parse error: ${msg}` };
  }

  const counter = { visited: 0 };
  for (const doc of docs) {
    const safetyErr = inspectObjectSafety(doc, new Set<object>(), counter);
    if (safetyErr) {
      return { ...emptyResult, error: safetyErr };
    }
  }

  const flattened: Record<string, unknown>[] = [];
  for (const doc of docs) {
    if (!isPlainRecord(doc)) continue;
    if (doc.kind === 'List' && Array.isArray(doc.items)) {
      for (const item of doc.items) {
        if (isPlainRecord(item)) flattened.push(item);
      }
    } else {
      flattened.push(doc);
    }
  }

  const workloads: WorkloadSpec[] = [];
  const daemonSetsFound: DaemonSetSpec[] = [];
  const hpaTargets: Array<{ name: string; minReplicas: number; maxReplicas: number }> = [];
  const ignoredKindsSet = new Set<string>();
  const warnings: string[] = [];
  let redactedCount = 0;

  for (let idx = 0; idx < flattened.length; idx += 1) {
    const obj = flattened[idx];
    if (!obj) continue;

    const kind = typeof obj.kind === 'string' ? obj.kind : 'Unknown';
    const meta = isPlainRecord(obj.metadata) ? obj.metadata : {};
    if (isPlainRecord(meta.annotations)) {
      redactedCount += Object.keys(meta.annotations).length;
    }

    if (kind === 'Secret' || kind === 'ConfigMap') {
      redactedCount += 1;
      ignoredKindsSet.add(kind);
      continue;
    }

    const name = sanitizeName(meta.name, `workload-${idx + 1}`);
    const spec = isPlainRecord(obj.spec) ? obj.spec : {};

    if (kind === 'HorizontalPodAutoscaler') {
      const targetRef = isPlainRecord(spec.scaleTargetRef) ? spec.scaleTargetRef : {};
      const targetName = sanitizeName(targetRef.name, '');
      const minRep = typeof spec.minReplicas === 'number' ? Math.max(0, Math.floor(spec.minReplicas)) : 1;
      const maxRep = typeof spec.maxReplicas === 'number' ? Math.max(minRep, Math.floor(spec.maxReplicas)) : minRep;
      if (targetName) {
        hpaTargets.push({ name: targetName, minReplicas: minRep, maxReplicas: maxRep });
      }
      continue;
    }

    if (kind === 'DaemonSet') {
      const tpl = isPlainRecord(spec.template) ? spec.template : {};
      const podSpec = tpl.spec;
      const summary = summarizePodSpec(podSpec, false);
      redactedCount += summary.redactedFields;
      const hostNetwork = isPlainRecord(podSpec) && podSpec.hostNetwork === true;
      daemonSetsFound.push({
        id: `yaml-ds-${name}-${idx}`,
        name,
        cpuMillicores: summary.cpuReq > 0 ? summary.cpuReq : 100,
        memoryMiB: summary.memReq > 0 ? summary.memReq : 128,
        hostNetwork,
        enabled: true,
        description: 'Imported from YAML DaemonSet',
      });
      continue;
    }

    let podSpec: unknown;
    let replicas: number;
    let isTransientJob = false;
    const hasVolumeClaimTemplates =
      kind === 'StatefulSet' &&
      Array.isArray(spec.volumeClaimTemplates) &&
      spec.volumeClaimTemplates.length > 0;

    if (kind === 'Deployment' || kind === 'StatefulSet' || kind === 'ReplicaSet') {
      const rawRep = spec.replicas;
      replicas =
        typeof rawRep === 'number' && Number.isFinite(rawRep)
          ? Math.max(0, Math.min(10000, Math.floor(rawRep)))
          : 1;
      const tpl = isPlainRecord(spec.template) ? spec.template : {};
      podSpec = tpl.spec;
    } else if (kind === 'Job') {
      isTransientJob = true;
      const rawPar = spec.parallelism;
      replicas =
        typeof rawPar === 'number' && Number.isFinite(rawPar)
          ? Math.max(1, Math.min(10000, Math.floor(rawPar)))
          : 1;
      const tpl = isPlainRecord(spec.template) ? spec.template : {};
      podSpec = tpl.spec;
    } else if (kind === 'CronJob') {
      isTransientJob = true;
      const jobTpl = isPlainRecord(spec.jobTemplate) ? spec.jobTemplate : {};
      const jobSpec = isPlainRecord(jobTpl.spec) ? jobTpl.spec : {};
      const podTpl = isPlainRecord(jobSpec.template) ? jobSpec.template : {};
      podSpec = podTpl.spec;
      replicas = 1;
    } else if (kind === 'Pod') {
      podSpec = spec;
      replicas = 1;
    } else {
      ignoredKindsSet.add(kind);
      continue;
    }

    const summary = summarizePodSpec(podSpec, isTransientJob, hasVolumeClaimTemplates);
    redactedCount += summary.redactedFields;

    if (summary.hasMissingRequests) {
      warnings.push(
        summary.cpuReq > 0 || summary.memReq > 0
          ? `${name} (${kind}) has at least one container omitting CPU/memory requests; unrequested containers still expose eviction/QoS risk.`
          : `${name} (${kind}) lacked CPU/memory requests; flagged as BestEffort (missing requests).`,
      );
    }

    const mappedKind: WorkloadSpec['kind'] =
      kind === 'ReplicaSet' ? 'Deployment' : (kind as WorkloadSpec['kind']);

    const w: WorkloadSpec = {
      id: `yaml-${name}-${idx}`,
      name,
      kind: mappedKind,
      replicas,
      cpuRequestMillicores: summary.cpuReq,
      memoryRequestMiB: summary.memReq,
      cpuLimitMillicores: summary.cpuLim,
      memoryLimitMiB: summary.memLim,
      hasMissingRequests: summary.hasMissingRequests,
      hasMissingMemoryLimits: summary.hasMissingMemoryLimits,
      constraints: summary.constraints,
    };
    w.qosClass = classifyWorkloadQos(w);
    workloads.push(w);
  }

  // Link parsed HorizontalPodAutoscalers to matching workloads
  for (const hpa of hpaTargets) {
    const match = workloads.find((w) => w.name === hpa.name);
    if (match) {
      match.hpaMinReplicas = hpa.minReplicas;
      match.hpaMaxReplicas = hpa.maxReplicas;
    }
  }

  return {
    workloads,
    daemonSetsFound,
    hpaTargets,
    redactedCount,
    ignoredKinds: [...ignoredKindsSet],
    warnings,
  };
}
