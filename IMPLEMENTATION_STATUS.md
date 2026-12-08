# KubePack Implementation & Maintenance Status (`v0.1.2`)

**Production URL:** https://kubepack.abhiram.top  
**Repository:** https://github.com/abhiram-gannavaram/kubepack  
**License:** Apache-2.0  
**Release:** `v0.1.2` (Security Closure & Organic Discovery, Maintenance Mode) — preserving [v0.1.1](https://github.com/abhiram-gannavaram/kubepack/releases/tag/v0.1.1) and [v0.1.0](https://github.com/abhiram-gannavaram/kubepack/releases/tag/v0.1.0)  
**Domain Registration:** `abhiram.top` (Porkbun LLC, Registry Expiry `2032-11-21T09:40:41Z`, DNSSEC active)  
**Last Updated:** 2026-12-08

## 0. Security Closure & Discovery Release (`v0.1.2`)

- **Strict Hash-Based CSP & Runtime Hardening (`539e784` → `v0.1.2`):**
  - Replaced `'unsafe-inline'` in `script-src` and `style-src` with build-time SHA-256 hashes (`scripts/generate-csp-headers.mjs`), removed inline `style=` from `NodePackSvg.tsx`, configured `z.config({ jitless: true })` to eliminate `zod` v4 `Function('')` `eval` probes, escaped `<` in JSON-LD script tags, enforced `MAX_TOTAL_SIMULATED_PODS = 10_000`, and added `COOP: same-origin` / `CORP: same-origin`.
  - Live `https://kubepack.abhiram.top` verified on `539e784`: `0` `securitypolicyviolation` events, `0` console/page errors, `0` outbound post-load requests, `0` light/dark `axe-core` violations, and Desktop Lighthouse Best Practices **`100`** (`csp-xss: 1`, `inspectorIssuesScore: 1`).
- **GitHub Security & Supply Chain:**
  - Enabled **Dependabot alerts**, **Dependabot security updates**, and **Private Vulnerability Reporting** alongside existing Secret Scanning & Push Protection. Closed stale failing non-security major Dependabot PRs (#3–#7) and configured `.github/dependabot.yml` to ignore breaking `npm` major upgrades.
  - Added `.github/workflows/codeql.yml` (`javascript-typescript` + `python`), `.github/workflows/zap-baseline.yml` (conservative OWASP ZAP passive baseline scan), and `.github/workflows/security-scan.yml` (OpenSSF Scorecard `6.9 / 10` baseline on `539e784` + weekly OSV/Gitleaks).
- **Organic Discovery & Privacy Transparency:**
  - Normalized trailing-slash canonical URLs, added Google Search Console verification tag, updated `robots.txt` (allowing `Googlebot`, `Bingbot`, `OAI-SearchBot`, `PerplexityBot`, while disallowing `GPTBot`, `CCBot`, `Google-Extended`), differentiated naming (`KubePack — Kubernetes Capacity & Cloud Cost Simulator`), added provenance disclosures on `/[cloud]/[instance]/`, and updated `/privacy/` with Cloudflare aggregate edge analytics disclosure.

## 1. Stabilization & Release Verification (`v0.1.1`)

- **Stabilization PRs Merged Under Branch Protection (No Admin Bypass):**
  - **PR #9 (`fix/audit-hardening`, merged `6160960`):** Excluded unavailable/unpriced VMs from `#1` cheapest ranking and normalized consistent `N/A` / `Unpriced` cost formatting across UI, exporters, `/catalog`, and `/[cloud]/[instance]`; fixed WCAG 2.1 AA contrast across UI components; added OpenTofu (`tofu`) support in `scripts/validate-exporters.mjs`.
  - **PR #8 (`docs/production-launch-screenshots`, merged `e91c608`):** Added live production screenshots (`docs/screenshots/*.png`) and beta/simulator limitations disclosures.
  - **PR #10 (`chore/v0.1.1-stabilization`, merged `e6184ea`):** Added `favicon.svg` + `favicon.ico`, removed deprecated `interest-cohort=()` header, added `STALE (>30d)` pricing freshness indicator, enabled Chromium + Firefox CI Playwright testing, added ephemeral `kind` `kube-scheduler` validation (`k8s-validation.yml`), and added daily live production smoke monitoring (`prod-smoke.yml`).
- **Live Production Verification (`https://kubepack.abhiram.top` on `e6184ea`):**
  - **Cloudflare Pages Deployment:** Production deployment `1143c658-f498-4e35-9eca-7ab42067e061` (`success`, Branch `main`, commit `e6184ea25037db54c11063ad1e19d205a9247a51`).
  - **Rollback Availability:** Verified `"Rollback to this deployment"` enabled in Cloudflare Pages on prior Production deployment `d9189242-72ef-46bc-a424-9bfaf07a57b6` (`0e243f2`).
  - **Routes, HTTPS & Security Headers:** HTTP `301` redirect to HTTPS; `200` on `/`, `/catalog/`, `/aws/m7g-xlarge/`, `/formulas/`, `/privacy/`, `/robots.txt`, `/sitemap-index.xml`, `/favicon.svg`, `/favicon.ico`; `404` on unknown path; `content-security-policy`, `strict-transport-security`, `permissions-policy: camera=(), microphone=(), geolocation=()`, `x-content-type-options: nosniff`, `x-frame-options: DENY`, and zero `cloudflareinsights` RUM beacon.
  - **Live Accessibility (`axe-core` WCAG 2.1 AA):** `0` violations in light mode; `0` violations in dark mode (after CSS color transition).
  - **Live Lighthouse (`https://kubepack.abhiram.top/`):**
    - **Desktop:** Performance `93`, Accessibility `98`, Best Practices `96`, SEO `100` (`errorsInConsoleScore: 1`, FCP `0.3 s`, LCP `0.4 s`, CLS `0`).
    - **Mobile:** Performance `100`, Accessibility `98`, Best Practices `96`, SEO `100` (`errorsInConsoleScore: 1`, FCP `0.9 s`, LCP `0.9 s`, CLS `0`).
  - **Live Zero-Upload Privacy & Regression:** EKS ENI Trap (`17` max pods / `8×` nodes → Prefix Delegation `110` max pods / `4×` nodes) verified live with `0` page errors and `0` outbound post-load requests.
  - **GitHub Actions Verification on `main` (`e6184ea`):**
    - `CI` (`48079208277`, `success` in `1m35s`): `pnpm audit`, `osv-scanner`, `gitleaks`, typecheck, ESLint, engine Vitest (`32/32` tests, `93.58%` stmts / `96.6%` lines), Chromium + Firefox Playwright E2E, and Python `pytest` (`6/6`).
    - `Kubernetes kind Scheduling Validation` (`48079206034`, `success`): `6/6` script unit tests + real single-node `kind` `kube-scheduler` placement match (`cpu-bound`, `mem-bound`, `unschedulable`).
    - `Production Smoke Monitor` (`48079556641`, `success` in `45s`): Live HTTPS, routes, catalog schema, zero beacon, and async Playwright simulation.
  - **Pricing Refresh Pipeline:** `pytest data-pipeline/test_pipeline.py -v` (`6/6` passed) and `python data-pipeline/fetch_pricing.py --dry-run` (`Validated 76 instances (matched 1436 AWS, 16 Azure, 0 GCP)`). `.github/workflows/update-pricing.yml` enabled on weekly cron (`0 6 * * 1` UTC).
  - **Exporter Validation (`scripts/validate-exporters.mjs`):** `Terraform v1.15.1` and `OpenTofu v1.13.11` (`fmt` + `init -backend=false` + `validate`: `0` errors, `0` warnings across AWS, GCP, Azure) and Karpenter v1 YAML (`0` schema errors against `karpenter.sh/v1` `NodePool` & `karpenter.k8s.aws/v1` `EC2NodeClass` CRDs).

## 2. Known Limitations (Maintained & Disclosed)
- Deterministic FFD/BFD heuristics model CPU, memory, and pod/ENI slots; they do not evaluate `nodeAffinity`, `podAntiAffinity`, `topologySpreadConstraints`, taints/tolerations, GPUs, or PVC AZ bindings (detected constraints raise explicit warnings in the UI).
- Secondary cloud regions and GCP rates remain `estimated` unless refreshed with `GCP_BILLING_API_KEY` or overridden via Manual Rate in Hidden Costs.
- Exported Terraform/OpenTofu HCL and Karpenter v1 manifests are starter templates requiring cluster-specific IAM/VPC/AMI review prior to `apply`.

## 3. Maintenance Mode Governance
- Feature scope is frozen at `v0.1.1`. Only bug fixes, calculation/pricing corrections, dependency security patches, and VM catalog updates are accepted via the protected PR workflow.
