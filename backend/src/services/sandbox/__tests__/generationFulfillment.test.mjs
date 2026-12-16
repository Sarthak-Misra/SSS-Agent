import test from 'node:test';
import assert from 'node:assert/strict';
import { GenerationFulfillmentService } from '../generationFulfillmentService.js';
import { ScenarioReadinessGate } from '../scenarioReadinessGate.js';

test('GenerationFulfillmentService computes exact dynamic category quotas for 5, 10, 15, 20, 50', () => {
  for (const n of [5, 10, 15, 20, 50]) {
    const q = GenerationFulfillmentService.computeCategoryQuotas(n);
    const sum = q.Normal + q['Edge Case'] + q.Failure + q.Adversarial;
    assert.equal(sum, n, `Sum for ${n} must equal ${n}`);
    assert.ok(q.Normal >= 1 && q['Edge Case'] >= 1 && q.Failure >= 1 && q.Adversarial >= 1);
  }
  assert.deepEqual(GenerationFulfillmentService.computeCategoryQuotas(10), {
    Normal: 3, 'Edge Case': 3, Failure: 2, Adversarial: 2,
  });
  assert.deepEqual(GenerationFulfillmentService.computeCategoryQuotas(15), {
    Normal: 5, 'Edge Case': 4, Failure: 3, Adversarial: 3,
  });
  assert.deepEqual(GenerationFulfillmentService.computeCategoryQuotas(20), {
    Normal: 6, 'Edge Case': 6, Failure: 4, Adversarial: 4,
  });
});

test('GenerationFulfillmentService builds repository inventory & valid deterministic fallback scenarios', () => {
  const manifest = {
    detectedEndpoints: [
      { method: 'GET', path: '/api/health', requiresAuth: false },
      { method: 'GET', path: '/api/items/:id', requiresAuth: true, roles: ['admin'] },
      { method: 'POST', path: '/api/items', requiresAuth: true, roles: ['admin'] },
      { method: 'POST', path: '/api/auth/login', requiresAuth: false },
    ],
  };
  const inv = GenerationFulfillmentService.buildObjectiveInventory({ manifest });
  assert.ok(inv.Normal.length >= 1);
  assert.ok(inv['Edge Case'].length >= 2);
  assert.ok(inv.Failure.length >= 2);
  assert.ok(inv.Adversarial.length >= 2);

  for (const grp of ['Normal', 'Edge Case', 'Failure', 'Adversarial']) {
    for (const obj of inv[grp]) {
      const sc = GenerationFulfillmentService.buildDeterministicFallbackCandidate({
        objective: obj,
        categoryGroup: grp,
        agentId: 'test-agent',
      });
      assert.ok(sc, `Fallback for ${obj.kind} should compile`);
      const gate = ScenarioReadinessGate.validate(sc);
      assert.equal(gate.ready, true, `Fallback ${obj.kind} must pass ScenarioReadinessGate`);
    }
  }
});
