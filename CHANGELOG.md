# Changelog

All notable changes to **KubePack** are documented in this file.

## [0.1.2] - 2026-12-08 (Security Hardening & Discovery)

### Security
- **Strict Hash-Based CSP & Isolation ([PR #12](https://github.com/abhiram-gannavaram/kubepack/pull/12)):** Eliminated `'unsafe-inline'` from `script-src` and `style-src` using build-time SHA-256 hash generation (`scripts/generate-csp-headers.mjs`), replaced inline `style=` in `NodePackSvg.tsx` with Tailwind utility classes, added `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Resource-Policy: same-origin`, escaped `<` in JSON-LD script blocks, and disabled `zod` v4 `Function('')` JIT checks (`z.config({ jitless: true })`).
- **Aggregate Pod Cap & Workflow Hardening ([PR #12](https://github.com/abhiram-gannavaram/kubepack/pull/12)):** Added `MAX_TOTAL_SIMULATED_PODS = 10_000` across multi-workload simulations, hardened all GitHub Actions workflows with top-level `permissions: {}` and `persist-credentials: false`, removed `--force` push in `update-pricing.yml`, added weekly OpenSSF Scorecard + OSV-Scanner + Gitleaks workflow (`.github/workflows/security-scan.yml`), enabled GitHub Dependabot alerts / security updates / Private Vulnerability Reporting, and closed stale failing major Dependabot PRs (#3–#7).
- **SAST & Passive DAST Automation:** Added **CodeQL** static analysis for `javascript-typescript` and `python` (`.github/workflows/codeql.yml`) and conservative **OWASP ZAP** passive baseline scanning workflow (`.github/workflows/zap-baseline.yml`), plus full incident response runbook in `SECURITY.md`.

### SEO & Privacy Transparency
- Normalized canonical `<link rel="canonical">` and JSON-LD URLs to trailing-slash format matching `sitemap-0.xml` and Cloudflare `308` redirects.
- Differentiated product positioning as **KubePack — Kubernetes Capacity & Cloud Cost Simulator**.
- Updated `robots.txt` to allow search engine crawlers (`Googlebot`, `Bingbot`, `OAI-SearchBot`, `PerplexityBot`) while disallowing AI training scrapers (`GPTBot`, `CCBot`, `Google-Extended`), added Google Search Console verification tag, and added data provenance/limitation disclosures on `/[cloud]/[instance]/` and aggregate Cloudflare edge analytics disclosure on `/privacy/`.

## [0.1.1] - 2026-12-08

### Fixed
- **Pricing Ranking & Unavailable Cost Formatting ([PR #9](https://github.com/abhiram-gannavaram/kubepack/pull/9)):** Excluded unpriced VMs (`priceStatus === 'unavailable'` or non-positive/non-finite hourly rate) from `#1` cheapest ranking and suppressed misleading `%` savings comparisons; normalized `N/A` / `Unpriced` formatting consistently across the Workbench, Instance Comparison table, Hidden Cost breakdown, Markdown PR reports, Karpenter `NodePool` comments, `/catalog`, and `/[cloud]/[instance]` pages.
- **WCAG 2.1 AA Color Contrast ([PR #9](https://github.com/abhiram-gannavaram/kubepack/pull/9)):** Updated primary badges, action buttons, and links (`bg-sky-700`, `text-sky-700`, `text-emerald-800`, `text-amber-800`) to meet WCAG 2.1 AA contrast ratios in light and dark themes.
- **Favicons & Headers Cleanup ([PR #10](https://github.com/abhiram-gannavaram/kubepack/pull/10)):** Added `favicon.svg` and `favicon.ico` (eliminating console 404 errors in production) and removed deprecated `interest-cohort=()` from `Permissions-Policy`.

### Added
- **Pricing Freshness Indicator ([PR #10](https://github.com/abhiram-gannavaram/kubepack/pull/10)):** Added `STALE (>30d)` warning badge in the Workbench Price Provenance bar when catalog pricing metadata exceeds 30 days.
- **Cross-Browser & Scheduler Validation ([PR #10](https://github.com/abhiram-gannavaram/kubepack/pull/10)):** Enabled Firefox alongside Chromium in GitHub Actions Playwright CI, added ephemeral single-node Kubernetes `kind` `kube-scheduler` validation (`.github/workflows/k8s-validation.yml`), and added deterministic daily live production smoke monitoring (`.github/workflows/prod-smoke.yml`).
- **Documentation & Exporter Validation ([PR #8](https://github.com/abhiram-gannavaram/kubepack/pull/8), [PR #9](https://github.com/abhiram-gannavaram/kubepack/pull/9)):** Added live production screenshots, explicit simulation/IaC limitations disclosures, and OpenTofu (`tofu`) support in `scripts/validate-exporters.mjs`.

## [0.1.0] - 2026-12-08 (Public Beta)

### Added
- **Deterministic Simulation Engine (`@kubepack/engine`):**
  - Verified `kube-reserved`, `system-reserved`, and `eviction-hard` formulas for AWS EKS (`AL2023`/`nodeadm`), GCP GKE (COS & Ubuntu), Azure AKS (v1.29+), and Generic Kubernetes.
  - AWS VPC CNI Standard IPv4 vs. Prefix Delegation (`/28` Nitro) calculations with `reservedEnis`, `warmPrefixTarget`, hostNetwork kubelet slot accounting, `kube-reserved` RAM tax insight, `/24` subnet exhaustion warnings, and contiguous `/28` fragmentation risk notices.
  - First-Fit-Decreasing (FFD) and Best-Fit-Decreasing (BFD) bin-packing with DaemonSet overhead and optional CoreDNS Deployment (`2× 100m / 170Mi`) accounting.
  - Safe Kubernetes YAML parser supporting `Deployment`, `StatefulSet`, `DaemonSet`, `Job`, `CronJob`, `Pod`, `List`, `HorizontalPodAutoscaler` (`min`/`max` scenarios), KEP-753 native sidecars, Pod Overhead, and pod-level resources — with prototype-pollution, nesting-depth, alias-bomb, and secret-stripping guards.
  - Explicit warnings for unsupported scheduling constraints (`nodeSelector`, `affinity`, `tolerations`, `topologySpreadConstraints`, GPUs, `ephemeral-storage`, PVCs, transient Jobs).
  - Cloud cost & FinOps modeler with region multipliers, price provenance (`verified`/`estimated`/`manual`/`unavailable`), EKS Extended Support (`$0.60/hr`), Public IPv4 (`$0.005/hr`), operating hours override, custom hourly rate override, and VPC Gateway Endpoint / AZ-aware routing toggles.
  - Starter template exporters for Terraform/OpenTofu HCL, Karpenter v1 `NodePool`/`EC2NodeClass`, Markdown PR tables, and `#state=` compressed URLs.
- **Static Astro 7 + React 19 + Tailwind CSS v4 Web App (`@kubepack/web`):**
  - Interactive Workbench with Web Worker execution, colorblind-safe SVG bin-packing chart, Instance Comparator, dark/light theme, `/catalog`, 76 pre-rendered `/[cloud]/[instance]` pages, `/formulas`, `/privacy`, `/404`, `sitemap-index.xml`, and `robots.txt`.
- **Pricing Data Pipeline (`data-pipeline/`):**
  - Python 3.12 normalizer for AWS Price List Bulk API, Azure Retail Prices API, and Google Cloud Billing Catalog API with Pydantic anomaly guardrails.
