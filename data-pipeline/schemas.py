from __future__ import annotations

from statistics import median
from typing import Dict, List, Literal, Optional
from pydantic import BaseModel, Field

PriceStatus = Literal["verified", "estimated", "manual", "unavailable"]


class RegionPricingOption(BaseModel):
    id: str
    label: str
    multiplier: float = Field(gt=0)
    priceStatus: PriceStatus
    sourceNote: str


class VmInstance(BaseModel):
    id: str
    cloud: Literal["aws", "gcp", "azure"]
    name: str
    slug: str
    family: str
    category: Literal[
        "burstable", "general-purpose", "compute-optimized", "memory-optimized"
    ]
    vcpus: float = Field(gt=0)
    memoryMiB: int = Field(gt=0)
    arch: Literal["x86_64", "arm64"]
    nitro: bool
    maxENIs: Optional[int] = Field(default=None, gt=0)
    ipsPerENI: Optional[int] = Field(default=None, gt=0)
    hourlyOnDemandUsd: float = Field(ge=0)
    spotDiscountPct: float = Field(ge=0, le=95)
    sharedCore: Optional[bool] = None
    currency: Optional[str] = "USD"
    priceStatus: Optional[PriceStatus] = None
    priceSource: Optional[str] = None
    priceUpdatedAt: Optional[str] = None


class CloudPricingDefaults(BaseModel):
    region: str
    controlPlaneHourlyUsd: float = Field(ge=0)
    eksExtendedSupportHourlyUsd: Optional[float] = Field(default=None, ge=0)
    publicIpv4HourlyUsd: Optional[float] = Field(default=None, ge=0)
    diskMonthlyPerGbUsd: float = Field(ge=0)
    natGatewayHourlyUsd: float = Field(ge=0)
    natGatewayPerGbUsd: float = Field(ge=0)
    crossAzPerGbUsd: float = Field(ge=0)
    loadBalancerHourlyUsd: float = Field(ge=0)


class DaemonSetPreset(BaseModel):
    id: str
    name: str
    cpuMillicores: int = Field(ge=0)
    memoryMiB: int = Field(ge=0)
    hostNetwork: bool
    enabledByDefault: bool
    description: str


class CatalogData(BaseModel):
    schemaVersion: str
    updatedAt: str
    sources: Dict[str, str]
    regions: Dict[str, List[RegionPricingOption]]
    cloudPricingDefaults: Dict[str, CloudPricingDefaults]
    daemonSets: List[DaemonSetPreset]
    instances: List[VmInstance] = Field(min_length=70)


def validate_catalog_diff(
    previous: CatalogData, updated: CatalogData
) -> List[str]:
    """
    Anomaly guardrails to prevent corrupted upstream bulk pricing feeds
    from overwriting the repository catalog:
    - Reject >30% drop in instance count
    - Reject >50% median hourly price swing
    """
    errors: List[str] = []

    if len(updated.instances) < len(previous.instances) * 0.7:
        errors.append(
            f"Instance count dropped by >30%: {len(previous.instances)} -> {len(updated.instances)}"
        )

    prev_prices = [vm.hourlyOnDemandUsd for vm in previous.instances if vm.hourlyOnDemandUsd > 0]
    next_prices = [vm.hourlyOnDemandUsd for vm in updated.instances if vm.hourlyOnDemandUsd > 0]

    if prev_prices and next_prices:
        prev_med = median(prev_prices)
        next_med = median(next_prices)
        if prev_med > 0 and abs(next_med - prev_med) / prev_med > 0.5:
            errors.append(
                f"Median hourly price shifted by >50%: {prev_med:.4f} -> {next_med:.4f}"
            )

    return errors
