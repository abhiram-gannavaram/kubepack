# Contributing to KubePack

Thank you for contributing to **KubePack** (`https://github.com/abhiram-gannavaram/kubepack`)! Everything here is Apache-2.0 open source and designed to stay simple, deterministic, and easy to verify.

## Quick Ways to Contribute

### Tier 1: 15-Minute JSON Contributions (No TypeScript Required)
1. **Add a VM Instance Type:** Edit `apps/web/public/data/v1/catalog.json` following `packages/engine/src/catalog-schema.ts` and `data-pipeline/schemas.py`. Include a link to official AWS/GCP/Azure specs in your PR description.
2. **Add a DaemonSet Preset:** Add production DaemonSets (e.g., Cilium, Calico, OpenTelemetry Collector) with verified default CPU/RAM requests and accurate `hostNetwork` flag.

### Tier 2: Engine, Formula, or UI Contributions
- Core sizing, CNI, bin-packing, cost, and exporter logic lives in `packages/engine/src/` with zero DOM dependencies and strict TypeScript (`noUncheckedIndexedAccess: true`, zero `any`).
- UI components live in `apps/web/src/components/`. Never use `dangerouslySetInnerHTML`, third-party trackers, or external runtime API calls.

## Formula & AI-Assisted PR Policy
- AI-assisted PRs are welcome **only if** you personally verified the logic against official cloud documentation ([docs/formulas.md](./docs/formulas.md)) and added golden unit tests in `packages/engine/tests/`.
- Never commit credentials, employer-specific manifests, or private URLs.

## Pre-PR Verification Checklist
```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm test:e2e
```
