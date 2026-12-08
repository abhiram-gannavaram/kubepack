# Security Policy

## Threat Model & Architectural Guarantees

KubePack (`v0.1.2`) is a 100% client-side static web application:
- **Zero Server Uploads:** No Kubernetes YAML, workload sizes, or IP schemes are transmitted to any backend server. Enforced via `Content-Security-Policy: connect-src 'self'; form-action 'none';` in `apps/web/public/_headers` (rebuilt into strict hash-based CSP by `scripts/generate-csp-headers.mjs`) and verified automatically in Playwright E2E tests.
- **Strict Hash-Based CSP & Isolation Headers:** `script-src` and `style-src` disallow `'unsafe-inline'` and `'unsafe-eval'`; Astro hydration runtime scripts and `<style>` blocks are locked to exact build-time SHA-256 hashes, paired with `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Resource-Policy: same-origin`.
- **Secret Stripping:** `packages/engine/src/parsers/k8s-yaml.ts` explicitly discards `Secret`, `ConfigMap`, `env`, `envFrom`, `command`, `args`, `annotations`, `imagePullSecrets`, and `image` fields before storing state or generating `#state=` URL hashes.
- **Parser, Prototype-Pollution & Resource Caps:** Inputs are capped at 2 MB, YAML alias references at `25`, anchors at `25`, merge keys at `10`, document count at `500`, nesting depth at `32`, expanded nodes at `20,000`, aggregate simulated pods at `10,000`, and objects containing `__proto__`, `constructor`, or `prototype` keys are rejected.
- **URL-Hash Bounds:** `#state=` compressed strings are length-checked (`<=64 KB` compressed, `<=256 KB` decompressed, `<=131,072` LZW dictionary entries) inside the streaming decoder before `JSON.parse` and validated via `zod` (`z.config({ jitless: true })`, `<=200` workloads, `<=10,000` total pods). Note: anyone with a shared `#state=` URL can decode the sanitized workload names and numeric sizes it contains.

## Reporting a Vulnerability

Please report suspected vulnerabilities privately via GitHub Private Vulnerability Reporting at `https://github.com/abhiram-gannavaram/kubepack/security/advisories/new`, or contact the maintainer via `https://abhiram.top` / `abhiram.gannavaram@gmail.com`. Do not disclose unpatched vulnerabilities publicly before triage.

## Incident Response Runbook

1. **Application Compromise:**
   - Identify the affected deployment ID and commit SHA in Cloudflare Pages (`Deployments`).
   - Preserve logs/artifacts (`git show`, build logs, deployment metadata) before mutating state.
   - Assess prior deployments first; roll back **only** to an uncompromised known-good Production deployment via **Cloudflare Pages → Deployments → `...` → Rollback to this deployment**.
   - Isolate and fix root cause via a protected PR passing `CI/verify`, `CodeQL`, `osv-scanner`, `gitleaks`, and strict CSP Playwright checks, then publish a patched release and advisory.
2. **GitHub Account Compromise:**
   - Revoke active GitHub sessions and compromised PATs/SSH keys; rotate hardware 2FA/passkeys if needed.
   - Audit `git log` on `main`, `.github/workflows/*`, GitHub App installations, branch protection rules, and published releases/tags.
   - Rotate any repository/environment secrets (`GCP_BILLING_API_KEY`, etc.) and clean/force-revert unauthorized branches after restoring account control.
3. **Cloudflare Account Compromise:**
   - Revoke active Cloudflare sessions and API tokens; inspect **Manage Account → Audit Log**, account members, zone DNS records, all 6 Workers, and Pages deployments.
   - Enforce phishing-resistant hardware key / TOTP 2FA on Cloudflare and the linked Google login account; restore authorized DNS/Pages config.
4. **Registrar (`Porkbun`) Compromise:**
   - Secure the registrar account and recovery email with 2FA; inspect domain lock (`clientTransferProhibited`, `clientDeleteProhibited`), nameservers, DNSSEC DS records, and contact info; contact Porkbun support immediately if unauthorized transfer/nameserver changes occurred.
5. **Vulnerability Disclosure:**
   - Triage private advisories, reproduce safely with synthetic manifests only, fix via protected PR, verify in production, publish advisory & patch release.
