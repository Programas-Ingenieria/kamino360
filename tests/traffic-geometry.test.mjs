import assert from 'node:assert/strict';
import test from 'node:test';
import { Group, Quaternion, Vector3 } from 'three';
import { applyWheelRoll } from '../js/vehicle-wheels.js';
import {
  clampTrafficStationToRange,
  curvatureLimitedSpeed,
  designLimitedSpeedMps,
  getTrafficCameraAdjustment,
  getFollowedVehicleState,
  inferWheelAxleDirection,
  lateralGripLimitMps2,
  rearAxleProgressOnPath,
  shiftSteeredVehicleStateLaterally,
  smoothTrafficAttitude,
  signedCurvatureFromPoints,
  speedWithDesignAndCurveLimit,
  vehicleExceedsLateralGrip,
  trafficAssignedLaneOffsetBounds,
  vehicleCrossesAssignedLaneBoundary,
  vehicleCenterFromRearAxle
} from '../js/traffic-geometry.js';

test('clamps a station rounded to hundredths back to the exact route endpoint', () => {
  const startStation = 2395.365;
  const endStation = 6364.285;

  assert.equal(clampTrafficStationToRange(2395.36, startStation, endStation), startStation);
  assert.equal(clampTrafficStationToRange(6364.29, startStation, endStation), endStation);
  assert.equal(clampTrafficStationToRange(6364.30, startStation, endStation), null);
});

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

test('caps normative travel speed at the alignment design speed', () => {
  assert.equal(designLimitedSpeedMps(50 / 3.6, 30 / 3.6), 30 / 3.6);
  assert.equal(designLimitedSpeedMps(25 / 3.6, 30 / 3.6), 25 / 3.6);
  assert.equal(designLimitedSpeedMps(50 / 3.6, null), 50 / 3.6);
});

test('braking consumes lateral tire grip and excessive curve demand is detectable', () => {
  const gripWithoutBraking = lateralGripLimitMps2(0.8);
  const gripWhileBraking = lateralGripLimitMps2(0.8, 3);

  assert.ok(gripWhileBraking < gripWithoutBraking);
  assert.equal(
    vehicleExceedsLateralGrip(50 / 3.6, 1 / 10, gripWhileBraking),
    true
  );
  assert.equal(
    vehicleExceedsLateralGrip(30 / 3.6, 1 / 50, gripWithoutBraking),
    false
  );
  assert.throws(() => lateralGripLimitMps2(0.8, -1), RangeError);
});

test('keeps the complete vehicle envelope inside its assigned lane', () => {
  assert.deepEqual(
    trafficAssignedLaneOffsetBounds(-3, 3, 1, 1.1),
    { min: 1.1, max: 3 }
  );
  assert.deepEqual(
    trafficAssignedLaneOffsetBounds(-3, 3, -1, 1.1),
    { min: -3, max: -1.1 }
  );
  assert.equal(trafficAssignedLaneOffsetBounds(-1, 1, 1, 1.1), null);
  assert.equal(vehicleCrossesAssignedLaneBoundary(1, 0, 1, 1.1), true);
  assert.equal(vehicleCrossesAssignedLaneBoundary(1.2, 0, 1, 1.1), false);
  assert.equal(vehicleCrossesAssignedLaneBoundary(-1, 0, -1, 1.1), true);
  assert.equal(vehicleCrossesAssignedLaneBoundary(-1.2, 0, -1, 1.1), false);
});

test('smooths vehicle attitude over time without moving it at zero delta', () => {
  assert.equal(smoothTrafficAttitude(0, 0.2, 0, 5), 0);

  const firstStep = smoothTrafficAttitude(0, 0.2, 0.1, 5);
  const secondStep = smoothTrafficAttitude(firstStep, 0.2, 0.1, 5);

  assert.ok(firstStep > 0 && firstStep < 0.2);
  assert.ok(secondStep > firstStep && secondStep < 0.2);
  assert.throws(() => smoothTrafficAttitude(0, 0.2, -0.1, 5), RangeError);
});

test('places the body center from the rear axle according to vehicle heading', () => {
  const forward = vehicleCenterFromRearAxle(10, 20, 0, 0, 3);
  const turned = vehicleCenterFromRearAxle(10, 20, Math.PI / 2, 0, 3);

  assert.deepEqual(forward, { x: 10, z: 23 });
  assert.ok(Math.abs(turned.x - 13) < 1e-10);
  assert.ok(Math.abs(turned.z - 20) < 1e-10);
  assert.throws(
    () => vehicleCenterFromRearAxle(0, 0, 0, 0, Infinity),
    RangeError
  );
});

test('shifts steered vehicle placement laterally in each travel direction', () => {
  const initialState = {
    x: 10,
    z: 20,
    headingRadians: 0,
    lateralOffsetMeters: -1,
    pavementClearanceMeters: 0.4,
    steeringAngleRadians: 0.1
  };

  const forward = shiftSteeredVehicleStateLaterally(
    initialState,
    2,
    0,
    4,
    1
  );
  assert.equal(forward.x, 8);
  assert.equal(forward.z, 20);
  assert.equal(forward.lateralOffsetMeters, 1);
  assert.equal(forward.pavementClearanceMeters, null);
  assert.equal(forward.steeringAngleRadians, 0.1);

  const reverse = shiftSteeredVehicleStateLaterally(
    initialState,
    2,
    0,
    1,
    -1
  );
  assert.equal(reverse.x, 12);
  assert.equal(reverse.z, 20);
  assert.equal(reverse.lateralOffsetMeters, 1);
  assert.throws(
    () => shiftSteeredVehicleStateLaterally(initialState, 1, 0, 0, 1),
    RangeError
  );
});

test('keeps the rear axle on the route instead of wrapping to its end', () => {
  const forward = rearAxleProgressOnPath(0.25, 100, 3, 1);
  const reverse = rearAxleProgressOnPath(0.25, 100, 3, -1);
  const atRouteStart = rearAxleProgressOnPath(0, 100, 3, 1);

  assert.ok(Math.abs(forward - 0.22) < 1e-10);
  assert.ok(Math.abs(reverse - 0.28) < 1e-10);
  assert.equal(atRouteStart, 0);
  assert.throws(() => rearAxleProgressOnPath(0.2, 0, 3, 1), RangeError);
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
