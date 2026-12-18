import assert from 'node:assert/strict';
import test from 'node:test';
import {
  approachTrafficSpeed,
  brakingSpeedLimit,
  followingSpeedLimit,
  followingTravelDistanceLimit,
  opposingTrafficSpeedLimit,
  hasSafeLateralSeparation,
  trafficLaneOffsetBounds,
  isTrafficPavementSurfaceName
} from '../js/traffic-geometry.js';

test('ramps speed up and down within acceleration and braking limits', () => {
  assert.equal(approachTrafficSpeed(0, 10, 1, 1.5, 3), 1.5);
  assert.equal(approachTrafficSpeed(10, 0, 1, 1.5, 2.5), 7.5);
  assert.equal(approachTrafficSpeed(1, 0, 1, 1.5, 2.5), 0);
});

test('limits speed to a safe value before a slower section', () => {
  assert.equal(brakingSpeedLimit(0, 10, 2), Math.sqrt(40));
  assert.equal(brakingSpeedLimit(5, 0, 2), 5);
});

test('reduces following speed when the vehicle ahead is too close or slowing down', () => {
  const safeGapSpeed = followingSpeedLimit(10, 5, 10, 2, 1.5, 2.5);
  const largerGapSpeed = followingSpeedLimit(10, 5, 30, 2, 1.5, 2.5);
  assert.ok(safeGapSpeed < largerGapSpeed);
  assert.ok(safeGapSpeed >= 0);
});

test('caps following travel to preserve a physical gap behind the leader', () => {
  assert.equal(followingTravelDistanceLimit(15, 4.5, 4.5, 0, 0.1), 8.5);
  assert.equal(followingTravelDistanceLimit(6, 4.5, 4.5, 0, 0.1), 0);
  assert.equal(followingTravelDistanceLimit(6.5, 4.5, 4.5, 2, 0.5), 1);
});

test('limits speed to a safe stop before an oncoming vehicle when lanes conflict', () => {
  const safeSpeed = opposingTrafficSpeedLimit(10, 10, 30, 2.5, 2.5, 2);
  assert.ok(safeSpeed < 10);
  assert.equal(opposingTrafficSpeedLimit(10, 10, 3, 2.5, 2.5, 2), 0);
  assert.ok(opposingTrafficSpeedLimit(0, 0, 30, 2.5, 2.5, 2) > 0);
  assert.equal(opposingTrafficSpeedLimit(0, 10, 3, 2.5, 2.5, 2), 0);
});

test('only recognizes explicitly named pavement surfaces for traffic clearance', () => {
  for (const name of ['Asfalto', 'L_Asphalt', 'Pavimento', 'Concreto Pavimento']) {
    assert.equal(isTrafficPavementSurfaceName(name), true);
  }
  assert.equal(isTrafficPavementSurfaceName('Corredor General'), false);
  assert.equal(isTrafficPavementSurfaceName('Top'), false);
  assert.equal(isTrafficPavementSurfaceName('L_Hombro'), false);
  assert.equal(isTrafficPavementSurfaceName(undefined), false);
});

test('does not follow a vehicle in a laterally clear opposing lane', () => {
  assert.equal(hasSafeLateralSeparation(2.6, 1.95, 2.55), true);
  assert.equal(hasSafeLateralSeparation(2.49, 1.95, 2.55), false);
});

test('limits lateral offsets to the actual pavement edges, including asymmetric sections', () => {
  assert.deepEqual(
    trafficLaneOffsetBounds(-4, 6, 1, 1, -1, 1),
    { min: -4, max: 4 }
  );
  assert.deepEqual(
    trafficLaneOffsetBounds(-4, 6, 1, -1, -1, 1),
    { min: -4, max: 4 }
  );
  assert.deepEqual(
    trafficLaneOffsetBounds(-4, 6, 0, 1, -1, 1),
    { min: -5, max: 3 }
  );
});
