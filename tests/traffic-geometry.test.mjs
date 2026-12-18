import assert from 'node:assert/strict';
import test from 'node:test';
import { Group, Quaternion, Vector3 } from 'three';
import { applyWheelRoll } from '../js/vehicle-wheels.js';
import {
  curvatureLimitedSpeed,
  getTrafficCameraAdjustment,
  getFollowedVehicleState,
  inferWheelAxleDirection,
  signedCurvatureFromPoints,
  speedWithDesignAndCurveLimit
} from '../js/traffic-geometry.js';

function pointOnCurve(radius, distance) {
  const angle = distance / radius;
  return {
    x: radius * Math.sin(angle),
    y: 0,
    z: -radius * Math.cos(angle)
  };
}

test('calculates the signed curvature of a circular path', () => {
  const radius = 20;
  const curvature = signedCurvatureFromPoints(
    pointOnCurve(radius, -10),
    pointOnCurve(radius, 0),
    pointOnCurve(radius, 10)
  );

  assert.ok(Math.abs(curvature - 1 / radius) < 1e-10);
  assert.ok(Math.abs(signedCurvatureFromPoints(
    pointOnCurve(radius, 10),
    pointOnCurve(radius, 0),
    pointOnCurve(radius, -10)
  ) + 1 / radius) < 1e-10);
});

test('returns zero curvature for straight or degenerate samples', () => {
  assert.equal(signedCurvatureFromPoints(
    { x: 0, y: 0, z: -10 },
    { x: 0, y: 2, z: 0 },
    { x: 0, y: 0, z: 10 }
  ), 0);
  assert.equal(signedCurvatureFromPoints(
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: 0 },
    { x: 1, y: 0, z: 0 }
  ), 0);
});

test('limits speed in curves while preserving design speed on straights', () => {
  assert.equal(curvatureLimitedSpeed(10, 0, 2), 10);
  assert.ok(Math.abs(curvatureLimitedSpeed(10, 0.05, 2) - Math.sqrt(40)) < 1e-10);
  assert.equal(curvatureLimitedSpeed(2, 0.05, 2), 2);
});

test('uses custom speed limits above design speed while retaining curve limits', () => {
  assert.equal(speedWithDesignAndCurveLimit(20, undefined, 0, 2), 20);
  assert.equal(speedWithDesignAndCurveLimit(20, 10, 0, 2), 10);
  assert.equal(speedWithDesignAndCurveLimit(20, 30, 0, 2), 30);
  assert.equal(speedWithDesignAndCurveLimit(20, 30, 0.05, 2), Math.sqrt(40));
  assert.ok(Math.abs(speedWithDesignAndCurveLimit(20, 10, 0.05, 2) - Math.sqrt(40)) < 1e-10);
});

test('maps route camera settings to bounded vehicle camera adjustments', () => {
  assert.deepEqual(getTrafficCameraAdjustment({
    eyeHeight: 1.6,
    lookAhead: 40,
    yaw: 0,
    lateralOffset: 0
  }, 4.8), {
    verticalOffset: 0,
    leadDistance: 0,
    yawRadians: 0,
    lateralOffset: 0
  });

  const adjustment = getTrafficCameraAdjustment({
    eyeHeight: 2.1,
    lookAhead: 200,
    yaw: 90,
    lateralOffset: 3
  }, 5);
  assert.equal(adjustment.verticalOffset, 0.5);
  assert.equal(adjustment.leadDistance, 1);
  assert.equal(adjustment.yawRadians, Math.PI / 2);
  assert.equal(adjustment.lateralOffset, 3);
});

test('keeps follow progress and speed synchronized, including reverse endpoints', () => {
  assert.deepEqual(getFollowedVehicleState(0.42, 18, 1, true), {
    progress: 0.42,
    speedKmh: 18,
    reachedEnd: false
  });
  assert.deepEqual(getFollowedVehicleState(0.42, 12, -1, false), {
    progress: 0.42,
    speedKmh: 12,
    reachedEnd: false
  });
  assert.deepEqual(getFollowedVehicleState(-0.2, 12, -1, false), {
    progress: 0,
    speedKmh: 0,
    reachedEnd: true
  });
});

test('preserves the wheel axle orientation while applying roll', () => {
  const wheel = {
    object: new Group(),
    baseQuaternion: new Quaternion().setFromUnitVectors(
      new Vector3(1, 0, 0),
      new Vector3(0, 0, 1)
    )
  };
  const angle = 1.2;
  applyWheelRoll(wheel, angle);

  const axle = new Vector3(1, 0, 0).applyQuaternion(wheel.object.quaternion);
  assert.ok(axle.distanceTo(new Vector3(0, 0, 1)) < 1e-10);

  applyWheelRoll(wheel, 2.4);
  const expected = wheel.baseQuaternion.clone().multiply(
    new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 2.4)
  );
  assert.ok(Math.abs(wheel.object.quaternion.dot(expected) - 1) < 1e-10);
});

test('infers the wheel axle from the thinnest dimension of its assembly', () => {
  assert.deepEqual(inferWheelAxleDirection({ x: 0.65, y: 0.04, z: 0.65 }), {
    x: 0,
    y: 1,
    z: 0
  });
  assert.deepEqual(inferWheelAxleDirection({ x: 0.03, y: 0.65, z: 0.65 }), {
    x: 1,
    y: 0,
    z: 0
  });
});
