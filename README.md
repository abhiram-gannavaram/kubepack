# KubePack (v0.1.0 Public Beta)

**Simulate Kubernetes bin-packing, ENI/IP pod ceilings, QoS risks, and hidden cloud costs — 100% offline in your browser.**

- **Live Website:** [https://kubepack.abhiram.top](https://kubepack.abhiram.top)
- **Repository:** [https://github.com/abhiram-gannavaram/kubepack](https://github.com/abhiram-gannavaram/kubepack)
- **License:** [Apache-2.0](./LICENSE)

---

## What KubePack Solves

Teams sizing Kubernetes clusters on **AWS EKS**, **GCP GKE**, and **Azure AKS** routinely hit two expensive failures:
1. **70% Overprovisioning & "Bill Shock"**: Ignoring `kube-reserved`, DaemonSet overhead, NAT Gateway per-GB processing, Cross-AZ transfer, Public IPv4 charges, and EKS Extended Support (`$0.60/hr`).
2. **Surprise Production Pod & IP Exhaustion**: Small microservices hitting AWS VPC CNI ENI pod limits at 30% RAM, or running out of contiguous `/28` blocks under Prefix Delegation.

KubePack gives platform engineers, SREs, Kubernetes admins, and FinOps teams a fast, verifiable, zero-upload workbench to model these limits *before* provisioning.

## Key Features

- **Verified Provider Allocatable Math:** Implements documented `kube-reserved` and `eviction-hard` formulas for **AWS EKS** (`AL2023`/`nodeadm`), **GCP GKE** (COS & Ubuntu), **Azure AKS** (v1.29+), and **Generic Kubernetes** ([docs/formulas.md](./docs/formulas.md)).
- **AWS VPC CNI & Subnet Sizing:** Models Standard IPv4 vs. Prefix Delegation (`/28` Nitro blocks), `reservedEnis`, `warmPrefixTarget`, hostNetwork kubelet pod slots, the `+11 MiB × maxPods` RAM trade-off, `/24` exhaustion, and contiguous `/28` fragmentation warnings.
- **Kubernetes Workload & KEP-753 Support:** Parses `Deployment`, `StatefulSet`, `DaemonSet`, `Job`, `CronJob`, `Pod`, `List`, `HorizontalPodAutoscaler` (`min`/`max` scenarios), KEP-753 native sidecars, Pod Overhead, and pod-level resources — while surfacing explicit warnings for unsupported scheduling constraints (`nodeSelector`, `affinity`, `tolerations`, `topologySpreadConstraints`, GPUs, PVCs).
- **Zero-Upload Privacy Architecture:** All parsing and bin-packing execute locally in a browser Web Worker (`connect-src 'self'`). `Secret`, `ConfigMap`, `env`, `envFrom`, `command`, `args`, and `image` fields are stripped in memory.
- **Transparent Cloud Cost Estimation:** Displays region, currency, pricing model, provenance (`verified`/`estimated`/`manual`/`unavailable`), operating hours override, EKS Extended Support, Public IPv4, NAT Gateway + VPC Gateway Endpoint savings toggles, and Cross-AZ routing.
- **Starter Infrastructure Exports:** Copy starter **Terraform / OpenTofu HCL**, **Karpenter v1 `NodePool`**, **Markdown PR tables**, and compressed `#state=` share URLs.

## Known Limitations

- **Planning Heuristic Only:** FFD/BFD packing approximates CPU, memory, and pod/ENI slots; it does not simulate multi-node `kube-scheduler` scoring plugins, Pod Affinity/Anti-Affinity, Topology Spread Constraints, Taints/Tolerations, GPUs, or PVC AZ binding.
- **Regional Pricing:** Reference regions (`us-east-1` AWS, `eastus` Azure) reflect public bulk API rates; secondary regions and GCP reference rates are marked `estimated` unless refreshed with `GCP_BILLING_API_KEY` or overridden manually.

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

# Build static site (dist/ includes 81+ pre-rendered pages + sitemap)
pnpm build

# Run Playwright E2E + Zero-Outbound-Network privacy tests
pnpm test:e2e
```

## Contributing & Security

- Contributions welcome! See [CONTRIBUTING.md](./CONTRIBUTING.md) (including 15-minute VM/DaemonSet JSON PRs), [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md), and [ROADMAP.md](./ROADMAP.md).
- Security & threat model details are in [SECURITY.md](./SECURITY.md).
- Pricing sources & attribution are in [docs/pricing-sources.md](./docs/pricing-sources.md).
