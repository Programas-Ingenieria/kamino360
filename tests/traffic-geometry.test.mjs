import assert from 'node:assert/strict';
import test from 'node:test';
import {
  curvatureLimitedSpeed,
  inferWheelAxleDirection,
  signedCurvatureFromPoints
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
