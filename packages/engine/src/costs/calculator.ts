import type {
  CloudPricingDefaults,
  ClusterConfig,
  CostBreakdown,
  HiddenCostConfig,
  PriceProvenance,
  PriceStatus,
  RegionPricingOption,
  VmInstance,
} from '../types.js';

export const HOURS_PER_MONTH = 730;

export function isInstancePricingUnavailable(
  instance: Pick<VmInstance, 'hourlyOnDemandUsd' | 'priceStatus'>,
): boolean {
  return (
    !Number.isFinite(instance.hourlyOnDemandUsd) ||
    instance.hourlyOnDemandUsd <= 0 ||
    instance.priceStatus === 'unavailable'
  );
}

export function formatHourlyPrice(
  hourlyUsd: number,
  status: PriceStatus,
  currency = 'USD',
): string {
  if (status === 'unavailable' || !Number.isFinite(hourlyUsd)) {
    return 'N/A';
  }
  return `${currency} $${hourlyUsd.toFixed(4)}/hr`;
}

export function formatMonthlyCompute(
  computeMonthlyUsd: number,
  status: PriceStatus,
  decimals = 0,
): string {
  if (status === 'unavailable' || !Number.isFinite(computeMonthlyUsd)) {
    return 'Unpriced';
  }
  return `$${computeMonthlyUsd.toFixed(decimals)}`;
}

export function formatMonthlyTotal(
  totalMonthlyUsd: number,
  status: PriceStatus,
  decimals = 0,
): string {
  if (status === 'unavailable' || !Number.isFinite(totalMonthlyUsd)) {
    return 'N/A';
  }
  return `$${totalMonthlyUsd.toFixed(decimals)}`;
}

export function resolvePriceProvenance(
  instance: VmInstance,
  clusterConfig: ClusterConfig,
  regionOption?: RegionPricingOption,
): PriceProvenance {
  const region = regionOption?.id ?? clusterConfig.region;
  const multiplier = regionOption?.multiplier ?? 1;

  if (
    clusterConfig.customHourlyPriceUsd !== undefined &&
    Number.isFinite(clusterConfig.customHourlyPriceUsd) &&
    clusterConfig.customHourlyPriceUsd >= 0
  ) {
    return {
      cloud: clusterConfig.cloud,
      region,
      currency: instance.currency ?? 'USD',
      pricingModel: 'Manual Override',
      effectiveHourlyUsd: clusterConfig.customHourlyPriceUsd,
      status: 'manual',
      source: 'User manual hourly rate override',
      updatedAt: instance.priceUpdatedAt ?? new Date().toISOString().slice(0, 10),
    };
  }

  if (isInstancePricingUnavailable(instance)) {
    return {
      cloud: clusterConfig.cloud,
      region,
      currency: instance.currency ?? 'USD',
      pricingModel: 'On-Demand',
      effectiveHourlyUsd: 0,
      status: 'unavailable',
      source: instance.priceSource ?? 'Price unavailable in catalog',
      updatedAt: instance.priceUpdatedAt ?? 'unknown',
    };
  }

  const regionalOnDemand = instance.hourlyOnDemandUsd * multiplier;
  const effectiveDiscount = clusterConfig.useSpot
    ? (clusterConfig.spotDiscountOverridePct ?? instance.spotDiscountPct)
    : 0;
  const clampedDiscount = Math.max(0, Math.min(90, effectiveDiscount));
  const effectiveHourlyUsd = regionalOnDemand * (1 - clampedDiscount / 100);

  const baseStatus = instance.priceStatus ?? 'estimated';
  const regionStatus = regionOption?.priceStatus ?? baseStatus;
  const combinedStatus = clusterConfig.useSpot
    ? 'estimated'
    : baseStatus === 'estimated' || regionStatus === 'estimated'
      ? 'estimated'
      : regionStatus;

  return {
    cloud: clusterConfig.cloud,
    region,
    currency: instance.currency ?? 'USD',
    pricingModel: clusterConfig.useSpot ? 'Spot (User Discount)' : 'On-Demand',
    effectiveHourlyUsd: Math.round(effectiveHourlyUsd * 10000) / 10000,
    status: combinedStatus,
    source: regionOption?.sourceNote
      ? `${instance.priceSource ?? 'Catalog'} • ${regionOption.sourceNote}`
      : (instance.priceSource ?? 'Reference Catalog'),
    updatedAt: instance.priceUpdatedAt ?? '2026-12-08',
  };
}

