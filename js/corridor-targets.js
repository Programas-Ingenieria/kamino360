function pathSegmentAtStation(path, station) {
  if (!Array.isArray(path) || path.length < 2 || !Number.isFinite(station)) {
    throw new RangeError('Se requiere un alineamiento con progresivas válidas.');
  }
  const firstStation = path[0].station;
  const lastStation = path[path.length - 1].station;
  if (!Number.isFinite(firstStation) || !Number.isFinite(lastStation) ||
      station < firstStation - 1e-6 || station > lastStation + 1e-6) {
    throw new RangeError('El target no cubre la progresiva solicitada.');
  }
  let low = 0;
  let high = path.length - 1;
  if (station <= firstStation) high = 1;
  else if (station >= lastStation) low = path.length - 2;
  else {
    while (low + 1 < high) {
      const middle = Math.floor((low + high) / 2);
      if (path[middle].station < station) low = middle;
      else high = middle;
    }
  }
  const before = path[low];
  const after = path[high];
  const span = after.station - before.station;
  if (![before.x, before.z, after.x, after.z].every(Number.isFinite) || span <= 0) {
    throw new RangeError('El alineamiento target tiene progresivas o coordenadas inválidas.');
  }
  const fraction = (station - before.station) / span;
  return { before, after, fraction };
}

export function samplePathAtStation(path, station) {
  const { before, after, fraction } = pathSegmentAtStation(path, station);
  return {
    x: before.x + (after.x - before.x) * fraction,
    z: before.z + (after.z - before.z) * fraction
  };
}

export function samplePathFrameAtStation(path, station) {
  const { before, after, fraction } = pathSegmentAtStation(path, station);
  const tangentX = after.x - before.x;
  const tangentZ = after.z - before.z;
  const length = Math.hypot(tangentX, tangentZ);
  if (!Number.isFinite(length) || length <= 0) {
    throw new RangeError('El alineamiento target tiene un tramo horizontal inválido.');
  }
  return {
    position: {
      x: before.x + tangentX * fraction,
      z: before.z + tangentZ * fraction
    },
    right: { x: tangentZ / length, z: -tangentX / length }
  };
}

export function signedLateralOffset(origin, right, target) {
  const rightLength = Math.hypot(right?.x, right?.z);
  if (![origin?.x, origin?.z, target?.x, target?.z, rightLength]
    .every(Number.isFinite) || rightLength <= 0) {
    throw new RangeError('No se pudo calcular el desfase del target.');
  }
  return ((target.x - origin.x) * right.x + (target.z - origin.z) * right.z) /
    rightLength;
}

export function targetSideForPoint(type, pointOffset) {
  if (type === 'width-right') return 'right';
  if (type === 'width-left') return 'left';
  if (type === 'elevation') return 'both';
  if (!Number.isFinite(pointOffset) || Math.abs(pointOffset) <= 1e-6) return 'center';
  return pointOffset < 0 ? 'left' : 'right';
}
