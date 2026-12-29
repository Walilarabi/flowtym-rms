import assert from 'node:assert/strict';
import test from 'node:test';
import { centerDemandIndex } from '../../supabase/functions/revenue-api/_shared/pricingEngine';

test("l'indice habituel vaut 50 et l'échelle reste monotone", () => {
  assert.equal(centerDemandIndex(27, 27), 50);
  assert.equal(centerDemandIndex(0, 27), 0);
  assert.equal(centerDemandIndex(100, 27), 100);
  assert.equal(centerDemandIndex(63.5, 27), 75);
  for (let i = 1; i <= 100; i++) assert.ok(centerDemandIndex(i, 27) > centerDemandIndex(i - 1, 27));
});
