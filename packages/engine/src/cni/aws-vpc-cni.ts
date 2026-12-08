import type { AksCniMode, CidrEstimate, EksCniMode, VmInstance } from '../types.js';

export interface EksMaxPodsResult {
  maxPods: number;
  maxVpcIpPods: number;
  standardEniMaxPods: number;
  prefixDelegationSupported: boolean;
  effectiveMode: EksCniMode;
  note: string;
}

/**
 * AWS EKS VPC CNI max-pods & VPC IP capacity calculation.
 * Official AWS references:
 * - Standard IPv4 mode: maxPods = (effectiveENIs * (ipsPerENI - 1)) + 2
 *   where effectiveENIs = max(1, maxENIs - reservedEnis).
 *   Note: +2 accounts for hostNetwork pods (aws-node + kube-proxy) which DO consume kubelet pod slots
 *   out of maxPods, while non-hostNetwork pods are ALSO bounded by secondary VPC IP slots:
 *   maxVpcIpPods = effectiveENIs * (ipsPerENI - 1).
 * - Prefix Delegation mode (Nitro instances): each secondary IP slot maps to a /28 prefix (16 IPs),
 *   capped at documented kubelet ceilings (110 for <30 vCPUs, 250 for >=30 vCPUs).
 */
export function calculateEksMaxPods(
  instance: Pick<VmInstance, 'vcpus' | 'nitro' | 'maxENIs' | 'ipsPerENI'>,
  mode: EksCniMode,
  options?: {
    customMaxPods?: number;
    reservedEnis?: number;
  },
): EksMaxPodsResult {
  const maxENIs = instance.maxENIs ?? 3;
  const ipsPerENI = instance.ipsPerENI ?? 6;
  const reservedEnis = Math.max(0, Math.min(maxENIs - 1, options?.reservedEnis ?? 0));
  const effectiveENIs = Math.max(1, maxENIs - reservedEnis);
  const customMaxPods = options?.customMaxPods;

  const standardVpcIpSlots = effectiveENIs * Math.max(1, ipsPerENI - 1);
  const standardEniMaxPods = Math.max(2, standardVpcIpSlots + 2);

  if (mode === 'standard-eni') {
    const capped =
      customMaxPods && customMaxPods > 0
        ? Math.min(standardEniMaxPods, customMaxPods)
        : standardEniMaxPods;
    return {
      maxPods: capped,
      maxVpcIpPods: standardVpcIpSlots,
      standardEniMaxPods,
      prefixDelegationSupported: instance.nitro,
      effectiveMode: 'standard-eni',
      note: `Standard VPC CNI (${effectiveENIs}/${maxENIs} ENIs active, ${reservedEnis} reserved): ${standardVpcIpSlots} VPC IP slots + 2 hostNetwork slots = ${standardEniMaxPods} max pods.`,
    };
  }

  if (!instance.nitro) {
    return {
      maxPods: standardEniMaxPods,
      maxVpcIpPods: standardVpcIpSlots,
      standardEniMaxPods,
      prefixDelegationSupported: false,
      effectiveMode: 'standard-eni',
      note: `Non-Nitro instance does not support Prefix Delegation; falling back to ${standardEniMaxPods} pods (${standardVpcIpSlots} VPC IPs).`,
    };
  }

  const rawPrefixVpcIpSlots = effectiveENIs * Math.max(1, ipsPerENI - 1) * 16;
  const rawPrefixMaxPods = rawPrefixVpcIpSlots + 2;
  const kubeletCeiling = instance.vcpus >= 30 ? 250 : 110;
  const effectiveCap = customMaxPods && customMaxPods > 0 ? customMaxPods : kubeletCeiling;
  const maxPods = Math.min(rawPrefixMaxPods, effectiveCap);

  return {
    maxPods,
    maxVpcIpPods: Math.min(rawPrefixVpcIpSlots, maxPods),
    standardEniMaxPods,
    prefixDelegationSupported: true,
    effectiveMode: 'prefix-delegation',
    note: `Prefix Delegation (/28 blocks on Nitro, ${effectiveENIs}/${maxENIs} ENIs): ${rawPrefixVpcIpSlots} IP slots, kubelet capped at ${effectiveCap}.`,
  };
}

