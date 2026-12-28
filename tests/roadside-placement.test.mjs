import assert from 'node:assert/strict';
import test from 'node:test';
import {
  boxBeamCenterOffset,
  guardrailRoadFacingSign,
  jerseyExpansionStations,
  guardrailLateralOffset,
  roadsideLightModelYaw,
  roadsideLateralOffset,
  roadSideSign
} from '../js/roadside-placement.js';

test('road side signs match left and right of the increasing alignment', () => {
  assert.equal(roadSideSign('left'), -1);
  assert.equal(roadSideSign('right'), 1);
  assert.equal(guardrailRoadFacingSign('left'), 1);
  assert.equal(guardrailRoadFacingSign('right'), -1);
});

test('scene model offsets place left and right consistently along the alignment', () => {
  const left = roadsideLateralOffset(1, 0, 'left', 3.5);
  assert.ok(Math.abs(left.x) < 1e-9);
  assert.equal(left.z, -3.5);
  const right = roadsideLateralOffset(1, 0, 'right', 3.5);
  assert.ok(Math.abs(right.x) < 1e-9);
  assert.equal(right.z, 3.5);
  const turningLeft = roadsideLateralOffset(0, 1, 'left', 2);
  assert.equal(turningLeft.x, 2);
  assert.ok(Math.abs(turningLeft.z) < 1e-9);
  assert.deepEqual(roadsideLateralOffset(1, 0, 'center', 3.5), { x: 0, z: 0 });
});

test('single-arm light models point inward from both roadside sides', () => {
  const tangentAngle = Math.PI / 4;
  const normal = { x: -Math.cos(tangentAngle), z: Math.sin(tangentAngle) };
  const rotate = (x, z, angle) => ({
    x: x * Math.cos(angle) + z * Math.sin(angle),
    z: -x * Math.sin(angle) + z * Math.cos(angle)
  });

  for (const side of ['left', 'right']) {
    const sideSign = roadSideSign(side);
    const yaw = roadsideLightModelYaw(side);
    const armAfterModelYaw = rotate(-1, 0, yaw);
    const armWorld = rotate(armAfterModelYaw.x, armAfterModelYaw.z, tangentAngle);
    const inward = { x: -sideSign * normal.x, z: -sideSign * normal.z };
    assert.ok(armWorld.x * inward.x + armWorld.z * inward.z > 0);
  }
});

test('guardrails project from the axis or the selected road edge', () => {
  assert.equal(guardrailLateralOffset('axis', 'left', 6.65, 6), -6.65);
  assert.equal(guardrailLateralOffset('axis', 'right', 6.65, 6), 6.65);
  assert.equal(guardrailLateralOffset('right-edge', 'right', 0.65, 6), 6.65);
  assert.equal(guardrailLateralOffset('left-edge', 'left', 0.65, 6), -6.65);
});

test('box beam rear face aligns flush with the post face', () => {
  const backSurfaceOffset = 0.035;
  const offset = boxBeamCenterOffset(0.16, 0.12, backSurfaceOffset);
  assert.ok(Math.abs((offset - 0.16 / 2 - backSurfaceOffset) - 0.06) < 1e-9);
  assert.throws(() => boxBeamCenterOffset(0, 0.12), RangeError);
});

test('New Jersey expansion joints honor a 2 m spacing', () => {
  assert.deepEqual(jerseyExpansionStations(0, 10, 2, 0.08), [2, 4, 6, 8]);
  assert.deepEqual(jerseyExpansionStations(0, 10, 1, 0.08), []);
});

test('roadside placement rejects invalid sides, references, and distances', () => {
  assert.throws(() => roadSideSign('both'), RangeError);
  assert.throws(() => roadSideSign('toString'), RangeError);
  assert.throws(() => guardrailLateralOffset('shoulder', 'left', 1, 6), RangeError);
  assert.throws(() => guardrailLateralOffset('constructor', 'left', 1, 6), RangeError);
  assert.throws(() => guardrailLateralOffset('axis', 'left', -1, 6), RangeError);
  assert.throws(() => roadsideLateralOffset(0, 0, 'left', 1), RangeError);
  assert.throws(() => roadsideLateralOffset(1, 0, 'left', -1), RangeError);
});
