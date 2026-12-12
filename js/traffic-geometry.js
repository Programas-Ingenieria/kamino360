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