/**
 * Estimates private IPv4 consumption, warm-pool buffer, and minimum subnet CIDR size.
 * Accounts for 5 AWS/Azure-reserved IPs per subnet or 4 GCP-reserved IPs per subnet.
 */
export function estimateSubnetCidr(
  nodeCount: number,
  totalVpcIpPods: number,
  mode: EksCniMode,
  cloud: 'aws' | 'gcp' | 'azure' | 'generic',
  warmPrefixTarget = 1,
  options?: {
    aksCniMode?: AksCniMode;
    perNodeVpcIpCounts?: number[];
  },
): CidrEstimate {
  const reservedPerSubnet = cloud === 'aws' || cloud === 'azure' ? 5 : 4;
  let requiredPrivateIps: number;
  let warmBufferIps = 0;
  let prefixFragmentationRisk = false;
  let note: string;

  if (cloud === 'aws' && mode === 'prefix-delegation') {
    const activePrefixBlocks =
      options?.perNodeVpcIpCounts && options.perNodeVpcIpCounts.length > 0
        ? options.perNodeVpcIpCounts.reduce(
            (sum, count) => sum + Math.ceil(Math.max(0, count) / 16),
            0,
          )
        : Math.ceil(Math.max(0, totalVpcIpPods) / 16);
    const warmBlocks = nodeCount * Math.max(0, Math.min(5, warmPrefixTarget));
    warmBufferIps = warmBlocks * 16;
    requiredPrivateIps = nodeCount + activePrefixBlocks * 16 + warmBufferIps + reservedPerSubnet;
    prefixFragmentationRisk = nodeCount > 0;
    note = `${nodeCount} primary node IPs + ${activePrefixBlocks} per-node active /28 blocks + ${warmBlocks} warm /28 blocks (${warmBufferIps} buffer IPs) + ${reservedPerSubnet} AWS-reserved IPs. Requires contiguous /28 blocks in subnet.`;
  } else if (
    cloud === 'gcp' ||
    (cloud === 'azure' && options?.aksCniMode && options.aksCniMode !== 'azure-cni-node-subnet')
  ) {
    // GKE VPC-native Alias IPs and AKS CNI Overlay / Kubenet isolate pod CIDRs from the node VNet/subnet.
    requiredPrivateIps = nodeCount + reservedPerSubnet;
    note = `${nodeCount} node primary IPs + ${reservedPerSubnet} cloud-reserved IPs (pods use secondary/overlay pod CIDR, 0 primary node-subnet IPs).`;
  } else {
    requiredPrivateIps = nodeCount + totalVpcIpPods + reservedPerSubnet;
    note = `${nodeCount} node primary IPs + ${totalVpcIpPods} non-hostNetwork pod IPs + ${reservedPerSubnet} cloud-reserved IPs.`;
  }

  let chosenPrefix = 28;
  for (let prefix = 28; prefix >= 16; prefix -= 1) {
    const totalIps = 2 ** (32 - prefix);
    if (totalIps >= requiredPrivateIps) {
      chosenPrefix = prefix;
      break;
    }
    chosenPrefix = 16;
  }

  const totalIpsInCidr = 2 ** (32 - chosenPrefix);
  const usableIps = Math.max(0, totalIpsInCidr - reservedPerSubnet);
  const slash24Usable = 256 - reservedPerSubnet;

  return {
    requiredPrivateIps,
    warmBufferIps,
    recommendedCidr: `/${chosenPrefix}`,
    recommendedCidrUsableIps: usableIps,
    exhaustsSlash24: requiredPrivateIps > 256,
    prefixFragmentationRisk,
    note: `${note} Exceeds /24 (${slash24Usable} usable)? ${requiredPrivateIps > 256 ? 'YES' : 'No'}.`,
  };
}
