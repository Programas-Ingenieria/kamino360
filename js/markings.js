import * as THREE from 'three';

export const MARKING_COLORS = {
  yellow: 0xf0c419,
  white: 0xf4f5f0
};

export const ROAD_CLASS_SPECS = {
  conventional: {
    edgeWidth: 0.10,
    dashedCenterWidth: 0.10
  },
  highway: {
    edgeWidth: 0.15,
    dashedCenterWidth: 0.15
  }
};

export const ZONE_DASH_PATTERNS = {
  rural: { dashLength: 4.5, gapLength: 7.5 },
  urban: { dashLength: 3.0, gapLength: 5.0 }
};

export const CONTINUOUS_CENTER_WIDTH = 0.10;
export const DOUBLE_LINE_GAP = 0.10;
export const DEFAULT_EDGE_INSET = 0.25;

export const DEFAULT_ROAD_MARKING_OPTIONS = {
  roadClass: 'conventional',
  centerType: 'double-continuous',
  zone: 'rural',
  horizontalOffsetCenter: 0,
  horizontalOffsetLeft: 0,
  horizontalOffsetRight: 0,
  heightAboveProfile: 0.025
};

/**
 * Resuelve la especificación normativa de las líneas centrales y de borde.
 */
export function resolveRoadMarkingSpec(options = {}) {
  const merged = { ...DEFAULT_ROAD_MARKING_OPTIONS, ...options };
  const parsedLegacyOffset = Number(options.horizontalOffset);
  const hasLegacyOffset = Number.isFinite(parsedLegacyOffset);
  const legacyOffset = hasLegacyOffset
    ? Math.max(-10, Math.min(10, parsedLegacyOffset))
    : 0;
  const resolveHorizontalOffset = (key, fallback = legacyOffset) => {
    const parsedOffset = Number(options[key]);
    return Number.isFinite(parsedOffset)
      ? Math.max(-10, Math.min(10, parsedOffset))
      : fallback;
  };
  const horizontalOffsetLeft = resolveHorizontalOffset('horizontalOffsetLeft');
  const horizontalOffsetRight = resolveHorizontalOffset('horizontalOffsetRight');
  const horizontalOffsetCenter = resolveHorizontalOffset('horizontalOffsetCenter');
  const roadSpec = ROAD_CLASS_SPECS[merged.roadClass] || ROAD_CLASS_SPECS.conventional;
  const dashPattern = ZONE_DASH_PATTERNS[merged.zone] || ZONE_DASH_PATTERNS.rural;
  const pairOffset = (CONTINUOUS_CENTER_WIDTH + DOUBLE_LINE_GAP) / 2; // 0.10 m (separación libre 0.10 m)

  let centerLines;
  switch (merged.centerType) {
    case 'single-continuous':
      centerLines = [
        { offset: 0, width: CONTINUOUS_CENTER_WIDTH, color: MARKING_COLORS.yellow, dashPattern: null }
      ];
      break;
    case 'dashed-yellow':
      centerLines = [
        { offset: 0, width: roadSpec.dashedCenterWidth, color: MARKING_COLORS.yellow, dashPattern }
      ];
      break;
    case 'dashed-white':
      centerLines = [
        { offset: 0, width: roadSpec.dashedCenterWidth, color: MARKING_COLORS.white, dashPattern }
      ];
      break;
    case 'mixed-left':
      centerLines = [
        { offset: -pairOffset, width: CONTINUOUS_CENTER_WIDTH, color: MARKING_COLORS.yellow, dashPattern: null },
        { offset: pairOffset, width: CONTINUOUS_CENTER_WIDTH, color: MARKING_COLORS.yellow, dashPattern }
      ];
      break;
    case 'mixed-right':
      centerLines = [
        { offset: -pairOffset, width: CONTINUOUS_CENTER_WIDTH, color: MARKING_COLORS.yellow, dashPattern },
        { offset: pairOffset, width: CONTINUOUS_CENTER_WIDTH, color: MARKING_COLORS.yellow, dashPattern: null }
      ];
      break;
    case 'double-continuous':
    default:
      centerLines = [
        { offset: -pairOffset, width: CONTINUOUS_CENTER_WIDTH, color: MARKING_COLORS.yellow, dashPattern: null },
        { offset: pairOffset, width: CONTINUOUS_CENTER_WIDTH, color: MARKING_COLORS.yellow, dashPattern: null }
      ];
      break;
  }

  return {
    edgeWidth: roadSpec.edgeWidth,
    edgeColor: MARKING_COLORS.white,
    horizontalOffsetCenter,
    horizontalOffsetLeft,
    horizontalOffsetRight,
    centerLines
  };
}

export function markingRibbonMaterial(color) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.58,
    metalness: 0,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4
  });
}

function appendContinuousRibbon(positions, indices, ribbon) {
  const base = positions.length / 3;
  ribbon.forEach((sample, index) => {
    positions.push(sample.left.x, sample.left.y, sample.left.z);
    positions.push(sample.right.x, sample.right.y, sample.right.z);
    if (index > 0) {
      const a = base + (index - 1) * 2;
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  });
}

function appendDashedRibbon(positions, indices, ribbon, dashPattern) {
  const { dashLength, gapLength } = dashPattern;
  const moduleLength = dashLength + gapLength;
  if (moduleLength <= 0 || dashLength <= 0) return;

  for (let i = 0; i < ribbon.length - 1; i++) {
    const s0 = ribbon[i];
    const s1 = ribbon[i + 1];
    const d0 = s0.distance;
    const d1 = s1.distance;
    const span = d1 - d0;
    if (span <= 1e-6) continue;

    const firstCycle = Math.floor(d0 / moduleLength);
    const lastCycle = Math.floor(d1 / moduleLength);
    for (let cycle = firstCycle; cycle <= lastCycle; cycle++) {
      const dashStart = Math.max(d0, cycle * moduleLength);
      const dashEnd = Math.min(d1, cycle * moduleLength + dashLength);
      if (dashEnd - dashStart <= 1e-4) continue;

      const t0 = (dashStart - d0) / span;
      const t1 = (dashEnd - d0) / span;
      const l0 = s0.left.clone().lerp(s1.left, t0);
      const r0 = s0.right.clone().lerp(s1.right, t0);
      const l1 = s0.left.clone().lerp(s1.left, t1);
      const r1 = s0.right.clone().lerp(s1.right, t1);

      const base = positions.length / 3;
      positions.push(l0.x, l0.y, l0.z, r0.x, r0.y, r0.z, l1.x, l1.y, l1.z, r1.x, r1.y, r1.z);
      indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
    }
  }
}

/**
 * Construye mallas de cintas continuas o discontinuas a partir de muestras { distance, left, right }.
 */
export function addMarkingRibbons(group, samples, maxGap, color, dashPattern = null) {
  const runs = [];
  let run = [];
  const flush = () => {
    if (run.length >= 2) runs.push(run);
    run = [];
  };

  samples.forEach(sample => {
    if (!sample) {
      flush();
      return;
    }
    const previous = run[run.length - 1];
    if (previous && sample.distance - previous.distance > maxGap) flush();
    run.push(sample);
  });
  flush();

  runs.forEach(ribbon => {
    const positions = [];
    const indices = [];
    if (dashPattern) {
      appendDashedRibbon(positions, indices, ribbon, dashPattern);
    } else {
      appendContinuousRibbon(positions, indices, ribbon);
    }
    if (!positions.length) return;

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, markingRibbonMaterial(color));
    mesh.renderOrder = 10;
    group.add(mesh);
  });
}
