import assert from 'node:assert/strict';
import test from 'node:test';
import {
  earthworkDifference,
  moveSelectedBandKeys
} from '../js/longitudinal-profile.js';

test('calculates signed earthwork from natural ground to the rasante', () => {
  assert.equal(earthworkDifference({ ground: 100, design: 102 }), 2);
  assert.equal(earthworkDifference({ ground: 100, design: 98 }), -2);
});

test('calculates signed earthwork from natural ground to the subgrade', () => {
  assert.equal(
    earthworkDifference({ ground: 100, design: 102, subgrade: 99 }, 'subgrade'),
    -1
  );
});

test('returns no earthwork when either reference elevation is missing', () => {
  assert.equal(earthworkDifference({ ground: 100, subgrade: null }, 'subgrade'), null);
  assert.equal(earthworkDifference({ design: 102 }), null);
});

test('moves selected bands one position without changing their relative order', () => {
  const order = ['ground', 'design', 'subgrade', 'earthwork', 'slope'];
  const selected = new Set(['design', 'slope']);

  assert.deepEqual(
    moveSelectedBandKeys(order, selected, -1),
    ['design', 'ground', 'subgrade', 'slope', 'earthwork']
  );
  assert.deepEqual(
    moveSelectedBandKeys(order, selected, 1),
    ['ground', 'subgrade', 'design', 'earthwork', 'slope']
  );
});

test('does not move a selected band past the first or last position', () => {
  assert.deepEqual(
    moveSelectedBandKeys(['ground', 'design'], new Set(['ground']), -1),
    ['ground', 'design']
  );
  assert.deepEqual(
    moveSelectedBandKeys(['ground', 'design'], new Set(['design']), 1),
    ['ground', 'design']
  );
});
