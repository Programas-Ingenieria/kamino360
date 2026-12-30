import assert from 'node:assert/strict';
import test from 'node:test';
import {
  summarizeTrafficVehicles,
  trafficCounterCategories
} from '../js/traffic-counter.js';

test('summarizes vehicles by route direction and vehicle category', () => {
  const summary = summarizeTrafficVehicles([
    { type: 'car', direction: 1 },
    { type: 'pickup', direction: -1 },
    { type: 'irizarI6', direction: 1 },
    { type: 'thaiTukTuk', direction: -1 },
    { type: 'wheelLoader', direction: 1 }
  ]);

  assert.equal(summary.ida, 3);
  assert.equal(summary.vuelta, 2);
  assert.equal(summary.total, 5);
  assert.deepEqual(summary.categories.light, { ida: 1, vuelta: 1, total: 2 });
  assert.deepEqual(summary.categories.buses, { ida: 1, vuelta: 0, total: 1 });
  assert.deepEqual(summary.categories.motorcycles, { ida: 0, vuelta: 1, total: 1 });
  assert.deepEqual(summary.categories.machinery, { ida: 1, vuelta: 0, total: 1 });
});

test('keeps every configured vehicle in a category, including unknown types', () => {
  const summary = summarizeTrafficVehicles([
    { type: 'unlistedVehicle', direction: 1 }
  ]);

  assert.equal(summary.categories.other.total, 1);
  assert.equal(
    Object.values(summary.categories).reduce((total, category) => total + category.total, 0),
    summary.total
  );
  assert.equal(trafficCounterCategories.at(-1).key, 'other');
});

test('rejects invalid vehicle collections and directions', () => {
  assert.throws(() => summarizeTrafficVehicles(null), TypeError);
  assert.throws(
    () => summarizeTrafficVehicles([{ type: 'car', direction: 0 }]),
    RangeError
  );
});
