# KubePack Formula Reference & Official Citations

**Last Verified:** 2026-12-08  
**Important Note:** All calculations are deterministic capacity-planning approximations based on documented cloud defaults. Cluster upgrades, custom AMI user-data, Karpenter `NodePool` overrides, and CNI configuration flags can alter real-world node allocatable values.

## 1. AWS EKS (`packages/engine/src/allocatable/eks.ts`, `cni/aws-vpc-cni.ts`)
- **Official Sources:**
  - [awslabs/amazon-eks-ami](https://github.com/awslabs/amazon-eks-ami) (`nodeadm` / AL2023 `kube-reserved` and `maxPods`)
  - [Amazon EKS VPC CNI IP Addressing & Prefix Delegation](https://docs.aws.amazon.com/eks/latest/userguide/cni-increase-ip-addresses.html)
- **`kube-reserved` CPU:** `6%` of 1st vCPU + `1%` of 2nd vCPU + `0.5%` of vCPUs 3–4 + `0.25%` of remaining vCPUs (`2 vCPU -> 70m`, `4 vCPU -> 80m`, `8 vCPU -> 90m`).
- **`kube-reserved` Memory:** `255 MiB + (11 MiB * maxPods)` + `100 MiB` `eviction-hard`.
- **Standard IPv4 VPC CNI:**
  - `effectiveENIs = max(1, maxENIs - reservedEnis)` (where `reservedEnis = 1` when VPC CNI Custom Networking uses primary ENI separately).
  - `maxVpcIpPods = effectiveENIs * (ipsPerENI - 1)`.
  - `maxPods = maxVpcIpPods + 2` (includes 2 `hostNetwork` slots for `aws-node` and `kube-proxy`).
  - **Crucial Rule:** `hostNetwork` pods consume kubelet pod slots out of `maxPods`; non-hostNetwork pods consume **both** kubelet pod slots AND secondary VPC IP slots (`maxVpcIpPods`).
- **Prefix Delegation (`/28` on Nitro):**
  - `maxPods = min((effectiveENIs * (ipsPerENI - 1) * 16) + 2, vcpus >= 30 ? 250 : 110)`.
  - Known caveat: Raising `maxPods` increases `kube-reserved` memory via `11 MiB * maxPods`, and requires contiguous `/28` subnet blocks (subnet fragmentation can block prefix attachment even when total free IPs look sufficient).

## 2. Google Cloud GKE (`packages/engine/src/allocatable/gke.ts`)
- **Official Source:** [About GKE Node Sizing](https://cloud.google.com/kubernetes-engine/docs/concepts/plan-node-sizes)
- **Applicable Versions:** GKE Standard 1.36+ (COS & Ubuntu), with legacy tiered fallback baseline.
- **`kube-reserved` CPU:** Tiered curve capped at `1000m` for non-fractional machines (`1060m` flat for shared-core E2 types).
- **`kube-reserved` Memory:** `min(EarlierTieredReservation, 15 MiB * maxPods + BaseOverhead)` where `BaseOverhead = 500 MiB` (COS) or `700 MiB` (Ubuntu), plus `100 MiB` eviction threshold.

## 3. Microsoft Azure AKS (`packages/engine/src/allocatable/aks.ts`)
- **Official Source:** [Node Resource Reservations in AKS](https://learn.microsoft.com/en-us/azure/aks/concepts-clusters-workloads#node-resource-reservations)
- **Applicable Versions:** AKS v1.29+.
- **`kube-reserved` CPU:** Piecewise curve (`1 -> 60m`, `2 -> 100m`, `4 -> 140m`, `8 -> 180m`, `16 -> 260m`, `32 -> 420m`, `64 -> 740m`).
- **`kube-reserved` Memory:** `min(20 MB * maxPods + 50 MB, 25% of total memory)` + `100 MiB` `memory.available` eviction threshold.

## 4. Kubernetes Pod Effective Requests (`packages/engine/src/parsers/k8s-yaml.ts`)
- **Official Source:** [Kubernetes Sidecar Containers (KEP-753)](https://kubernetes.io/docs/concepts/workloads/pods/sidecar-containers/#resource-sharing-within-a-pod) (GA in Kubernetes v1.33).
- Formula: `Effective Pod Request = max(max_i(Init_i + sum(Sidecars <= i)), sum(Regular + All Sidecars)) + Pod Overhead`.
- Unsupported scheduling features (`nodeSelector`, `affinity`, `tolerations`, `topologySpreadConstraints`, GPUs, `ephemeral-storage`, PVCs, and transient `Job`/`CronJob` runs) are flagged via explicit warnings.
