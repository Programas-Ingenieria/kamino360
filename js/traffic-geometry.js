export function signedCurvatureFromPoints(before, center, after) {
  const firstX = center.x - before.x;
  const firstZ = center.z - before.z;
  const secondX = after.x - center.x;
  const secondZ = after.z - center.z;
  const chordX = after.x - before.x;
  const chordZ = after.z - before.z;
  const firstLength = Math.hypot(firstX, firstZ);
  const secondLength = Math.hypot(secondX, secondZ);
  const chordLength = Math.hypot(chordX, chordZ);
  if (firstLength <= 1e-6 || secondLength <= 1e-6 || chordLength <= 1e-6) return 0;

  const cross = firstX * secondZ - firstZ * secondX;
  const curvature = 2 * cross / (firstLength * secondLength * chordLength);
  return Number.isFinite(curvature) ? curvature : 0;
}

export function curvatureLimitedSpeed(designSpeedMps, curvature, lateralAcceleration) {
  if (![designSpeedMps, curvature, lateralAcceleration].every(Number.isFinite) ||
    designSpeedMps < 0 || lateralAcceleration < 0) {
    throw new RangeError('Los parámetros de velocidad y curvatura deben ser finitos y no negativos.');
  }
  if (designSpeedMps === 0 || lateralAcceleration === 0) return 0;
  if (Math.abs(curvature) <= 1e-6) return designSpeedMps;
  return Math.min(designSpeedMps, Math.sqrt(lateralAcceleration / Math.abs(curvature)));
}

export function speedWithDesignAndCurveLimit(
  designSpeedMps,
  configuredMaxSpeedMps,
  curvature,
  lateralAcceleration
) {
  const configuredSpeed = Number.isFinite(configuredMaxSpeedMps)
    ? configuredMaxSpeedMps
    : designSpeedMps;
  return curvatureLimitedSpeed(configuredSpeed, curvature, lateralAcceleration);
}

export function approachTrafficSpeed(
  currentSpeedMps,
  targetSpeedMps,
  deltaSeconds,
  maximumAcceleration,
  comfortableDeceleration
) {
  if (![currentSpeedMps, targetSpeedMps, deltaSeconds, maximumAcceleration,
    comfortableDeceleration].every(Number.isFinite) ||
    currentSpeedMps < 0 || targetSpeedMps < 0 || deltaSeconds < 0 ||
    maximumAcceleration < 0 || comfortableDeceleration < 0) {
    throw new RangeError('Los parámetros de movimiento del vehículo deben ser finitos y no negativos.');
  }
  const speedChange = targetSpeedMps - currentSpeedMps;
  const maximumChange = speedChange >= 0
    ? maximumAcceleration * deltaSeconds
    : comfortableDeceleration * deltaSeconds;
  return currentSpeedMps + Math.sign(speedChange) * Math.min(
    Math.abs(speedChange),
    maximumChange
  );
}

export function brakingSpeedLimit(targetSpeedMps, distanceMeters, decelerationMps2) {
  if (![targetSpeedMps, distanceMeters, decelerationMps2].every(Number.isFinite) ||
    targetSpeedMps < 0 || distanceMeters < 0 || decelerationMps2 < 0) {
    throw new RangeError('La distancia y los parámetros de frenado deben ser finitos y no negativos.');
  }
  return Math.sqrt(targetSpeedMps ** 2 + 2 * decelerationMps2 * distanceMeters);
}

export function followingSpeedLimit(
  currentSpeedMps,
  leadingSpeedMps,
  gapMeters,
  minimumGapMeters,
  timeHeadwaySeconds,
  comfortableDeceleration
) {
  if (![currentSpeedMps, leadingSpeedMps, gapMeters, minimumGapMeters,
    timeHeadwaySeconds, comfortableDeceleration].every(Number.isFinite) ||
    currentSpeedMps < 0 || leadingSpeedMps < 0 || gapMeters < 0 ||
    minimumGapMeters < 0 || timeHeadwaySeconds <= 0 ||
    comfortableDeceleration <= 0) {
    throw new RangeError('Los parámetros de seguimiento entre vehículos deben ser finitos y válidos.');
  }
  const closingSpeed = Math.max(0, currentSpeedMps - leadingSpeedMps);
  const desiredGap = minimumGapMeters + currentSpeedMps * timeHeadwaySeconds +
    currentSpeedMps * closingSpeed /
    (2 * Math.sqrt(1.5 * comfortableDeceleration));
  return Math.max(
    0,
    leadingSpeedMps + (gapMeters - desiredGap) / timeHeadwaySeconds
  );
}

export function followingTravelDistanceLimit(
  distanceAheadMeters,
  vehicleLengthMeters,
  leadingVehicleLengthMeters,
  leadingSpeedMps,
  deltaSeconds,
  minimumGapMeters = 2
) {
  if (![distanceAheadMeters, vehicleLengthMeters, leadingVehicleLengthMeters,
    leadingSpeedMps, deltaSeconds, minimumGapMeters].every(Number.isFinite) ||
    distanceAheadMeters < 0 || vehicleLengthMeters < 0 ||
    leadingVehicleLengthMeters < 0 || leadingSpeedMps < 0 ||
    deltaSeconds < 0 || minimumGapMeters < 0) {
    throw new RangeError('Los parámetros para limitar la distancia de seguimiento deben ser finitos y no negativos.');
  }
  const requiredCenterDistance =
    (vehicleLengthMeters + leadingVehicleLengthMeters) / 2 + minimumGapMeters;
  return Math.max(
    0,
    distanceAheadMeters + leadingSpeedMps * deltaSeconds - requiredCenterDistance
  );
}

