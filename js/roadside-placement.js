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
