import { z } from 'zod';

z.config({ jitless: true });

const PriceStatusSchema = z.enum(['verified', 'estimated', 'manual', 'unavailable']);

export const RegionPricingOptionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  multiplier: z.number().positive(),
  priceStatus: PriceStatusSchema,
  sourceNote: z.string().min(1),
});

export const VmInstanceSchema = z.object({
  id: z.string().min(1),
  cloud: z.enum(['aws', 'gcp', 'azure']),
  name: z.string().min(1),
  slug: z.string().min(1),
  family: z.string().min(1),
  category: z.enum(['burstable', 'general-purpose', 'compute-optimized', 'memory-optimized']),
  vcpus: z.number().positive(),
  memoryMiB: z.number().positive(),
  arch: z.enum(['x86_64', 'arm64']),
  nitro: z.boolean(),
  maxENIs: z.number().int().positive().optional(),
  ipsPerENI: z.number().int().positive().optional(),
  hourlyOnDemandUsd: z.number().nonnegative(),
  spotDiscountPct: z.number().min(0).max(95),
  sharedCore: z.boolean().optional(),
  currency: z.string().optional(),
  priceStatus: PriceStatusSchema.optional(),
  priceSource: z.string().optional(),
  priceUpdatedAt: z.string().optional(),
});

export const CloudPricingDefaultsSchema = z.object({
  region: z.string(),
  controlPlaneHourlyUsd: z.number().nonnegative(),
  eksExtendedSupportHourlyUsd: z.number().nonnegative().optional(),
  publicIpv4HourlyUsd: z.number().nonnegative().optional(),
  diskMonthlyPerGbUsd: z.number().nonnegative(),
  natGatewayHourlyUsd: z.number().nonnegative(),
  natGatewayPerGbUsd: z.number().nonnegative(),
  crossAzPerGbUsd: z.number().nonnegative(),
  loadBalancerHourlyUsd: z.number().nonnegative(),
});

export const CatalogSchema = z.object({
  schemaVersion: z.string(),
  updatedAt: z.string(),
  sources: z.record(z.string(), z.string()),
  regions: z.object({
    aws: z.array(RegionPricingOptionSchema).min(1),
    gcp: z.array(RegionPricingOptionSchema).min(1),
    azure: z.array(RegionPricingOptionSchema).min(1),
    generic: z.array(RegionPricingOptionSchema).min(1),
  }),
  cloudPricingDefaults: z.object({
    aws: CloudPricingDefaultsSchema,
    gcp: CloudPricingDefaultsSchema,
    azure: CloudPricingDefaultsSchema,
    generic: CloudPricingDefaultsSchema,
  }),
  daemonSets: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      cpuMillicores: z.number().nonnegative(),
      memoryMiB: z.number().nonnegative(),
      hostNetwork: z.boolean(),
      enabledByDefault: z.boolean(),
      description: z.string(),
    }),
  ),
  instances: z.array(VmInstanceSchema).min(70),
});
