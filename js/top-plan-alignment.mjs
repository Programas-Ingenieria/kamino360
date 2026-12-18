const HORIZONTAL_EPSILON = 1e-6;
const MIN_SEGMENT_LENGTH = 0.05;
const MAX_ARC_SEGMENT_LENGTH = 2;
const MAX_ARC_SEGMENTS = 4096;

function horizontalDistance(first, second) {
  return Math.hypot(second.x - first.x, second.z - first.z);
}

function interpolatePoint(start, end, fraction) {
  return {
    x: start.x + (end.x - start.x) * fraction,
    y: start.y + (end.y - start.y) * fraction,
    z: start.z + (end.z - start.z) * fraction
  };
}

export function createTopPlanAlignmentPath(controlPoints, radius = 0) {
  if (!Array.isArray(controlPoints) || controlPoints.length < 2) {
    return { points: [], length: 0, error: 'Agrega al menos dos vértices.' };
  }
  const radiusAt = index => Array.isArray(radius)
    ? Number(radius[index] ?? 0)
    : Number(radius);
  if ((!Array.isArray(radius) && (!Number.isFinite(radiusAt(1)) || radiusAt(1) < 0)) ||
    (Array.isArray(radius) && radius.some(value =>
      !Number.isFinite(Number(value)) || Number(value) < 0
    ))) {
    return { points: [], length: 0, error: 'El radio debe ser un número mayor o igual a cero.' };
  }

  const controls = controlPoints.map(point => ({
    x: Number(point.x),
    y: Number(point.y),
    z: Number(point.z)
  }));
  if (controls.some(point =>
    !Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z)
  )) {
    return { points: [], length: 0, error: 'Hay vértices con coordenadas no válidas.' };
  }

  const segmentLengths = controls.slice(1).map((point, index) =>
    horizontalDistance(controls[index], point)
  );
  if (segmentLengths.some(length => length < MIN_SEGMENT_LENGTH)) {
    return { points: [], length: 0, error: 'Hay vértices consecutivos demasiado cercanos.' };
  }

  const corners = controls.map(() => null);
  const hasCurves = controls.some((_, index) =>
    index > 0 && index < controls.length - 1 && radiusAt(index) > 0
  );
  if (hasCurves) {
    for (let index = 1; index < controls.length - 1; index++) {
      const cornerRadius = radiusAt(index);
      if (cornerRadius <= 0) continue;
      const previous = controls[index - 1];
      const current = controls[index];
      const next = controls[index + 1];
      const incomingLength = segmentLengths[index - 1];
      const outgoingLength = segmentLengths[index];
      const incoming = {
        x: (current.x - previous.x) / incomingLength,
        z: (current.z - previous.z) / incomingLength
      };
      const outgoing = {
        x: (next.x - current.x) / outgoingLength,
        z: (next.z - current.z) / outgoingLength
      };
      const dot = Math.max(-1, Math.min(1, incoming.x * outgoing.x + incoming.z * outgoing.z));
      const cross = incoming.x * outgoing.z - incoming.z * outgoing.x;
      const turn = Math.atan2(Math.abs(cross), dot);
      if (turn < HORIZONTAL_EPSILON) continue;
      if (Math.PI - turn < HORIZONTAL_EPSILON) {
        return {
          points: [],
          length: 0,
          error: `No se puede redondear el vértice ${index + 1}: el eje cambia de sentido.`
        };
      }

      const tangentLength = cornerRadius * Math.tan(turn / 2);
      corners[index] = {
        radius: cornerRadius,
        tangentLength,
        incomingLength,
        outgoingLength,
        incoming,
        outgoing,
        turn,
        direction: Math.sign(cross)
      };
    }

    for (let index = 0; index < segmentLengths.length; index++) {
      const previousTrim = corners[index]?.tangentLength || 0;
      const nextTrim = corners[index + 1]?.tangentLength || 0;
      if (previousTrim + nextTrim > segmentLengths[index] - MIN_SEGMENT_LENGTH) {
        return {
          points: [],
          length: 0,
          error: `El radio no cabe entre los vértices ${index + 1} y ${index + 2}.`
        };
      }
    }

    corners.forEach((corner, index) => {
      if (!corner) return;
      const current = controls[index];
      const previous = controls[index - 1];
      const next = controls[index + 1];
      const tangentFractionIn = corner.tangentLength / corner.incomingLength;
      const tangentFractionOut = corner.tangentLength / corner.outgoingLength;
      const start = interpolatePoint(current, previous, tangentFractionIn);
      const end = interpolatePoint(current, next, tangentFractionOut);
      const direction = corner.direction;
      const center = {
        x: start.x - corner.incoming.z * direction * corner.radius,
        y: start.y,
        z: start.z + corner.incoming.x * direction * corner.radius
      };
      const startAngle = Math.atan2(start.z - center.z, start.x - center.x);
      const endAngle = Math.atan2(end.z - center.z, end.x - center.x);
      const startRadius = { x: start.x - center.x, z: start.z - center.z };
      const endRadius = { x: end.x - center.x, z: end.z - center.z };
      let sweep = Math.atan2(
        startRadius.x * endRadius.z - startRadius.z * endRadius.x,
        startRadius.x * endRadius.x + startRadius.z * endRadius.z
      );
      if (direction > 0 && sweep < 0) sweep += Math.PI * 2;
      if (direction < 0 && sweep > 0) sweep -= Math.PI * 2;
      corners[index] = {
        ...corner,
        start,
        end,
        center,
        startAngle,
        sweep
      };
    });
  }

  const points = [];
  const geometryPoints = [];
  let length = 0;
  const append = (point, exactLength = null, geometryType = null) => {
    const previous = points.at(-1);
    if (previous) {
      const distance = horizontalDistance(previous, point);
      if (distance < HORIZONTAL_EPSILON) {
        if (geometryType) {
          previous.geometryType = geometryType;
          geometryPoints.push({ ...previous, geometryType });
        }
        return;
      }
      length += Number.isFinite(exactLength) ? exactLength : distance;
    }
    const output = { ...point, station: length };
    if (geometryType) output.geometryType = geometryType;
    points.push(output);
    if (geometryType) geometryPoints.push(output);
  };

  append(controls[0]);
  for (let index = 1; index < controls.length - 1; index++) {
    const corner = corners[index];
    if (!corner) {
      append(controls[index], null, 'pi');
      continue;
    }
    append(corner.start, null, 'pc');
    geometryPoints.push({
      ...controls[index],
      station: length + corner.tangentLength,
      geometryType: 'pi'
    });
    const arcLength = corner.radius * Math.abs(corner.sweep);
    const segmentCount = Math.min(
      MAX_ARC_SEGMENTS,
      Math.max(2, Math.ceil(arcLength / MAX_ARC_SEGMENT_LENGTH))
    );
    for (let segment = 1; segment <= segmentCount; segment++) {
      const fraction = segment / segmentCount;
      const angle = corner.startAngle + corner.sweep * fraction;
      append({
        x: corner.center.x + corner.radius * Math.cos(angle),
        y: corner.start.y + (corner.end.y - corner.start.y) * fraction,
        z: corner.center.z + corner.radius * Math.sin(angle)
      }, arcLength / segmentCount);
    }
    append(corner.end, null, 'pt');
  }
  append(controls.at(-1));
  return {
    points,
    length,
    geometryPoints,
    error: null
  };
}

export function closestTopPlanSegment(controlPoints, position) {
  if (!Array.isArray(controlPoints) || controlPoints.length < 2) return null;
  let closest = null;
  for (let index = 0; index < controlPoints.length - 1; index++) {
    const start = controlPoints[index];
    const end = controlPoints[index + 1];
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const lengthSquared = dx * dx + dz * dz;
    if (lengthSquared < HORIZONTAL_EPSILON) continue;
    const fraction = Math.max(0, Math.min(1,
      ((position.x - start.x) * dx + (position.z - start.z) * dz) / lengthSquared
    ));
    const projectedX = start.x + fraction * dx;
    const projectedZ = start.z + fraction * dz;
    const distanceSquared =
      (position.x - projectedX) ** 2 + (position.z - projectedZ) ** 2;
    if (!closest || distanceSquared < closest.distanceSquared) {
      closest = { index, fraction, distanceSquared };
    }
  }
  return closest;
}
