import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CatalogSchema,
  calculateAksAllocatable,
  calculateAksCpuReservedMillicores,
  calculateAksMemoryReservedMiB,
  calculateEksAllocatable,
  calculateEksCpuReservedMillicores,
  calculateEksMaxPods,
  calculateEksMemoryReservedMiB,
  calculateGenericAllocatable,
  calculateGkeAllocatable,
  calculateGkeCpuReservedMillicores,
  calculateGkeEarlierMemoryReservedMiB,
  estimateSubnetCidr,
  type VmInstance,
} from '../src/index.js';

const m5LargeMock: VmInstance = {
  id: 'aws:m5.large',
  cloud: 'aws',
  name: 'm5.large',
  slug: 'm5-large',
  family: 'm5',
  category: 'general-purpose',
  vcpus: 2,
  memoryMiB: 8192,
  arch: 'x86_64',
  nitro: true,
  maxENIs: 3,
  ipsPerENI: 10,
  hourlyOnDemandUsd: 0.096,
  spotDiscountPct: 60,
};

describe('Catalog JSON validation', () => {
  it('validates the seed catalog.json with >=70 real VM entries', () => {
    const catalogPath = path.resolve(
      import.meta.dirname,
      '../../../apps/web/public/data/v1/catalog.json',
    );
    const raw = JSON.parse(fs.readFileSync(catalogPath, 'utf-8')) as unknown;
    const parsed = CatalogSchema.parse(raw);
    expect(parsed.instances.length).toBeGreaterThanOrEqual(70);
    const aws = parsed.instances.filter((i) => i.cloud === 'aws');
    const gcp = parsed.instances.filter((i) => i.cloud === 'gcp');
    const azure = parsed.instances.filter((i) => i.cloud === 'azure');
    expect(aws.length).toBeGreaterThanOrEqual(40);
    expect(gcp.length).toBeGreaterThanOrEqual(15);
    expect(azure.length).toBeGreaterThanOrEqual(15);
  });
});

describe('AWS EKS Allocatable & VPC CNI Math', () => {
  it('matches official AWS EKS kube-reserved CPU golden cases', () => {
    expect(calculateEksCpuReservedMillicores(0)).toBe(0);
    expect(calculateEksCpuReservedMillicores(1)).toBe(60);
    expect(calculateEksCpuReservedMillicores(2)).toBe(70);
    expect(calculateEksCpuReservedMillicores(4)).toBe(80);
    expect(calculateEksCpuReservedMillicores(8)).toBe(90);
    expect(calculateEksCpuReservedMillicores(16)).toBe(110);
  });

  it('matches official AWS EKS kube-reserved memory golden case (29 pods -> 574 MiB)', () => {
    expect(calculateEksMemoryReservedMiB(29)).toBe(574);
    expect(calculateEksMemoryReservedMiB(17)).toBe(442);
    expect(calculateEksMemoryReservedMiB(110)).toBe(1465);
  });

  it('computes Standard ENI vs Prefix Delegation max pods and RAM tax', () => {
    const std = calculateEksMaxPods(m5LargeMock, 'standard-eni');
    expect(std.maxPods).toBe(29); // 3 * (10 - 1) + 2 = 29
    expect(std.maxVpcIpPods).toBe(27);

    const reservedOne = calculateEksMaxPods(m5LargeMock, 'standard-eni', { reservedEnis: 1 });
    expect(reservedOne.maxVpcIpPods).toBe(18);
    expect(reservedOne.maxPods).toBe(20);

    const pd = calculateEksMaxPods(m5LargeMock, 'prefix-delegation');
    expect(pd.maxPods).toBe(110); // capped at 110 for <30 vCPU

    const largeNitro = { ...m5LargeMock, vcpus: 32, maxENIs: 15, ipsPerENI: 30 };
    expect(calculateEksMaxPods(largeNitro, 'prefix-delegation').maxPods).toBe(250);

    const nonNitro = { ...m5LargeMock, nitro: false };
    const fallback = calculateEksMaxPods(nonNitro, 'prefix-delegation');
    expect(fallback.effectiveMode).toBe('standard-eni');
    expect(fallback.maxPods).toBe(29);

    const allocStd = calculateEksAllocatable(m5LargeMock, 'standard-eni');
    const allocPd = calculateEksAllocatable(m5LargeMock, 'prefix-delegation');
    expect(allocStd.allocatableCpuMillicores).toBe(1930);
    expect(allocStd.allocatableMemoryMiB).toBe(8192 - 574 - 100);
    expect(allocPd.prefixDelegationMemTaxMiB).toBe(1465 - 574);
  });

  it('estimates subnet CIDR sizes and /24 exhaustion accurately', () => {
    const small = estimateSubnetCidr(3, 40, 'standard-eni', 'aws');
    expect(small.exhaustsSlash24).toBe(false);
    expect(small.recommendedCidr).toBe('/26'); // 3 + 40 + 5 = 48 IPs <= 64

    const large = estimateSubnetCidr(10, 300, 'standard-eni', 'aws');
    expect(large.exhaustsSlash24).toBe(true);
    expect(large.recommendedCidr).toBe('/23');

    const pdNoWarm = estimateSubnetCidr(4, 160, 'prefix-delegation', 'aws', 0);
    expect(pdNoWarm.requiredPrivateIps).toBe(4 + 10 * 16 + 5);
    expect(pdNoWarm.prefixFragmentationRisk).toBe(true);

    const pdWithWarm = estimateSubnetCidr(4, 160, 'prefix-delegation', 'aws', 1);
    expect(pdWithWarm.warmBufferIps).toBe(64);
    expect(pdWithWarm.requiredPrivateIps).toBe(4 + 10 * 16 + 64 + 5);

    // Per-node /28 block calculation: 4 nodes with 17 pods each -> 4 * ceil(17/16) = 8 blocks (128 IPs)
    const pdPerNode = estimateSubnetCidr(4, 68, 'prefix-delegation', 'aws', 0, {
      perNodeVpcIpCounts: [17, 17, 17, 17],
    });
    expect(pdPerNode.requiredPrivateIps).toBe(4 + 8 * 16 + 5);

    // AKS overlay & GKE alias IPs do not consume primary node subnet IPs for pods
    const aksOverlay = estimateSubnetCidr(4, 200, 'standard-eni', 'azure', 0, {
      aksCniMode: 'azure-cni-overlay',
    });
    expect(aksOverlay.requiredPrivateIps).toBe(4 + 5);

    const aksNodeSubnet = estimateSubnetCidr(4, 200, 'standard-eni', 'azure', 0, {
      aksCniMode: 'azure-cni-node-subnet',
    });
    expect(aksNodeSubnet.requiredPrivateIps).toBe(4 + 200 + 5);

    const gkeAlias = estimateSubnetCidr(4, 200, 'standard-eni', 'gcp');
    expect(gkeAlias.requiredPrivateIps).toBe(4 + 4);
  });
});

