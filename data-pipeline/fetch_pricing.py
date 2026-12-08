from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
from typing import Any, Dict, List, Optional

import httpx

from schemas import CatalogData, VmInstance, validate_catalog_diff

AWS_EC2_REGION_URL = (
    "https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/current/us-east-1/index.json"
)
AZURE_RETAIL_URL = "https://prices.azure.com/api/retail/prices"
# Official Google Cloud Billing Catalog API (Compute Engine service ID: 6F81-5844-456A)
GCP_BILLING_SKUS_URL = (
    "https://cloudbilling.googleapis.com/v1/services/6F81-5844-456A/skus"
)

CATALOG_PATH = (
    Path(__file__).resolve().parent.parent
    / "apps"
    / "web"
    / "public"
    / "data"
    / "v1"
    / "catalog.json"
)


def extract_aws_linux_ondemand_prices(offer_json: Dict[str, Any]) -> Dict[str, float]:
    """
    Normalizes an AWS Price List Bulk EC2 JSON response into {instanceType: hourlyUsd}
    for Shared-tenancy Linux On-Demand instances without pre-installed SQL.
    """
    products = offer_json.get("products", {})
    terms = offer_json.get("terms", {}).get("OnDemand", {})
    prices: Dict[str, float] = {}

    for sku, product in products.items():
        attrs = product.get("attributes", {})
        if (
            attrs.get("operatingSystem") != "Linux"
            or attrs.get("tenancy") != "Shared"
            or attrs.get("preInstalledSw") != "NA"
            or attrs.get("capacitystatus") not in (None, "Used")
        ):
            continue

        instance_type = attrs.get("instanceType")
        if not instance_type:
            continue

        sku_terms = terms.get(sku, {})
        for term in sku_terms.values():
            for dim in term.get("priceDimensions", {}).values():
                if dim.get("unit") == "Hrs":
                    usd_str = dim.get("pricePerUnit", {}).get("USD")
                    if usd_str is not None:
                        val = float(usd_str)
                        if val > 0:
                            prices[instance_type] = val
                            break

    return prices


def extract_azure_linux_ondemand_prices(payload: Dict[str, Any]) -> Dict[str, float]:
    """
    Normalizes an Azure Retail Prices API JSON page into {armSkuName: hourlyUsd}
    for Linux Consumption (On-Demand) VMs excluding Spot/Low Priority/Windows.
    """
    prices: Dict[str, float] = {}
    for item in payload.get("Items", []):
        if (
            item.get("type") == "Consumption"
            and item.get("currencyCode") == "USD"
            and item.get("unitOfMeasure") == "1 Hour"
        ):
            product_name = str(item.get("productName", ""))
            sku_name = str(item.get("skuName", ""))
            arm_sku = item.get("armSkuName")
            if (
                "Windows" in product_name
                or "Spot" in sku_name
                or "Low Priority" in sku_name
                or not arm_sku
            ):
                continue
            rate = float(item.get("retailPrice", 0))
            if rate > 0:
                prices[str(arm_sku)] = rate
    return prices


def extract_gcp_family_unit_rates(
    skus: List[Dict[str, Any]],
    region: str = "us-central1",
) -> Dict[str, Dict[str, float]]:
    """
    Extracts per-vCPU-hour and per-GiB-hour OnDemand Compute Engine unit prices
    from Google Cloud Billing Catalog SKUs for a target region.
    Returns {family_prefix: {"cpu": usd_per_vcpu_hr, "ram": usd_per_gib_hr}}.
    """
    rates: Dict[str, Dict[str, float]] = {}
    family_map = {
        "e2 instance": "e2",
        "n2 instance": "n2",
        "n2d amd instance": "n2d",
        "c3 instance": "c3",
        "t2a arm instance": "t2a",
    }

    for sku in skus:
        category = sku.get("category", {})
        if (
            category.get("resourceFamily") != "Compute"
            or category.get("usageType") != "OnDemand"
        ):
            continue
        regions = sku.get("serviceRegions", [])
        if region not in regions:
            continue

        desc = str(sku.get("description", "")).lower()
        matched_family: Optional[str] = None
        for prefix, fam in family_map.items():
            if prefix in desc:
                matched_family = fam
                break
        if not matched_family:
            continue

        pricing_info = sku.get("pricingInfo", [])
        if not pricing_info:
            continue
        expr = pricing_info[0].get("pricingExpression", {})
        tiered = expr.get("tieredRates", [])
        if not tiered:
            continue
        unit_price = tiered[0].get("unitPrice", {})
        units = float(unit_price.get("units", 0))
        nanos = float(unit_price.get("nanos", 0))
        usd = units + nanos / 1_000_000_000.0
        if usd <= 0:
            continue

        resource_group = str(category.get("resourceGroup", "")).lower()
        fam_entry = rates.setdefault(matched_family, {})
        if "core" in desc or resource_group == "cpu":
            fam_entry["cpu"] = usd
        elif "ram" in desc or resource_group == "ram":
            fam_entry["ram"] = usd

    return rates


def compute_gcp_instance_prices(
    instances: List[VmInstance],
    unit_rates: Dict[str, Dict[str, float]],
) -> Dict[str, float]:
    computed: Dict[str, float] = {}
    for vm in instances:
        if vm.cloud != "gcp" or vm.sharedCore:
            continue
        fam = unit_rates.get(vm.family)
        if not fam or "cpu" not in fam or "ram" not in fam:
            continue
        hourly = vm.vcpus * fam["cpu"] + (vm.memoryMiB / 1024.0) * fam["ram"]
        if hourly > 0:
            computed[vm.name] = round(hourly, 4)
    return computed


