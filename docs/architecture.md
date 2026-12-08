# KubePack Architecture

## System Overview

KubePack is an intentionally stateless, zero-backend static web application:

```text
GitHub Actions (Weekly Cron)
  └─> data-pipeline/fetch_pricing.py (AWS Bulk + Azure Retail + GCP Billing API)
        └─> Pydantic schema + anomaly guardrails -> opens PR to main

Cloudflare Pages (Static Edge CDN)
  └─> Serves pre-rendered Astro HTML + React 19 Workbench + /data/v1/catalog.json
        └─> CSP: connect-src 'self'; form-action 'none'; object-src 'none'

User Browser (100% Local Execution)
  ├─> k8s-yaml.ts (Safe YAML parse, prototype-pollution guard, strips Secrets/env)
  ├─> simulator.worker.ts (@kubepack/engine bin-packing + ENI + cost math)
  └─> Local SVG Node Grid, Instance Comparator, Terraform/Karpenter/Markdown/#state= exports
```

## Key Design Decisions
1. **Zero Backend Servers:** Eliminates hosting bills, API abuse vectors, and server-side storage of user manifests.
2. **Engine Isolation (`packages/engine`):** Pure TypeScript with zero DOM dependencies so the exact same math runs in Vitest, browser Web Workers, and any future CLI.
3. **Static SSG + Client Island:** Astro 7 pre-renders `/catalog`, `/formulas`, `/privacy`, and 76 `/[cloud]/[instance]` reference pages as pure HTML/CSS while hydrating the interactive React 19 Workbench at `/`.