export function calculateMonthlyCosts(
  instance: VmInstance,
  nodeCount: number,
  clusterConfig: ClusterConfig,
  hiddenConfig: HiddenCostConfig,
  pricingDefaults: CloudPricingDefaults,
  regionOption?: RegionPricingOption,
): { costs: CostBreakdown; provenance: PriceProvenance } {
  const provenance = resolvePriceProvenance(instance, clusterConfig, regionOption);
  const hours = Math.max(1, Math.min(744, hiddenConfig.operatingHoursPerMonth || HOURS_PER_MONTH));

  const computeMonthlyUsd = round2(nodeCount * provenance.effectiveHourlyUsd * hours);

  const isAksFree = clusterConfig.cloud === 'azure' && hiddenConfig.aksFreeTier;
  const controlPlaneHourly =
    clusterConfig.cloud === 'aws' && hiddenConfig.eksExtendedSupport
      ? (pricingDefaults.eksExtendedSupportHourlyUsd ?? 0.6)
      : pricingDefaults.controlPlaneHourlyUsd;

  const controlPlaneMonthlyUsd =
    hiddenConfig.includeControlPlane && !isAksFree && clusterConfig.cloud !== 'generic'
      ? round2(controlPlaneHourly * hours)
      : 0;

  const diskMonthlyUsd =
    clusterConfig.cloud === 'generic'
      ? 0
      : round2(
          nodeCount *
            Math.max(0, hiddenConfig.rootDiskGbPerNode) *
            pricingDefaults.diskMonthlyPerGbUsd,
        );

  const natHourlyUsd =
    Math.max(0, hiddenConfig.natGatewayCount) * pricingDefaults.natGatewayHourlyUsd * hours;

  const rawNatTrafficUsd =
    Math.max(0, hiddenConfig.natTrafficGbPerMonth) * pricingDefaults.natGatewayPerGbUsd;
  const s3Share = Math.max(0, Math.min(100, hiddenConfig.s3DynamoTrafficSharePct)) / 100;
  const natEndpointSavingsUsd =
    clusterConfig.cloud === 'aws' && hiddenConfig.enableVpcGatewayEndpoint
      ? round2(rawNatTrafficUsd * s3Share)
      : 0;
  const netNatTrafficUsd = round2(Math.max(0, rawNatTrafficUsd - natEndpointSavingsUsd));
  const natGatewayMonthlyUsd = round2(natHourlyUsd + netNatTrafficUsd);

  const rawCrossAzUsd =
    Math.max(0, hiddenConfig.crossAzTrafficGbPerMonth) * pricingDefaults.crossAzPerGbUsd;
  const azAwareSavingsUsd = hiddenConfig.enableAzAwareRouting ? round2(rawCrossAzUsd * 0.8) : 0;
  const crossAzMonthlyUsd = round2(Math.max(0, rawCrossAzUsd - azAwareSavingsUsd));

  const loadBalancerMonthlyUsd = round2(
    Math.max(0, hiddenConfig.loadBalancerCount) * pricingDefaults.loadBalancerHourlyUsd * hours,
  );

  const publicIpv4Hourly = pricingDefaults.publicIpv4HourlyUsd ?? 0.005;
  const publicIpv4MonthlyUsd =
    clusterConfig.cloud === 'generic'
      ? 0
      : round2(Math.max(0, hiddenConfig.publicIpv4Count) * publicIpv4Hourly * hours);

  const hiddenTotalMonthlyUsd = round2(
    controlPlaneMonthlyUsd +
      diskMonthlyUsd +
      natGatewayMonthlyUsd +
      crossAzMonthlyUsd +
      loadBalancerMonthlyUsd +
      publicIpv4MonthlyUsd,
  );

  const totalMonthlyUsd = round2(computeMonthlyUsd + hiddenTotalMonthlyUsd);

  const publishedRatesTotalUsd = round2(
    computeMonthlyUsd +
      controlPlaneMonthlyUsd +
      diskMonthlyUsd +
      natHourlyUsd +
      loadBalancerMonthlyUsd +
      publicIpv4MonthlyUsd,
  );
  const estimatedUsageTotalUsd = round2(netNatTrafficUsd + crossAzMonthlyUsd);

  return {
    provenance,
    costs: {
      computeMonthlyUsd,
      controlPlaneMonthlyUsd,
      diskMonthlyUsd,
      natGatewayMonthlyUsd,
      natEndpointSavingsUsd,
      crossAzMonthlyUsd,
      azAwareSavingsUsd,
      loadBalancerMonthlyUsd,
      publicIpv4MonthlyUsd,
      hiddenTotalMonthlyUsd,
      totalMonthlyUsd,
      publishedRatesTotalUsd,
      estimatedUsageTotalUsd,
      excludedCostsNote:
        'Excludes internet egress, CloudWatch/observability ingestion, persistent data volumes (PVCs), enterprise EDP/CUD discounts, and LCU/GB ALB traffic charges.',
    },
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
