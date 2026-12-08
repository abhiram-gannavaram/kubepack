# KubePack (`v0.1.0` Public Beta)

**Simulate Kubernetes bin-packing, ENI/IP pod ceilings, QoS risks, and hidden cloud costs — 100% offline in your browser.**

- **Live Website:** [https://kubepack.abhiram.top](https://kubepack.abhiram.top)
- **Repository:** [https://github.com/abhiram-gannavaram/kubepack](https://github.com/abhiram-gannavaram/kubepack)
- **Release:** [v0.1.0 (Public Beta)](https://github.com/abhiram-gannavaram/kubepack/releases/tag/v0.1.0)
- **License:** [Apache-2.0](./LICENSE)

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
- **OpenTofu Compatibility:** OpenTofu (`tofu`) compatibility remains unverified unless validated with `tofu validate` locally (exports were validated with HashiCorp `terraform v1.15.1`).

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

## Contributing & Security

- Contributions welcome! See [CONTRIBUTING.md](./CONTRIBUTING.md) (including VM/DaemonSet JSON PRs), [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md), and [ROADMAP.md](./ROADMAP.md).
- To report a security vulnerability or inspect our YAML/URL parser threat model, see [SECURITY.md](./SECURITY.md).
- Cloud pricing provenance and redistribution details are in [docs/pricing-sources.md](./docs/pricing-sources.md).
