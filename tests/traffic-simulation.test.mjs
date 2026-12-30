import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ackermannWheelSteeringAngle,
  automaticManeuverReverseSteeringSign,
  automaticManeuverNextReverseSteeringSign,
  automaticManeuverAdvanceSpeedLimit,
  automaticManeuverClearDistanceMeters,
  automaticManeuverIsAtCurve,
  automaticManeuverReverseClearanceBlocked,
  automaticManeuverAttemptHasAdvantage,
  automaticManeuverMaximumAttempts,
  automaticManeuverReverseDistanceToClearCriticalPointMeters,
  automaticManeuverReverseDistanceForLateralOpeningMeters,
  automaticManeuverReverseTransition,
  automaticManeuverStallTransition,
  trafficTravelSignAfterDirectionChange,
  trafficSpeedTargetForDirectionChange,
  automaticManeuverAllowsClearanceRecovery,
  automaticManeuverReverseSpeedLimit,
  approachTrafficSpeed,
  initialTrafficSpeedMps,
  brakingSpeedLimit,
  obstacleApproachSpeedLimit,
  lateralEdgeApproachSpeedLimit,
  normativeSteeringLookAheadMeters,
  isTrafficObstacleCorridorComponent,
  isTrafficSpeedBumpName,
  chooseReverseSteeringSign,
  planGeneralTrafficManeuver,
  counterSteeringSign,
  createSteeredVehicleState,
  createVehicleDynamicsState,
  curveOutsideOffsetMeters,
  curveOpeningOffsetMeters,
  curveEntryBrakingSpeedLimit,
  curvatureLimitedSpeed,
  sweptVehicleFootprintSamples,
  distanceToRouteProgressMeters,
  isProgressProjectionWithinDistance,
  advanceTrafficProgress,
  trafficShouldRestartAtRouteEnd,
  detectTrafficPassingBaySegments,
  dg2018CurveWideningMeters,
  evaluateVehicleTurnFeasibility,
  assessTrafficVehicleGeometry,
  evaluateNormativeRadiusCompliance,
  inferLaneCountFromIntervals,
  countVehiclesByDirection,
  inferWheelbaseMetersFromAxles,
  followingSpeedLimit,
  followingTravelDistanceLimit,
  opposingTrafficSpeedLimit,
  opposingTrafficWithinLookahead,
  stepVehicleBicycleDynamics,
  stepRigidVehicleTrajectory,
  stepSteeredVehicleTrajectory,
  stepManualManeuverSteeredState,
  planAutomaticVehicleManeuver,
  trafficCurvatureProbeDistanceMeters,
  projectPointToPathDistance,
  hasCurvePassingPriority,
  effectiveTrafficLaneOffsetMeters,
  signedCurvatureFromPoints,
  wheelTrackDistanceFactor,
  hasSafeLateralSeparation,
  trafficLaneCenterOffsetMeters,
  trafficRightmostLaneCenterOffsetMeters,
  trafficAssignedLaneOffsetMeters,
  resolveTrafficLaneCount,
  trafficLaneOffsetFromAxisMeters,
  trafficLateralOffsetForMode,
  signedRouteLateralOffsetMeters,
  trafficManeuverLaneOffsetMeters,
  trafficCurvePhaseLaneOffsetMeters,
  trafficLaneOffsetBounds,
  analyzeTrafficRoadSections,
  sweptVehicleLaneOffsetBounds,
  isTrafficPavementSurfaceName,
  vehiclePavementClearanceMeters,
  wheelContactPavementClearanceMeters,
  vehicleSweptHalfEnvelopeMeters,
  projectedObstacleFootprintBounds
} from '../js/traffic-geometry.js';
import {
  dg2018DesignVehicleById,
  roadDesignProfileById
} from '../js/traffic-standards.js';

const passengerCarDynamics = {
  massKg: 1500,
  wheelbaseMeters: 2.7,
  yawInertiaKgM2: 2800
};

test('counts configured outbound and inbound vehicles by route direction', () => {
  assert.deepEqual(countVehiclesByDirection([1, -1, 1, 1, -1]), {
    outbound: 3,
    inbound: 2
  });
  assert.deepEqual(countVehiclesByDirection([]), { outbound: 0, inbound: 0 });
  assert.throws(() => countVehiclesByDirection([0]), RangeError);
});

test('supports manual advance and reverse with realistic rear-axle steering', () => {
  const state = createSteeredVehicleState(0, 0, 0);
  const parameters = {
    wheelbaseMeters: 6.46,
    maximumSteeringAngleRadians: 26 * Math.PI / 180,
    maximumSpeedMps: 3,
    steeringResponse: 8
  };
  const forward = stepManualManeuverSteeredState(
    state,
    1,
    1,
    1,
    parameters
  );
  assert.ok(forward.z > 0);
  assert.ok(forward.x > 0);
  assert.ok(forward.steeringAngleRadians > 0);

  const reverse = stepManualManeuverSteeredState(
    forward,
    -1,
    -1,
    1,
    parameters
  );
  assert.ok(reverse.z < forward.z);
  assert.ok(reverse.steeringAngleRadians < 0);
});

test('plans an automatic advance-reverse maneuver for a failed sharp-turn analysis', () => {
  const parameters = {
    wheelbaseMeters: 6.46,
    lengthMeters: 12.2,
    widthMeters: 3,
    maximumSteeringAngleRadians: 26 * Math.PI / 180,
    maximumLateralAccelerationMps2: 2
  };
  const samples = [{
    progress: 0.5,
    stationMeters: 2826.5,
    curvature: 0.18,
    direction: 1,
    laneOffsetMeters: 0,
    speedMps: 2,
    roadMin: -2.8,
    roadMax: 2.8
  }];
  const plan = planAutomaticVehicleManeuver(samples, parameters);
  assert.equal(plan.status, 'fail');
  assert.equal(plan.reversals, 5);
  assert.equal(plan.requiresOpposingLane, true);
  assert.equal(plan.stationMeters, 2826.5);
  assert.equal(plan.steps[0].action, 'stop');
  assert.equal(plan.steps[1].action, 'advance');
  assert.equal(plan.steps[2].action, 'reverse');
  assert.equal(
    plan.steps.filter(step => step.action === 'reverse').length,
    5
  );
});

test('keeps the curvature sampling window proportional to vehicle size', () => {
  const carProbe = trafficCurvatureProbeDistanceMeters(2.7, 4.5);
  const ambulanceProbe = trafficCurvatureProbeDistanceMeters(3.4, 5.8);
  const truckProbe = trafficCurvatureProbeDistanceMeters(6.2, 12.2);

  assert.ok(carProbe < ambulanceProbe);
  assert.ok(ambulanceProbe < 5);
  assert.equal(truckProbe, 5);
  assert.throws(
    () => trafficCurvatureProbeDistanceMeters(0, 5.8),
    RangeError
  );
});

test('detects a sharp curve entry early enough to limit its speed', () => {
  const points = [];
  let x = 0;
  let z = 0;
  let heading = 0;
  for (let station = 0; station <= 45; station += 0.1) {
    const curvature = station < 20
      ? 0
      : station < 24
        ? (station - 20) / 4 / 7.1
        : 1 / 7.1;
    heading += curvature * 0.1;
    x += Math.sin(heading) * 0.1;
    z += Math.cos(heading) * 0.1;
    points.push({ station, x, z });
  }
  const positionAt = station => {
    const index = points.findIndex(point => point.station >= station);
    if (index <= 0) return points[0];
    const before = points[index - 1];
    const after = points[index];
    const fraction = (station - before.station) /
      (after.station - before.station);
    return {
      x: before.x + (after.x - before.x) * fraction,
      z: before.z + (after.z - before.z) * fraction
    };
  };
  const probeDistance = trafficCurvatureProbeDistanceMeters(3.4, 5.8);
  const curvature = signedCurvatureFromPoints(
    positionAt(24 - probeDistance),
    positionAt(24),
    positionAt(24 + probeDistance)
  );
  const speedLimitKmh = curvatureLimitedSpeed(30 / 3.6, curvature, 2) * 3.6;

  assert.ok(speedLimitKmh <= 15);
});

test('calculates curve offtracking toward the outside of either travel direction', () => {
  const forwardOffset = curveOutsideOffsetMeters(4, 0.05, 1);
  const reverseOffset = curveOutsideOffsetMeters(4, 0.05, -1);

  assert.ok(forwardOffset < 0);
  assert.equal(reverseOffset, -forwardOffset);
  assert.equal(curveOutsideOffsetMeters(4, -0.05, 1), -forwardOffset);
  assert.equal(curveOutsideOffsetMeters(4, 0, 1), 0);
});

test('opens the curve only when the steering or swept path requires more radius', () => {
  const steeringLimit = 20 * Math.PI / 180;
  assert.equal(curveOpeningOffsetMeters(4, 0.2, 1, steeringLimit, false), 0);
  assert.equal(
    curveOpeningOffsetMeters(4, 0.2, 1, steeringLimit, true),
    -((4 / Math.tan(steeringLimit)) - 5)
  );
  assert.equal(
    curveOpeningOffsetMeters(4, 0.2, -1, steeringLimit, true),
    (4 / Math.tan(steeringLimit)) - 5
  );
  assert.throws(
    () => curveOpeningOffsetMeters(4, 0.2, 1, 0, true),
    RangeError
  );
});

