# KubePack v0.1.0 Public Beta — Release & Launch Runbook

## 1. GitHub Repository Metadata
- **Repository:** `abhiram-gannavaram/kubepack` (default branch: `main`, license: `Apache-2.0`)
- **Version:** `v0.1.0` (Public Beta)
- **Description:** `100% client-side, zero-login Kubernetes bin-packing, AWS EKS ENI/Prefix Delegation, QoS risk, and hidden cloud cost simulator.`
- **Website:** `https://kubepack.abhiram.top`
- **GitHub Topics:** `kubernetes`, `finops`, `eks`, `bin-packing`, `karpenter`, `terraform`, `cloud-cost`, `gke`, `aks`, `open-source`

## 2. Release Notes (`v0.1.0` Public Beta)
KubePack `v0.1.0` is an Apache-2.0 open-source, 100% client-side web workbench for Kubernetes capacity planning, networking diagnostics, and cloud cost estimation.

**Highlights:**
- Deterministic `kube-reserved`, `eviction-hard`, and VPC CNI / ENI / Prefix Delegation calculations for AWS EKS, GCP GKE, Azure AKS, and Generic Kubernetes.
- Hardened local Kubernetes YAML import (`Deployment`, `StatefulSet`, `DaemonSet`, `Job`, `CronJob`, `HPA`, KEP-753 native sidecars, Pod Overhead) executed inside a Web Worker with a hard timeout, stripping `Secret`, `ConfigMap`, `env`, `args`, and `image` fields in browser memory with zero server uploads.
- Hidden cost estimator (Control Plane, EKS Extended Support, Root Disks, NAT Gateway hourly + per-GB processing, Public IPv4, Cross-AZ transfer, Load Balancers) with explicit provenance (`verified`/`estimated`/`manual`/`unavailable`) and user overrides.
- Starter IaC exports for Terraform HCL (`terraform validate` verified for AWS, GCP, and Azure starter templates), Karpenter v1 `NodePool`/`EC2NodeClass`, Markdown PR tables, and streaming-bounded `#state=` share URLs.

**Known Limitations (Public Beta):**
- FFD/BFD heuristics approximate CPU, memory, and pod/ENI slots; they do not replace `kube-scheduler` or Karpenter for `affinity`, `topologySpreadConstraints`, `tolerations`, GPUs, or PVC AZ topology (unsupported constraints trigger explicit warnings in the UI).
- Non-reference regions use documented multipliers marked `estimated` unless overridden manually or refreshed via official billing APIs.

## 3. Cloudflare Pages, DNS & Safety Runbook

### Cloudflare Pages Native Git Integration
- **Project Name:** `kubepack`
- **Production Branch:** `main`
- **Build Command:** `pnpm build`
- **Build Output Directory:** `apps/web/dist`
- **Environment Variables:** `NODE_VERSION=22`
- **Safety Boundaries:** Do NOT alter root `abhiram.top` records, existing Workers/Pages apps, email records (`MX`, `SPF`, `DKIM`, `DMARC`), or DNSSEC. Do NOT configure Cloudflare-wide transform rules across unrelated domains (`*.pages.dev` preview deployments include `X-Robots-Tag: noindex` by default).

### Custom Domain (`kubepack.abhiram.top`)
1. Add `kubepack.abhiram.top` under **Cloudflare Pages -> kubepack -> Custom domains** (Cloudflare provisions the scoped `kubepack` CNAME -> `kubepack.pages.dev` and SSL cert automatically).
2. Optionally add a **scoped Redirect Rule** matching exact hostname `kubepack.pages.dev` (production Pages alias only, leaving preview URLs untouched) redirecting `301` to `https://kubepack.abhiram.top`.
3. Verify HTTPS, response headers (`/_headers`), `/sitemap-index.xml`, `/robots.txt`, `/404`, and zero outbound network requests.

## 4. Sustainable Free-Tier Cost Analysis (Cloudflare Pages + GitHub Public Repo)
- **Cloudflare Pages Free Tier:** Unlimited bandwidth & requests, 500 builds/month, 20,000 files/build, 25 MiB max file size.
- **GitHub Actions (Public Repo):** Unlimited free minutes on standard GitHub-hosted runners.

| Monthly Visitors | Est. Pageviews (6/visitor) | Est. Bandwidth (~600 KB/visitor) | Cloudflare Pages Cost |
|---:|---:|---:|---:|
| 1,000 | 6,000 | ~0.6 GB | **\$0.00/mo** |
| 10,000 | 60,000 | ~6 GB | **\$0.00/mo** |
| 100,000 | 600,000 | ~60 GB | **\$0.00/mo** |
| 1,000,000 | 6,000,000 | ~600 GB | **\$0.00/mo** |
