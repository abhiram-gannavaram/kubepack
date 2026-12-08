# Security Policy

## Threat Model & Architectural Guarantees

KubePack is a 100% client-side static web application:
- **Zero Server Uploads:** No Kubernetes YAML, workload sizes, or IP schemes are transmitted to any backend server. Enforced via `Content-Security-Policy: connect-src 'self'; form-action 'none';` in `apps/web/public/_headers` and verified automatically in Playwright E2E tests.
- **Secret Stripping:** `packages/engine/src/parsers/k8s-yaml.ts` explicitly discards `Secret`, `ConfigMap`, `env`, `envFrom`, `command`, `args`, `annotations`, `imagePullSecrets`, and `image` fields before storing state or generating `#state=` URL hashes.
- **Parser & Prototype-Pollution Guards:** Inputs are capped at 2 MB, YAML alias references at 50, document count at 500, nesting depth at 32, and objects containing `__proto__`, `constructor`, or `prototype` keys are rejected.
- **URL-Hash Bounds:** `#state=` compressed strings are length-checked (`<=64 KB` compressed, `<=256 KB` decompressed) before `JSON.parse` and validated via `zod` (`<=200` workloads, `<=10,000` pods). Note: anyone with a shared `#state=` URL can decode the sanitized workload names and numeric sizes it contains.

## Reporting a Vulnerability

Please open a private GitHub Security Advisory at `https://github.com/abhiram-gannavaram/kubepack/security/advisories/new` or contact the maintainer via `https://abhiram.top`. Do not disclose unpatched vulnerabilities publicly before triage.
