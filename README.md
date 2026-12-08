# KubePack — Kubernetes Capacity & Cloud Cost Simulator (`v0.1.2`)

**Simulate Kubernetes bin-packing, ENI/IP pod ceilings, QoS risks, and hidden cloud costs — 100% offline in your browser.**

- **Live Website:** [https://kubepack.abhiram.top](https://kubepack.abhiram.top)
- **Repository:** [https://github.com/abhiram-gannavaram/kubepack](https://github.com/abhiram-gannavaram/kubepack)
- **Release:** [v0.1.2](https://github.com/abhiram-gannavaram/kubepack/releases/tag/v0.1.2) (Previous: [v0.1.1](https://github.com/abhiram-gannavaram/kubepack/releases/tag/v0.1.1), [v0.1.0](https://github.com/abhiram-gannavaram/kubepack/releases/tag/v0.1.0))
- **Status:** **Maintenance Mode** (feature scope frozen; security patches, bug fixes, and weekly pricing catalog refreshes only)
- **License:** [Apache-2.0](./LICENSE)

*(Note: KubePack is a 100% browser-local Kubernetes capacity and cloud cost simulator, unrelated to manifest package managers using a similar name.)*

---

## Screenshots (Live Production)

![KubePack Desktop Workbench (Light Mode)](./docs/screenshots/workbench-desktop-light.png)

<details>
<summary>Dark Mode &amp; Mobile Viewports</summary>

![KubePack Desktop Workbench (Dark Mode)](./docs/screenshots/workbench-desktop-dark.png)

![KubePack Mobile Viewport (375x812)](./docs/screenshots/workbench-mobile.png)

</details>

---

## What KubePack Solves

Teams sizing Kubernetes clusters on **AWS EKS**, **GCP GKE**, and **Azure AKS** routinely hit two expensive failures:
1. **Overprovisioning & "Bill Shock":** Ignoring `kube-reserved`, DaemonSet overhead, NAT Gateway per-GB processing, Cross-AZ transfer, Public IPv4 charges, and EKS Extended Support (`$0.60/hr`).
2. **Surprise Production Pod & IP Exhaustion:** Small microservices hitting AWS VPC CNI ENI pod limits at 30% RAM, or running out of contiguous `/28` blocks under Prefix Delegation.

KubePack gives Kubernetes administrators, DevOps engineers, platform engineers, SREs, and FinOps teams a fast, verifiable, zero-upload workbench to model these limits *before* provisioning.

## Supported Providers & Key Features

- **Cloud Providers & Verified Allocatable Math:** Implements documented `kube-reserved` and `eviction-hard` formulas for **AWS EKS** (`AL2023`/`nodeadm`), **GCP GKE** (COS & Ubuntu), **Azure AKS** (v1.29+), and **Generic Kubernetes** ([docs/formulas.md](./docs/formulas.md)).
- **AWS VPC CNI & Subnet Sizing:** Models Standard IPv4 vs. Prefix Delegation (`/28` Nitro blocks), `reservedEnis`, `warmPrefixTarget`, hostNetwork kubelet pod slots, the `+11 MiB × maxPods` RAM trade-off, `/24` exhaustion, and contiguous `/28` fragmentation warnings.
- **Kubernetes Workload & KEP-753 Support:** Parses `Deployment`, `StatefulSet`, `DaemonSet`, `Job`, `CronJob`, `Pod`, `List`, `HorizontalPodAutoscaler` (`min`/`max` scenarios), KEP-753 native sidecars, Pod Overhead, and pod-level resources — surfacing explicit warnings for unsupported scheduling constraints (`nodeSelector`, `affinity`, `tolerations`, `topologySpreadConstraints`, GPUs, PVCs).
- **Zero-Upload Privacy Architecture:** All YAML parsing and bin-packing execute locally inside browser Web Workers under strict CSP (`connect-src 'self'`). `Secret`, `ConfigMap`, `env`, `envFrom`, `command`, `args`, and `image` fields are stripped in browser memory; zero workload bytes are ever transmitted.
- **Cloud Cost Freshness & Provenance:** Every VM displays region, currency (`USD`), pricing model (`On-Demand`, `Spot Estimate`, or `Manual Override`), status (`verified`, `estimated`, `manual`, or `unavailable`), source, and update timestamp ([docs/pricing-sources.md](./docs/pricing-sources.md)).
- **Starter Infrastructure Exports:** Copy starter **Terraform** HCL, **Karpenter v1 `NodePool` / `EC2NodeClass`**, **Markdown PR tables**, and streaming-bounded `#state=` share URLs.

## Known Simulation Limitations

- **Planning Simulator Only (Not `kube-scheduler`):** FFD/BFD packing approximates CPU, memory, and pod/ENI slots; it does **not** simulate multi-node `kube-scheduler` scoring plugins, `nodeAffinity`, `podAffinity`/`podAntiAffinity`, `topologySpreadConstraints`, taints/tolerations, GPUs, or PVC zone binding (detected constraints raise explicit warnings in the UI).
- **Pricing Estimates:** Reference regions (`us-east-1` AWS, `eastus` Azure) reflect normalized public bulk API rates; secondary regions and unrefreshed GCP reference rates are marked `estimated` unless refreshed with `GCP_BILLING_API_KEY` or overridden manually. Spot values reflect user-configurable discount percentages rather than live Spot market bids.
- **Generated Infrastructure Configurations:** Exported Terraform HCL (`terraform validate` verified for starter templates) and Karpenter v1 YAML (`NodePool` & `EC2NodeClass` validated against upstream CRDs) are **illustrative starter templates** and require full review, AMI version pinning, and VPC/IAM configuration before deployment.
- **OpenTofu & Terraform Validation:** Starter templates are validated by `scripts/validate-exporters.mjs` against both HashiCorp Terraform and OpenTofu, as well as upstream Karpenter v1 CRDs; cluster/VPC/IAM customization is still required before production apply.

## Local Development

### Prerequisites
- Node.js `>=20` and `pnpm >=9`
- Python `>=3.12` (optional, for `data-pipeline/`)

```bash
# Install workspace dependencies
pnpm install --frozen-lockfile

# Start local Astro + React dev server
pnpm dev

# Typecheck, lint, unit & property tests (>=90% engine coverage)
pnpm typecheck && pnpm lint && pnpm test

# Build static site (dist/ includes 81 static pages + sitemap)
pnpm build

# Run Playwright E2E + Zero-Outbound-Network privacy tests
pnpm test:e2e
```

## CI, Verification & Production Operations

- **Main CI (`ci.yml`):** Runs `pnpm audit`, `osv-scanner`, `gitleaks`, typecheck, ESLint, engine Vitest suite (`>=90%` coverage), Astro build, Playwright E2E across **Chromium and Firefox**, and Python `pytest` on every PR and push to `main`.
- **Real `kube-scheduler` Validation (`k8s-validation.yml`):** Spins up an ephemeral single-node `kind` cluster (`v0.33.0`) on engine/script changes and compares `@kubepack/engine` `packPodsIntoNodes()` against actual `kube-scheduler` pod placement for CPU-bound, Memory-bound, and oversized Unschedulable scenarios.
- **Daily Smoke Monitor (`prod-smoke.yml`):** Verifies HTTPS `301` redirect, all critical routes (`/`, `/catalog/`, `/aws/m7g-xlarge/`, `/formulas/`, `/privacy/`, `/robots.txt`, `/sitemap-index.xml`, `/favicon.svg`, `/favicon.ico`, `/404`), strict hash-based CSP (no `'unsafe-inline'`), HSTS/COOP/CORP headers, zero analytics beacon, live `catalog.json`, and async Playwright simulation against `https://kubepack.abhiram.top`.
- **Weekly Security & SAST (`security-scan.yml`, `codeql.yml`, `zap-baseline.yml`):** Runs CodeQL (`javascript-typescript` & `python`) on every push/PR/weekly schedule, weekly OpenSSF Scorecard + OSV-Scanner + Gitleaks (`security-scan.yml`), and on-demand conservative OWASP ZAP passive baseline scanning (`zap-baseline.yml`).
- **Weekly Pricing Refresh (`update-pricing.yml`):** Runs every Sunday (`02:00` UTC) to refresh AWS/Azure/GCP catalog pricing via PR; anomaly guardrails fail closed without modifying `catalog.json` if rates swing unexpectedly. *(Per GitHub Actions recursion rules, `GITHUB_TOKEN`-opened PRs require maintainer "Approve workflows to run" confirmation before `CI/verify` executes.)*
- **Cloudflare Pages Rollback Runbook:** Production deploys automatically from `main` via Cloudflare Pages (`kubepack`). To roll back instantly at `$0` cost, open Cloudflare Dashboard → **Workers & Pages → `kubepack` → Deployments**, open the `...` menu on any prior successful Production deployment, and select **Rollback to this deployment**.

## Maintenance Mode Policy

KubePack has transitioned into **Maintenance Mode** starting with `v0.1.1` (`v0.1.2` security & discovery release). The feature set is frozen to keep the tool reliable, free (`$0` hosting), and low-maintenance:
- **Accepted:** Bug fixes, scheduling/cost calculation corrections, accessibility or security patches (including Dependabot / OSV / Gitleaks findings), and VM catalog / pricing updates.
- **Not planned:** New cloud providers, backend services, accounts/telemetry, or UI redesigns.

## Contributing & Security

- Contributions welcome! See [CONTRIBUTING.md](./CONTRIBUTING.md) (including VM/DaemonSet JSON PRs), [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md), and [ROADMAP.md](./ROADMAP.md).
- To report a security vulnerability or inspect our YAML/URL parser threat model, see [SECURITY.md](./SECURITY.md).
- Cloud pricing provenance and redistribution details are in [docs/pricing-sources.md](./docs/pricing-sources.md).
