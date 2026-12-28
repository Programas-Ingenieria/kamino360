const ZOOM_ADAPTATION_RANGE_METERS = 20;
const MIN_ADAPTIVE_ZOOM_FACTOR = 0.2;

export function adaptiveOrbitZoomSpeed(baseSpeed, distance, precision = false) {
  if (!Number.isFinite(baseSpeed) || baseSpeed <= 0 ||
      !Number.isFinite(distance) || distance < 0) {
    throw new RangeError('La velocidad y la distancia del zoom deben ser válidas.');
  }
  const distanceFactor = Math.sqrt(
    distance / (distance + ZOOM_ADAPTATION_RANGE_METERS)
  );
  const adaptiveFactor = Math.max(
    MIN_ADAPTIVE_ZOOM_FACTOR,
    Math.min(1, distanceFactor)
  );
  return baseSpeed * adaptiveFactor * (precision ? 0.25 : 1);
}
