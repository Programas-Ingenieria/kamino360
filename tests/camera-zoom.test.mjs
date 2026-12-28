import assert from 'node:assert/strict';
import test from 'node:test';
import { adaptiveOrbitZoomSpeed } from '../js/camera-zoom.js';

test('orbit zoom approaches the configured base speed at far distances', () => {
  const speed = adaptiveOrbitZoomSpeed(1.5, 1000);
  assert.ok(speed < 1.5);
  assert.ok(speed > 1.48);
});

test('orbit zoom slows smoothly near the target and keeps a responsive minimum', () => {
  const near = adaptiveOrbitZoomSpeed(1.5, 1);
  const middle = adaptiveOrbitZoomSpeed(1.5, 10);
  const far = adaptiveOrbitZoomSpeed(1.5, 100);
  assert.ok(near < middle);
  assert.ok(middle < far);
  assert.ok(Math.abs(adaptiveOrbitZoomSpeed(1.5, 0) - 0.3) < 1e-12);
});

test('precision wheel movement reduces the current adaptive zoom step to one quarter', () => {
  const regular = adaptiveOrbitZoomSpeed(2, 8);
  const precise = adaptiveOrbitZoomSpeed(2, 8, true);
  assert.equal(precise, regular * 0.25);
});

test('orbit zoom rejects invalid speed and distance values', () => {
  assert.throws(() => adaptiveOrbitZoomSpeed(0, 10), RangeError);
  assert.throws(() => adaptiveOrbitZoomSpeed(1, -1), RangeError);
});
