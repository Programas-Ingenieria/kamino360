const ROAD_SIDE_SIGNS = Object.freeze({
  left: -1,
  right: 1
});

const GUARDRAIL_REFERENCE_OFFSETS = Object.freeze({
  axis: 0,
  'right-edge': 1,
  'left-edge': -1
});

export function roadSideSign(side) {
  if (!Object.prototype.hasOwnProperty.call(ROAD_SIDE_SIGNS, side)) {
    throw new RangeError(`Lado de vía no válido: ${side}`);
  }
  const sign = ROAD_SIDE_SIGNS[side];
  return sign;
}

export function guardrailRoadFacingSign(side) {
  return -roadSideSign(side);
}

export function roadsideLightModelYaw(side) {
  return roadSideSign(side) === 1 ? Math.PI : 0;
}

export function roadsideLateralOffset(tangentX, tangentZ, side, distance) {
  const sideSign = side === 'center' ? 0 : roadSideSign(side);
  if (!Number.isFinite(tangentX) || !Number.isFinite(tangentZ) ||
      Math.hypot(tangentX, tangentZ) === 0) {
    throw new RangeError('La dirección del alineamiento no es válida.');
  }
  if (!Number.isFinite(distance) || distance < 0) {
    throw new RangeError('El desplazamiento horizontal debe ser un valor no negativo.');
  }
  if (sideSign === 0) return { x: 0, z: 0 };
  const tangentLength = Math.hypot(tangentX, tangentZ);
  return {
    x: (-tangentZ / tangentLength) * distance * sideSign,
    z: (tangentX / tangentLength) * distance * sideSign
  };
}

export function guardrailLateralOffset(reference, side, distance, roadHalfWidth) {
  if (!Object.prototype.hasOwnProperty.call(GUARDRAIL_REFERENCE_OFFSETS, reference)) {
    throw new RangeError(`Referencia de guardavía no válida: ${reference}`);
  }
  const referenceSign = GUARDRAIL_REFERENCE_OFFSETS[reference];
  if (!Number.isFinite(distance) || distance < 0) {
    throw new RangeError('El desplazamiento horizontal debe ser un valor no negativo.');
  }
  if (!Number.isFinite(roadHalfWidth) || roadHalfWidth < 0) {
    throw new RangeError('La mitad del ancho de calzada debe ser un valor no negativo.');
  }
  const referenceOffset = referenceSign * roadHalfWidth;
  return referenceOffset + roadSideSign(side) * distance;
}

export function boxBeamCenterOffset(sectionWidth, postWidth, backSurfaceOffset = 0.035) {
  if (!Number.isFinite(sectionWidth) || sectionWidth <= 0 ||
      !Number.isFinite(postWidth) || postWidth <= 0 ||
      !Number.isFinite(backSurfaceOffset) || backSurfaceOffset < 0) {
    throw new RangeError('Las dimensiones de la barra caja y los postes deben ser positivas.');
  }
  return (sectionWidth + postWidth) / 2 + backSurfaceOffset;
}

export function jerseyExpansionStations(startStation, endStation, spacing, width) {
  const stations = [];
  if (!Number.isFinite(startStation) || !Number.isFinite(endStation) ||
      endStation <= startStation || !Number.isFinite(spacing) ||
      spacing < 2 || spacing > 50 || !Number.isFinite(width) ||
      width < 0.01 || width > 0.10) {
    return stations;
  }
  for (let station = startStation + spacing; station < endStation; station += spacing) {
    if (station - width / 2 <= startStation || station + width / 2 >= endStation) continue;
    stations.push(station);
  }
  return stations;
}