test('centers one-way traffic while preserving lane separation for opposing flows', () => {
  assert.equal(trafficLaneCenterOffsetMeters(7, 2.28, false), 0);
  assert.equal(trafficLaneCenterOffsetMeters(7, 2.28, true), 1.75);
  assert.throws(
    () => trafficLaneCenterOffsetMeters(-1, 2, false),
    RangeError
  );

  const parameters = {
    wheelbaseMeters: 4.4,
    lengthMeters: 5.8,
    widthMeters: 2.2,
    maximumSteeringAngleRadians: Math.PI * 35 / 180
  };
  const rightTurn = laneOffsetMeters => evaluateVehicleTurnFeasibility([{
    stationMeters: 4013.9,
    curvature: -0.1,
    direction: 1,
    laneOffsetMeters,
    roadMin: -2.5,
    roadMax: 2.5
  }], parameters);
  assert.equal(rightTurn(trafficLaneCenterOffsetMeters(5, 1.28, false)).status, 'pass');
  assert.equal(rightTurn(trafficLaneCenterOffsetMeters(5, 1.28, true)).status, 'fail');
});

test('places traffic at the rightmost lane center for up to eight total lanes', () => {
  assert.equal(trafficRightmostLaneCenterOffsetMeters(8, 1), 0);
  assert.equal(trafficRightmostLaneCenterOffsetMeters(8, 2), 2);
  assert.equal(trafficRightmostLaneCenterOffsetMeters(8, 4), 3);
  assert.equal(trafficRightmostLaneCenterOffsetMeters(8, 8), 3.5);
  assert.throws(() => trafficRightmostLaneCenterOffsetMeters(8, 0), RangeError);
  assert.throws(() => trafficRightmostLaneCenterOffsetMeters(8, 9), RangeError);
  assert.throws(() => trafficRightmostLaneCenterOffsetMeters(0, 2), RangeError);
});

test('assigns vehicles to the rightmost lane using the measured pavement bounds', () => {
  assert.equal(trafficAssignedLaneOffsetMeters(-3, 3, 2, 1), -1.5);
  assert.equal(trafficAssignedLaneOffsetMeters(-3, 3, 2, -1), -1.5);
  assert.equal(trafficAssignedLaneOffsetMeters(-2, 4, 2, 1), -0.5);
  assert.equal(trafficAssignedLaneOffsetMeters(-2, 4, 2, -1), -2.5);
  assert.equal(trafficAssignedLaneOffsetMeters(-2, 4, 1, 1), 1);
  assert.equal(trafficAssignedLaneOffsetMeters(-2, 4, 1, -1), -1);
  assert.throws(
    () => trafficAssignedLaneOffsetMeters(-2, 4, 3, 1),
    RangeError
  );
  assert.throws(
    () => trafficAssignedLaneOffsetMeters(-2, 4, 2, 0),
    RangeError
  );
});

test('manual lane count overrides automatic evidence and ambiguous evidence falls back', () => {
  const detectedLaneCount = inferLaneCountFromIntervals([
    [-3.6, 0],
    [0, 3.6]
  ]);
  assert.equal(resolveTrafficLaneCount('2', 4, true), 2);
  assert.equal(resolveTrafficLaneCount('auto', detectedLaneCount), 2);
  assert.equal(resolveTrafficLaneCount('auto', 2, true), null);
  assert.equal(resolveTrafficLaneCount('auto', 3), null);
  assert.equal(resolveTrafficLaneCount('auto', null), null);
  assert.throws(() => resolveTrafficLaneCount('3', 2), RangeError);
});

test('converts an absolute axis offset to a travel-relative lane offset', () => {
  assert.equal(trafficLaneOffsetFromAxisMeters(0.5, 1, 1, 1), -0.5);
  assert.equal(trafficLaneOffsetFromAxisMeters(0.5, 1, -1, 1), 1.5);
  assert.equal(trafficLaneOffsetFromAxisMeters(0.5, 1, 1, -1), 1.5);
  assert.throws(
    () => trafficLaneOffsetFromAxisMeters(0.5, 1, 0, 1),
    RangeError
  );
});

test('keeps steered traffic on the route axis while preserving other modes', () => {
  assert.equal(trafficLateralOffsetForMode('steered', 3.5), 0);
  assert.equal(trafficLateralOffsetForMode('normative', 3.5), 0);
  assert.equal(trafficLateralOffsetForMode('kinematic', 3.5), 3.5);
  assert.equal(trafficLateralOffsetForMode('follow-axis', 3.5), 3.5);
});

test('measures signed horizontal offset from the route axis', () => {
  assert.equal(
    signedRouteLateralOffsetMeters(2, 3, 0, 0, 2, 0),
    3
  );
  assert.equal(
    signedRouteLateralOffsetMeters(2, 3, 0, 0, 2, 0, -1),
    -3
  );
});

test('limits shared-road space only inside the speed-aware oncoming horizon', () => {
  assert.equal(opposingTrafficWithinLookahead(34, 0, 0, 4, 4), true);
  assert.equal(opposingTrafficWithinLookahead(35, 0, 0, 4, 4), false);
  assert.equal(opposingTrafficWithinLookahead(200, 10, 10, 4, 4), true);
  assert.equal(opposingTrafficWithinLookahead(-1, 10, 10, 4, 4), false);
  assert.throws(
    () => opposingTrafficWithinLookahead(10, -1, 2, 4, 4),
    RangeError
  );
});

test('clamps a curved vehicle path to the pavement bounds including its swept envelope', () => {
  const rightTurnBounds = sweptVehicleLaneOffsetBounds(-2.5, 2.5, 1.22, 0.43);
  assert.ok(Math.abs(rightTurnBounds.min + 1.28) < 1e-12);
  assert.ok(Math.abs(rightTurnBounds.max - 0.85) < 1e-12);
  const leftTurnBounds = sweptVehicleLaneOffsetBounds(-2.5, 2.5, 1.22, -0.43);
  assert.ok(Math.abs(leftTurnBounds.min + 0.85) < 1e-12);
  assert.ok(Math.abs(leftTurnBounds.max - 1.28) < 1e-12);
  assert.equal(sweptVehicleLaneOffsetBounds(-1.5, 1.5, 1.51, 0), null);
});

test('validates pavement section coverage and reports malformed or sparse sections', () => {
  const report = analyzeTrafficRoadSections([
    { station: 0, surfaces: [{ name: 'Asfalto', points: [{ offset: -3 }, { offset: 3 }] }] },
    { station: 5, surfaces: [{ name: 'Asfalto', points: [{ offset: -3 }, { offset: 3 }] }] },
    { station: 10, surfaces: [{ name: 'Terreno natural', points: [{ offset: -5 }, { offset: 5 }] }] },
    { station: 15, surfaces: [{ name: 'Asfalto', points: [{ offset: -3 }, { offset: 3 }] }] },
    { station: 60, surfaces: [{ name: 'Asfalto', points: [{ offset: -3 }, { offset: NaN }] }] },
    { station: 60, surfaces: [{ name: 'Asfalto', points: [{ offset: -3 }, { offset: 3 }] }] },
    { station: 60, surfaces: [{ name: 'Asfalto', points: [{ offset: -3 }, { offset: 3 }] }] },
    { station: NaN, surfaces: [] }
  ]);

  assert.equal(report.sourceSectionCount, 8);
  assert.equal(report.validSectionCount, 5);
  assert.equal(report.invalidStationCount, 1);
  assert.equal(report.missingPavementCount, 1);
  assert.equal(report.invalidPavementCount, 1);
  assert.equal(report.duplicateStationCount, 1);
  assert.equal(report.unusualGapCount, 1);
  assert.equal(report.coverageStartStation, 0);
  assert.equal(report.coverageEndStation, 60);
});

test('calculates DG-2018 widening and rejects invalid geometry', () => {
  const expected = 2 * (
    50 - Math.sqrt(50 ** 2 - 4.3 ** 2)
  ) + 30 / (10 * Math.sqrt(50));
  assert.ok(Math.abs(
    dg2018CurveWideningMeters(50, 2, 4.3, 30) - expected
  ) < 1e-12);
  assert.throws(() => dg2018CurveWideningMeters(4, 2, 4, 30), RangeError);
  assert.throws(() => dg2018CurveWideningMeters(50, 0, 4.3, 30), RangeError);
  assert.throws(() => dg2018CurveWideningMeters(50, 2, 4.3, NaN), RangeError);
});

test('infers lane count while merging overlapping layer intervals', () => {
  assert.equal(inferLaneCountFromIntervals([
    [-3.6, 0],
    [-3.55, 0.02],
    [0, 3.6],
    [0.01, 3.58]
  ]), 2);
  assert.equal(inferLaneCountFromIntervals([]), null);
  assert.throws(() => inferLaneCountFromIntervals([[0, Infinity]]), RangeError);
});