def fetch_aws_prices(client: httpx.Client) -> Dict[str, float]:
    resp = client.get(AWS_EC2_REGION_URL, timeout=60.0)
    resp.raise_for_status()
    return extract_aws_linux_ondemand_prices(resp.json())


def fetch_azure_prices(client: httpx.Client, target_names: set[str]) -> Dict[str, float]:
    prices: Dict[str, float] = {}
    odata = (
        "serviceName eq 'Virtual Machines' and armRegionName eq 'eastus' "
        "and priceType eq 'Consumption'"
    )
    next_url: Optional[str] = f"{AZURE_RETAIL_URL}?$filter={odata}"
    pages = 0
    while next_url and pages < 25:
        resp = client.get(next_url, timeout=30.0)
        resp.raise_for_status()
        data = resp.json()
        page_prices = extract_azure_linux_ondemand_prices(data)
        for k, v in page_prices.items():
            if k in target_names:
                prices[k] = v
        if target_names.issubset(prices.keys()):
            break
        next_url = data.get("NextPageLink")
        pages += 1
    return prices


def fetch_gcp_prices(
    client: httpx.Client,
    instances: List[VmInstance],
    api_key: Optional[str] = None,
) -> Dict[str, float]:
    """
    Fetches official Google Cloud Billing Catalog SKUs when GCP_BILLING_API_KEY is configured.
    Returns empty dict gracefully if unauthenticated so last-known valid catalog is preserved.
    """
    key = api_key or os.environ.get("GCP_BILLING_API_KEY")
    if not key:
        return {}

    skus: List[Dict[str, Any]] = []
    page_token: Optional[str] = None
    pages = 0
    while pages < 15:
        params: Dict[str, str] = {"key": key, "currencyCode": "USD"}
        if page_token:
            params["pageToken"] = page_token
        resp = client.get(GCP_BILLING_SKUS_URL, params=params, timeout=30.0)
        resp.raise_for_status()
        data = resp.json()
        skus.extend(data.get("skus", []))
        page_token = data.get("nextPageToken")
        if not page_token:
            break
        pages += 1

    unit_rates = extract_gcp_family_unit_rates(skus, region="us-central1")
    return compute_gcp_instance_prices(instances, unit_rates)


def apply_price_updates(
    catalog: CatalogData,
    aws_prices: Dict[str, float],
    azure_prices: Dict[str, float],
    gcp_prices: Optional[Dict[str, float]] = None,
) -> CatalogData:
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    gcp_map = gcp_prices or {}
    updated_instances = []
    for vm in catalog.instances:
        copy = vm.model_copy()
        if vm.cloud == "aws" and vm.name in aws_prices:
            copy.hourlyOnDemandUsd = round(aws_prices[vm.name], 4)
            copy.priceStatus = "verified"
            copy.priceSource = "AWS Price List Bulk API (us-east-1 Linux On-Demand)"
            copy.priceUpdatedAt = now_iso
        elif vm.cloud == "azure" and vm.name in azure_prices:
            copy.hourlyOnDemandUsd = round(azure_prices[vm.name], 4)
            copy.priceStatus = "verified"
            copy.priceSource = "Azure Retail Prices API (eastus Linux On-Demand)"
            copy.priceUpdatedAt = now_iso
        elif vm.cloud == "gcp" and vm.name in gcp_map:
            copy.hourlyOnDemandUsd = round(gcp_map[vm.name], 4)
            copy.priceStatus = "verified"
            copy.priceSource = "Google Cloud Billing Catalog API (us-central1 On-Demand)"
            copy.priceUpdatedAt = now_iso
        updated_instances.append(copy)

    return catalog.model_copy(
        update={
            "updatedAt": now_iso,
            "instances": updated_instances,
        }
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Refresh KubePack cloud pricing catalog.")
    parser.add_argument("--dry-run", action="store_true", help="Validate without writing disk.")
    parser.add_argument(
        "--catalog", type=Path, default=CATALOG_PATH, help="Path to catalog.json"
    )
    args = parser.parse_args()

    previous = CatalogData.model_validate_json(args.catalog.read_text(encoding="utf-8"))
    azure_targets = {vm.name for vm in previous.instances if vm.cloud == "azure"}

    with httpx.Client() as client:
        aws_prices = fetch_aws_prices(client)
        azure_prices = fetch_azure_prices(client, azure_targets)
        gcp_prices = fetch_gcp_prices(client, previous.instances)

    updated = apply_price_updates(previous, aws_prices, azure_prices, gcp_prices)
    diff_errors = validate_catalog_diff(previous, updated)
    if diff_errors:
        raise RuntimeError(f"Catalog anomaly check failed: {'; '.join(diff_errors)}")

    if args.dry_run:
        print(
            f"[dry-run] Validated {len(updated.instances)} instances "
            f"(matched {len(aws_prices)} AWS, {len(azure_prices)} Azure, {len(gcp_prices)} GCP)."
        )
        return 0

    args.catalog.write_text(
        json.dumps(updated.model_dump(exclude_none=True), indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"Updated {args.catalog} with {len(updated.instances)} validated instances.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
