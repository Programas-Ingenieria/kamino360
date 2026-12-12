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
    ? Math.min(designSpeedMps, configuredMaxSpeedMps)
    : designSpeedMps;
  return curvatureLimitedSpeed(configuredSpeed, curvature, lateralAcceleration);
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