test('detects continuous widened segments long enough for a passing place', () => {
  const sections = [
    { station: 0, min: -1.75, max: 1.75 },
    { station: 5, min: -1.75, max: 1.75 },
    { station: 10, min: -3.5, max: 3.5 },
    { station: 15, min: -3.5, max: 3.5 },
    { station: 20, min: -3.5, max: 3.5 },
    { station: 25, min: -1.75, max: 1.75 },
    { station: 35, min: -3.5, max: 3.5 },
    { station: 40, min: -3.5, max: 3.5 }
  ];

  assert.deepEqual(
    detectTrafficPassingBaySegments(sections, 6, 10, 5),
    [{
      startStation: 10,
      endStation: 20,
      centerStation: 15,
      minimumWidthMeters: 7
    }]
  );
  assert.throws(
    () => detectTrafficPassingBaySegments(sections, 0, 10),
    RangeError
  );
});

test('provides DG-2018 design-vehicle turning references', () => {
  const lightVehicle = dg2018DesignVehicleById('vl');
  const articulatedVehicle = dg2018DesignVehicleById('t2s1');

  assert.equal(lightVehicle.minimumOuterWheelRadiusMeters, 7.3);
  assert.equal(lightVehicle.turningPath180.outerVehicleRadiusMeters, 7.88);
  assert.equal(articulatedVehicle.turningPath180.articulationAnglesDegrees[0], 65.4);
  assert.equal(articulatedVehicle.frontToRearAxleMeters, null);
  assert.equal(dg2018DesignVehicleById('unknown'), null);
});

test('measures wheelbase from steerable front and grouped rear axles', () => {
  assert.equal(
    inferWheelbaseMetersFromAxles(
      [-3.1, -3],
      [-3.1, -3, 2.9, 3]
    ),
    6
  );
  assert.equal(
    inferWheelbaseMetersFromAxles(
      [-5, -5],
      [-5, -5, 1, 1, 3, 3]
    ),
    7
  );
  assert.equal(inferWheelbaseMetersFromAxles(
    [-1, -1],
    [-1.1, -0.9, -1, -1]
  ), null);
  assert.equal(inferWheelbaseMetersFromAxles([-1.2], [-1.2, 1.1, 1.1]), 2.3);
  assert.throws(() => inferWheelbaseMetersFromAxles([-2, NaN], [1, 1, 2, 2]));
});

test('reports measured vehicle geometry and requests calibration when inferred data is incomplete', () => {
  const verified = assessTrafficVehicleGeometry({
    dimensions: { width: 2.1, height: 2, length: 6 },
    measuredWheelContactCount: 4,
    requiredWheelContactCount: 4,
    wheelbaseMeters: 3.5,
    wheelbaseSource: 'measured-wheel-contacts',
    frontAxleZ: -1.5,
    rearAxleZ: 2
  });
  assert.equal(verified.status, 'verified');
  assert.equal(verified.frontOverhangMeters, 1.5);
  assert.equal(verified.rearOverhangMeters, 1);

  const needsCalibration = assessTrafficVehicleGeometry({
    dimensions: { width: 2.1, height: 2, length: 6 },
    measuredWheelContactCount: 2,
    requiredWheelContactCount: 4,
    wheelbaseMeters: 3.3,
    wheelbaseSource: 'estimated-from-length',
    frontAxleZ: null,
    rearAxleZ: null
  });
  assert.equal(needsCalibration.status, 'calibration-required');
  assert.ok(needsCalibration.warnings.includes('wheel-contacts-incomplete'));
  assert.ok(needsCalibration.warnings.includes('wheelbase-estimated'));
  assert.equal(needsCalibration.frontOverhangMeters, null);
});

test('checks steering-angle limits and swept envelope against pavement bounds', () => {
  const parameters = {
    wheelbaseMeters: 3,
    lengthMeters: 4.5,
    widthMeters: 2,
    maximumSteeringAngleRadians: 0.6
  };
  const pass = evaluateVehicleTurnFeasibility([{
    stationMeters: 10,
    curvature: 0.05,
    direction: 1,
    laneOffsetMeters: 0,
    roadMin: -4,
    roadMax: 4
  }], parameters);
  assert.equal(pass.status, 'pass');
  assert.ok(pass.minimumClearanceMeters > 0);

  const steeringLimit = evaluateVehicleTurnFeasibility([{
    progress: 0.2,
    stationMeters: 20,
    curvature: 0.15,
    direction: 1,
    laneOffsetMeters: 0,
    roadMin: -10,
    roadMax: 10
  }], { ...parameters, wheelbaseMeters: 6, maximumSteeringAngleRadians: 0.4 });
  assert.equal(steeringLimit.status, 'fail');
  assert.ok(steeringLimit.reasons.includes('steering-limit'));
  assert.deepEqual(steeringLimit.steeringLimitProgressIntervals, [
    { startProgress: 0.2, endProgress: 0.2 }
  ]);

  const reverseSteeringLimit = evaluateVehicleTurnFeasibility([
    20,
    30
  ].map(stationMeters => ({
    progress: stationMeters / 100,
    stationMeters,
    curvature: 0.15,
    direction: -1,
    laneOffsetMeters: 0,
    roadMin: -10,
    roadMax: 10
  })), { ...parameters, wheelbaseMeters: 6, maximumSteeringAngleRadians: 0.4 });
  assert.deepEqual(reverseSteeringLimit.steeringLimitProgressIntervals, [
    { startProgress: 0.2, endProgress: 0.3 }
  ]);

  const infeasibleSamples = [
    { progress: 0.2, stationMeters: 20, curvature: 0.15 },
    { progress: 0.3, stationMeters: 30, curvature: 0.15 },
    { progress: 0.4, stationMeters: 40, curvature: 0 },
    { progress: 0.8, stationMeters: 80, curvature: 0.15 }
  ].map(sample => ({
    ...sample,
    direction: 1,
    laneOffsetMeters: 0,
    roadMin: -10,
    roadMax: 10
  }));
  const steeringIntervals = evaluateVehicleTurnFeasibility(
    infeasibleSamples,
    { ...parameters, wheelbaseMeters: 6, maximumSteeringAngleRadians: 0.4 }
  ).steeringLimitProgressIntervals;
  assert.deepEqual(steeringIntervals, [
    { startProgress: 0.2, endProgress: 0.3 },
    { startProgress: 0.8, endProgress: 0.8 }
  ]);

  const pavementEdge = evaluateVehicleTurnFeasibility([{
    stationMeters: 30,
    curvature: 0.05,
    direction: 1,
    laneOffsetMeters: 0,
    roadMin: -1.5,
    roadMax: 1.5
  }], { ...parameters, lengthMeters: 10 });
  assert.equal(pavementEdge.status, 'fail');
  assert.ok(pavementEdge.reasons.includes('swept-envelope-outside-pavement'));
  assert.deepEqual(pavementEdge.steeringLimitProgressIntervals, []);

  const forwardFootprint = sweptVehicleFootprintSamples(4, 2, 0, 1, 0, 2);
  const reverseFootprint = sweptVehicleFootprintSamples(4, 2, 0, -1, 0, 2);
  assert.equal(forwardFootprint.length, 6);
  assert.deepEqual(
    forwardFootprint.map(point => point.lateralOffsetMeters),
    reverseFootprint.map(point => point.lateralOffsetMeters)
  );
  assert.equal(forwardFootprint[0].stationOffsetMeters, -2);
  assert.equal(reverseFootprint[0].stationOffsetMeters, 2);
  const leftCurveFootprint = sweptVehicleFootprintSamples(6, 2, 0.1, 1, 0);
  const reverseLeftCurveFootprint = sweptVehicleFootprintSamples(6, 2, 0.1, -1, 0);
  const rightCurveFootprint = sweptVehicleFootprintSamples(6, 2, -0.1, 1, 0);
  assert.deepEqual(
    leftCurveFootprint.map(point => point.lateralOffsetMeters),
    reverseLeftCurveFootprint.map(point => point.lateralOffsetMeters)
  );
  leftCurveFootprint.forEach((point, index) => {
    assert.ok(Math.abs(
      point.stationOffsetMeters +
        reverseLeftCurveFootprint[index].stationOffsetMeters
    ) < 1e-12);
  });
  assert.ok(Math.min(...leftCurveFootprint.map(point =>
    point.lateralOffsetMeters
  )) < -1);
  assert.ok(Math.max(...rightCurveFootprint.map(point =>
    point.lateralOffsetMeters
  )) > 1);
  for (let index = 0; index < leftCurveFootprint.length; index += 2) {
    assert.ok(Math.abs(
      leftCurveFootprint[index].lateralOffsetMeters +
        rightCurveFootprint[index + 1].lateralOffsetMeters
    ) < 1e-12);
    assert.ok(Math.abs(
      leftCurveFootprint[index + 1].lateralOffsetMeters +
        rightCurveFootprint[index].lateralOffsetMeters
    ) < 1e-12);
  }

  const bodySliceOutside = evaluateVehicleTurnFeasibility([{
    stationMeters: 50,
    curvature: 0,
    direction: 1,
    laneOffsetMeters: 0,
    footprintSections: [{
      lateralOffsetMeters: 1.1,
      stationMeters: 51,
      roadMin: -2,
      roadMax: 1
    }]
  }], parameters);
  assert.equal(bodySliceOutside.status, 'fail');
  assert.equal(bodySliceOutside.envelopeLimitStationMeters, 51);

  const excessiveCurveSpeed = evaluateVehicleTurnFeasibility([{
    stationMeters: 52,
    curvature: 0.1,
    direction: 1,
    laneOffsetMeters: 0,
    speedMps: 20,
    roadMin: -10,
    roadMax: 10
  }], {
    ...parameters,
    maximumLateralAccelerationMps2: 2
  });
  assert.equal(excessiveCurveSpeed.status, 'fail');
  assert.ok(excessiveCurveSpeed.reasons.includes('lateral-acceleration-limit'));
  assert.equal(excessiveCurveSpeed.lateralAccelerationLimitStationMeters, 52);

  const unavailable = evaluateVehicleTurnFeasibility([{
    stationMeters: 40,
    curvature: 0,
    direction: 1,
    laneOffsetMeters: 0,
    roadMin: null,
    roadMax: null
  }], parameters);
  assert.equal(unavailable.status, 'unverified');
  assert.ok(unavailable.reasons.includes('missing-road-boundaries'));
});

