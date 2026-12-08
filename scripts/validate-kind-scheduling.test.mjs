import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateDeploymentPods } from './validate-kind-scheduling.mjs';

test('returns null until all expected active replicas exist', () => {
  const partialPods = [
    {
      metadata: { name: 'app-1' },
      spec: { nodeName: 'kind-control-plane' },
      status: { conditions: [] },
    },
  ];
  assert.equal(evaluateDeploymentPods(partialPods, 2), null);
});

test('returns null while any expected pod is still Pending without Unschedulable reason', () => {
  const pendingPods = [
    {
      metadata: { name: 'app-1' },
      spec: { nodeName: 'kind-control-plane' },
      status: { conditions: [] },
    },
    {
      metadata: { name: 'app-2' },
      spec: {},
      status: { conditions: [] },
    },
  ];
  assert.equal(evaluateDeploymentPods(pendingPods, 2), null);
});

test('ignores terminating pods with deletionTimestamp and evaluates only active replicas', () => {
  const pods = [
    {
      metadata: { name: 'old-terminating', deletionTimestamp: '2026-12-08T00:00:00Z' },
      spec: { nodeName: 'kind-control-plane' },
      status: { conditions: [] },
    },
    {
      metadata: { name: 'app-1' },
      spec: { nodeName: 'kind-control-plane' },
      status: { conditions: [] },
    },
  ];
  // Only 1 active pod exists when 2 are expected -> must wait
  assert.equal(evaluateDeploymentPods(pods, 2), null);
  // Matches expectedReplicas=1 once active count matches
  assert.deepEqual(evaluateDeploymentPods(pods, 1), {
    scheduled: 1,
    pendingUnschedulable: 0,
  });
});

test('returns scheduled count when all expected replicas are bound to nodes', () => {
  const pods = [
    {
      metadata: { name: 'app-1' },
      spec: { nodeName: 'kind-control-plane' },
      status: { conditions: [] },
    },
    {
      metadata: { name: 'app-2' },
      spec: { nodeName: 'kind-control-plane' },
      status: { conditions: [] },
    },
  ];
  assert.deepEqual(evaluateDeploymentPods(pods, 2), {
    scheduled: 2,
    pendingUnschedulable: 0,
  });
});

test('returns mixed scheduled and Unschedulable counts when partially full', () => {
  const pods = [
    {
      metadata: { name: 'app-1' },
      spec: { nodeName: 'kind-control-plane' },
      status: { conditions: [] },
    },
    {
      metadata: { name: 'app-2' },
      spec: {},
      status: {
        conditions: [{ type: 'PodScheduled', status: 'False', reason: 'Unschedulable' }],
      },
    },
  ];
  assert.deepEqual(evaluateDeploymentPods(pods, 2), {
    scheduled: 1,
    pendingUnschedulable: 1,
  });
});

test('returns 0 scheduled and 1 pendingUnschedulable for oversized pod scenario', () => {
  const pods = [
    {
      metadata: { name: 'oversize-1' },
      spec: {},
      status: {
        conditions: [{ type: 'PodScheduled', status: 'False', reason: 'Unschedulable' }],
      },
    },
  ];
  assert.deepEqual(evaluateDeploymentPods(pods, 1), {
    scheduled: 0,
    pendingUnschedulable: 1,
  });
});
