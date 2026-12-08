# Cloud Pricing Sources & Redistribution Attribution

KubePack publishes normalized, point-in-time reference pricing in [`apps/web/public/data/v1/catalog.json`](../apps/web/public/data/v1/catalog.json) refreshed via [`data-pipeline/fetch_pricing.py`](../data-pipeline/fetch_pricing.py).

## Official Data Sources

| Provider | Reference Region | Mechanism | Provenance Status | License / Terms |
|---|---|---|---|---|
| **AWS EC2 / EKS** | `us-east-1` | Public unauthenticated [AWS Price List Bulk API](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/index.json) + `awslabs/amazon-eks-ami` ENI limits | `verified` (reference `us-east-1`); other AWS regions `estimated` via multiplier | Public AWS pricing data; `awslabs/amazon-eks-ami` Apache-2.0 |
| **Microsoft Azure VM / AKS** | `eastus` | Public unauthenticated [Azure Retail Prices API](https://prices.azure.com/api/retail/prices) | `verified` (reference `eastus`); other Azure regions `estimated` via multiplier | Public Microsoft Azure retail pricing API |
| **Google Cloud Compute Engine / GKE** | `us-central1` | Reference catalog JSON, programmatically refreshable via [Google Cloud Billing Catalog API](https://cloudbilling.googleapis.com/v1/services/6F81-5844-456A/skus) when `GCP_BILLING_API_KEY` is configured | `estimated` until refreshed with `GCP_BILLING_API_KEY` (`verified` once matched) | Public Google Cloud SKU pricing metadata (requires free GCP API key) |

## Transparency & Disclaimers
- Every simulated result displays its **region**, **currency (`USD`)**, **pricing model** (`On-Demand`, `Spot (User Discount)`, or `Manual Override`), **status** (`verified`, `estimated`, `manual`, or `unavailable`), **source**, and **last updated timestamp**.
- Cross-AZ transfer rates follow each provider's published billing unit: AWS models round-trip cross-AZ transfer (`\$0.02/GB` = `\$0.01` egress + `\$0.01` ingress), whereas GCP and Azure use their per-direction cross-zone transfer rate (`\$0.01/GB`) when single-direction cross-AZ traffic volume is entered.
- Spot prices are modeled via user-adjustable percentage discounts (default ~60–65% off On-Demand) and are **never** guaranteed spot market quotes.
- Users should always verify final quotes in their own cloud billing console or with Enterprise Discount / CUD agreements.