test('measures distance to a turn limit in both directions and around a loop', () => {
  assert.ok(Math.abs(distanceToRouteProgressMeters(0.3, 0.4, 100, 1) - 10) < 1e-10);
  assert.ok(Math.abs(distanceToRouteProgressMeters(0.4, 0.3, 100, -1) - 10) < 1e-10);
  assert.ok(Math.abs(
    distanceToRouteProgressMeters(0.8, 0.3, 100, 1, 0.2) - 30
  ) < 1e-10);
  assert.ok(Math.abs(
    distanceToRouteProgressMeters(0.3, 0.8, 100, -1, 0.2) - 30
  ) < 1e-10);
  assert.equal(distanceToRouteProgressMeters(0.3, 0.1, 100, 1, 0.2), null);
});

test('rejects projected progress farther than a vehicle can move in one update', () => {
  assert.equal(isProgressProjectionWithinDistance(0.05, 0.051, 2055, 1, 8), true);
  assert.equal(isProgressProjectionWithinDistance(0.05, 0.99, 2055, 1, 8), false);
  assert.equal(isProgressProjectionWithinDistance(0.999, 0.001, 2055, 1, 8, 0), true);
  assert.equal(isProgressProjectionWithinDistance(0.05, 0.99, 2055, -1, 8), false);
});

test('backs up along the route without wrapping to the far end of a loop', () => {
  const loopStart = 0.053;
  const pathLength = 2055;
  const currentProgress = loopStart + 0.001;
  const targetProgress = currentProgress - 4 / pathLength;
  assert.equal(
    advanceTrafficProgress(currentProgress, -4, pathLength, 1, loopStart),
    targetProgress
  );
  assert.ok(Math.abs(
    distanceToRouteProgressMeters(
      currentProgress,
      targetProgress,
      pathLength,
      -1
    ) - 4
  ) < 1e-10);
  assert.equal(
    distanceToRouteProgressMeters(
      currentProgress,
      targetProgress,
      pathLength,
      -1,
      loopStart
    ),
    null
  );
  const expectedWrappedProgress = loopStart +
    (10 - (1 - 0.999) * pathLength) / pathLength;
  assert.ok(Math.abs(
    advanceTrafficProgress(0.999, 10, pathLength, 1, loopStart) -
      expectedWrappedProgress
  ) < 1e-10);
});

test('restarts a non-looping vehicle at its configured start when it reaches the route end', () => {
  assert.equal(trafficShouldRestartAtRouteEnd(
    1,
    0.2,
    100,
    1,
    12,
    false
  ), true);
  assert.equal(trafficShouldRestartAtRouteEnd(
    0,
    0.8,
    100,
    -1,
    12,
    false
  ), true);
  assert.equal(trafficShouldRestartAtRouteEnd(
    0.94,
    0.2,
    100,
    1,
    12,
    true
  ), true);
  assert.equal(trafficShouldRestartAtRouteEnd(
    0.85,
    0.2,
    100,
    1,
    12,
    true
  ), false);
  assert.equal(trafficShouldRestartAtRouteEnd(
    0.95,
    0.2,
    100,
    1,
    12,
    false,
    true
  ), false);
});

test('applies the selected standard radius table and flags unsupported speeds', () => {
  const urbanPaved = roadDesignProfileById('dg-2018-paved', 'urban-emax-4');
  const ruralPaved = roadDesignProfileById(
    'dg-2018-paved',
    'rural-mountainous-emax-12'
  );
  const lowVolume = roadDesignProfileById(
    'low-volume-unpaved',
    'unpaved-emax-8'
  );
  const lowVolumeSix = roadDesignProfileById(
    'low-volume-unpaved',
    'unpaved-emax-6'
  );
  const curveAt50m = [{
    stationMeters: 100,
    curvature: 1 / 50,
    designSpeedKmh: 40
  }];

  assert.equal(evaluateNormativeRadiusCompliance(
    curveAt50m,
    urbanPaved
  ).status, 'fail');
  assert.equal(evaluateNormativeRadiusCompliance(
    curveAt50m,
    ruralPaved
  ).status, 'pass');
  assert.equal(evaluateNormativeRadiusCompliance(
    curveAt50m,
    lowVolume
  ).status, 'pass');
  assert.equal(evaluateNormativeRadiusCompliance(
    curveAt50m,
    lowVolumeSix
  ).status, 'fail');

  const speedBetweenTableRows = evaluateNormativeRadiusCompliance([{
    stationMeters: 120,
    curvature: 1 / 25,
    designSpeedKmh: 25
  }], lowVolume);
  assert.equal(speedBetweenTableRows.status, 'fail');
  assert.equal(speedBetweenTableRows.requiredRadiusAtLimitMeters, 30);
  assert.equal(speedBetweenTableRows.tableSpeedAtLimitKmh, 30);

  const unsupportedSpeed = evaluateNormativeRadiusCompliance([{
    stationMeters: 140,
    curvature: 1 / 100,
    designSpeedKmh: 140
  }], urbanPaved);
  assert.equal(unsupportedSpeed.status, 'unverified');
  assert.ok(unsupportedSpeed.reasons.includes('design-speed-out-of-range'));
});

test('gives priority to a vehicle already in the curve and breaks ties consistently', () => {
  const approaching = {
    direction: 1,
    priorityOrder: 1,
    inCurve: false
  };
  const inCurve = {
    direction: -1,
    priorityOrder: 2,
    inCurve: true
  };

  assert.equal(hasCurvePassingPriority(inCurve, approaching), true);
  assert.equal(hasCurvePassingPriority(approaching, inCurve), false);
  assert.equal(hasCurvePassingPriority(
    { ...approaching, inCurve: true },
    inCurve
  ), true);
  assert.equal(hasCurvePassingPriority(
    { ...approaching, priorityOrder: 3, inCurve: true },
    inCurve
  ), false);
});

test('uses the combined lane, curve and dynamic offsets for traffic conflicts', () => {
  assert.equal(effectiveTrafficLaneOffsetMeters(2, -0.8, 0.3), 1.5);
  assert.equal(effectiveTrafficLaneOffsetMeters(2, 0, -0.4), 1.6);
});

test('models shorter inner-wheel and longer outer-wheel travel through a curve', () => {
  assert.equal(wheelTrackDistanceFactor(0, 1, 1.5), 1);
  assert.equal(wheelTrackDistanceFactor(0.05, 1, 1.5), 0.925);
  assert.equal(wheelTrackDistanceFactor(0.05, 1, -1.5), 1.075);
  assert.equal(wheelTrackDistanceFactor(0.05, -1, 1.5), 1.075);
});

test('ramps speed up and down within acceleration and braking limits', () => {
  assert.equal(approachTrafficSpeed(0, 10, 1, 1.5, 3), 1.5);
  assert.equal(approachTrafficSpeed(10, 0, 1, 1.5, 2.5), 7.5);
  assert.equal(approachTrafficSpeed(1, 0, 1, 1.5, 2.5), 0);
});

test('normative and follow-axis traffic start stopped and accelerate from rest', () => {
  const speedLimitMps = 30 / 3.6;
  const initialSpeedMps = initialTrafficSpeedMps('normative', speedLimitMps);
  const initialFollowAxisSpeedMps =
    initialTrafficSpeedMps('follow-axis', speedLimitMps);

  assert.equal(initialSpeedMps, 0);
  assert.equal(initialFollowAxisSpeedMps, 0);
  assert.equal(
    approachTrafficSpeed(initialSpeedMps, speedLimitMps, 0.5, 1.8, 3),
    0.9
  );
  assert.equal(
    approachTrafficSpeed(initialFollowAxisSpeedMps, speedLimitMps, 0.5, 1.8, 3),
    0.9
  );
  assert.equal(initialTrafficSpeedMps('kinematic', 4), 4);
  assert.equal(initialTrafficSpeedMps('kinematic', 4, true), 0);
});

