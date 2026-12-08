import LZString from 'lz-string';
import { z } from 'zod';

z.config({ jitless: true });
import { classifyWorkloadQos } from '../diagnostics/qos.js';
import type {
  ClusterConfig,
  DaemonSetSpec,
  HiddenCostConfig,
  ShareableState,
  WorkloadSpec,
} from '../types.js';

const MAX_COMPRESSED_CHARS = 64_000;
export const MAX_DECOMPRESSED_CHARS = 262_144; // 256 KB guard enforced during decompression
const MAX_LZW_DICT_SIZE = 131_072;
const KEY_STR_URI_SAFE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-$';

const URI_REVERSE_MAP = new Map<string, number>();
for (let i = 0; i < KEY_STR_URI_SAFE.length; i += 1) {
  URI_REVERSE_MAP.set(KEY_STR_URI_SAFE.charAt(i), i);
}

/**
 * Streaming-bounded URI-component LZ-String decompressor compatible with
 * `LZString.compressToEncodedURIComponent`. Enforces character and dictionary
 * ceilings inside the decoding loop so decompression bombs abort before
 * large allocations can occur.
 */
export function decompressBoundedFromEncodedURIComponent(
  input: string,
  maxChars = MAX_DECOMPRESSED_CHARS,
): string | null {
  if (!input) return null;
  const normalized = input.replace(/ /g, '+');
  const len = normalized.length;
  const getNextValue = (index: number): number => {
    const val = URI_REVERSE_MAP.get(normalized.charAt(index));
    if (val === undefined) {
      throw new Error('Invalid URI-safe LZString character');
    }
    return val;
  };

  const resetValue = 32;
  const dictionary: (number | string)[] = [0, 1, 2];
  let enlargeIn = 4;
  let dictSize = 4;
  let numBits = 3;
  let entry: string;
  const result: string[] = [];
  let totalChars = 0;
  let w: string;
  let c: number | string;

  const data = {
    val: getNextValue(0),
    position: resetValue,
    index: 1,
  };

  const readBits = (bitCount: number): number => {
    let bits = 0;
    const maxPower = 1 << bitCount;
    let power = 1;
    while (power !== maxPower) {
      const resb = data.val & data.position;
      data.position >>= 1;
      if (data.position === 0) {
        if (data.index >= len) {
          throw new Error('Unexpected end of compressed stream');
        }
        data.position = resetValue;
        data.val = getNextValue(data.index++);
      }
      bits |= (resb > 0 ? 1 : 0) * power;
      power <<= 1;
    }
    return bits;
  };

  const next = readBits(2);
  if (next === 0) {
    c = String.fromCharCode(readBits(8));
  } else if (next === 1) {
    c = String.fromCharCode(readBits(16));
  } else if (next === 2) {
    return '';
  } else {
    return null;
  }

  dictionary[3] = c;
  w = c;
  result.push(c);
  totalChars += c.length;
  if (totalChars > maxChars) return null;

  while (true) {
    if (data.index > len) {
      return '';
    }

    let code = readBits(numBits);
    if (code === 0) {
      if (dictSize >= MAX_LZW_DICT_SIZE) return null;
      dictionary[dictSize++] = String.fromCharCode(readBits(8));
      code = dictSize - 1;
      enlargeIn -= 1;
    } else if (code === 1) {
      if (dictSize >= MAX_LZW_DICT_SIZE) return null;
      dictionary[dictSize++] = String.fromCharCode(readBits(16));
      code = dictSize - 1;
      enlargeIn -= 1;
    } else if (code === 2) {
      return result.join('');
    }

    if (enlargeIn === 0) {
      enlargeIn = Math.pow(2, numBits);
      numBits += 1;
    }

    if (dictionary[code] !== undefined) {
      entry = String(dictionary[code]);
    } else if (code === dictSize) {
      entry = w + w.charAt(0);
    } else {
      return null;
    }

    totalChars += entry.length;
    if (totalChars > maxChars) {
      return null;
    }
    result.push(entry);

    if (dictSize >= MAX_LZW_DICT_SIZE) {
      return null;
    }
    dictionary[dictSize++] = w + entry.charAt(0);
    enlargeIn -= 1;
    w = entry;

    if (enlargeIn === 0) {
      enlargeIn = Math.pow(2, numBits);
      numBits += 1;
    }
  }
}

const WorkloadItemSchema = z.object({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(64),
  kind: z.enum(['Deployment', 'StatefulSet', 'DaemonSet', 'Job', 'CronJob', 'Pod']),
  replicas: z.number().int().min(0).max(10000),
  hpaMin: z.number().int().min(0).max(10000).optional(),
  hpaMax: z.number().int().min(0).max(10000).optional(),
  cpu: z.number().int().min(0).max(1_000_000),
  mem: z.number().int().min(0).max(10_000_000),
  cpuLim: z.number().int().min(0).max(1_000_000).optional(),
  memLim: z.number().int().min(0).max(10_000_000).optional(),
});

const HiddenCostV2Schema = z.object({
  includeControlPlane: z.boolean(),
  eksExtendedSupport: z.boolean().default(false),
  aksFreeTier: z.boolean(),
  operatingHoursPerMonth: z.number().min(1).max(744).default(730),
  rootDiskGbPerNode: z.number().min(0).max(16384),
  natGatewayCount: z.number().int().min(0).max(50),
  natTrafficGbPerMonth: z.number().min(0).max(10_000_000),
  s3DynamoTrafficSharePct: z.number().min(0).max(100),
  enableVpcGatewayEndpoint: z.boolean(),
  crossAzTrafficGbPerMonth: z.number().min(0).max(10_000_000),
  enableAzAwareRouting: z.boolean(),
  loadBalancerCount: z.number().int().min(0).max(100),
  publicIpv4Count: z.number().int().min(0).max(1000).default(2),
});

