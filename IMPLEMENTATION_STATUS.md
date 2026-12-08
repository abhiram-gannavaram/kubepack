# KubePack Implementation & Audit Status (v0.1.0 Public Beta)

**Target URL:** https://kubepack.abhiram.top  
**Repository:** https://github.com/abhiram-gannavaram/kubepack  
**License:** Apache-2.0  
**Release:** `v0.1.0` (Public Beta)  
**Last Updated:** 2026-12-08

## 1. Completed Tasks & Verified Checks
- **Dependency Security & Independent OSV Audit:**
  - Updated `@kubepack/engine` `js-yaml` constraint to `^4.3.3` (resolved `4.3.3` in `pnpm-lock.yaml`, patching `CVE-2025-64718` [`>=4.1.1`], `CVE-2026-53550` [`>=4.2.0`], `CVE-2026-59869` [`>=4.3.0`], and `CVE-2026-84375` [`>=4.3.2`]). Verified `apps/web/dist/_astro/` worker bundle includes `4.3.3` safeguards.
  - Raised `data-pipeline/requirements.txt` lower bounds (`httpx>=0.29.0`, `pydantic>=2.14.4`, `pytest>=9.2.0`, `anyio>=4.16.0`, `certifi>=2026.11.20`, `idna>=3.21`).
  - `pnpm audit`: **0 known vulnerabilities**.
  - `osv-scanner scan source -L pnpm-lock.yaml -L data-pipeline/requirements.txt` (`v2.7.1`): **0 issues** across **651 JS packages + 6 Python packages**.
- **YAML Parser & URL Decompression Hardening:**
  - Hardened `k8s-yaml.ts` (`MAX_YAML_ALIASES=25`, `MAX_YAML_ANCHORS=25`, `MAX_YAML_MERGES=10`, `MAX_YAML_DOCS=500`, `MAX_YAML_DEPTH=32`, `MAX_YAML_EXPANDED_NODES=20000`, `yaml.JSON_SCHEMA`, ancestor-set circular-reference detection, flow-nesting guard, and `Object.getOwnPropertyNames` prototype-pollution checks).
  - Isolated UI YAML parsing in `yaml.worker.ts` with a **2,500ms** CPU termination guard (`Workbench.tsx`).
  - Replaced unbounded `LZString.decompressFromEncodedURIComponent` with streaming-bounded `decompressBoundedFromEncodedURIComponent` (`url-state.ts`) that enforces the `262,144`-char and `131,072`-dict-entry limits inside the decode loop before large allocations occur.
- **Independent Calculation Audit Fixes (`packages/engine`):**
  - Defaulted missing per-container `requests` from `limits`, preserved valid container requests when sibling containers omit them, included `initContainers` in Kubernetes `Guaranteed` QoS checks, phased `initContainers` GPUs/ephemeral-storage (`max(steady, peakInit)`), and parsed `"0"`/`"0Mi"` as `0 MiB`.
  - Fixed AWS VPC CNI Prefix Delegation `/28` block counting to aggregate **per-node** instead of cluster-wide, propagated non-Nitro `standard-eni` fallback into `estimateSubnetCidr`, isolated AKS `azure-cni-overlay`/`kubenet` and GKE Alias IP pods from primary node-subnet IP counts, skipped `replicas === 0` workloads in single-node compatibility checks, and aligned CoreDNS Deployment with EKS defaults (`100m / 70Mi`, `170Mi` memory limit, `Burstable`).
  - Added explicit `publicIpv4HourlyUsd: 0.005` on GCP and Azure defaults in `catalog.json`.
- **Infrastructure Exporter Validation (`scripts/validate-exporters.mjs`):**
  - Added required `amiSelectorTerms` (`karpenter.k8s.aws/v1`) to `exportKarpenterNodePool` and updated Azure Terraform HCL to `auto_scaling_enabled = true` + `lifecycle.ignore_changes`.
  - `terraform fmt -check`, `terraform init -backend=false`, and `terraform validate` (`terraform v1.15.1`): **PASS (0 errors, 0 warnings)** for AWS, GCP, and Azure starter templates.
  - Karpenter v1 YAML (`NodePool` `karpenter.sh/v1` & `EC2NodeClass` `karpenter.k8s.aws/v1`): **PASS (0 schema errors)** against upstream official CRDs.
  - Note: OpenTofu (`tofu`) is not installed in the local test environment; only `terraform` (`v1.15.1`) was executed.
- **Automated Tests & Security Scans:**
  - `pnpm install --frozen-lockfile`: PASS
  - `pnpm typecheck`: PASS (`tsc` 0 errors; `astro check` 21 files -> 0 errors, 0 warnings, 0 hints)
  - `pnpm lint`: PASS (0 errors, 0 warnings)
  - `pnpm test`: PASS (**4 test files, 31/31 tests**, **93.41% statements**, **100% functions**, **96.5% lines**)
  - `pnpm build`: PASS (**81 static pages** + `sitemap-index.xml` in `apps/web/dist/`)
  - `pnpm test:e2e`: PASS (**4/4 Playwright tests**, including zero-outbound-network privacy proof, zero console/hydration errors, mobile 375px zero horizontal overflow, `/404`, `/robots.txt`, `/sitemap-index.xml`)
  - `pytest data-pipeline/test_pipeline.py -v`: PASS (**6/6 tests**)
  - `gitleaks detect --no-git --source . --redact` (`v8.30.1`): PASS (**0 leaks** across 2.39 MB scanned)
- **Lighthouse Audit (Apple M1, Chrome for Testing 159 / Headless, `astro preview` localhost):**
  - `/` (Workbench): Performance **100**, Accessibility **95**, Best Practices **96**, SEO **100** (FCP `0.9 s`, LCP `0.9 s`, TBT `0 ms`, CLS `0`)
  - `/aws/m7g-xlarge`: Performance **100**, Accessibility **95**, Best Practices **96**, SEO **100** (FCP `0.9 s`, LCP `0.9 s`, TBT `0 ms`, CLS `0`)

## 2. Known Limitations (Disclosed in UI & Docs)
- FFD/BFD heuristics approximate CPU, memory, and pod/ENI slots; they do not replace `kube-scheduler` or Karpenter for `affinity`, `topologySpreadConstraints`, `tolerations`, GPUs, or PVC AZ topology (detected constraints trigger explicit UI warnings and a Workbench scope notice).
- Secondary regions and unrefreshed GCP reference rates use `estimated` multipliers/catalog snapshots unless refreshed with `GCP_BILLING_API_KEY` or manually overridden.
- Exported Terraform HCL and Karpenter YAML are illustrative starter templates requiring cluster/VPC/IAM review prior to provisioning.