test('brakes before a solid obstacle and limits speed over a speed bump', () => {
  const stopSpeed = obstacleApproachSpeedLimit(
    0,
    10,
    20,
    4,
    2,
    0.75,
    1,
    3
  );
  assert.equal(stopSpeed, Math.sqrt(51));
  assert.equal(
    obstacleApproachSpeedLimit(0, 10, 3, 4, 2, 0.75, 1, 3),
    0
  );
  assert.ok(
    obstacleApproachSpeedLimit(10 / 3.6, 10, 20, 4, 2, 0.75, 1, 3) <
      10
  );
});

test('projects obstacle vertices instead of inflating its lateral span with a world-axis box', () => {
  const diagonal = Math.SQRT1_2;
  const tangent = { x: diagonal, z: diagonal };
  const normal = { x: -diagonal, z: diagonal };
  const points = [];

  for (const along of [-10, 10]) {
    for (const lateral of [-0.1, 0.1]) {
      points.push(
        along * tangent.x + lateral * normal.x,
        along * tangent.z + lateral * normal.z
      );
    }
  }

  const bounds = projectedObstacleFootprintBounds(
    points,
    tangent.x,
    tangent.z
  );
  assert.equal(bounds.centerAlongMeters, 0);
  assert.equal(bounds.centerLateralMeters, 0);
  assert.equal(bounds.halfAlongMeters, 10);
  assert.ok(Math.abs(bounds.halfLateralMeters - 0.1) < 1e-12);
});

test('brakes before a pavement edge when lateral motion approaches it', () => {
  const safeSpeed = lateralEdgeApproachSpeedLimit(8, 1, 0.8, 3, 0.5, 0.25);
  assert.equal(safeSpeed, Math.sqrt(21));
  assert.equal(
    lateralEdgeApproachSpeedLimit(8, 0.2, 0, 3, 0.5, 0.25),
    0
  );
  assert.equal(
    lateralEdgeApproachSpeedLimit(8, -0.1, 0, 3, 0.5, 0.25),
    0
  );
  assert.equal(
    lateralEdgeApproachSpeedLimit(8, 1, 0, 3, 0.5, 0.25),
    Infinity
  );
});

test('recognizes speed-bump model names without matching unrelated obstacles', () => {
  assert.equal(isTrafficSpeedBumpName('Rompemuelle 1'), true);
  assert.equal(isTrafficSpeedBumpName('speed_bump.glb'), true);
  assert.equal(isTrafficSpeedBumpName('Muro de contención'), false);
});

test('excludes wall-fill corridor material without excluding wall obstacles', () => {
  assert.equal(isTrafficObstacleCorridorComponent('wall-fill', 'Relleno de muro'), false);
  assert.equal(isTrafficObstacleCorridorComponent('wall', 'Muro'), true);
  assert.equal(isTrafficObstacleCorridorComponent('guardrail', 'Barrera lateral'), true);
});

test('bicycle dynamics keep a stationary vehicle settled on a curve', () => {
  const state = stepVehicleBicycleDynamics(
    createVehicleDynamicsState(),
    0,
    0.04,
    1 / 60,
    passengerCarDynamics
  );

  assert.equal(state.lateralOffsetMeters, 0);
  assert.equal(state.yawRateRadiansPerSecond, 0);
  assert.equal(state.steeringAngleRadians, 0);
});

test('bicycle dynamics develop steering and yaw response through a curve', () => {
  let state = createVehicleDynamicsState();
  for (let frame = 0; frame < 60; frame++) {
    state = stepVehicleBicycleDynamics(
      state,
      12,
      0.03,
      1 / 60,
      passengerCarDynamics
    );
  }

  assert.ok(state.steeringAngleRadians > 0);
  assert.ok(state.yawRateRadiansPerSecond > 0);
  assert.ok(Number.isFinite(state.lateralOffsetMeters));
  assert.ok(Math.abs(state.lateralOffsetMeters) < 2);
});

test('bicycle dynamics settle into the signed curvature without drifting off the lane', () => {
  const curvature = 0.03;
  const speedMps = 8;
  let state = createVehicleDynamicsState();

  for (let frame = 0; frame < 600; frame++) {
    state = stepVehicleBicycleDynamics(
      state,
      speedMps,
      curvature,
      1 / 60,
      passengerCarDynamics
    );
  }

  assert.ok(Math.abs(state.yawRateRadiansPerSecond - speedMps * curvature) < 0.01);
  assert.ok(state.steeringAngleRadians > 0);
  assert.ok(Math.abs(state.lateralOffsetMeters) < 0.5);

  let reverseCurveState = createVehicleDynamicsState();
  for (let frame = 0; frame < 600; frame++) {
    reverseCurveState = stepVehicleBicycleDynamics(
      reverseCurveState,
      speedMps,
      -curvature,
      1 / 60,
      passengerCarDynamics
    );
  }

  assert.ok(reverseCurveState.yawRateRadiansPerSecond < 0);
  assert.ok(reverseCurveState.steeringAngleRadians < 0);
  assert.ok(Math.abs(reverseCurveState.lateralOffsetMeters) < 0.5);
});

test('steered trajectory integrates position and heading from the steering angle', () => {
  let state = createSteeredVehicleState(0, 0, 0);
  for (let frame = 0; frame < 60; frame++) {
    state = stepSteeredVehicleTrajectory(
      state,
      10,
      20,
      10,
      1 / 60,
      {
        wheelbaseMeters: 2.7,
        maximumSteeringAngleRadians: Math.PI / 6
      }
    );
  }

  assert.ok(state.x > 0);
  assert.ok(state.z > 0);
  assert.ok(state.headingRadians > 0);
  assert.ok(state.steeringAngleRadians > 0);
  assert.ok(state.steeringAngleRadians <= Math.PI / 6);
});

test('rigid vehicle trajectory uses every wheel and turns within the steering limit', () => {
  const wheels = [
    { lateralMeters: -0.8, longitudinalMeters: 3, localOffsetXMeters: 0.8, steerable: true },
    { lateralMeters: 0.8, longitudinalMeters: 3, localOffsetXMeters: -0.8, steerable: true },
    { lateralMeters: -0.8, longitudinalMeters: 0, localOffsetXMeters: 0.8, steerable: false },
    { lateralMeters: 0.8, longitudinalMeters: 0, localOffsetXMeters: -0.8, steerable: false },
    { lateralMeters: -0.8, longitudinalMeters: -1.2, localOffsetXMeters: 0.8, steerable: false },
    { lateralMeters: 0.8, longitudinalMeters: -1.2, localOffsetXMeters: -0.8, steerable: false }
  ];
  const parameters = {
    wheelbaseMeters: 3,
    maximumSteeringAngleRadians: 0.45,
    steeringResponse: 8,
    massKg: 1500,
    yawInertiaKgM2: 2800,
    frictionCoefficient: 0.8,
    wheels
  };
  let state = createSteeredVehicleState(0, 0, 0);

  for (let frame = 0; frame < 60; frame++) {
    state = stepRigidVehicleTrajectory(
      state,
      20,
      20,
      2,
      1 / 60,
      parameters
    );
  }

  assert.ok(state.x > 0);
  assert.ok(state.headingRadians > 0);
  assert.ok(state.steeringAngleRadians <= parameters.maximumSteeringAngleRadians);
  assert.ok(Number.isFinite(state.lateralVelocityMps));
  assert.ok(Number.isFinite(state.yawRateRadiansPerSecond));
});

test('normative tangent tracking damps small lateral oscillations', () => {
  const wheels = [
    { lateralMeters: -0.8, longitudinalMeters: 1.25, localOffsetXMeters: 0.8, steerable: true },
    { lateralMeters: 0.8, longitudinalMeters: 1.25, localOffsetXMeters: -0.8, steerable: true },
    { lateralMeters: -0.8, longitudinalMeters: 0, localOffsetXMeters: 0.8, steerable: false },
    { lateralMeters: 0.8, longitudinalMeters: 0, localOffsetXMeters: -0.8, steerable: false },
    { lateralMeters: -0.8, longitudinalMeters: -1.25, localOffsetXMeters: 0.8, steerable: false },
    { lateralMeters: 0.8, longitudinalMeters: -1.25, localOffsetXMeters: -0.8, steerable: false }
  ];
  const simulateLateralError = lateralVelocityPreviewGain => {
    let state = {
      ...createSteeredVehicleState(0.1, 0, 0.01),
      lateralVelocityMps: 0.7
    };
    const lateralErrors = [];
    for (let frame = 0; frame < 60 * 5; frame++) {
      state = stepRigidVehicleTrajectory(
        state,
        0,
        state.z + 16,
        8,
        1 / 60,
        {
          wheelbaseMeters: 2.8,
          maximumSteeringAngleRadians: 0.55,
          steeringResponse: 3,
          maximumSteeringRateRadiansPerSecond: 0.4,
          lateralVelocityPreviewGain,
          massKg: 1500,
          yawInertiaKgM2: 2600,
          frictionCoefficient: 0.8,
          wheels
        }
      );
      lateralErrors.push(state.x);
    }
    return {
      rootMeanSquare: Math.sqrt(
        lateralErrors.reduce((sum, error) => sum + error ** 2, 0) /
          lateralErrors.length
      ),
      peak: Math.max(...lateralErrors.map(Math.abs))
    };
  };

  const baselineError = simulateLateralError(0);
  const dampedError = simulateLateralError(2);
  assert.ok(dampedError.rootMeanSquare < baselineError.rootMeanSquare * 0.8);
  assert.ok(dampedError.peak < baselineError.peak * 0.9);
});

