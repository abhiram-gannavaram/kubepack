import httpx
import pytest

from fetch_pricing import (
    CATALOG_PATH,
    apply_price_updates,
    compute_gcp_instance_prices,
    extract_aws_linux_ondemand_prices,
    extract_azure_linux_ondemand_prices,
    extract_gcp_family_unit_rates,
    fetch_gcp_prices,
)
from schemas import CatalogData, validate_catalog_diff


def test_seed_catalog_validates_against_pydantic() -> None:
    assert CATALOG_PATH.exists()
    catalog = CatalogData.model_validate_json(CATALOG_PATH.read_text(encoding="utf-8"))
    assert len(catalog.instances) >= 70
    assert "aws" in catalog.regions
    assert "gcp" in catalog.regions
    assert "azure" in catalog.regions


def test_extract_aws_linux_ondemand_prices() -> None:
    sample_aws = {
        "products": {
            "SKU_GOOD": {
                "attributes": {
                    "operatingSystem": "Linux",
                    "tenancy": "Shared",
                    "preInstalledSw": "NA",
                    "capacitystatus": "Used",
                    "instanceType": "m7g.xlarge",
                }
            },
            "SKU_WIN": {
                "attributes": {
                    "operatingSystem": "Windows",
                    "tenancy": "Shared",
                    "preInstalledSw": "NA",
                    "instanceType": "m7g.xlarge",
                }
            },
        },
        "terms": {
            "OnDemand": {
                "SKU_GOOD": {
                    "T1": {
                        "priceDimensions": {
                            "D1": {"unit": "Hrs", "pricePerUnit": {"USD": "0.1632"}}
                        }
                    }
                },
                "SKU_WIN": {
                    "T2": {
                        "priceDimensions": {
                            "D2": {"unit": "Hrs", "pricePerUnit": {"USD": "0.3500"}}
                        }
                    }
                },
            }
        },
    }

    parsed = extract_aws_linux_ondemand_prices(sample_aws)
    assert parsed == {"m7g.xlarge": pytest.approx(0.1632)}


def test_extract_azure_linux_ondemand_prices() -> None:
    sample_azure = {
        "Items": [
            {
                "type": "Consumption",
                "currencyCode": "USD",
                "unitOfMeasure": "1 Hour",
                "productName": "Virtual Machines Dv5 Series",
                "skuName": "D4s v5",
                "armSkuName": "Standard_D4s_v5",
                "retailPrice": 0.192,
            },
            {
                "type": "Consumption",
                "currencyCode": "USD",
                "unitOfMeasure": "1 Hour",
                "productName": "Virtual Machines Dv5 Series Windows",
                "skuName": "D4s v5 Spot",
                "armSkuName": "Standard_D4s_v5",
                "retailPrice": 0.05,
            },
        ]
    }
    parsed = extract_azure_linux_ondemand_prices(sample_azure)
    assert parsed == {"Standard_D4s_v5": pytest.approx(0.192)}


def test_extract_gcp_compute_prices_and_missing_key_fallback() -> None:
    catalog = CatalogData.model_validate_json(CATALOG_PATH.read_text(encoding="utf-8"))
    sample_skus = [
        {
            "description": "N2 Instance Core running in Americas",
            "category": {"resourceFamily": "Compute", "usageType": "OnDemand", "resourceGroup": "CPU"},
            "serviceRegions": ["us-central1"],
            "pricingInfo": [
                {"pricingExpression": {"tieredRates": [{"unitPrice": {"units": "0", "nanos": 31611000}}]}}
            ],
        },
        {
            "description": "N2 Instance Ram running in Americas",
            "category": {"resourceFamily": "Compute", "usageType": "OnDemand", "resourceGroup": "RAM"},
            "serviceRegions": ["us-central1"],
            "pricingInfo": [
                {"pricingExpression": {"tieredRates": [{"unitPrice": {"units": "0", "nanos": 4237000}}]}}
            ],
        },
    ]
    unit_rates = extract_gcp_family_unit_rates(sample_skus, region="us-central1")
    gcp_prices = compute_gcp_instance_prices(catalog.instances, unit_rates)
    # n2-standard-4 = 4 * 0.031611 + 16 * 0.004237 = 0.1942
    assert gcp_prices["n2-standard-4"] == pytest.approx(0.1942, abs=0.0005)

    # Without GCP_BILLING_API_KEY, fetch_gcp_prices preserves existing catalog gracefully
    with httpx.Client() as client:
        assert fetch_gcp_prices(client, catalog.instances, api_key=None) == {}


def test_anomaly_guard_rejects_large_price_swing() -> None:
    catalog = CatalogData.model_validate_json(CATALOG_PATH.read_text(encoding="utf-8"))
    corrupted = catalog.model_copy(
        update={
            "instances": [
                vm.model_copy(update={"hourlyOnDemandUsd": vm.hourlyOnDemandUsd * 10})
                for vm in catalog.instances
            ]
        }
    )
    errors = validate_catalog_diff(catalog, corrupted)
    assert any("Median hourly price shifted by >50%" in e for e in errors)


def test_apply_price_updates_updates_matching_vms() -> None:
    catalog = CatalogData.model_validate_json(CATALOG_PATH.read_text(encoding="utf-8"))
    updated = apply_price_updates(
        catalog,
        aws_prices={"m7g.xlarge": 0.17},
        azure_prices={"Standard_D4s_v5": 0.2},
        gcp_prices={"n2-standard-4": 0.195},
    )
    m7g = next(vm for vm in updated.instances if vm.name == "m7g.xlarge")
    d4s = next(vm for vm in updated.instances if vm.name == "Standard_D4s_v5")
    n2 = next(vm for vm in updated.instances if vm.name == "n2-standard-4")
    assert m7g.hourlyOnDemandUsd == 0.17
    assert d4s.hourlyOnDemandUsd == 0.2
    assert n2.hourlyOnDemandUsd == 0.195
    assert n2.priceStatus == "verified"
