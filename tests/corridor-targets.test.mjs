import test from 'node:test';
import assert from 'node:assert/strict';
import {
  samplePathFrameAtStation,
  samplePathAtStation,
  signedLateralOffset,
  targetSideForPoint
} from '../js/corridor-targets.js';

test('samples an alignment target at the matching station', () => {
  const target = samplePathAtStation([
    { station: 0, x: 10, z: 0 },
    { station: 20, x: 30, z: 0 }
  ], 5);

  assert.deepEqual(target, { x: 15, z: 0 });
});

test('rejects a target alignment that does not cover the requested station', () => {
  assert.throws(
    () => samplePathAtStation([
      { station: 10, x: 0, z: 0 },
      { station: 20, x: 10, z: 0 }
    ], 5),
    /no cubre/i
  );
});

test('calculates positive and negative signed lateral offsets', () => {
  const origin = { x: 0, z: 0 };
  const right = { x: 1, z: 0 };

  assert.equal(signedLateralOffset(origin, right, { x: 4, z: 0 }), 4);
  assert.equal(signedLateralOffset(origin, right, { x: -3, z: 0 }), -3);
});

test('samples the baseline frame used to resolve coded-point offset targets', () => {
  const frame = samplePathFrameAtStation([
    { station: 0, x: 0, z: 0 },
    { station: 10, x: 10, z: 0 }
  ], 5);

  assert.deepEqual(frame, {
    position: { x: 5, z: 0 },
    right: { x: 0, z: -1 }
  });
});

test('derives target side from the parameter type and linked point offset', () => {
  assert.equal(targetSideForPoint('width-right', -5), 'right');
  assert.equal(targetSideForPoint('width-left', 5), 'left');
  assert.equal(targetSideForPoint('elevation', 0), 'both');
  assert.equal(targetSideForPoint('offset', -4), 'left');
  assert.equal(targetSideForPoint('offset', 3), 'right');
});
