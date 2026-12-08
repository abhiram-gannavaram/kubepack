#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_CLUSTER_CONFIG,
  DEFAULT_HIDDEN_COST_CONFIG,
  WORKLOAD_PRESETS,
  exportKarpenterNodePool,
  exportTerraformHcl,
  simulateCluster,
} from '../packages/engine/dist/index.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const engineRequire = createRequire(path.join(ROOT, 'packages/engine/package.json'));
const yaml = engineRequire('js-yaml');
const catalog = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'apps/web/public/data/v1/catalog.json'), 'utf8'),
);
const daemonSets = catalog.daemonSets.map((d) => ({
  id: d.id,
  name: d.name,
  cpuMillicores: d.cpuMillicores,
  memoryMiB: d.memoryMiB,
  hostNetwork: d.hostNetwork,
  enabled: d.enabledByDefault,
}));
const workloads = WORKLOAD_PRESETS[1].workloads;

function getAvailableIacTools() {
  const tools = ['terraform'];
  try {
    execFileSync('tofu', ['version'], { stdio: 'pipe' });
    tools.push('tofu');
  } catch {
    // OpenTofu not installed in environment
  }
  return tools;
}

const IAC_TOOLS = getAvailableIacTools();

function runTfCase(name, hclContent, harnessContent) {
  for (const bin of IAC_TOOLS) {
    const label = bin === 'tofu' ? 'OpenTofu' : 'Terraform';
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `kubepack-${bin}-${name}-`));
    try {
      fs.writeFileSync(path.join(dir, 'main.tf'), hclContent, 'utf8');
      fs.writeFileSync(path.join(dir, 'harness.tf'), harnessContent, 'utf8');

      execFileSync(bin, ['fmt', '-check', '-diff', 'main.tf'], {
        cwd: dir,
        stdio: 'pipe',
      });
      execFileSync(bin, ['init', '-backend=false', '-input=false'], {
        cwd: dir,
        stdio: 'pipe',
      });
      const out = execFileSync(bin, ['validate', '-json'], {
        cwd: dir,
        encoding: 'utf8',
      });
      const parsed = JSON.parse(out);
      if (!parsed.valid) {
        throw new Error(`${bin} validate invalid for ${name}: ${out}`);
      }
      const diagNotes = (parsed.diagnostics ?? [])
        .map((d) => `${d.severity}: ${d.summary} (${d.detail ?? ''} @ ${d.range?.filename ?? ''}:${d.range?.start?.line ?? ''})`)
        .join('; ');
      console.log(
        `[PASS] ${label} (${name}): fmt + init -backend=false + validate (0 errors, ${parsed.warning_count} warnings${diagNotes ? ` -> ${diagNotes}` : ''})`,
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
}

async function fetchText(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return res.text();
}

function validateAgainstOpenApi(value, schema, docPath) {
  const errors = [];
  if (!schema || typeof schema !== 'object') return errors;

  if (schema.type === 'object') {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return [`${docPath}: expected object`];
    }
    if (Array.isArray(schema.required)) {
      for (const reqKey of schema.required) {
        if (!(reqKey in value)) {
          errors.push(`${docPath}: missing required property "${reqKey}"`);
        }
      }
    }
    if (schema.properties) {
      for (const [k, v] of Object.entries(value)) {
        if (k in schema.properties) {
          errors.push(...validateAgainstOpenApi(v, schema.properties[k], `${docPath}.${k}`));
        } else if (schema.additionalProperties === false) {
          errors.push(`${docPath}: unexpected property "${k}"`);
        }
      }
    }
  } else if (schema.type === 'array') {
    if (!Array.isArray(value)) {
      return [`${docPath}: expected array`];
    }
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push(`${docPath}: expected at least ${schema.minItems} items`);
    }
    if (schema.items) {
      value.forEach((item, idx) => {
        errors.push(...validateAgainstOpenApi(item, schema.items, `${docPath}[${idx}]`));
      });
    }
  } else if (schema.type === 'string') {
    if (typeof value !== 'string') {
      errors.push(`${docPath}: expected string`);
    } else if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
      errors.push(`${docPath}: "${value}" not in enum [${schema.enum.join(', ')}]`);
    }
  } else if (schema.type === 'boolean') {
    if (typeof value !== 'boolean') {
      errors.push(`${docPath}: expected boolean`);
    }
  } else if (schema.type === 'integer') {
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      errors.push(`${docPath}: expected integer`);
    }
  }

  return errors;
}