export function opposingTrafficSpeedLimit(
  currentSpeedMps,
  opposingSpeedMps,
  availableGapMeters,
  ownDecelerationMps2,
  opposingDecelerationMps2,
  safetyBufferMeters = 2
) {
  if (![currentSpeedMps, opposingSpeedMps, availableGapMeters,
    ownDecelerationMps2, opposingDecelerationMps2, safetyBufferMeters]
    .every(Number.isFinite) ||
    currentSpeedMps < 0 || opposingSpeedMps < 0 || availableGapMeters < 0 ||
    ownDecelerationMps2 <= 0 || opposingDecelerationMps2 <= 0 ||
    safetyBufferMeters < 0) {
    throw new RangeError('Los parámetros de frenado ante tráfico opuesto deben ser finitos y válidos.');
  }
  const safeDistance = Math.max(0, availableGapMeters - safetyBufferMeters);
  const opposingStoppingDistance =
    opposingSpeedMps ** 2 / (2 * opposingDecelerationMps2);
  const ownStoppingDistance = Math.max(0, safeDistance - opposingStoppingDistance);
  return Math.sqrt(2 * ownDecelerationMps2 * ownStoppingDistance);
}

export function hasSafeLateralSeparation(
  lateralSeparation,
  firstVehicleWidth,
  secondVehicleWidth,
  safetyMargin = 0.25
) {
  if (![lateralSeparation, firstVehicleWidth, secondVehicleWidth, safetyMargin]
    .every(Number.isFinite) ||
    lateralSeparation < 0 || firstVehicleWidth < 0 ||
    secondVehicleWidth < 0 || safetyMargin < 0) {
    throw new RangeError('Los parámetros de separación lateral deben ser finitos y no negativos.');
  }
  return lateralSeparation >=
    (firstVehicleWidth + secondVehicleWidth) / 2 + safetyMargin;
}

export function trafficLaneOffsetBounds(
  pavementMin,
  pavementMax,
  pavementCenter,
  direction,
  normalSign,
  vehicleHalfWidth
) {
  if (![pavementMin, pavementMax, pavementCenter, direction, normalSign,
    vehicleHalfWidth].every(Number.isFinite) ||
    pavementMax < pavementMin || direction === 0 || normalSign === 0 ||
    vehicleHalfWidth < 0) {
    throw new RangeError('Los límites del carril deben ser finitos y válidos.');
  }
  const first = (pavementMin + vehicleHalfWidth - pavementCenter) *
    normalSign / direction;
  const second = (pavementMax - vehicleHalfWidth - pavementCenter) *
    normalSign / direction;
  return { min: Math.min(first, second), max: Math.max(first, second) };
}

export function isTrafficPavementSurfaceName(name) {
  return typeof name === 'string' &&
    /asphalt|asfalto|pavimento|concreto.?pavimento/i.test(name);
}

export function getTrafficCameraAdjustment(settings, vehicleLength) {
  const { eyeHeight, lookAhead, yaw, lateralOffset } = settings;
  if (![eyeHeight, lookAhead, yaw, lateralOffset, vehicleLength].every(Number.isFinite) ||
    vehicleLength < 0) {
    throw new RangeError('Los ajustes de cámara y la longitud del vehículo deben ser finitos.');
  }
  const boundedLeadFraction = Math.min(
    0.2,
    Math.max(-0.1, (lookAhead - 40) / 160)
  );
  return {
    verticalOffset: eyeHeight - 1.6,
    leadDistance: boundedLeadFraction * vehicleLength,
    yawRadians: yaw * Math.PI / 180,
    lateralOffset
  };
}

export function getFollowedVehicleState(progress, speedKmh, direction, loop) {
  if (![progress, speedKmh, direction].every(Number.isFinite) ||
    speedKmh < 0 || direction === 0 || typeof loop !== 'boolean') {
    throw new RangeError('El estado del vehículo seguido debe ser finito y válido.');
  }
  const boundedProgress = Math.min(1, Math.max(0, progress));
  const reachedEnd = !loop && (direction < 0 ? boundedProgress <= 0 : boundedProgress >= 1);
  return {
    progress: boundedProgress,
    speedKmh: reachedEnd ? 0 : speedKmh,
    reachedEnd
  };
}

export function inferWheelAxleDirection(size) {
  const axes = ['x', 'y', 'z'];
  const axle = axes.reduce((smallest, axis) =>
    size[axis] < size[smallest] ? axis : smallest,
  axes[0]);
  return {
    x: axle === 'x' ? 1 : 0,
    y: axle === 'y' ? 1 : 0,
    z: axle === 'z' ? 1 : 0
  };
}