describe('GCP GKE Allocatable Math', () => {
  it('computes GKE CPU reservation with 1060m shared-core and 1000m cap', () => {
    expect(calculateGkeCpuReservedMillicores({ vcpus: 2, sharedCore: true })).toBe(1060);
    expect(calculateGkeCpuReservedMillicores({ vcpus: 4 })).toBe(80);
    expect(calculateGkeCpuReservedMillicores({ vcpus: 1000 })).toBe(1000);
  });

  it('computes GKE tiered memory and modern pod-density cap for COS vs Ubuntu', () => {
    expect(calculateGkeEarlierMemoryReservedMiB(512)).toBe(255);
    expect(calculateGkeEarlierMemoryReservedMiB(16384)).toBe(2662); // 1+0.8+0.8 = 2.6 GiB = 2662 MiB
    expect(calculateGkeEarlierMemoryReservedMiB(262144)).toBe(12165); // 11.88 GiB = 12165 MiB

    const gkeVm: VmInstance = {
      ...m5LargeMock,
      id: 'gcp:n2-standard-4',
      cloud: 'gcp',
      name: 'n2-standard-4',
      vcpus: 4,
      memoryMiB: 16384,
    };
    const cos = calculateGkeAllocatable(gkeVm, 'cos', 110);
    const ubuntu = calculateGkeAllocatable(gkeVm, 'ubuntu', 110);
    expect(cos.kubeReservedMemoryMiB).toBe(15 * 110 + 500); // 2150 < 2662
    expect(ubuntu.kubeReservedMemoryMiB).toBe(15 * 110 + 700); // 2350 < 2662
  });
});

describe('Azure AKS & Generic Allocatable Math', () => {
  it('matches official Microsoft Learn AKS CPU curve exactly', () => {
    expect(calculateAksCpuReservedMillicores(1)).toBe(60);
    expect(calculateAksCpuReservedMillicores(2)).toBe(100);
    expect(calculateAksCpuReservedMillicores(4)).toBe(140);
    expect(calculateAksCpuReservedMillicores(8)).toBe(180);
    expect(calculateAksCpuReservedMillicores(16)).toBe(260);
    expect(calculateAksCpuReservedMillicores(32)).toBe(420);
    expect(calculateAksCpuReservedMillicores(64)).toBe(740);
  });

  it('computes AKS v1.29+ memory reservation and CNI max pods', () => {
    const aksVm: VmInstance = {
      ...m5LargeMock,
      id: 'azure:Standard_D4s_v5',
      cloud: 'azure',
      name: 'Standard_D4s_v5',
      vcpus: 4,
      memoryMiB: 16384,
    };
    const overlay = calculateAksAllocatable(aksVm, 'azure-cni-overlay');
    expect(overlay.maxPods).toBe(250);
    expect(overlay.kubeReservedMemoryMiB).toBe(
      calculateAksMemoryReservedMiB(16384, 250),
    );
    // 25% of 16384 MiB (~17180 MB) = ~4096 MiB < 5050 MB
    expect(overlay.kubeReservedMemoryMiB).toBeCloseTo(4096, -1);

    const nodeSubnet = calculateAksAllocatable(aksVm, 'azure-cni-node-subnet');
    expect(nodeSubnet.maxPods).toBe(30);
  });

  it('computes generic allocatable with user overrides', () => {
    const res = calculateGenericAllocatable(m5LargeMock, {
      kubeReservedCpuMillicores: 150,
      kubeReservedMemoryMiB: 512,
      systemReservedCpuMillicores: 50,
      systemReservedMemoryMiB: 256,
      evictionMemoryMiB: 100,
      maxPods: 110,
    });
    expect(res.allocatableCpuMillicores).toBe(1800);
    expect(res.allocatableMemoryMiB).toBe(8192 - 512 - 256 - 100);
    expect(res.maxPods).toBe(110);
  });
});