test('normative steering shortens its preview to reduce lateral curve drift', () => {
  const wheels = [
    { lateralMeters: -0.8, longitudinalMeters: 1.25, localOffsetXMeters: 0.8, steerable: true },
    { lateralMeters: 0.8, longitudinalMeters: 1.25, localOffsetXMeters: -0.8, steerable: true },
    { lateralMeters: -0.8, longitudinalMeters: -1.25, localOffsetXMeters: 0.8, steerable: false },
    { lateralMeters: 0.8, longitudinalMeters: -1.25, localOffsetXMeters: -0.8, steerable: false }
  ];
  const simulateMaximumLateralDeviation = adaptive => {
    const radius = 30;
    let state = createSteeredVehicleState(0, 0, 0);
    let maximumDeviation = 0;
    const parameters = {
      wheelbaseMeters: 2.4,
      maximumSteeringAngleRadians: 0.61,
      steeringResponse: 4,
      maximumSteeringRateRadiansPerSecond: 0.55,
      massKg: 1500,
      yawInertiaKgM2: 2800,
      frictionCoefficient: 0.8,
      wheels
    };
    for (let frame = 0; frame < 600; frame++) {
      const angle = Math.atan2(state.z, radius - state.x);
      const progress = Math.max(0, angle * radius);
      const routeX = radius * (1 - Math.cos(angle));
      const routeZ = radius * Math.sin(angle);
      const lateralError =
        (state.x - routeX) * -Math.cos(angle) +
        (state.z - routeZ) * Math.sin(angle);
      const lookAhead = adaptive
        ? normativeSteeringLookAheadMeters(
          15,
          1 / radius,
          lateralError
        )
        : 15;
      const targetAngle = (progress + lookAhead) / radius;
      state = stepRigidVehicleTrajectory(
        state,
        radius * (1 - Math.cos(targetAngle)),
        radius * Math.sin(targetAngle),
        8.33,
        1 / 60,
        parameters
      );
      const nextAngle = Math.atan2(state.z, radius - state.x);
      const nextRouteX = radius * (1 - Math.cos(nextAngle));
      const nextRouteZ = radius * Math.sin(nextAngle);
      const nextLateralError =
        (state.x - nextRouteX) * -Math.cos(nextAngle) +
        (state.z - nextRouteZ) * Math.sin(nextAngle);
      maximumDeviation = Math.max(
        maximumDeviation,
        Math.abs(nextLateralError)
      );
    }
    return maximumDeviation;
  };

  const fixedPreviewDeviation = simulateMaximumLateralDeviation(false);
  const adaptivePreviewDeviation = simulateMaximumLateralDeviation(true);
  assert.ok(adaptivePreviewDeviation < fixedPreviewDeviation * 0.75);
  assert.ok(adaptivePreviewDeviation < 0.5);
});

test('rigid vehicle steering rate can be limited to prevent abrupt corrections', () => {
  const maximumSteeringRateRadiansPerSecond = 0.55;
  const deltaSeconds = 0.1;
  const state = stepRigidVehicleTrajectory(
    createSteeredVehicleState(0, 0, 0),
    20,
    10,
    5,
    deltaSeconds,
    {
      wheelbaseMeters: 2.7,
      maximumSteeringAngleRadians: Math.PI / 6,
      maximumSteeringRateRadiansPerSecond,
      massKg: 1500,
      yawInertiaKgM2: 2800
    }
  );

  assert.ok(
    Math.abs(state.steeringAngleRadians) <=
      maximumSteeringRateRadiansPerSecond * deltaSeconds + 1e-12
  );
});

test('rigid vehicle trajectory backs through a turn using its wheel contacts', () => {
  const wheels = [
    { lateralMeters: -0.8, longitudinalMeters: 3, localOffsetXMeters: 0.8, steerable: true },
    { lateralMeters: 0.8, longitudinalMeters: 3, localOffsetXMeters: -0.8, steerable: true },
    { lateralMeters: -0.8, longitudinalMeters: 0, localOffsetXMeters: 0.8, steerable: false },
    { lateralMeters: 0.8, longitudinalMeters: 0, localOffsetXMeters: -0.8, steerable: false }
  ];
  let state = createSteeredVehicleState(0, 0, 0);

  for (let frame = 0; frame < 60; frame++) {
    state = stepRigidVehicleTrajectory(
      state,
      1,
      -5,
      -2,
      1 / 60,
      {
        wheelbaseMeters: 3,
        maximumSteeringAngleRadians: 0.45,
        massKg: 1500,
        yawInertiaKgM2: 2800,
        wheels
      }
    );
  }

  assert.ok(state.z < 0);
  assert.ok(state.headingRadians < 0);
});

test('steered trajectory follows a reference curve through bicycle motion', () => {
  const radius = 10;
  const speedMps = 5;
  const deltaSeconds = 1 / 60;
  const lookAhead = 6;
  let referenceDistance = 0;
  let state = createSteeredVehicleState(0, 0, 0);

  for (let frame = 0; frame < 120; frame++) {
    const targetDistance = referenceDistance + lookAhead;
    state = stepSteeredVehicleTrajectory(
      state,
      radius * (1 - Math.cos(targetDistance / radius)),
      radius * Math.sin(targetDistance / radius),
      speedMps,
      deltaSeconds,
      {
        wheelbaseMeters: 2.7,
        maximumSteeringAngleRadians: Math.PI / 6
      }
    );
    referenceDistance += speedMps * deltaSeconds;
  }

  const expectedX = radius * (1 - Math.cos(referenceDistance / radius));
  const expectedZ = radius * Math.sin(referenceDistance / radius);
  assert.ok(Math.hypot(state.x - expectedX, state.z - expectedZ) < 0.75);
  assert.ok(state.headingRadians > 0.8);
});

test('projects a displaced vehicle onto the nearby route station', () => {
  const path = [
    { x: 0, z: 0 },
    { x: 0, z: 5 },
    { x: 0, z: 10 },
    { x: 5, z: 10 }
  ];
  const cumulativeDistances = [0, 5, 10, 15];

  assert.equal(
    projectPointToPathDistance(path, cumulativeDistances, 1.3, 8, 12, 5),
    8
  );
  assert.throws(
    () => projectPointToPathDistance(path, cumulativeDistances, 1, 8, 12, -1),
    RangeError
  );
});

test('does not project to a remote route segment when local projection fails', () => {
  const path = [
    { x: 0, z: 0 },
    { x: 0, z: 0 },
    { x: 0, z: 0 },
    { x: 0, z: 10 }
  ];
  const cumulativeDistances = [0, 5, 10, 15];

  assert.equal(
    projectPointToPathDistance(path, cumulativeDistances, 0, 10, 2, 1, false),
    null
  );
  assert.equal(
    projectPointToPathDistance(path, cumulativeDistances, 0, 10, 2, 1),
    15
  );
});

test('keeps route progress synchronized through a tight offset curve', () => {
  const radius = 7.092892;
  const sweep = 161.432568 * Math.PI / 180;
  const curveStart = 20;
  const curveEnd = curveStart + radius * sweep;
  const laneOffset = -1.3;
  const speedMps = 5;
  const deltaSeconds = 1 / 60;
  const wheelbaseMeters = 2.82;
  const path = [];
  const cumulativeDistances = [];

  const routeAt = distance => {
    if (distance <= curveStart) return { x: 0, z: distance, heading: 0 };
    const arcDistance = Math.min(distance - curveStart, radius * sweep);
    const angle = arcDistance / radius;
    const x = radius * (1 - Math.cos(angle));
    const z = curveStart + radius * Math.sin(angle);
    if (distance <= curveEnd) return { x, z, heading: angle };
    const tangentDistance = distance - curveEnd;
    return {
      x: x + Math.sin(sweep) * tangentDistance,
      z: z + Math.cos(sweep) * tangentDistance,
      heading: sweep
    };
  };
  const offsetRouteAt = distance => {
    const point = routeAt(distance);
    return {
      x: point.x - laneOffset * Math.cos(point.heading),
      z: point.z + laneOffset * Math.sin(point.heading)
    };
  };
  const totalDistance = 70;
  for (let distance = 0; distance <= totalDistance; distance += 0.25) {
    const point = routeAt(distance);
    path.push({ x: point.x, z: point.z });
    cumulativeDistances.push(distance);
  }

  let progress = 0;
  const initialPosition = offsetRouteAt(progress);
  let state = createSteeredVehicleState(
    initialPosition.x,
    initialPosition.z,
    0
  );
  const lookAheadDistance = Math.max(
    wheelbaseMeters * 1.35,
    speedMps * 0.65
  );
  let headingErrorAfterCurve = null;
  for (let frame = 0; frame < 60 * 15; frame++) {
    const target = offsetRouteAt(progress + lookAheadDistance);
    state = stepSteeredVehicleTrajectory(
      state,
      target.x,
      target.z,
      speedMps,
      deltaSeconds,
      {
        wheelbaseMeters,
        maximumSteeringAngleRadians: Math.PI * 35 / 180,
        steeringResponse: 8
      }
    );
    progress = projectPointToPathDistance(
      path,
      cumulativeDistances,
      state.x,
      state.z,
      progress + speedMps * deltaSeconds,
      8
    );
    if (progress >= curveEnd + 7.3) {
      const desiredHeading = routeAt(progress).heading;
      headingErrorAfterCurve = Math.atan2(
        Math.sin(state.headingRadians - desiredHeading),
        Math.cos(state.headingRadians - desiredHeading)
      );
      break;
    }
  }

  assert.ok(Number.isFinite(headingErrorAfterCurve));
  assert.ok(Math.abs(headingErrorAfterCurve) < Math.PI / 36);
});

