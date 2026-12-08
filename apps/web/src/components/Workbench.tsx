import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Download, Share2 } from 'lucide-react';
import {
  DEFAULT_CLUSTER_CONFIG,
  DEFAULT_HIDDEN_COST_CONFIG,
  WORKLOAD_PRESETS,
  decodeShareState,
  encodeShareState,
  formatHourlyPrice,
  parseKubernetesYaml,
  simulateCluster,
  type CatalogData,
  type ClusterConfig,
  type DaemonSetSpec,
  type HiddenCostConfig,
  type InstanceSimulationResult,
  type ParsedYamlResult,
  type WorkloadSpec,
} from '@kubepack/engine';
import type { SimulationWorkerRequest, SimulationWorkerResponse } from '../workers/simulator.worker';
import type { YamlWorkerRequest, YamlWorkerResponse } from '../workers/yaml.worker';
import { DaemonSetPanel } from './DaemonSetPanel';
import { ExportModal } from './ExportModal';
import { HiddenCostPanel } from './HiddenCostPanel';
import { InstanceTable } from './InstanceTable';
import { NodePackSvg } from './NodePackSvg';
import { WarningsPanel } from './WarningsPanel';
import { WorkloadBuilder } from './WorkloadBuilder';
import { YamlInput } from './YamlInput';

interface WorkbenchProps {
  catalog: CatalogData;
}

type InputTab = 'builder' | 'yaml' | 'daemonsets' | 'hidden-costs';

const PROVENANCE_STYLES = {
  verified: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
  estimated: 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300',
  manual: 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  unavailable: 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
};

const emptySubscribe = () => () => {};