async function main() {
  // 1. Validate Terraform AWS (Prefix Delegation + VPC Gateway Endpoints)
  const awsRes = simulateCluster({
    instances: catalog.instances,
    workloads,
    daemonSets,
    clusterConfig: { ...DEFAULT_CLUSTER_CONFIG, cloud: 'aws', region: 'us-east-1', eksCniMode: 'prefix-delegation' },
    hiddenCostConfig: { ...DEFAULT_HIDDEN_COST_CONFIG, enableVpcGatewayEndpoint: true },
    pricingByCloud: catalog.cloudPricingDefaults,
    regionsByCloud: catalog.regions,
  }).find((r) => r.compatible);

  const tfAws = exportTerraformHcl(
    awsRes,
    { ...DEFAULT_CLUSTER_CONFIG, cloud: 'aws', region: 'us-east-1', eksCniMode: 'prefix-delegation' },
    { ...DEFAULT_HIDDEN_COST_CONFIG, enableVpcGatewayEndpoint: true },
  );
  const awsHarness = `
terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}
provider "aws" {
  region                      = "us-east-1"
  skip_credentials_validation = true
  skip_metadata_api_check     = true
  skip_requesting_account_id  = true
}
module "vpc" {
  source = "./vpc_stub"
}
`;
  for (const bin of IAC_TOOLS) {
    const label = bin === 'tofu' ? 'OpenTofu' : 'Terraform';
    const dirAws = fs.mkdtempSync(path.join(os.tmpdir(), `kubepack-${bin}-aws-`));
    try {
      fs.mkdirSync(path.join(dirAws, 'vpc_stub'));
      fs.writeFileSync(
        path.join(dirAws, 'vpc_stub/main.tf'),
        `output "vpc_id" { value = "vpc-123456" }\noutput "private_route_table_ids" { value = ["rtb-123456"] }\n`,
        'utf8',
      );
      fs.writeFileSync(path.join(dirAws, 'main.tf'), tfAws, 'utf8');
      fs.writeFileSync(path.join(dirAws, 'harness.tf'), awsHarness, 'utf8');
      execFileSync(bin, ['fmt', '-check', '-diff', 'main.tf'], { cwd: dirAws, stdio: 'pipe' });
      execFileSync(bin, ['init', '-backend=false', '-input=false'], { cwd: dirAws, stdio: 'pipe' });
      const out = execFileSync(bin, ['validate', '-json'], { cwd: dirAws, encoding: 'utf8' });
      const parsed = JSON.parse(out);
      if (!parsed.valid) throw new Error(`AWS ${bin} validate failed: ${out}`);
      console.log(`[PASS] ${label} (aws): fmt + init -backend=false + validate (0 errors, ${parsed.warning_count} warnings)`);
    } finally {
      fs.rmSync(dirAws, { recursive: true, force: true });
    }
  }

  // 2. Validate Terraform GCP
  const gcpRes = simulateCluster({
    instances: catalog.instances,
    workloads,
    daemonSets,
    clusterConfig: { ...DEFAULT_CLUSTER_CONFIG, cloud: 'gcp', region: 'us-central1' },
    hiddenCostConfig: DEFAULT_HIDDEN_COST_CONFIG,
    pricingByCloud: catalog.cloudPricingDefaults,
    regionsByCloud: catalog.regions,
  }).find((r) => r.compatible);
  const tfGcp = exportTerraformHcl(
    gcpRes,
    { ...DEFAULT_CLUSTER_CONFIG, cloud: 'gcp', region: 'us-central1' },
    DEFAULT_HIDDEN_COST_CONFIG,
  );
  runTfCase(
    'gcp',
    tfGcp,
    `
terraform {
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }
  }
}
resource "google_container_cluster" "primary" {
  name     = "kubepack-cluster"
  location = "us-central1"
}
`,
  );

  // 3. Validate Terraform Azure
  const azRes = simulateCluster({
    instances: catalog.instances,
    workloads,
    daemonSets,
    clusterConfig: { ...DEFAULT_CLUSTER_CONFIG, cloud: 'azure', region: 'eastus' },
    hiddenCostConfig: DEFAULT_HIDDEN_COST_CONFIG,
    pricingByCloud: catalog.cloudPricingDefaults,
    regionsByCloud: catalog.regions,
  }).find((r) => r.compatible);
  const tfAzure = exportTerraformHcl(
    azRes,
    { ...DEFAULT_CLUSTER_CONFIG, cloud: 'azure', region: 'eastus' },
    DEFAULT_HIDDEN_COST_CONFIG,
  );
  runTfCase(
    'azure',
    tfAzure,
    `
terraform {
  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 4.0"
    }
  }
}
provider "azurerm" {
  features {}
  resource_provider_registrations = "none"
}
resource "azurerm_kubernetes_cluster" "primary" {
  name                = "kubepack-aks"
  location            = "eastus"
  resource_group_name = "rg-kubepack"
  dns_prefix          = "kubepack"
  default_node_pool {
    name       = "system"
    node_count = 1
    vm_size    = "Standard_D2s_v5"
  }
  identity {
    type = "SystemAssigned"
  }
}
`,
  );

  // 4. Validate Karpenter v1 YAML against official upstream CRDs
  const karpenterYaml = exportKarpenterNodePool(awsRes, DEFAULT_CLUSTER_CONFIG, DEFAULT_HIDDEN_COST_CONFIG);
  const docs = yaml.loadAll(karpenterYaml);
  if (docs.length !== 2) {
    throw new Error(`Expected 2 Karpenter YAML documents, got ${docs.length}`);
  }

  const nodePoolCrdRaw = await fetchText(
    'https://raw.githubusercontent.com/aws/karpenter-provider-aws/main/pkg/apis/crds/karpenter.sh_nodepools.yaml',
  );
  const ec2NodeClassCrdRaw = await fetchText(
    'https://raw.githubusercontent.com/aws/karpenter-provider-aws/main/pkg/apis/crds/karpenter.k8s.aws_ec2nodeclasses.yaml',
  );

  const nodePoolCrd = yaml.load(nodePoolCrdRaw);
  const ec2NodeClassCrd = yaml.load(ec2NodeClassCrdRaw);
  const nodePoolSchema = nodePoolCrd.spec.versions.find((v) => v.name === 'v1').schema.openAPIV3Schema;
  const ec2NodeClassSchema = ec2NodeClassCrd.spec.versions.find((v) => v.name === 'v1').schema.openAPIV3Schema;

  const npErrors = validateAgainstOpenApi(docs[0], nodePoolSchema, 'NodePool');
  const ncErrors = validateAgainstOpenApi(docs[1], ec2NodeClassSchema, 'EC2NodeClass');
  const allKarpErrors = [...npErrors, ...ncErrors];
  if (allKarpErrors.length > 0) {
    throw new Error(`Karpenter v1 CRD schema errors:\n${allKarpErrors.join('\n')}`);
  }
  console.log('[PASS] Karpenter v1 YAML validated against official karpenter.sh/v1 NodePool & karpenter.k8s.aws/v1 EC2NodeClass CRDs (0 schema errors)');
}

main().catch((err) => {
  console.error('[FAIL]', err);
  process.exit(1);
});