test('steered trajectory stays straight and stationary when no movement is requested', () => {
  const initial = createSteeredVehicleState(3, 5, 0);
  const state = stepSteeredVehicleTrajectory(
    initial,
    3,
    25,
    0,
    1 / 60,
    {
      wheelbaseMeters: 2.7,
      maximumSteeringAngleRadians: Math.PI / 6
    }
  );

  assert.equal(state.x, initial.x);
  assert.equal(state.z, initial.z);
  assert.equal(state.headingRadians, initial.headingRadians);
});

test('allows steering correction while stationary before retrying a blocked turn', () => {
  const initial = createSteeredVehicleState(3, 5, 0);
  const state = stepSteeredVehicleTrajectory(
    initial,
    13,
    25,
    0,
    0.5,
    {
      wheelbaseMeters: 2.7,
      maximumSteeringAngleRadians: Math.PI / 6
    }
  );

  assert.equal(state.x, initial.x);
  assert.equal(state.z, initial.z);
  assert.equal(state.headingRadians, initial.headingRadians);
  assert.ok(state.steeringAngleRadians > initial.steeringAngleRadians);
});

test('steered trajectory can reverse while keeping its forward heading', () => {
  const state = stepSteeredVehicleTrajectory(
    createSteeredVehicleState(0, 0, 0),
    0,
    -10,
    -2,
    1,
    {
      wheelbaseMeters: 3,
      maximumSteeringAngleRadians: 0.6
    }
  );

  assert.ok(state.z < 0);
  assert.equal(state.x, 0);
  assert.equal(state.headingRadians, 0);
});

test('steered trajectory follows a curve while backing with reverse steering', () => {
  const state = stepSteeredVehicleTrajectory(
    createSteeredVehicleState(0, 0, 0),
    1,
    -5,
    -2,
    0.5,
    {
      wheelbaseMeters: 3,
      maximumSteeringAngleRadians: 0.6
    }
  );

  assert.ok(state.x > 0);
  assert.ok(state.z < 0);
  assert.ok(state.steeringAngleRadians > 0);
  assert.ok(state.headingRadians < 0);
});

test('automatic reverse enforces the selected wheel direction', () => {
  const state = stepSteeredVehicleTrajectory(
    createSteeredVehicleState(0, 0, 0, 0.25),
    0,
    -8,
    -1,
    0.5,
    {
      wheelbaseMeters: 6,
      maximumSteeringAngleRadians: 0.5,
      steeringResponse: 8,
      steeringSign: -1,
      minimumSteeringAngleRadians: 0.12
    }
  );

  assert.ok(state.steeringAngleRadians < 0);
  assert.ok(state.x < 0);
});

test('countersteers on reverse and alternates steering when initially centered', () => {
  assert.equal(counterSteeringSign(0.2, 1), -1);
  assert.equal(counterSteeringSign(-0.2, 2), 1);
  assert.equal(counterSteeringSign(0, 1), 1);
  assert.equal(counterSteeringSign(0, 2), -1);
});

test('countersteers against the local curve direction when backing', () => {
  assert.equal(automaticManeuverReverseSteeringSign(0.02, 1), 1);
  assert.equal(automaticManeuverReverseSteeringSign(-0.02, 1), -1);
  assert.equal(automaticManeuverReverseSteeringSign(0.02, -1), -1);
  assert.equal(automaticManeuverReverseSteeringSign(0.001, 1), null);
  assert.throws(
    () => automaticManeuverReverseSteeringSign(Number.NaN, 1),
    RangeError
  );
});

test('alternates steering on failed automatic reverse retries', () => {
  assert.equal(automaticManeuverNextReverseSteeringSign(0.02, 1, 0, 1), 1);
  assert.equal(automaticManeuverNextReverseSteeringSign(0.02, 1, 0, 2, 1), -1);
  assert.equal(automaticManeuverNextReverseSteeringSign(0.02, 1, 0, 3, -1), 1);
  assert.equal(automaticManeuverNextReverseSteeringSign(0, 1, 0.2, 1), -1);
});

test('retries a blocked automatic reverse and advances only after reaching its target', () => {
  assert.equal(automaticManeuverReverseTransition(true, 1), 'retry');
  assert.equal(automaticManeuverReverseTransition(true, 19), 'retry');
  assert.equal(automaticManeuverReverseTransition(true, 20), 'limit');
  assert.equal(automaticManeuverReverseTransition(true, 5, 7), 'retry');
  assert.equal(automaticManeuverReverseTransition(true, 7, 7), 'limit');
  assert.equal(automaticManeuverReverseTransition(false, 1), 'advance');
  assert.throws(
    () => automaticManeuverReverseTransition(true, -1),
    RangeError
  );
});

test('switches to forward once reverse wheels remain supported by the pavement', () => {
  assert.equal(automaticManeuverReverseClearanceBlocked(0.1), false);
  assert.equal(automaticManeuverReverseClearanceBlocked(0), false);
  assert.equal(automaticManeuverReverseClearanceBlocked(-0.02), false);
  assert.equal(automaticManeuverReverseTransition(
    automaticManeuverReverseClearanceBlocked(-0.02),
    1,
    5
  ), 'advance');
  assert.equal(automaticManeuverReverseClearanceBlocked(-0.021), true);
  assert.equal(automaticManeuverReverseClearanceBlocked(null), false);
  assert.throws(
    () => automaticManeuverReverseClearanceBlocked(Number.NaN),
    RangeError
  );
});

test('retries an automatic turn only after a clear forward stall and respects the attempt limit', () => {
  assert.equal(automaticManeuverStallTransition(2.49, 1), 'wait');
  assert.equal(automaticManeuverStallTransition(2.5, 1), 'retry');
  assert.equal(automaticManeuverStallTransition(3, 20), 'limit');
  assert.equal(automaticManeuverStallTransition(3, 5, 2.5, 7), 'retry');
  assert.throws(
    () => automaticManeuverStallTransition(-1, 1),
    RangeError
  );
});

test('waits for the vehicle to stop before changing its travel direction', () => {
  assert.equal(trafficSpeedTargetForDirectionChange(1.5, 1, -1), 0);
  assert.equal(trafficSpeedTargetForDirectionChange(1.5, -1, 1), 0);
  assert.equal(trafficSpeedTargetForDirectionChange(1.5, -1, -1), 1.5);
  assert.equal(trafficTravelSignAfterDirectionChange(1, -1, 0.8), 1);
  assert.equal(trafficTravelSignAfterDirectionChange(1, -1, 0.05), -1);
  assert.equal(trafficTravelSignAfterDirectionChange(-1, -1, 0.8), -1);
  assert.throws(
    () => trafficTravelSignAfterDirectionChange(0, -1, 0),
    RangeError
  );
});

test('allows automatic reverse to recover outside wheels only while clearance improves', () => {
  assert.equal(
    automaticManeuverAllowsClearanceRecovery(-0.02, -0.02003),
    true
  );
  assert.equal(
    automaticManeuverAllowsClearanceRecovery(-0.024, -0.03),
    false
  );
  assert.equal(
    automaticManeuverAllowsClearanceRecovery(-0.026, -0.026),
    false
  );
  assert.equal(
    automaticManeuverAllowsClearanceRecovery(-0.2, -0.19),
    true
  );
  assert.equal(
    automaticManeuverAllowsClearanceRecovery(-0.2, -0.205),
    false
  );
});

test('slows automatic reverse when pavement clearance is tight', () => {
  assert.equal(automaticManeuverReverseSpeedLimit(0.1), 0.4);
  assert.equal(automaticManeuverReverseSpeedLimit(-0.02), 0.4);
  assert.equal(automaticManeuverReverseSpeedLimit(0.25), 1.5);
  assert.equal(automaticManeuverReverseSpeedLimit(null), 1.5);
  assert.throws(
    () => automaticManeuverReverseSpeedLimit(Number.NaN),
    RangeError
  );
});

