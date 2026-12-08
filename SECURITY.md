# Security Policy

## Threat Model & Architectural Guarantees

KubePack is a 100% client-side static web application:
- **Zero Server Uploads:** No Kubernetes YAML, workload sizes, or IP schemes are transmitted to any backend server. Enforced via `Content-Security-Policy: connect-src 'self'; form-action 'none';` in `apps/web/public/_headers` (rebuilt into strict hash-based CSP by `scripts/generate-csp-headers.mjs`) and verified automatically in Playwright E2E tests.
- **Strict Hash-Based CSP & Isolation Headers:** `script-src` and `style-src` disallow `'unsafe-inline'`; Astro hydration runtime scripts and `<style>` blocks are locked to exact build-time SHA-256 hashes, paired with `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Resource-Policy: same-origin`.
- **Secret Stripping:** `packages/engine/src/parsers/k8s-yaml.ts` explicitly discards `Secret`, `ConfigMap`, `env`, `envFrom`, `command`, `args`, `annotations`, `imagePullSecrets`, and `image` fields before storing state or generating `#state=` URL hashes.
- **Parser, Prototype-Pollution & Resource Caps:** Inputs are capped at 2 MB, YAML alias references at `25`, anchors at `25`, merge keys at `10`, document count at `500`, nesting depth at `32`, expanded nodes at `20,000`, aggregate simulated pods at `10,000`, and objects containing `__proto__`, `constructor`, or `prototype` keys are rejected.
- **URL-Hash Bounds:** `#state=` compressed strings are length-checked (`<=64 KB` compressed, `<=256 KB` decompressed, `<=131,072` LZW dictionary entries) inside the streaming decoder before `JSON.parse` and validated via `zod` (`<=200` workloads, `<=10,000` total pods). Note: anyone with a shared `#state=` URL can decode the sanitized workload names and numeric sizes it contains.

## Reporting a Vulnerability

Please report suspected vulnerabilities privately via `https://abhiram.top` or email the maintainer (`abhiram.gannavaram@gmail.com`) referencing `kubepack`, or open a private GitHub Security Advisory (`https://github.com/abhiram-gannavaram/kubepack/security/advisories/new`) when Private Vulnerability Reporting is enabled. Do not disclose unpatched vulnerabilities publicly before triage.