export const ShareableStateSchema = z.object({
  v: z.union([z.literal(1), z.literal(2)]),
  cloud: z.enum(['aws', 'gcp', 'azure', 'generic']),
  region: z.string().max(40).default('us-east-1'),
  strategy: z.enum(['ffd', 'bfd']),
  useSpot: z.boolean(),
  hpaScenario: z.enum(['current', 'min', 'max']).default('current'),
  includeCoreDnsDeployment: z.boolean().default(true),
  eksCniMode: z.enum(['standard-eni', 'prefix-delegation']),
  eksReservedEnis: z.number().int().min(0).max(10).default(0),
  eksWarmPrefixTarget: z.number().int().min(0).max(5).default(1),
  gkeOs: z.enum(['cos', 'ubuntu']),
  gkeMaxPodsPerNode: z.number().int().min(8).max(256),
  aksCniMode: z.enum(['azure-cni-overlay', 'azure-cni-node-subnet', 'kubenet']),
  archFilter: z.enum(['all', 'x86_64', 'arm64']),
  selectedInstanceId: z.string().max(80).optional(),
  workloads: z.array(WorkloadItemSchema).max(200),
  enabledDaemonSetIds: z.array(z.string().max(80)).max(50),
  hiddenCost: HiddenCostV2Schema,
});

export function encodeShareState(params: {
  clusterConfig: ClusterConfig;
  hiddenCost: HiddenCostConfig;
  workloads: WorkloadSpec[];
  daemonSets: DaemonSetSpec[];
  selectedInstanceId?: string;
}): string {
  const { clusterConfig, hiddenCost, workloads, daemonSets, selectedInstanceId } = params;

  const payload: ShareableState = {
    v: 2,
    cloud: clusterConfig.cloud,
    region: clusterConfig.region,
    strategy: clusterConfig.strategy,
    useSpot: clusterConfig.useSpot,
    hpaScenario: clusterConfig.hpaScenario,
    includeCoreDnsDeployment: clusterConfig.includeCoreDnsDeployment,
    eksCniMode: clusterConfig.eksCniMode,
    eksReservedEnis: clusterConfig.eksReservedEnis,
    eksWarmPrefixTarget: clusterConfig.eksWarmPrefixTarget,
    gkeOs: clusterConfig.gkeOs,
    gkeMaxPodsPerNode: clusterConfig.gkeMaxPodsPerNode,
    aksCniMode: clusterConfig.aksCniMode,
    archFilter: clusterConfig.archFilter,
    selectedInstanceId,
    workloads: workloads.slice(0, 200).map((w) => ({
      id: w.id.slice(0, 80),
      name: w.name.slice(0, 64),
      kind: w.kind,
      replicas: Math.max(0, Math.min(10000, Math.floor(w.replicas))),
      hpaMin: w.hpaMinReplicas,
      hpaMax: w.hpaMaxReplicas,
      cpu: Math.max(0, Math.round(w.cpuRequestMillicores)),
      mem: Math.max(0, Math.round(w.memoryRequestMiB)),
      cpuLim: w.cpuLimitMillicores,
      memLim: w.memoryLimitMiB,
    })),
    enabledDaemonSetIds: daemonSets.filter((d) => d.enabled).map((d) => d.id.slice(0, 80)),
    hiddenCost,
  };

  return LZString.compressToEncodedURIComponent(JSON.stringify(payload));
}

export function decodeShareState(encoded: string): {
  valid: boolean;
  state?: z.infer<typeof ShareableStateSchema>;
  workloads?: WorkloadSpec[];
  error?: string;
} {
  if (!encoded || encoded.length > MAX_COMPRESSED_CHARS) {
    return { valid: false, error: 'Share state missing or exceeds size limit.' };
  }

  try {
    const raw = decompressBoundedFromEncodedURIComponent(encoded, MAX_DECOMPRESSED_CHARS);
    if (!raw || raw.length > MAX_DECOMPRESSED_CHARS) {
      return { valid: false, error: 'Unable to decompress share state or payload too large.' };
    }
    const parsedJson: unknown = JSON.parse(raw);
    const result = ShareableStateSchema.safeParse(parsedJson);
    if (!result.success) {
      return { valid: false, error: 'Share state failed schema validation.' };
    }

    const totalPods = result.data.workloads.reduce((sum, w) => sum + w.replicas, 0);
    if (totalPods > 10_000) {
      return { valid: false, error: 'Share state exceeds 10,000 total pods limit.' };
    }

    const workloads: WorkloadSpec[] = result.data.workloads.map((item) => {
      const w: WorkloadSpec = {
        id: item.id,
        name: item.name,
        kind: item.kind,
        replicas: item.replicas,
        hpaMinReplicas: item.hpaMin,
        hpaMaxReplicas: item.hpaMax,
        cpuRequestMillicores: item.cpu,
        memoryRequestMiB: item.mem,
        cpuLimitMillicores: item.cpuLim,
        memoryLimitMiB: item.memLim,
        hasMissingRequests: item.cpu === 0 && item.mem === 0,
        hasMissingMemoryLimits: !item.memLim,
      };
      w.qosClass = classifyWorkloadQos(w);
      return w;
    });

    return { valid: true, state: result.data, workloads };
  } catch {
    return { valid: false, error: 'Malformed share state payload.' };
  }
}