export function Workbench({ catalog }: WorkbenchProps) {
  const isHydrated = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
  const initialDaemonSets = useMemo<DaemonSetSpec[]>(
    () =>
      catalog.daemonSets.map((d) => ({
        id: d.id,
        name: d.name,
        cpuMillicores: d.cpuMillicores,
        memoryMiB: d.memoryMiB,
        hostNetwork: d.hostNetwork,
        enabled: d.enabledByDefault,
        description: d.description,
      })),
    [catalog.daemonSets],
  );

  const [clusterConfig, setClusterConfig] = useState<ClusterConfig>(DEFAULT_CLUSTER_CONFIG);
  const [hiddenCost, setHiddenCost] = useState<HiddenCostConfig>(DEFAULT_HIDDEN_COST_CONFIG);
  const [workloads, setWorkloads] = useState<WorkloadSpec[]>(WORKLOAD_PRESETS[1]!.workloads);
  const [daemonSets, setDaemonSets] = useState<DaemonSetSpec[]>(initialDaemonSets);
  const [selectedInstanceId, setSelectedInstanceId] = useState<string>('aws:m7g.xlarge');
  const [activeTab, setActiveTab] = useState<InputTab>('builder');
  const [activePresetId, setActivePresetId] = useState<string>(WORKLOAD_PRESETS[1]!.id);
  const [exportOpen, setExportOpen] = useState(false);
  const [shareUrl, setShareUrl] = useState<string>('https://kubepack.abhiram.top');

  const [results, setResults] = useState<InstanceSimulationResult[]>(() =>
    simulateCluster({
      instances: catalog.instances,
      workloads: WORKLOAD_PRESETS[1]!.workloads,
      daemonSets: initialDaemonSets,
      clusterConfig: DEFAULT_CLUSTER_CONFIG,
      hiddenCostConfig: DEFAULT_HIDDEN_COST_CONFIG,
      pricingByCloud: catalog.cloudPricingDefaults,
      regionsByCloud: catalog.regions,
    }),
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const hash = window.location.hash;
    if (hash.startsWith('#state=')) {
      const decoded = decodeShareState(hash.slice('#state='.length));
      if (decoded.valid && decoded.state && decoded.workloads) {
        const s = decoded.state;
        const decodedWorkloads = decoded.workloads;
        queueMicrotask(() => {
          setClusterConfig((prev) => ({
            ...prev,
            cloud: s.cloud,
            region: s.region,
            strategy: s.strategy,
            useSpot: s.useSpot,
            hpaScenario: s.hpaScenario,
            includeCoreDnsDeployment: s.includeCoreDnsDeployment,
            eksCniMode: s.eksCniMode,
            eksReservedEnis: s.eksReservedEnis,
            eksWarmPrefixTarget: s.eksWarmPrefixTarget,
            gkeOs: s.gkeOs,
            gkeMaxPodsPerNode: s.gkeMaxPodsPerNode,
            aksCniMode: s.aksCniMode,
            archFilter: s.archFilter,
          }));
          setHiddenCost(s.hiddenCost);
          setWorkloads(decodedWorkloads);
          setDaemonSets(
            initialDaemonSets.map((d) => ({
              ...d,
              enabled: s.enabledDaemonSetIds.includes(d.id),
            })),
          );
          if (s.selectedInstanceId) {
            setSelectedInstanceId(s.selectedInstanceId);
          }
          setActivePresetId('custom');
        });
        return;
      }
    }

    const params = new URLSearchParams(window.location.search);
    const cloudParam = params.get('cloud');
    const instanceParam = params.get('instance');
    if (
      cloudParam === 'aws' ||
      cloudParam === 'gcp' ||
      cloudParam === 'azure' ||
      cloudParam === 'generic'
    ) {
      const firstRegion = catalog.regions[cloudParam]?.[0]?.id ?? 'us-east-1';
      queueMicrotask(() => {
        setClusterConfig((prev) => ({ ...prev, cloud: cloudParam, region: firstRegion }));
      });
    }
    if (instanceParam) {
      const match = catalog.instances.find(
        (vm) => vm.id === instanceParam || vm.slug === instanceParam || vm.name === instanceParam,
      );
      if (match) {
        const firstRegion = catalog.regions[match.cloud]?.[0]?.id ?? 'us-east-1';
        queueMicrotask(() => {
          setClusterConfig((prev) => ({ ...prev, cloud: match.cloud, region: firstRegion }));
          setSelectedInstanceId(match.id);
        });
      }
    }
  }, [catalog.instances, catalog.regions, initialDaemonSets]);

  const [completedSimSeq, setCompletedSimSeq] = useState(0);
  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);
  const yamlWorkerRef = useRef<Worker | null>(null);
  const yamlReqIdRef = useRef(0);
  const yamlPendingRef = useRef<{
    requestId: number;
    resolve: (result: ParsedYamlResult) => void;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);

  useEffect(() => {
    if (typeof Worker !== 'undefined') {
      try {
        const w = new Worker(new URL('../workers/simulator.worker.ts', import.meta.url), {
          type: 'module',
        });
        w.onmessage = (event: MessageEvent<SimulationWorkerResponse>) => {
          if (event.data.requestId === reqIdRef.current) {
            setResults(event.data.results);
            setCompletedSimSeq(event.data.requestId);
          }
        };
        workerRef.current = w;
      } catch {
        workerRef.current = null;
      }

      const initYamlWorker = () => {
        try {
          const yw = new Worker(new URL('../workers/yaml.worker.ts', import.meta.url), {
            type: 'module',
          });
          yw.onmessage = (event: MessageEvent<YamlWorkerResponse>) => {
            const pending = yamlPendingRef.current;
            if (pending && event.data.requestId === pending.requestId) {
              clearTimeout(pending.timer);
              yamlPendingRef.current = null;
              pending.resolve(event.data.result);
            }
          };
          yw.onerror = () => {
            const pending = yamlPendingRef.current;
            if (pending) {
              clearTimeout(pending.timer);
              yamlPendingRef.current = null;
              pending.resolve({
                workloads: [],
                daemonSetsFound: [],
                hpaTargets: [],
                redactedCount: 0,
                ignoredKinds: [],
                warnings: [],
                error: 'YAML parser worker encountered an execution error.',
              });
            }
          };
          yamlWorkerRef.current = yw;
        } catch {
          yamlWorkerRef.current = null;
        }
      };
      initYamlWorker();

      return () => {
        workerRef.current?.terminate();
        workerRef.current = null;
        if (yamlPendingRef.current) {
          clearTimeout(yamlPendingRef.current.timer);
          yamlPendingRef.current = null;
        }
        yamlWorkerRef.current?.terminate();
        yamlWorkerRef.current = null;
      };
    }
  }, []);

  const parseYamlWithTimeout = (yamlText: string): Promise<ParsedYamlResult> => {
    const worker = yamlWorkerRef.current;
    if (!worker) {
      return Promise.resolve(parseKubernetesYaml(yamlText));
    }

    return new Promise((resolve) => {
      yamlReqIdRef.current += 1;
      const requestId = yamlReqIdRef.current;

      if (yamlPendingRef.current) {
        clearTimeout(yamlPendingRef.current.timer);
      }

      const timer = setTimeout(() => {
        if (yamlPendingRef.current?.requestId === requestId) {
          yamlPendingRef.current = null;
          worker.terminate();
          yamlWorkerRef.current = null;
          resolve({
            workloads: [],
            daemonSetsFound: [],
            hpaTargets: [],
            redactedCount: 0,
            ignoredKinds: [],
            warnings: [],
            error: 'YAML rejected by security guard: parser exceeded 2500ms CPU timeout.',
          });
        }
      }, 2_500);

      yamlPendingRef.current = { requestId, resolve, timer };
      const req: YamlWorkerRequest = { requestId, yamlText };
      worker.postMessage(req);
    });
  };

  useEffect(() => {
    reqIdRef.current += 1;
    const reqId = reqIdRef.current;

    if (workerRef.current) {
      const payload: SimulationWorkerRequest = {
        requestId: reqId,
        instances: catalog.instances,
        workloads,
        daemonSets,
        clusterConfig,
        hiddenCostConfig: hiddenCost,
        pricingByCloud: catalog.cloudPricingDefaults,
        regionsByCloud: catalog.regions,
      };
      workerRef.current.postMessage(payload);
    } else {
      setResults(
        simulateCluster({
          instances: catalog.instances,
          workloads,
          daemonSets,
          clusterConfig,
          hiddenCostConfig: hiddenCost,
          pricingByCloud: catalog.cloudPricingDefaults,
          regionsByCloud: catalog.regions,
        }),
      );
      queueMicrotask(() => setCompletedSimSeq(reqId));
    }
  }, [
    catalog.instances,
    catalog.cloudPricingDefaults,
    catalog.regions,
    workloads,
    daemonSets,
    clusterConfig,
    hiddenCost,
  ]);

  const [nowMs, setNowMs] = useState<number | null>(null);

  useEffect(() => {
    queueMicrotask(() => setNowMs(Date.now()));
  }, []);

  const selectedResult = useMemo(() => {
    return (
      results.find((r) => r.instance.id === selectedInstanceId) ??
      results.find((r) => r.compatible) ??
      results[0]!
    );
  }, [results, selectedInstanceId]);

  const priceAgeDays = useMemo(() => {
    if (nowMs === null) return 0;
    const rawDate = selectedResult?.priceProvenance.updatedAt;
    if (!rawDate) return null;
    const parsedMs = Date.parse(rawDate);
    if (!Number.isFinite(parsedMs)) return null;
    return Math.max(0, Math.floor((nowMs - parsedMs) / 86_400_000));
  }, [nowMs, selectedResult?.priceProvenance.updatedAt]);

  const isPriceStale =
    nowMs !== null &&
    selectedResult?.priceProvenance.status !== 'manual' &&
    selectedResult?.priceProvenance.status !== 'unavailable' &&
    (priceAgeDays === null || priceAgeDays > 30);

  const regionOptions = catalog.regions[clusterConfig.cloud] ?? [];
  const hasAnyHpa = workloads.some(
    (w) => w.hpaMinReplicas !== undefined || w.hpaMaxReplicas !== undefined,
  );

  const applyPreset = (presetId: string) => {
    const preset = WORKLOAD_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setActivePresetId(preset.id);
    setWorkloads(preset.workloads);
    const defaultRegion = catalog.regions[preset.suggestedCloud]?.[0]?.id ?? 'us-east-1';
    setClusterConfig((prev) => ({
      ...prev,
      cloud: preset.suggestedCloud,
      region: defaultRegion,
      eksCniMode: preset.suggestedEksCniMode ?? prev.eksCniMode,
    }));
    if (preset.hiddenCost) {
      setHiddenCost((prev) => ({ ...prev, ...preset.hiddenCost }));
    }
    if (preset.id === 'eks-eni-trap') {
      setSelectedInstanceId('aws:t3.medium');
    }
  };

  const openExportWithFreshShareUrl = () => {
    const encoded = encodeShareState({
      clusterConfig,
      hiddenCost,
      workloads,
      daemonSets,
      selectedInstanceId: selectedResult?.instance.id,
    });
    const origin =
      typeof window !== 'undefined' ? window.location.origin : 'https://kubepack.abhiram.top';
    setShareUrl(`${origin}/#state=${encoded}`);
    setExportOpen(true);
  };

  return (
    <div
      data-hydrated={isHydrated ? 'true' : 'false'}
      data-sim-seq={completedSimSeq}
      className="mx-auto max-w-7xl px-4 py-6 space-y-5"
    >
      <section className="rounded-xl border border-[var(--kp-border)] bg-[var(--kp-surface)] p-4 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight text-[var(--kp-text)]">
                Kubernetes Bin-Packing, ENI/IP &amp; Hidden Cloud Cost Simulator
              </h1>
              <span className="inline-flex items-center rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300">
                Public Beta &bull; v0.1.1
              </span>
            </div>
            <p className="text-xs text-[var(--kp-muted)] mt-0.5">
              Planning estimates using documented <code className="font-mono">kube-reserved</code>, VPC CNI limits, DaemonSet overhead, and public reference pricing.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs">
              <span className="font-medium text-[var(--kp-muted)]">Preset:</span>
              <select
                aria-label="Workload preset"
                value={activePresetId}
                onChange={(e) => applyPreset(e.target.value)}
                className="rounded-lg border border-[var(--kp-border)] bg-[var(--kp-bg)] px-2.5 py-1.5 text-xs font-medium min-h-[38px]"
              >
                {WORKLOAD_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
                {activePresetId === 'custom' && <option value="custom">Custom / Imported</option>}
              </select>
            </label>

            <button
              type="button"
              onClick={openExportWithFreshShareUrl}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-800 cursor-pointer min-h-[38px]"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export / Share
            </button>
          </div>
        </div>

        {/* Cluster & Networking Configuration Toolbar */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-2 border-t border-[var(--kp-border)] text-xs">
          <label className="space-y-1">
            <span className="block text-[11px] font-medium text-[var(--kp-muted)]">Provider</span>
            <select
              aria-label="Cloud provider"
              value={clusterConfig.cloud}
              onChange={(e) => {
                const nextCloud = e.target.value as ClusterConfig['cloud'];
                const nextRegion = catalog.regions[nextCloud]?.[0]?.id ?? 'us-east-1';
                setClusterConfig((prev) => ({
                  ...prev,
                  cloud: nextCloud,
                  region: nextRegion,
                }));
              }}
              className="w-full rounded-md border border-[var(--kp-border)] bg-[var(--kp-bg)] px-2 py-1.5 font-medium min-h-[36px]"
            >
              <option value="aws">AWS EKS</option>
              <option value="gcp">GCP GKE</option>
              <option value="azure">Azure AKS</option>
              <option value="generic">Generic K8s</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="block text-[11px] font-medium text-[var(--kp-muted)]">Region</span>
            <select
              aria-label="Cloud region"
              value={clusterConfig.region}
              onChange={(e) =>
                setClusterConfig((prev) => ({ ...prev, region: e.target.value }))
              }
              className="w-full rounded-md border border-[var(--kp-border)] bg-[var(--kp-bg)] px-2 py-1.5 font-medium min-h-[36px]"
            >
              {regionOptions.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.id} ({r.priceStatus === 'verified' ? 'Ref' : r.priceStatus})
                </option>
              ))}
            </select>
          </label>

          {clusterConfig.cloud === 'aws' && (
            <label className="space-y-1">
              <span
                className="block text-[11px] font-medium text-[var(--kp-muted)]"
                title="Prefix Delegation attaches /28 (16-IP) blocks on Nitro instances, raising maxPods at the cost of +11 MiB kube-reserved RAM per pod."
              >
                AWS VPC CNI Mode
              </span>
              <select
                aria-label="AWS VPC CNI mode"
                value={clusterConfig.eksCniMode}
                onChange={(e) =>
                  setClusterConfig((prev) => ({
                    ...prev,
                    eksCniMode: e.target.value as ClusterConfig['eksCniMode'],
                  }))
                }
                className="w-full rounded-md border border-[var(--kp-border)] bg-[var(--kp-bg)] px-2 py-1.5 font-medium min-h-[36px]"
              >
                <option value="standard-eni">Standard ENI IPv4</option>
                <option value="prefix-delegation">Prefix Delegation (/28)</option>
              </select>
            </label>
          )}

          {clusterConfig.cloud === 'gcp' && (
            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-[var(--kp-muted)]">GKE Node OS</span>
              <select
                aria-label="GKE Node OS"
                value={clusterConfig.gkeOs}
                onChange={(e) =>
                  setClusterConfig((prev) => ({
                    ...prev,
                    gkeOs: e.target.value as ClusterConfig['gkeOs'],
                  }))
                }
                className="w-full rounded-md border border-[var(--kp-border)] bg-[var(--kp-bg)] px-2 py-1.5 font-medium min-h-[36px]"
              >
                <option value="cos">Container-Optimized OS</option>
                <option value="ubuntu">Ubuntu</option>
              </select>
            </label>
          )}

          {clusterConfig.cloud === 'azure' && (
            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-[var(--kp-muted)]">AKS CNI Mode</span>
              <select
                aria-label="AKS CNI Mode"
                value={clusterConfig.aksCniMode}
                onChange={(e) =>
                  setClusterConfig((prev) => ({
                    ...prev,
                    aksCniMode: e.target.value as ClusterConfig['aksCniMode'],
                  }))
                }
                className="w-full rounded-md border border-[var(--kp-border)] bg-[var(--kp-bg)] px-2 py-1.5 font-medium min-h-[36px]"
              >
                <option value="azure-cni-overlay">Azure CNI Overlay (250 pods)</option>
                <option value="kubenet">Kubenet (110 pods)</option>
                <option value="azure-cni-node-subnet">Node Subnet (30 pods)</option>
              </select>
            </label>
          )}

          <label className="space-y-1">
            <span
              className="block text-[11px] font-medium text-[var(--kp-muted)]"
              title="Planning heuristic: BFD packs tightly into existing nodes; FFD places into the first available node. Not an exact kube-scheduler simulation."
            >
              Packing Heuristic
            </span>
            <select
              aria-label="Bin-packing heuristic"
              value={clusterConfig.strategy}
              onChange={(e) =>
                setClusterConfig((prev) => ({
                  ...prev,
                  strategy: e.target.value as ClusterConfig['strategy'],
                }))
              }
              className="w-full rounded-md border border-[var(--kp-border)] bg-[var(--kp-bg)] px-2 py-1.5 font-medium min-h-[36px]"
            >
              <option value="bfd">Best-Fit Decreasing</option>
              <option value="ffd">First-Fit Decreasing</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="block text-[11px] font-medium text-[var(--kp-muted)]">CPU Architecture</span>
            <select
              aria-label="CPU architecture filter"
              value={clusterConfig.archFilter}
              onChange={(e) =>
                setClusterConfig((prev) => ({
                  ...prev,
                  archFilter: e.target.value as ClusterConfig['archFilter'],
                }))
              }
              className="w-full rounded-md border border-[var(--kp-border)] bg-[var(--kp-bg)] px-2 py-1.5 font-medium min-h-[36px]"
            >
              <option value="all">All (x86 + ARM64)</option>
              <option value="arm64">ARM64 / Graviton</option>
              <option value="x86_64">x86_64 Only</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="block text-[11px] font-medium text-[var(--kp-muted)]">Pricing Tier</span>
            <select
              aria-label="Pricing tier"
              value={clusterConfig.useSpot ? 'spot' : 'ondemand'}
              onChange={(e) =>
                setClusterConfig((prev) => ({
                  ...prev,
                  useSpot: e.target.value === 'spot',
                }))
              }
              className="w-full rounded-md border border-[var(--kp-border)] bg-[var(--kp-bg)] px-2 py-1.5 font-medium min-h-[36px]"
            >
              <option value="ondemand">On-Demand</option>
              <option value="spot">Spot Estimate (~60% off)</option>
            </select>
          </label>
        </div>

        {/* Secondary Networking & System Options Row */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-2 border-t border-[var(--kp-border)] text-xs text-[var(--kp-muted)]">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={clusterConfig.includeCoreDnsDeployment}
              onChange={(e) =>
                setClusterConfig((prev) => ({
                  ...prev,
                  includeCoreDnsDeployment: e.target.checked,
                }))
              }
              className="h-4 w-4 rounded"
            />
            <span>Include CoreDNS Deployment (2&times; 100m / 70Mi)</span>
          </label>

          {clusterConfig.cloud === 'aws' && (
            <>
              <label className="inline-flex items-center gap-1.5">
                <span>Reserved ENIs:</span>
                <select
                  aria-label="Reserved ENIs"
                  value={clusterConfig.eksReservedEnis}
                  onChange={(e) =>
                    setClusterConfig((prev) => ({
                      ...prev,
                      eksReservedEnis: Number(e.target.value) || 0,
                    }))
                  }
                  className="rounded border border-[var(--kp-border)] bg-[var(--kp-bg)] px-1.5 py-0.5 font-mono text-xs text-[var(--kp-text)]"
                >
                  <option value={0}>0 (Default VPC CNI)</option>
                  <option value={1}>1 (Custom Networking / ENIConfig)</option>
                </select>
              </label>

              {clusterConfig.eksCniMode === 'prefix-delegation' && (
                <label className="inline-flex items-center gap-1.5">
                  <span>Warm /28 Prefix Target:</span>
                  <input
                    type="number"
                    min={0}
                    max={5}
                    value={clusterConfig.eksWarmPrefixTarget}
                    onChange={(e) =>
                      setClusterConfig((prev) => ({
                        ...prev,
                        eksWarmPrefixTarget: Math.max(0, Math.min(5, Number(e.target.value) || 0)),
                      }))
                    }
                    className="w-12 rounded border border-[var(--kp-border)] bg-[var(--kp-bg)] px-1.5 py-0.5 font-mono text-xs text-[var(--kp-text)]"
                  />
                </label>
              )}
            </>
          )}

          {hasAnyHpa && (
            <label className="inline-flex items-center gap-1.5">
              <span>HPA Scale Scenario:</span>
              <select
                aria-label="HPA Scale Scenario"
                value={clusterConfig.hpaScenario}
                onChange={(e) =>
                  setClusterConfig((prev) => ({
                    ...prev,
                    hpaScenario: e.target.value as ClusterConfig['hpaScenario'],
                  }))
                }
                className="rounded border border-[var(--kp-border)] bg-[var(--kp-bg)] px-2 py-0.5 font-medium text-xs text-[var(--kp-text)]"
              >
                <option value="current">Manifest Replicas</option>
                <option value="min">HPA Min Replicas</option>
                <option value="max">HPA Max Replicas (Peak)</option>
              </select>
            </label>
          )}
        </div>
      </section>

      {/* Main 2-Column Workbench */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column: Inputs */}
        <section className="lg:col-span-5 min-w-0 rounded-xl border border-[var(--kp-border)] bg-[var(--kp-surface)] p-4 space-y-4">
          <div
            role="tablist"
            aria-label="Configuration inputs"
            className="grid grid-cols-2 sm:grid-cols-4 gap-1 rounded-lg bg-[var(--kp-surface-2)] p-1 text-xs"
          >
            {(
              [
                ['builder', 'Workloads'],
                ['yaml', 'Paste YAML'],
                ['daemonsets', 'DaemonSets'],
                ['hidden-costs', 'Hidden Costs'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                role="tab"
                type="button"
                aria-selected={activeTab === id}
                onClick={() => setActiveTab(id)}
                className={`rounded-md px-2 py-1.5 font-medium cursor-pointer transition-colors min-h-[36px] ${
                  activeTab === id
                    ? 'bg-[var(--kp-surface)] text-[var(--kp-text)] shadow-xs'
                    : 'text-[var(--kp-muted)] hover:text-[var(--kp-text)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {activeTab === 'builder' && (
            <WorkloadBuilder
              workloads={workloads}
              onChange={(next) => {
                setWorkloads(next);
                setActivePresetId('custom');
              }}
            />
          )}

          {activeTab === 'yaml' && (
            <YamlInput
              parseYaml={parseYamlWithTimeout}
              onImport={(importedWorkloads, importedDs) => {
                if (importedWorkloads.length > 0) {
                  setWorkloads(importedWorkloads);
                  setActivePresetId('custom');
                }
                if (importedDs.length > 0) {
                  setDaemonSets((prev) => [...prev, ...importedDs]);
                }
              }}
            />
          )}

          {activeTab === 'daemonsets' && (
            <DaemonSetPanel daemonSets={daemonSets} onChange={setDaemonSets} />
          )}

          {activeTab === 'hidden-costs' && (
            <HiddenCostPanel
              cloud={clusterConfig.cloud}
              config={hiddenCost}
              customHourlyPriceUsd={clusterConfig.customHourlyPriceUsd}
              costs={selectedResult?.costs}
              priceUnavailable={selectedResult?.priceProvenance.status === 'unavailable'}
              onChange={setHiddenCost}
              onCustomHourlyChange={(val) =>
                setClusterConfig((prev) => ({ ...prev, customHourlyPriceUsd: val }))
              }
            />
          )}
        </section>

        {/* Right Column: Results */}
        <section className="lg:col-span-7 min-w-0 space-y-4">
          {selectedResult && (
            <>
              <div aria-live="polite" className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-xl border border-[var(--kp-border)] bg-[var(--kp-surface)] p-3.5">
                  <span className="text-[11px] uppercase tracking-wide text-[var(--kp-muted)]">
                    Est. Monthly Total
                  </span>
                  <p data-testid="kpi-total-cost" className="mt-1 font-mono text-xl font-bold text-[var(--kp-text)]">
                    {!selectedResult.compatible ||
                    selectedResult.priceProvenance.status === 'unavailable'
                      ? 'N/A'
                      : `$${selectedResult.costs.totalMonthlyUsd.toFixed(0)}`}
                  </p>
                  <p className="text-[11px] text-[var(--kp-muted)] font-mono">
                    {!selectedResult.compatible
                      ? 'Incompatible'
                      : selectedResult.priceProvenance.status === 'unavailable'
                        ? `Unpriced VM (+$${selectedResult.costs.hiddenTotalMonthlyUsd.toFixed(0)} infra)`
                        : `$${selectedResult.costs.computeMonthlyUsd.toFixed(0)} VM + $${selectedResult.costs.hiddenTotalMonthlyUsd.toFixed(0)} infra`}
                  </p>
                </div>

                <div className="rounded-xl border border-[var(--kp-border)] bg-[var(--kp-surface)] p-3.5">
                  <span className="text-[11px] uppercase tracking-wide text-[var(--kp-muted)]">
                    Selected Nodes
                  </span>
                  <p data-testid="kpi-node-count" className="mt-1 font-mono text-xl font-bold text-[var(--kp-text)]">
                    {selectedResult.compatible ? `${selectedResult.nodeCount}×` : '—'}
                  </p>
                  <p className="text-[11px] text-[var(--kp-muted)] font-mono truncate">
                    {selectedResult.instance.name}
                  </p>
                </div>

                <div className="rounded-xl border border-[var(--kp-border)] bg-[var(--kp-surface)] p-3.5">
                  <span className="text-[11px] uppercase tracking-wide text-[var(--kp-muted)]">
                    Pack Efficiency
                  </span>
                  <p className="mt-1 font-mono text-xl font-bold text-[var(--kp-text)]">
                    {selectedResult.compatible
                      ? `${selectedResult.cpuUtilizationPct}% / ${selectedResult.memoryUtilizationPct}%`
                      : '—'}
                  </p>
                  <p className="text-[11px] text-[var(--kp-muted)]">
                    CPU / RAM ({selectedResult.bottleneck})
                  </p>
                </div>

                <div className="rounded-xl border border-[var(--kp-border)] bg-[var(--kp-surface)] p-3.5">
                  <span className="text-[11px] uppercase tracking-wide text-[var(--kp-muted)]">
                    Max Pods &amp; CIDR
                  </span>
                  <p data-testid="kpi-max-pods" className="mt-1 font-mono text-xl font-bold text-[var(--kp-text)]">
                    {selectedResult.allocatable.maxPods}
                  </p>
                  <p className="text-[11px] text-[var(--kp-muted)] font-mono">
                    Min {selectedResult.cidr.recommendedCidr} ({selectedResult.cidr.requiredPrivateIps} IPs)
                  </p>
                </div>
              </div>

              {/* Price Provenance Banner */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--kp-border)] bg-[var(--kp-surface)] px-3.5 py-2 text-[11px] text-[var(--kp-muted)]">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    data-testid="price-provenance-badge"
                    className={`inline-flex rounded border px-1.5 py-0.5 font-semibold uppercase ${PROVENANCE_STYLES[selectedResult.priceProvenance.status]}`}
                  >
                    {selectedResult.priceProvenance.status}
                  </span>
                  <span className="font-mono text-[var(--kp-text)]">
                    {formatHourlyPrice(
                      selectedResult.priceProvenance.effectiveHourlyUsd,
                      selectedResult.priceProvenance.status,
                      selectedResult.priceProvenance.currency,
                    )}
                  </span>
                  <span>
                    ({selectedResult.priceProvenance.pricingModel} &bull;{' '}
                    {selectedResult.priceProvenance.region})
                  </span>
                </div>
                <span className="truncate max-w-md" title={selectedResult.priceProvenance.source}>
                  {selectedResult.priceProvenance.source} &bull; {selectedResult.priceProvenance.updatedAt.slice(0, 10)}
                  {isPriceStale && (
                    <span
                      data-testid="price-stale-badge"
                      className="ml-2 inline-flex rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-800 dark:text-amber-300"
                    >
                      Stale (&gt;30d)
                    </span>
                  )}
                </span>
              </div>

              <WarningsPanel warnings={selectedResult.warnings} />

              <aside
                aria-label="Simulation scope and limitations"
                data-testid="scheduling-limitations-notice"
                className="rounded-xl border border-[var(--kp-border)] bg-[var(--kp-surface-2)]/70 px-3.5 py-2.5 text-[11px] text-[var(--kp-muted)] leading-relaxed"
              >
                <strong className="font-semibold text-[var(--kp-text)]">
                  Scope &amp; Planning Limitations (Public Beta):
                </strong>{' '}
                Uses deterministic FFD/BFD heuristics, not <code className="font-mono">kube-scheduler</code>.
                Pod placement does not enforce <code className="font-mono">nodeAffinity</code>,{' '}
                <code className="font-mono">podAntiAffinity</code>,{' '}
                <code className="font-mono">topologySpreadConstraints</code>, taints/tolerations, GPUs, or PVC zone
                binding (detected constraints trigger warnings above). Validate{' '}
                <span className="font-semibold">estimated</span>/reference prices and starter IaC templates before production rollout.
              </aside>

              <div className="rounded-xl border border-[var(--kp-border)] bg-[var(--kp-surface)] p-4">
                <NodePackSvg result={selectedResult} />
              </div>

              <div className="rounded-xl border border-[var(--kp-border)] bg-[var(--kp-surface)] p-4">
                <InstanceTable
                  results={results}
                  selectedInstanceId={selectedResult.instance.id}
                  onSelect={(id) => setSelectedInstanceId(id)}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--kp-border)] bg-[var(--kp-surface)] px-4 py-3 text-xs">
                <span className="text-[var(--kp-muted)]">
                  Schedulable/node ({selectedResult.allocatable.kubeReservedCpuMillicores}m /{' '}
                  {selectedResult.allocatable.kubeReservedMemoryMiB} MiB kube-reserved + DaemonSets):{' '}
                  <strong className="font-mono text-[var(--kp-text)]">
                    {selectedResult.schedulableCpuMillicores}m CPU, {selectedResult.schedulableMemoryMiB} MiB RAM,{' '}
                    {Math.min(selectedResult.schedulablePodSlots, selectedResult.schedulableVpcIpSlots)} pods
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={openExportWithFreshShareUrl}
                  className="inline-flex items-center gap-1.5 font-semibold text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
                >
                  <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Copy Terraform / Karpenter / PR Table
                </button>
              </div>
            </>
          )}
        </section>
      </div>

      {selectedResult && (
        <ExportModal
          open={exportOpen}
          onClose={() => setExportOpen(false)}
          results={results}
          selectedResult={selectedResult}
          clusterConfig={clusterConfig}
          hiddenConfig={hiddenCost}
          shareUrl={shareUrl}
        />
      )}
    </div>
  );
}
