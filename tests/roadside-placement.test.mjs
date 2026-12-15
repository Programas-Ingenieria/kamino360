import assert from 'node:assert/strict';
import test from 'node:test';
import {
  guardrailLateralOffset,
  roadSideSign
} from '../js/roadside-placement.mjs';

test('road side signs match left and right of the increasing alignment', () => {
  assert.equal(roadSideSign('left'), -1);
  assert.equal(roadSideSign('right'), 1);
});

test('guardrails project from the axis or the selected road edge', () => {
  assert.equal(guardrailLateralOffset('axis', 'left', 6.65, 6), -6.65);
  assert.equal(guardrailLateralOffset('axis', 'right', 6.65, 6), 6.65);
  assert.equal(guardrailLateralOffset('right-edge', 'right', 0.65, 6), 6.65);
  assert.equal(guardrailLateralOffset('left-edge', 'left', 0.65, 6), -6.65);
});

test('roadside placement rejects invalid sides, references, and distances', () => {
  assert.throws(() => roadSideSign('both'), RangeError);
  assert.throws(() => roadSideSign('toString'), RangeError);
  assert.throws(() => guardrailLateralOffset('shoulder', 'left', 1, 6), RangeError);
  assert.throws(() => guardrailLateralOffset('constructor', 'left', 1, 6), RangeError);
  assert.throws(() => guardrailLateralOffset('axis', 'left', -1, 6), RangeError);
});