test('keeps forward speed low until an automatic curve maneuver is clear', () => {
  assert.equal(automaticManeuverAdvanceSpeedLimit(0), 0);
  assert.equal(automaticManeuverAdvanceSpeedLimit(1), 1);
  assert.equal(automaticManeuverAdvanceSpeedLimit(6.64), 1.5);
  assert.throws(
    () => automaticManeuverAdvanceSpeedLimit(-1),
    RangeError
  );
});

test('only starts an automatic maneuver for a local curve blockage', () => {
  assert.equal(automaticManeuverIsAtCurve(0), false);
  assert.equal(automaticManeuverIsAtCurve(0.001), false);
  assert.equal(automaticManeuverIsAtCurve(0.01), true);
  assert.equal(automaticManeuverIsAtCurve(-0.01), true);
  assert.throws(() => automaticManeuverIsAtCurve(Number.NaN), RangeError);
});

test('bounds automatic maneuver retries and clears the critical point by wheel margin', () => {
  assert.equal(automaticManeuverMaximumAttempts(12.2, 2.4), 7);
  assert.equal(automaticManeuverMaximumAttempts(4, 1.2), 5);
  assert.equal(automaticManeuverMaximumAttempts(12.2, 12), 5);
  assert.equal(
    automaticManeuverReverseDistanceToClearCriticalPointMeters(0),
    0.15
  );
  assert.ok(Math.abs(
    automaticManeuverReverseDistanceToClearCriticalPointMeters(1.4) - 1.55
  ) < 1e-9);
  assert.equal(
    automaticManeuverReverseDistanceForLateralOpeningMeters(0, 5, 0.45),
    0
  );
  assert.ok(
    automaticManeuverReverseDistanceForLateralOpeningMeters(1, 5, 0.45) > 3
  );
  assert.throws(() =>
    automaticManeuverReverseDistanceForLateralOpeningMeters(-1, 5, 0.45),
  RangeError);
  assert.throws(() =>
    automaticManeuverReverseDistanceToClearCriticalPointMeters(-0.1),
  RangeError);
  assert.throws(
    () => automaticManeuverMaximumAttempts(0, 1),
    RangeError
  );
});

test('keeps a maneuver active until the critical turn and vehicle length are cleared', () => {
  assert.equal(automaticManeuverClearDistanceMeters(45, 12.2), 54.15);
  assert.equal(automaticManeuverClearDistanceMeters(null, 4), 3);
  assert.throws(
    () => automaticManeuverClearDistanceMeters(-1, 12.2),
    RangeError
  );
});

test('preserves the requested maneuver offset while clamping it to safe pavement bounds', () => {
  assert.equal(trafficManeuverLaneOffsetMeters(0, 0.5, -0.8, 0.8), 0.5);
  assert.equal(trafficManeuverLaneOffsetMeters(0, 1.5, -0.8, 0.8), 0.8);
  assert.equal(trafficManeuverLaneOffsetMeters(0, -1.5, -0.8, 0.8), -0.8);
  assert.throws(
    () => trafficManeuverLaneOffsetMeters(0, 1, 1, -1),
    RangeError
  );
});

test('creates an entry-apex-exit lateral sequence for curve maneuvers', () => {
  assert.equal(trafficCurvePhaseLaneOffsetMeters(-1, 2), 0);
  assert.equal(trafficCurvePhaseLaneOffsetMeters(-0.5, 2), 1);
  assert.equal(trafficCurvePhaseLaneOffsetMeters(0, 2), 1.1);
  assert.equal(trafficCurvePhaseLaneOffsetMeters(0.25, 2), 2);
  assert.ok(Math.abs(
    trafficCurvePhaseLaneOffsetMeters(0.55, 2) - -0.7
  ) < 1e-9);
  assert.ok(Math.abs(
    trafficCurvePhaseLaneOffsetMeters(1, 2) - 0.7
  ) < 1e-9);
});

test('chooses a reverse steering direction with enough pavement clearance', () => {
  assert.equal(chooseReverseSteeringSign(-1, 1, 1, 1.8, -3, 3, 1), 1);
  assert.equal(chooseReverseSteeringSign(-1, 1, 1, 0, -3, 3, 1, true), -1);
  assert.equal(chooseReverseSteeringSign(-1, 1, 1, 1, -3, 3, 1, true), 1);
  assert.equal(chooseReverseSteeringSign(-1, 1, 1, 1.9, -3, 3, 1, true), 1);
  assert.equal(chooseReverseSteeringSign(-1, 1, 1, 1.2, -3, 3, 1), 1);
  assert.equal(chooseReverseSteeringSign(1, 1, 1, 0, -3, 3, 1), 1);
});

test('avoids repeating the previous reverse steering side when the alternate side is usable', () => {
  assert.equal(
    chooseReverseSteeringSign(-1, 1, 1, 0, -3, 3, 1, true, -1),
    1
  );
  assert.equal(
    chooseReverseSteeringSign(1, 1, 1, 0, -3, 3, 1, true, 1),
    -1
  );
});

test('plans general maneuver candidates outside the old curve-only gate', () => {
  const plan = planGeneralTrafficManeuver({
    curvature: 0,
    direction: 1,
    clearanceMeters: -0.5,
    lateralOpeningMeters: 0,
    attemptedSigns: [1],
    maximumAttempts: 5,
    attemptNumber: 2
  });
  assert.equal(plan.status, 'candidates');
  assert.ok(plan.candidates.some(candidate =>
    candidate.action === 'reverse-steer' && candidate.sign === -1
  ));
  assert.ok(plan.candidates.some(candidate => candidate.action === 'wait'));
});

test('accepts a reverse attempt only when it gains clearance or critical distance', () => {
  assert.equal(
    automaticManeuverAttemptHasAdvantage(-0.4, -0.2, 2, 2.1),
    true
  );
  assert.equal(
    automaticManeuverAttemptHasAdvantage(-0.4, -0.38, 2, 2.1),
    false
  );
  assert.equal(
    automaticManeuverAttemptHasAdvantage(-0.4, -0.35, 2, 2.3),
    true
  );
});

test('Ackermann steering gives the inner front wheel a larger angle', () => {
  const centerAngle = 0.3;
  const innerAngle = ackermannWheelSteeringAngle(centerAngle, 2.7, -0.8);
  const outerAngle = ackermannWheelSteeringAngle(centerAngle, 2.7, 0.8);

  assert.ok(innerAngle > centerAngle);
  assert.ok(outerAngle < centerAngle);
  assert.equal(ackermannWheelSteeringAngle(0, 2.7, -0.8), 0);
});

test('pavement clearance accounts for the complete vehicle envelope and heading', () => {
  const centered = vehiclePavementClearanceMeters(0, 0, 4, 2, -4, 4);
  const outside = vehiclePavementClearanceMeters(3.2, 0, 4, 2, -4, 4);
  const angled = vehiclePavementClearanceMeters(0, Math.PI / 4, 4, 2, -2, 2);
  const busHalfEnvelope = vehicleSweptHalfEnvelopeMeters(
    12.2,
    3,
    11.5 * Math.PI / 180
  );

  assert.equal(centered, 3);
  assert.ok(outside < 0);
  assert.ok(angled < 0);
  assert.ok(Math.abs(busHalfEnvelope - 2.69) < 0.01);
});

test('wheel clearance permits body overhang while keeping every tire supported', () => {
  const bodyClearance = vehiclePavementClearanceMeters(
    0,
    Math.PI / 6,
    12,
    2,
    -2.5,
    2.5
  );
  const wheelClearance = wheelContactPavementClearanceMeters([
    { lateralOffsetMeters: -1.2, pavementMinMeters: -2.5, pavementMaxMeters: 2.5 },
    { lateralOffsetMeters: 1.2, pavementMinMeters: -2.5, pavementMaxMeters: 2.5 }
  ]);
  const unsupportedWheelClearance = wheelContactPavementClearanceMeters([
    { lateralOffsetMeters: 2.4, pavementMinMeters: -2.5, pavementMaxMeters: 2.5 }
  ]);

  assert.ok(bodyClearance < 0);
  assert.ok(wheelClearance > 0);
  assert.ok(unsupportedWheelClearance < 0);
});

test('limits speed to a safe value before a slower section', () => {
  assert.equal(brakingSpeedLimit(0, 10, 2), Math.sqrt(40));
  assert.equal(brakingSpeedLimit(5, 0, 2), 5);
});

test('starts curve braking before the front of the vehicle reaches the turn', () => {
  const curveSpeedMps = 13.6 / 3.6;
  const distanceToCurveMeters = 3.5;
  const vehicleLengthMeters = 5.5;
  const decelerationMps2 = 2.5;
  const speedLimit = curveEntryBrakingSpeedLimit(
    curveSpeedMps,
    distanceToCurveMeters,
    vehicleLengthMeters,
    decelerationMps2
  );

  assert.ok(speedLimit < brakingSpeedLimit(
    curveSpeedMps,
    distanceToCurveMeters,
    decelerationMps2
  ));
  assert.ok(speedLimit * 3.6 <= 16);
  assert.throws(
    () => curveEntryBrakingSpeedLimit(curveSpeedMps, 3.5, 0, 2.5),
    RangeError
  );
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
