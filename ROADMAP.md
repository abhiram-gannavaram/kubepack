# KubePack Roadmap

## v1.0.0 (Current Public Launch)
- 100% client-side Kubernetes bin-packing, ENI/IP ceiling, QoS diagnostics, and hidden cloud cost simulator.
- AWS EKS, GCP GKE, Azure AKS, Generic K8s support across 76+ production VM types.
- Automated weekly PR-based pricing refresh pipeline (AWS Bulk API, Azure Retail Prices, optional GCP Billing Catalog API).

## Near-Term (v1.1 – v1.2, Demand-Driven)
- Optional `npx kubepack` CLI wrapping `@kubepack/engine` for local terminal & CI PR comment checks.
- Multi-AZ `topologySpreadConstraints` and PodDisruptionBudget (PDB) headroom modeling.
- GPU node family catalog (`g5`, `g6`, `p4d`, `a2-highgpu`) with MIG/time-slicing awareness.
- Additional regional verified pricing snapshots (`eu-west-1`, `ap-south-1`, `us-west-2`).

## Explicit Non-Goals
- No backend servers, user logins, cloud OAuth/IAM live cluster connections, ads, or paid tiers.
