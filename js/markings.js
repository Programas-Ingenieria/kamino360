import * as THREE from 'three';

export const MARKING_COLORS = {
  yellow: 0xf0c419,
  white: 0xf4f5f0,
  red: 0xe53935,
  blue: 0x1976d2,
  green: 0x2e8b57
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
export const SPEED_LIMIT_RING_SEGMENTS = 64;

export const DEFAULT_ROAD_MARKING_OPTIONS = {
  roadClass: 'conventional',
  centerType: 'double-continuous',
  zone: 'rural',
  horizontalOffsetCenter: 0,
  horizontalOffsetLeft: 0,
  horizontalOffsetRight: 0,
  heightAboveProfile: 0.025
};

export const MANUAL_ROAD_MARKING_TYPES = [
  { id: 'stop-line', label: 'Línea de pare (transversal, 0,50 m)', asset: 'Linea.png', layout: 'road-width', length: 0.5, color: MARKING_COLORS.white },
  { id: 'pedestrian-crossing', label: 'Cruce peatonal tipo cebra', asset: 'Zebra.png', layout: 'crossing', length: 3.2, color: MARKING_COLORS.white },
  { id: 'yield-triangle', label: 'Símbolo CEDA EL PASO (triángulo invertido)', asset: 'Triangulo.png', width: 1.65, length: 2.1, flipV: true, color: MARKING_COLORS.white },
  { id: 'cycle-yield-triangle', label: 'CEDA EL PASO para infraestructura ciclovial', asset: 'Triangulo.png', width: 0.5, length: 1.2, flipV: true, cycleOnly: true, color: MARKING_COLORS.white },
  { id: 'speed-limit-50-low', label: 'Velocidad máxima permitida: 50 km/h (vías hasta 60 km/h)', asset: '50 Kmh.png', width: 2, length: 4.8, color: MARKING_COLORS.white },
  { id: 'speed-limit-50-high', label: 'Velocidad máxima permitida: 50 km/h (vías mayores de 60 km/h)', asset: '50 Kmh.png', width: 2, length: 8, color: MARKING_COLORS.white },
  { id: 'mobility-reduced-parking', label: 'Estacionamiento exclusivo para personas con movilidad reducida', asset: 'Discapacitado.png', referenceImage: 'assets/road-markings/reference/mobility-reduced.png', referenceAspect: 0.85, width: 1.6, length: 1.6, color: MARKING_COLORS.white },
  { id: 'pedestrian-zone-low', label: 'Zona de peatones (hasta 60 km/h)', asset: 'Peaton.png', referenceImage: 'assets/road-markings/reference/pedestrian.png', referenceAspect: 0.59005, layout: 'pedestrian-zone', width: 1.8, length: 4.3, iconWidth: 1.05, iconLength: 3.5, color: MARKING_COLORS.white },
  { id: 'pedestrian-zone-high', label: 'Zona de peatones (mayor de 60 km/h)', asset: 'Peaton.png', referenceImage: 'assets/road-markings/reference/pedestrian.png', referenceAspect: 0.59005, layout: 'pedestrian-zone', width: 2, length: 8, iconWidth: 1.2, iconLength: 6.5, color: MARKING_COLORS.white },
  { id: 'arrow-straight-30', label: 'Flecha recta (calles, hasta 30 km/h)', asset: 'Flecha Recata.png', width: 0.66, length: 2, color: MARKING_COLORS.white },
  { id: 'arrow-straight-70', label: 'Flecha recta (avenidas, 70 km/h o más)', asset: 'Flecha Recata.png', width: 1.8, length: 4.5, color: MARKING_COLORS.white },
  { id: 'arrow-turn-left-60', label: 'Flecha de giro a la izquierda (hasta 60 km/h)', asset: 'Giro.png', width: 0.65, length: 2, turnRadius: 0.22, shaftWidth: 0.14, color: MARKING_COLORS.white },
  { id: 'arrow-turn-right-60', label: 'Flecha de giro a la derecha (hasta 60 km/h)', asset: 'Giro.png', width: 0.65, length: 2, turnRadius: 0.22, shaftWidth: 0.14, flipX: true, color: MARKING_COLORS.white },
  { id: 'arrow-turn-left-70', label: 'Flecha de giro a la izquierda (70 km/h o más)', asset: 'Giro.png', width: 1.22, length: 4.5, turnRadius: 0.37, shaftWidth: 0.30, color: MARKING_COLORS.white },
  { id: 'arrow-turn-right-70', label: 'Flecha de giro a la derecha (70 km/h o más)', asset: 'Giro.png', width: 1.22, length: 4.5, turnRadius: 0.37, shaftWidth: 0.30, flipX: true, color: MARKING_COLORS.white },
  { id: 'arrow-straight-turn-left-70', label: 'Flecha recta y de giro a la izquierda', asset: '5.png', width: 1.9, length: 4.5, straightHeadWidth: 1.05, straightHeadLength: 1.58, straightStemWidth: 0.56, branchHeadWidth: 1.95, branchHeadLength: 0.52, branchStemWidth: 0.56, color: MARKING_COLORS.white },
  { id: 'arrow-straight-turn-right-70', label: 'Flecha recta y de giro a la derecha', asset: '4.png', width: 1.9, length: 4.5, straightHeadWidth: 1.05, straightHeadLength: 1.58, straightStemWidth: 0.56, branchHeadWidth: 1.95, branchHeadLength: 0.52, branchStemWidth: 0.56, color: MARKING_COLORS.white },
  { id: 'arrow-straight-exit-70', label: 'Flecha de salida en diagonal', asset: '1.png', width: 2.8, length: 4.5, exitStemWidth: 0.58, exitHeadWidth: 1.30, exitHeadLength: 1.35, color: MARKING_COLORS.white },
  { id: 'arrow-u-turn', label: 'Flecha de giro en U', asset: 'U.png', width: 1.7, length: 5, color: MARKING_COLORS.white },
  { id: 'legend-pare-60', label: 'Leyenda PARE (hasta 60 km/h)', asset: 'R-1.png', referenceImage: 'assets/road-markings/reference/pare.png', referenceAspect: 1.05462, flipReferenceU: true, width: 2.8, length: 1.6, color: MARKING_COLORS.white },
  { id: 'legend-pare-70', label: 'Leyenda PARE (mayor de 60 km/h)', asset: 'R-1.png', referenceImage: 'assets/road-markings/reference/pare.png', referenceAspect: 1.05462, flipReferenceU: true, width: 4, length: 4, color: MARKING_COLORS.white },
  { id: 'legend-solo-bus-60', label: 'Leyenda SOLO BUS (hasta 60 km/h)', asset: 'Solo Bus.png', referenceImage: 'assets/road-markings/reference/solo-bus.png', referenceAspect: 0.69895, flipReferenceU: true, width: 2.8, length: 3.6, color: MARKING_COLORS.white },
  { id: 'legend-solo-bus-70', label: 'Leyenda SOLO BUS (mayor de 60 km/h)', asset: 'Solo Bus.png', referenceImage: 'assets/road-markings/reference/solo-bus.png', referenceAspect: 0.69895, flipReferenceU: true, width: 4, length: 8.3, color: MARKING_COLORS.white },
  { id: 'bicycle-pictogram', label: 'Pictograma de bicicleta (solo infraestructura ciclovial)', asset: 'Ciclovia.png', referenceImage: 'assets/road-markings/reference/bicycle.png', referenceAspect: 1.6338, width: 2, length: 3.15, rotateTexture: Math.PI / 2, cycleOnly: true, color: MARKING_COLORS.white },
  { id: 'road-stud-white', label: 'Ojo de gato reflectante blanco', layout: 'road-stud', width: 0.12, length: 0.14, reflectorColor: 0xf4f5f0, color: MARKING_COLORS.white },
  { id: 'road-stud-yellow', label: 'Ojo de gato reflectante amarillo', layout: 'road-stud', width: 0.12, length: 0.14, reflectorColor: 0xffc64a, color: MARKING_COLORS.yellow },
  { id: 'road-stud-red', label: 'Ojo de gato reflectante rojo', layout: 'road-stud', width: 0.12, length: 0.14, reflectorColor: MARKING_COLORS.red, color: MARKING_COLORS.red },
  { id: 'road-stud-blue', label: 'Ojo de gato reflectante azul', layout: 'road-stud', width: 0.12, length: 0.14, reflectorColor: MARKING_COLORS.blue, color: MARKING_COLORS.blue },
  { id: 'road-stud-green', label: 'Ojo de gato reflectante verde', layout: 'road-stud', width: 0.12, length: 0.14, reflectorColor: MARKING_COLORS.green, color: MARKING_COLORS.green }
];

function markingPolygon(points, color) {
  if (Number.isFinite(color)) points.color = color;
  return points;
}

function markingRect(centerX, centerZ, width, length, color) {
  return markingPolygon([
    [centerX - width / 2, centerZ - length / 2],
    [centerX + width / 2, centerZ - length / 2],
    [centerX + width / 2, centerZ + length / 2],
    [centerX - width / 2, centerZ + length / 2]
  ], color);
}

function markingStroke(start, end, width, color) {
  const dx = end[0] - start[0];
  const dz = end[1] - start[1];
  const length = Math.hypot(dx, dz) || 1;
  const nx = -dz / length * width / 2;
  const nz = dx / length * width / 2;
  return markingPolygon([
    [start[0] + nx, start[1] + nz],
    [end[0] + nx, end[1] + nz],
    [end[0] - nx, end[1] - nz],
    [start[0] - nx, start[1] - nz]
  ], color);
}

function markingRoundStroke(start, end, width, color, segments = 8) {
  const angle = Math.atan2(end[1] - start[1], end[0] - start[0]);
  const radius = width / 2;
  const points = [];
  for (let index = 0; index <= segments; index++) {
    const capAngle = angle + Math.PI / 2 - index * Math.PI / segments;
    points.push([
      end[0] + Math.cos(capAngle) * radius,
      end[1] + Math.sin(capAngle) * radius
    ]);
  }
  for (let index = 0; index <= segments; index++) {
    const capAngle = angle - Math.PI / 2 - index * Math.PI / segments;
    points.push([
      start[0] + Math.cos(capAngle) * radius,
      start[1] + Math.sin(capAngle) * radius
    ]);
  }
  return markingPolygon(points, color);
}

function markingRing(centerX, centerZ, radiusX, radiusZ, thickness, color, segments = 32) {
  const shapes = [];
  for (let index = 0; index < segments; index++) {
    const first = index * Math.PI * 2 / segments;
    const second = (index + 1) * Math.PI * 2 / segments;
    shapes.push(markingPolygon([
      [centerX + Math.cos(first) * radiusX, centerZ + Math.sin(first) * radiusZ],
      [centerX + Math.cos(second) * radiusX, centerZ + Math.sin(second) * radiusZ],
      [centerX + Math.cos(second) * (radiusX - thickness), centerZ + Math.sin(second) * (radiusZ - thickness)],
      [centerX + Math.cos(first) * (radiusX - thickness), centerZ + Math.sin(first) * (radiusZ - thickness)]
    ], color));
  }
  return shapes;
}

function markingDisc(centerX, centerZ, radiusX, radiusZ, color, segments = 20) {
  const shapes = [];
  for (let index = 0; index < segments; index++) {
    const first = index * Math.PI * 2 / segments;
    const second = (index + 1) * Math.PI * 2 / segments;
    shapes.push(markingPolygon([
      [centerX, centerZ],
      [centerX + Math.cos(first) * radiusX, centerZ + Math.sin(first) * radiusZ],
      [centerX + Math.cos(second) * radiusX, centerZ + Math.sin(second) * radiusZ]
    ], color));
  }
  return shapes;
}

const MARKING_FONT = {
  '0': ['0011100', '0110110', '1100011', '1100011', '1100011', '1100011', '1100011', '0110110', '0011100'],
  '1': ['0001100', '0011100', '0001100', '0001100', '0001100', '0001100', '0001100', '0001100', '0011110'],
  '5': ['1111111', '1100000', '1100000', '1111110', '0000011', '0000011', '1100011', '0110110', '0011100'],
  A: ['0011100', '0110110', '1100011', '1100011', '1111111', '1100011', '1100011', '1100011', '1100011'],
  B: ['1111110', '1100011', '1100011', '1111110', '1100011', '1100011', '1100011', '1100011', '1111110'],
  E: ['1111111', '1100000', '1100000', '1111110', '1100000', '1100000', '1100000', '1100000', '1111111'],
  L: ['1100000', '1100000', '1100000', '1100000', '1100000', '1100000', '1100000', '1100000', '1111111'],
  O: ['0011100', '0110110', '1100011', '1100011', '1100011', '1100011', '1100011', '0110110', '0011100'],
  P: ['1111110', '1100011', '1100011', '1100011', '1111110', '1100000', '1100000', '1100000', '1100000'],
  R: ['1111110', '1100011', '1100011', '1111110', '1100110', '1100011', '1100011', '1100011', '1100011'],
  S: ['0011111', '0110000', '1100000', '1100000', '0111110', '0000011', '0000011', '1100011', '0111110'],
  U: ['1100011', '1100011', '1100011', '1100011', '1100011', '1100011', '1100011', '0110110', '0011100']
};

function markingText(text, width, length, color) {
  const lines = text.split('\n');
  const glyphWidth = MARKING_FONT.O[0].length;
  const glyphHeight = MARKING_FONT.O.length;
  const characterAdvance = glyphWidth + 1;
  const lineAdvance = glyphHeight + 2;
  const maxColumns = Math.max(...lines.map(line => line.length * characterAdvance - 1));
  const rows = lines.length * lineAdvance - 2;
  const cell = Math.min(width / maxColumns, length / rows);
  const matrix = Array.from({ length: rows }, () => Array(maxColumns).fill(false));
  const textWidth = maxColumns * cell;
  const textLength = rows * cell;
  lines.forEach((line, lineIndex) => {
    Array.from(line).forEach((character, characterIndex) => {
      const glyph = MARKING_FONT[character];
      if (!glyph) return;
      glyph.forEach((row, rowIndex) => {
        Array.from(row).forEach((filled, columnIndex) => {
          if (filled !== '1') return;
          matrix[lineIndex * lineAdvance + rowIndex][characterIndex * characterAdvance + columnIndex] = true;
        });
      });
    });
  });

  const shapes = [];
  const activeRuns = new Map();
  const emitRun = run => {
    const runWidth = (run.end - run.start) * cell;
    const runLength = (run.endRow - run.startRow) * cell;
    const centerX = -textWidth / 2 + (run.start + run.end) * cell / 2;
    const centerZ = textLength / 2 - (run.startRow + run.endRow) * cell / 2;
    shapes.push(markingRect(centerX, centerZ, runWidth, runLength, color));
  };
  matrix.forEach((row, rowIndex) => {
    const runs = [];
    for (let column = 0; column < row.length;) {
      if (!row[column]) {
        column++;
        continue;
      }
      const start = column;
      while (column < row.length && row[column]) column++;
      runs.push({ start, end: column });
    }
    const currentKeys = new Set(runs.map(run => `${run.start}:${run.end}`));
    activeRuns.forEach((run, key) => {
      if (currentKeys.has(key)) return;
      emitRun(run);
      activeRuns.delete(key);
    });
    runs.forEach(run => {
      const key = `${run.start}:${run.end}`;
      const active = activeRuns.get(key);
      if (active) {
        active.endRow = rowIndex + 1;
      } else {
        activeRuns.set(key, { ...run, startRow: rowIndex, endRow: rowIndex + 1 });
      }
    });
  });
  activeRuns.forEach(emitRun);
  return shapes;
}

function appendMarkingBezier(path, start, control1, control2, end, segments = 8) {
  for (let index = 1; index <= segments; index++) {
    const progress = index / segments;
    const inverse = 1 - progress;
    path.push([
      inverse ** 3 * start[0] +
        3 * inverse ** 2 * progress * control1[0] +
        3 * inverse * progress ** 2 * control2[0] +
        progress ** 3 * end[0],
      inverse ** 3 * start[1] +
        3 * inverse ** 2 * progress * control1[1] +
        3 * inverse * progress ** 2 * control2[1] +
        progress ** 3 * end[1]
    ]);
  }
}

function markingLegendGlyph(character, centerX, centerZ, width, height, strokeWidth, color) {
  const left = centerX - width / 2 + strokeWidth / 2;
  const right = centerX + width / 2 - strokeWidth / 2;
  const top = centerZ + height / 2 - strokeWidth / 2;
  const bottom = centerZ - height / 2 + strokeWidth / 2;

  if (character === 'O' || character === '0') {
    return markingRing(
      centerX,
      centerZ,
      width / 2,
      height / 2,
      strokeWidth,
      color,
      24
    );
  }

  if (character === 'L') {
    return [markingPolylineStroke([
      [left, top],
      [left, bottom],
      [centerX + width / 2, bottom]
    ], strokeWidth, color)];
  }

  if (character === 'U') {
    const radiusX = (right - left) / 2;
    const baseZ = centerZ - height * 0.16;
    const path = [[left, top], [left, baseZ]];
    for (let index = 1; index <= 8; index++) {
      const angle = Math.PI + index * Math.PI / 8;
      path.push([
        centerX + Math.cos(angle) * radiusX,
        baseZ + Math.sin(angle) * height * 0.32
      ]);
    }
    path.push([right, top]);
    return [markingPolylineStroke(path, strokeWidth, color)];
  }

  if (character === 'B') {
    return [
      markingPolylineStroke([[left, bottom], [left, top]], strokeWidth, color),
      ...markingRing(
        centerX,
        centerZ + height / 4,
        width / 2,
        height / 4,
        strokeWidth,
        color,
        12
      ),
      ...markingRing(
        centerX,
        centerZ - height / 4,
        width / 2,
        height / 4,
        strokeWidth,
        color,
        12
      ),
      markingRect(centerX, centerZ, width, strokeWidth, color)
    ];
  }

  if (character === 'A') {
    return [
      markingPolylineStroke([[left, bottom], [centerX, top], [right, bottom]], strokeWidth, color),
      markingStroke(
        [left + width * 0.22, centerZ - height * 0.08],
        [right - width * 0.22, centerZ - height * 0.08],
        strokeWidth,
        color
      )
    ];
  }

  if (character === 'E') {
    return [
      markingPolylineStroke([[left, bottom], [left, top]], strokeWidth, color),
      markingStroke([left, top], [centerX + width / 2, top], strokeWidth, color),
      markingStroke([left, centerZ], [centerX + width * 0.32, centerZ], strokeWidth, color),
      markingStroke([left, bottom], [centerX + width / 2, bottom], strokeWidth, color)
    ];
  }

  if (character === 'P' || character === 'R') {
    const bowl = [[left, bottom], [left, top]];
    appendMarkingBezier(
      bowl,
      [left, top],
      [right, top],
      [right, centerZ + height * 0.10],
      [left, centerZ + height * 0.05]
    );
    const shapes = [markingPolylineStroke(bowl, strokeWidth, color)];
    if (character === 'P') return shapes;
    shapes.push(markingPolylineStroke(
      [[centerX, centerZ], [right, bottom]],
      strokeWidth,
      color
    ));
    return shapes;
  }

  if (character === '5') {
    const path = [
      [right, top],
      [left, top],
      [left, centerZ + height * 0.06],
      [right - strokeWidth * 0.35, centerZ + height * 0.06],
      [right - strokeWidth * 0.35, centerZ - height * 0.16]
    ];
    appendMarkingBezier(
      path,
      path[path.length - 1],
      [right - strokeWidth * 0.35, centerZ - height * 0.34],
      [centerX + width * 0.22, bottom],
      [centerX, bottom]
    );
    appendMarkingBezier(
      path,
      path[path.length - 1],
      [centerX - width * 0.28, bottom],
      [left, bottom + height * 0.14],
      [left, bottom + height * 0.28]
    );
    return [markingPolylineStroke(path, strokeWidth, color)];
  }

  if (character === '2') {
    const path = [[left, centerZ + height * 0.12]];
    appendMarkingBezier(
      path,
      path[0],
      [left, top],
      [right, top],
      [right, centerZ + height * 0.12]
    );
    appendMarkingBezier(
      path,
      path[path.length - 1],
      [right, centerZ - height * 0.14],
      [left, bottom + height * 0.12],
      [left, bottom]
    );
    path.push([right, bottom]);
    return [markingPolylineStroke(path, strokeWidth, color)];
  }

  if (character === '3') {
    const path = [[left, top], [centerX, top]];
    appendMarkingBezier(
      path,
      path[path.length - 1],
      [right, top],
      [right, centerZ + height * 0.12],
      [centerX, centerZ]
    );
    appendMarkingBezier(
      path,
      path[path.length - 1],
      [right, centerZ - height * 0.12],
      [right, bottom],
      [centerX, bottom]
    );
    path.push([left, bottom]);
    return [markingPolylineStroke(path, strokeWidth, color)];
  }

  if (character === '4') {
    return [markingPolylineStroke([
      [right, bottom],
      [right, top],
      [left, centerZ - height * 0.08],
      [right, centerZ - height * 0.08]
    ], strokeWidth, color)];
  }

  if (character === '6') {
    return [
      ...markingRing(
        centerX,
        centerZ - height * 0.20,
        width / 2,
        height * 0.30,
        strokeWidth,
        color,
        16
      ),
      markingPolylineStroke([
        [right, top],
        [left, centerZ + height * 0.10],
        [left, centerZ - height * 0.10]
      ], strokeWidth, color)
    ];
  }

  if (character === '7') {
    return [markingPolylineStroke([
      [left, top],
      [right, top],
      [centerX, bottom]
    ], strokeWidth, color)];
  }

  if (character === '8') {
    return [
      ...markingRing(
        centerX,
        centerZ + height * 0.22,
        width / 2,
        height * 0.25,
        strokeWidth,
        color,
        12
      ),
      ...markingRing(
        centerX,
        centerZ - height * 0.22,
        width / 2,
        height * 0.25,
        strokeWidth,
        color,
        12
      )
    ];
  }

  if (character === '9') {
    return [
      ...markingRing(
        centerX,
        centerZ + height * 0.20,
        width / 2,
        height * 0.30,
        strokeWidth,
        color,
        16
      ),
      markingPolylineStroke([
        [right, centerZ + height * 0.10],
        [right, centerZ - height * 0.10],
        [centerX, bottom]
      ], strokeWidth, color)
    ];
  }

  if (character === '1') {
    return [
      markingPolylineStroke([
        [left, centerZ + height * 0.22],
        [centerX, top],
        [centerX, bottom]
      ], strokeWidth, color),
      markingPolylineStroke([
        [left, bottom],
        [right, bottom]
      ], strokeWidth, color)
    ];
  }

  const path = [[right, centerZ + height * 0.32]];
  appendMarkingBezier(
    path,
    path[0],
    [right, top],
    [left, top],
    [left, centerZ + height * 0.08]
  );
  appendMarkingBezier(
    path,
    path[path.length - 1],
    [left, centerZ - height * 0.08],
    [right, centerZ + height * 0.08],
    [right, centerZ - height * 0.08]
  );
  appendMarkingBezier(
    path,
    path[path.length - 1],
    [right, bottom],
    [left, bottom],
    [left, centerZ - height * 0.32]
  );
  return [markingPolylineStroke(path, strokeWidth, color)];
}

function markingSoloBusText(width, length, color) {
  const widths = { S: 0.42, O: 0.46, L: 0.32, B: 0.46, U: 0.44 };
  const topWordWidthRatio = Array.from('SOLO').reduce(
    (sum, character) => sum + widths[character],
    0.12 * 3
  );
  const lineHeight = Math.min(length * 0.41, width * 0.78 / topWordWidthRatio);
  const lineGap = length * 0.08;
  const characterGap = lineHeight * 0.12;
  const strokeWidth = lineHeight * 0.18;
  const shapes = [];

  const addWord = (word, centerZ) => {
    const characterWidths = Array.from(
      word,
      character => widths[character] * lineHeight
    );
    const wordWidth = characterWidths.reduce((sum, characterWidth) => sum + characterWidth, 0) +
      characterGap * (word.length - 1);
    let left = -wordWidth / 2;
    Array.from(word).forEach((character, index) => {
      const characterWidth = characterWidths[index];
      shapes.push(...markingLegendGlyph(
        character,
        left + characterWidth / 2,
        centerZ,
        characterWidth,
        lineHeight,
        strokeWidth,
        color
      ));
      left += characterWidth + characterGap;
    });
  };

  const lineOffset = (lineHeight + Math.min(lineGap, lineHeight * 0.35)) / 2;
  addWord('SOLO', lineOffset);
  addWord('BUS', -lineOffset);
  return shapes;
}

function markingPareText(width, length, color) {
  const widths = { P: 0.42, A: 0.46, R: 0.42, E: 0.38 };
  const wordWidthRatio = Array.from('PARE').reduce(
    (sum, character) => sum + widths[character],
    0.12 * 3
  );
  const lineHeight = Math.min(length * 0.76, width * 0.92 / wordWidthRatio);
  const characterGap = lineHeight * 0.12;
  const strokeWidth = lineHeight * 0.18;
  const word = 'PARE';
  const wordWidth = wordWidthRatio * lineHeight;
  const shapes = [];
  let left = -wordWidth / 2;

  Array.from(word).forEach(character => {
    const characterWidth = widths[character] * lineHeight;
    shapes.push(...markingLegendGlyph(
      character,
      left + characterWidth / 2,
      0,
      characterWidth,
      lineHeight,
      strokeWidth,
      color
    ));
    left += characterWidth + characterGap;
  });
  return shapes;
}

function markingSpeedText(ringWidth, ringLength, color, value = 50) {
  const word = String(value);
  const widths = { '0': 0.46, '1': 0.42, '2': 0.42, '3': 0.42, '4': 0.46, '5': 0.42, '6': 0.42, '7': 0.42, '8': 0.46, '9': 0.42 };
  const widthRatio = Array.from(word).reduce(
    (sum, character) => sum + widths[character],
    Math.max(0, word.length - 1) * 0.12
  );
  const digitHeight = Math.min(ringLength * 0.50, ringWidth * 0.50 / widthRatio);
  const characterGap = digitHeight * 0.12;
  const strokeWidth = digitHeight * 0.14;
  const wordWidth = widthRatio * digitHeight;
  const shapes = [];
  let left = -wordWidth / 2;

  Array.from(word).forEach(character => {
    const characterWidth = widths[character] * digitHeight;
    shapes.push(...markingLegendGlyph(
      character,
      left + characterWidth / 2,
      0,
      characterWidth,
      digitHeight,
      strokeWidth,
      color
    ));
    left += characterWidth + characterGap;
  });
  return shapes;
}

function markingArrowHead(tip, direction, width, length, color) {
  const normal = [-direction[1], direction[0]];
  const base = [tip[0] - direction[0] * length, tip[1] - direction[1] * length];
  return markingPolygon([
    tip,
    [base[0] + normal[0] * width / 2, base[1] + normal[1] * width / 2],
    [base[0] - normal[0] * width / 2, base[1] - normal[1] * width / 2]
  ], color);
}

function markingPolylineStroke(points, width, color) {
  if (points.length < 2) return [];
  const halfWidth = width / 2;
  const left = [];
  const right = [];

  points.forEach((point, index) => {
    const previous = points[Math.max(0, index - 1)];
    const next = points[Math.min(points.length - 1, index + 1)];
    const beforeLength = Math.hypot(point[0] - previous[0], point[1] - previous[1]) || 1;
    const afterLength = Math.hypot(next[0] - point[0], next[1] - point[1]) || 1;
    const beforeNormal = [
      -(point[1] - previous[1]) / beforeLength,
      (point[0] - previous[0]) / beforeLength
    ];
    const afterNormal = [
      -(next[1] - point[1]) / afterLength,
      (next[0] - point[0]) / afterLength
    ];
    if (index === 0 || index === points.length - 1) {
      const normal = index === 0 ? afterNormal : beforeNormal;
      left.push([point[0] + normal[0] * halfWidth, point[1] + normal[1] * halfWidth]);
      right.push([point[0] - normal[0] * halfWidth, point[1] - normal[1] * halfWidth]);
      return;
    }
    let miterX = beforeNormal[0] + afterNormal[0];
    let miterZ = beforeNormal[1] + afterNormal[1];
    const miterLength = Math.hypot(miterX, miterZ);
    if (miterLength < 1e-6) {
      miterX = afterNormal[0];
      miterZ = afterNormal[1];
    } else {
      miterX /= miterLength;
      miterZ /= miterLength;
    }
    const denominator = Math.max(0.25, Math.abs(miterX * afterNormal[0] + miterZ * afterNormal[1]));
    const miterWidth = Math.min(halfWidth / denominator, halfWidth * 3);
    left.push([point[0] + miterX * miterWidth, point[1] + miterZ * miterWidth]);
    right.push([point[0] - miterX * miterWidth, point[1] - miterZ * miterWidth]);
  });

  return markingPolygon([...left, ...right.reverse()], color);
}

function markingPolyline(points, width, headWidth, headLength, color) {
  const last = points[points.length - 1];
  const previous = points[points.length - 2];
  const length = Math.hypot(last[0] - previous[0], last[1] - previous[1]) || 1;
  const direction = [(last[0] - previous[0]) / length, (last[1] - previous[1]) / length];
  const base = [
    last[0] - direction[0] * headLength,
    last[1] - direction[1] * headLength
  ];
  const shaftPoints = points.slice(0, -1);
  const shaftEnd = shaftPoints[shaftPoints.length - 1];
  if (shaftEnd && Math.hypot(shaftEnd[0] - base[0], shaftEnd[1] - base[1]) < 1e-8) {
    shaftPoints.pop();
  }
  return [
    markingPolylineStroke([...shaftPoints, base], width, color),
    markingArrowHead(last, direction, headWidth, headLength, color)
  ];
}

function centerMarkingFootprint(shapes) {
  const vertices = shapes.flat();
  if (!vertices.length) return shapes;
  const minX = Math.min(...vertices.map(point => point[0]));
  const maxX = Math.max(...vertices.map(point => point[0]));
  const minZ = Math.min(...vertices.map(point => point[1]));
  const maxZ = Math.max(...vertices.map(point => point[1]));
  const centerX = (minX + maxX) / 2;
  const centerZ = (minZ + maxZ) / 2;
  return shapes.map(shape => markingPolygon(
    shape.map(([x, z]) => [x - centerX, z - centerZ]),
    shape.color
  ));
}

function scaleMarkingFootprint(shapes, sourceWidth, sourceLength, targetWidth, targetLength) {
  const widthScale = targetWidth / sourceWidth;
  const lengthScale = targetLength / sourceLength;
  if (Math.abs(widthScale - 1) < 1e-8 && Math.abs(lengthScale - 1) < 1e-8) return shapes;
  const vertices = shapes.flat();
  if (!vertices.length) return shapes;
  const centerX = (
    Math.min(...vertices.map(point => point[0])) +
    Math.max(...vertices.map(point => point[0]))
  ) / 2;
  const centerZ = (
    Math.min(...vertices.map(point => point[1])) +
    Math.max(...vertices.map(point => point[1]))
  ) / 2;
  return shapes.map(shape => markingPolygon(shape.map(([x, z]) => [
    (x - centerX) * widthScale,
    (z - centerZ) * lengthScale
  ]), shape.color));
}

function rotateMarkingShapes(shapes, angle) {
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  return shapes.map(shape => markingPolygon(shape.map(([x, z]) => [
    x * cosine + z * sine,
    -x * sine + z * cosine
  ]), shape.color));
}

function mirrorMarkingShapesLaterally(shapes) {
  return shapes.map(shape => markingPolygon(
    shape.map(([x, z]) => [-x, z]),
    shape.color
  ));
}

export function manualRoadMarkingFootprint(typeId, config = {}) {
  const type = MANUAL_ROAD_MARKING_TYPES.find(item => item.id === typeId);
  if (!type) return null;
  if (type.layout === 'road-stud') {
    return {
      width: THREE.MathUtils.clamp(Number(config.markingWidth) || type.width, 0.1, 40),
      length: THREE.MathUtils.clamp(Number(config.length) || type.length, 0.1, 40)
    };
  }
  if (type.layout === 'road-width') {
    return {
      width: THREE.MathUtils.clamp(Number(config.roadWidth) || 3.5, 1, 40),
      length: type.length
    };
  }
  if (type.layout === 'crossing') {
    return {
      width: THREE.MathUtils.clamp(Number(config.roadWidth) || 3.5, 1, 40),
      length: THREE.MathUtils.clamp(Number(config.length) || type.length, 2, 20)
    };
  }
  return {
    width: THREE.MathUtils.clamp(Number(config.markingWidth) || type.width, 0.1, 40),
    length: THREE.MathUtils.clamp(Number(config.length) || type.length, 0.1, 40)
  };
}

export function pedestrianCrossingDepthForStripeCount(stripeCount, stripeWidth, stripeGap) {
  if (!Number.isInteger(stripeCount) || stripeCount < 1) return 0;
  return stripeCount * stripeWidth + (stripeCount - 1) * stripeGap;
}

export function buildManualRoadMarkingShapes(config = {}) {
  const type = MANUAL_ROAD_MARKING_TYPES.find(item => item.id === config.type);
  if (!type) return [];

  const width = THREE.MathUtils.clamp(Number(config.roadWidth) || 3.5, 1, 40);
  const mirrorX = type.flipX ? -1 : 1;

  if (type.layout === 'road-width') {
    return [[[-width / 2, -type.length / 2], [width / 2, -type.length / 2],
      [width / 2, type.length / 2], [-width / 2, type.length / 2]]];
  }

  if (type.layout === 'crossing') {
    const length = THREE.MathUtils.clamp(Number(config.length) || type.length, 2, 20);
    const stripeWidth = THREE.MathUtils.clamp(Number(config.stripeWidth) || 0.40, 0.30, 0.50);
    const stripeGap = THREE.MathUtils.clamp(Number(config.stripeGap) || 0.40, 0.10, 1.50);
    const requestedCount = Number(config.stripeCount);
    const calculatedCount = Math.max(1, Math.floor((length + stripeGap) / (stripeWidth + stripeGap)));
    const stripeCount = Number.isInteger(requestedCount) && requestedCount >= 0
      ? (requestedCount === 0 ? calculatedCount : THREE.MathUtils.clamp(requestedCount, 1, calculatedCount))
      : calculatedCount;
    const groupLength = stripeCount * stripeWidth + (stripeCount - 1) * stripeGap;
    const start = -groupLength / 2;
    return Array.from({ length: stripeCount }, (_, index) => {
      const z0 = start + index * (stripeWidth + stripeGap);
      return [
        [-width / 2, z0],
        [width / 2, z0],
        [width / 2, z0 + stripeWidth],
        [-width / 2, z0 + stripeWidth]
      ];
    });
  }

  const markingWidth = type.width || 1;
  const markingLength = type.length || 2;
  const configuredWidth = THREE.MathUtils.clamp(
    Number(config.markingWidth) || markingWidth,
    0.1,
    40
  );
  const configuredLength = THREE.MathUtils.clamp(
    Number(config.length) || markingLength,
    0.1,
    40
  );
  const fit = shapes => scaleMarkingFootprint(
    shapes,
    markingWidth,
    markingLength,
    configuredWidth,
    configuredLength
  );
  const white = type.color ?? MARKING_COLORS.white;

  if (type.layout === 'road-stud') {
    return fit([markingRect(0, 0, markingWidth, markingLength, white)]);
  }

  if (type.id === 'yield-triangle' || type.id === 'cycle-yield-triangle') {
    const direction = type.flipV ? -1 : 1;
    const top = [0, direction * markingLength / 2];
    const bottomLeft = [-markingWidth / 2, -direction * markingLength / 2];
    const bottomRight = [markingWidth / 2, -direction * markingLength / 2];
    const lineWidth = Math.min(0.15, markingWidth * 0.12);
    const outer = [top, bottomRight, bottomLeft];
    const center = outer.reduce(
      (sum, point) => [sum[0] + point[0] / 3, sum[1] + point[1] / 3],
      [0, 0]
    );
    const area = Math.abs(
      outer.reduce((sum, point, index) => {
        const next = outer[(index + 1) % outer.length];
        return sum + point[0] * next[1] - next[0] * point[1];
      }, 0) / 2
    );
    const perimeter = outer.reduce((sum, point, index) => {
      const next = outer[(index + 1) % outer.length];
      return sum + Math.hypot(next[0] - point[0], next[1] - point[1]);
    }, 0);
    const inradius = 2 * area / perimeter;
    const insetScale = Math.max(0.05, 1 - lineWidth / inradius);
    const inner = outer.map(([x, z]) => [
      center[0] + (x - center[0]) * insetScale,
      center[1] + (z - center[1]) * insetScale
    ]);
    return fit(outer.map((point, index) => {
      const next = (index + 1) % outer.length;
      return markingPolygon([
        point,
        outer[next],
        inner[next],
        inner[index]
      ], white);
    }));
  }

  if (type.id === 'arrow-u-turn') {
    const center = 0.10;
    const radius = 0.65;
    const shaftWidth = 0.20;
    const curve = [];
    for (let index = 0; index <= 16; index++) {
      const angle = index * Math.PI / 16;
      curve.push([center + Math.cos(angle) * radius, 1.85 + Math.sin(angle) * radius]);
    }
    const rightX = center + radius;
    const leftX = center - radius;
    const path = [[rightX, -2.4], ...curve, [leftX, 0.30]];
    return fit(markingPolyline([...path, [leftX, -0.60]], shaftWidth, 0.60, 0.90, white));
  }

  if (type.id.startsWith('arrow-straight')) {
    if (type.id === 'arrow-straight-exit-70') {
      const directionScale = Math.SQRT1_2;
      const tip = [markingWidth * 0.90, markingLength / 2];
      const headLength = type.exitHeadLength || 1.35;
      const base = [
        tip[0] - directionScale * headLength,
        tip[1] - directionScale * headLength
      ];
      const start = [0, -0.25];
      const control1 = [0, 0.45];
      const control2 = [base[0] - 0.45, base[1] - 0.45];
      const path = [[0, -markingLength / 2], start];
      for (let index = 1; index <= 8; index++) {
        const progress = index / 8;
        const inverse = 1 - progress;
        path.push([
          inverse ** 3 * start[0] +
            3 * inverse ** 2 * progress * control1[0] +
            3 * inverse * progress ** 2 * control2[0] +
            progress ** 3 * base[0],
          inverse ** 3 * start[1] +
            3 * inverse ** 2 * progress * control1[1] +
            3 * inverse * progress ** 2 * control2[1] +
            progress ** 3 * base[1]
        ]);
      }
      path.push(tip);
      return fit(markingPolyline(
        path,
        type.exitStemWidth || 0.58,
        type.exitHeadWidth || 1.30,
        headLength,
        white
      ));
    }
    const stemWidth = type.straightStemWidth || markingLength * 0.12;
    const headWidth = type.straightHeadWidth || markingWidth;
    const headLength = type.straightHeadLength || markingLength * 0.38;
    const tip = [0, markingLength / 2];
    const baseZ = tip[1] - headLength;
    const shaftEnd = [0, baseZ + 0.02];
    const shaftStart = [0, -markingLength / 2];
    const straight = [
      markingStroke(shaftStart, shaftEnd, stemWidth, white),
      markingArrowHead(tip, [0, 1], headWidth, headLength, white)
    ];
    if (type.id === 'arrow-straight-turn-left-70' ||
        type.id === 'arrow-straight-turn-right-70') {
      const direction = type.id.endsWith('left-70') ? -1 : 1;
      const radius = Math.min(0.65, markingWidth * 0.30);
      const branchHeadWidth = type.branchHeadWidth || 0.90;
      const branchTipZ = baseZ - branchHeadWidth * 0.25;
      const branchZ = branchTipZ - radius;
      const turnPath = [[0, branchZ]];
      for (let index = 1; index <= 8; index++) {
        const progress = index / 8;
        const angle = direction > 0
          ? Math.PI - progress * Math.PI / 2
          : progress * Math.PI / 2;
        turnPath.push([
          direction * radius + radius * Math.cos(angle),
          branchZ + radius * Math.sin(angle)
        ]);
      }
      const end = turnPath[turnPath.length - 1];
      const branchTipX = direction * markingWidth * 0.72;
      const branchHeadLength = Math.min(
        type.branchHeadLength || 0.52,
        Math.abs(branchTipX - end[0])
      );
      turnPath.push([branchTipX, end[1]]);
      return fit([...straight, ...markingPolyline(
        turnPath,
        type.branchStemWidth || 0.56,
        branchHeadWidth,
        branchHeadLength,
        white
      )]);
    }
    return fit(straight);
  }

  if (type.id.startsWith('arrow-turn')) {
    const direction = type.flipX ? 1 : -1;
    const radius = type.turnRadius;
    const shaftWidth = type.shaftWidth;
    const arrowTipX = direction * (markingWidth - shaftWidth / 2);
    const arrowStartZ = radius + markingWidth / 2 - markingLength;
    const path = [[0, arrowStartZ], [0, 0]];
    for (let index = 1; index <= 12; index++) {
      const progress = index / 12;
      const angle = direction > 0
        ? Math.PI - progress * Math.PI / 2
        : progress * Math.PI / 2;
      path.push([direction * radius + radius * Math.cos(angle), radius * Math.sin(angle)]);
    }
    path.push([arrowTipX, radius]);
    return fit(centerMarkingFootprint(markingPolyline(
      path,
      shaftWidth,
      markingWidth,
      Math.abs(arrowTipX) - radius,
      white
    )));
  }

  if (type.id.startsWith('speed-limit-50')) {
    const ringDiameter = Math.min(configuredWidth, configuredLength) * 0.88;
    const ringThickness = Math.min(0.12, ringDiameter * 0.08);
    return [
      ...markingRing(
        0,
        0,
        ringDiameter / 2,
        ringDiameter / 2,
        ringThickness,
        white,
        SPEED_LIMIT_RING_SEGMENTS
      ),
      ...mirrorMarkingShapesLaterally(
        markingSpeedText(ringDiameter, ringDiameter, white, config.speedValue ?? 50)
      )
    ];
  }

  if (type.id.startsWith('legend-pare')) {
    return mirrorMarkingShapesLaterally(
      fit(markingPareText(markingWidth, markingLength, white))
    );
  }

  if (type.id.startsWith('legend-solo-bus')) {
    return mirrorMarkingShapesLaterally(
      fit(markingSoloBusText(markingWidth, markingLength, white))
    );
  }

  if (type.id === 'mobility-reduced-parking') {
    const iconScale = Math.min(markingWidth, markingLength);
    return fit([
      ...markingRing(-iconScale * 0.15, -iconScale * 0.18, iconScale * 0.23, iconScale * 0.23, iconScale * 0.07, white),
      ...markingDisc(iconScale * 0.01, iconScale * 0.30, iconScale * 0.075, iconScale * 0.075, white),
      markingRoundStroke([iconScale * 0.01, iconScale * 0.21], [iconScale * 0.01, -iconScale * 0.02], iconScale * 0.12, white),
      markingRoundStroke([iconScale * 0.01, iconScale * 0.12], [iconScale * 0.27, iconScale * 0.12], iconScale * 0.10, white),
      markingRoundStroke([iconScale * 0.27, iconScale * 0.12], [iconScale * 0.30, -iconScale * 0.02], iconScale * 0.09, white),
      markingRoundStroke([iconScale * 0.01, -iconScale * 0.02], [iconScale * 0.30, -iconScale * 0.02], iconScale * 0.12, white),
      markingRoundStroke([iconScale * 0.30, -iconScale * 0.02], [iconScale * 0.36, -iconScale * 0.26], iconScale * 0.10, white),
      markingRoundStroke([iconScale * 0.36, -iconScale * 0.26], [iconScale * 0.44, -iconScale * 0.23], iconScale * 0.08, white)
    ]);
  }

  if (type.layout === 'pedestrian-zone') {
    const iconWidth = type.iconWidth;
    const iconLength = type.iconLength;
    const head = markingDisc(0, iconLength * 0.35, iconWidth * 0.11, iconWidth * 0.11, white);
    return fit([
      ...head,
      markingRoundStroke([0, iconLength * 0.24], [0, -iconLength * 0.10], iconWidth * 0.18, white),
      markingRoundStroke([0, iconLength * 0.15], [-iconWidth * 0.30, iconLength * 0.04], iconWidth * 0.12, white),
      markingRoundStroke([-iconWidth * 0.30, iconLength * 0.04], [-iconWidth * 0.42, -iconLength * 0.20], iconWidth * 0.10, white),
      markingRoundStroke([0, iconLength * 0.15], [iconWidth * 0.27, iconLength * 0.02], iconWidth * 0.12, white),
      markingRoundStroke([iconWidth * 0.27, iconLength * 0.02], [iconWidth * 0.37, -iconLength * 0.18], iconWidth * 0.10, white),
      markingRoundStroke([0, -iconLength * 0.10], [-iconWidth * 0.24, -iconLength * 0.42], iconWidth * 0.14, white),
      markingRoundStroke([0, -iconLength * 0.10], [iconWidth * 0.28, -iconLength * 0.40], iconWidth * 0.14, white)
    ]);
  }

  if (type.id === 'bicycle-pictogram') {
    const wheelRadius = markingWidth * 0.22;
    const frameWidth = markingWidth * 0.055;
    const rear = [-markingWidth * 0.31, -markingLength * 0.10];
    const front = [markingWidth * 0.31, -markingLength * 0.10];
    const crank = [0, -markingLength * 0.10];
    const seat = [-markingWidth * 0.10, markingLength * 0.19];
    const handle = [markingWidth * 0.24, markingLength * 0.18];
    const shapes = [
      ...markingRing(rear[0], rear[1], wheelRadius, wheelRadius, frameWidth, white),
      ...markingRing(front[0], front[1], wheelRadius, wheelRadius, frameWidth, white),
      ...markingDisc(rear[0], rear[1], frameWidth * 0.55, frameWidth * 0.55, white, 12),
      ...markingDisc(front[0], front[1], frameWidth * 0.55, frameWidth * 0.55, white, 12),
      markingRoundStroke(rear, crank, frameWidth, white),
      markingRoundStroke(crank, front, frameWidth, white),
      markingRoundStroke(front, seat, frameWidth, white),
      markingRoundStroke(seat, crank, frameWidth, white),
      markingRoundStroke(seat, [-markingWidth * 0.22, markingLength * 0.19], frameWidth, white),
      markingRoundStroke(front, handle, frameWidth, white),
      markingRoundStroke(handle, [markingWidth * 0.34, markingLength * 0.20], frameWidth, white),
      ...markingDisc(crank[0], crank[1], frameWidth * 0.65, frameWidth * 0.65, white, 12)
    ];
    return fit(rotateMarkingShapes(shapes, type.rotateTexture || 0));
  }

  return [];
}

function roadMarkingFrameInPath(points, station) {
  if (points.length < 2 ||
      station < points[0].station ||
      station > points[points.length - 1].station) return null;

  let low = 0;
  let high = points.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (points[middle].station < station) low = middle + 1;
    else high = middle;
  }
  const firstCandidate = Math.min(points.length - 2, Math.max(0, low - 1));
  let index = firstCandidate;
  const hasHorizontalTangent = candidate => {
    const start = points[candidate].point;
    const end = points[candidate + 1].point;
    return (end.x - start.x) ** 2 + (end.z - start.z) ** 2 > 1e-8;
  };
  while (index < points.length - 2 && !hasHorizontalTangent(index)) index++;
  if (!hasHorizontalTangent(index)) {
    index = firstCandidate - 1;
    while (index >= 0 && !hasHorizontalTangent(index)) index--;
  }
  if (index < 0 || !hasHorizontalTangent(index)) return null;

  const start = points[index];
  const end = points[index + 1];
  const span = end.station - start.station;
  const t = span > 0 ? THREE.MathUtils.clamp((station - start.station) / span, 0, 1) : 0;
  const position = start.point.clone().lerp(end.point, t);
  const forward = new THREE.Vector3(end.point.x - start.point.x, 0, end.point.z - start.point.z).normalize();
  const normalizeAxisZero = value => Object.is(value, -0) ? 0 : value;
  position.set(
    normalizeAxisZero(position.x),
    normalizeAxisZero(position.y),
    normalizeAxisZero(position.z)
  );
  forward.set(
    normalizeAxisZero(forward.x),
    normalizeAxisZero(forward.y),
    normalizeAxisZero(forward.z)
  );
  return {
    position,
    forward,
    right: new THREE.Vector3(
      normalizeAxisZero(forward.z),
      0,
      normalizeAxisZero(-forward.x)
    )
  };
}

export function roadMarkingPathFromSamples(samples) {
  if (!Array.isArray(samples)) return [];
  return samples.map(sample => {
    if (!sample || !Number.isFinite(sample.distance) ||
        typeof sample.left?.clone !== 'function' ||
        typeof sample.right?.clone !== 'function') return null;
    return {
      station: sample.distance,
      point: sample.left.clone().add(sample.right).multiplyScalar(0.5)
    };
  });
}

export function averageRoadMarkingPaths(paths) {
  if (!Array.isArray(paths) || !paths.length || !Array.isArray(paths[0])) return null;
  return paths[0].map((sample, index) => {
    if (!sample) return null;
    const matching = paths
      .map(path => path[index])
      .filter(point => point && Math.abs(point.station - sample.station) < 1e-6);
    if (!matching.length) return null;
    const point = matching.reduce(
      (sum, item) => sum.add(item.point),
      new THREE.Vector3()
    ).multiplyScalar(1 / matching.length);
    return { station: sample.station, point };
  });
}

function roadMarkingRunAtStation(points, station) {
  let start = 0;
  while (start < points.length) {
    while (start < points.length && !points[start]) start++;
    let end = start;
    while (end < points.length && points[end]) end++;
    const run = points.slice(start, end);
    if (run.length >= 2 &&
        station >= run[0].station &&
        station <= run[run.length - 1].station) {
      return run;
    }
    start = end + 1;
  }
  return null;
}

export function roadMarkingFrameAtStation(points, station) {
  if (!Array.isArray(points) || points.length < 2 || !Number.isFinite(station)) return null;
  const run = roadMarkingRunAtStation(points, station);
  return run ? roadMarkingFrameInPath(run, station) : null;
}

export function roadMarkingFramesAtStations(points, stations) {
  if (!Array.isArray(points) || !Array.isArray(stations) || !stations.length ||
      stations.some(station => !Number.isFinite(station))) return null;
  const run = roadMarkingRunAtStation(points, stations[0]);
  if (!run || stations.some(station =>
    station < run[0].station || station > run[run.length - 1].station
  )) return null;
  const frames = stations.map(station => roadMarkingFrameInPath(run, station));
  return frames.every(Boolean) ? frames : null;
}

export function manualRoadStudStations(config, points) {
  const station = Number(config?.station);
  const count = Number(config?.count);
  const spacing = Number(config?.spacing);
  if (!Array.isArray(points) || points.length < 2 ||
      !Number.isFinite(station) ||
      !Number.isInteger(count) || count < 1 || count > 5000 ||
      !Number.isFinite(spacing) || spacing < 0.5 || spacing > 100) return null;

  const endStation = station + (count - 1) * spacing;
  const run = roadMarkingRunAtStation(points, station);
  if (!run || endStation > run[run.length - 1].station) return null;

  const stations = Array.from({ length: count }, (_, index) => station + index * spacing);
  return stations.every(value => roadMarkingFrameInPath(run, value))
    ? stations
    : null;
}

export function manualRoadStudMaxCountAtStation(config, points) {
  const station = Number(config?.station);
  const spacing = Number(config?.spacing);
  if (!Array.isArray(points) || !Number.isFinite(station) ||
      !Number.isFinite(spacing) || spacing < 0.5 || spacing > 100) return 0;
  const run = roadMarkingRunAtStation(points, station);
  if (!run) return 0;
  const maximumByLength = Math.min(
    5000,
    Math.max(0, Math.floor((run[run.length - 1].station - station + 1e-6) / spacing) + 1)
  );
  let maximumCount = 0;
  for (let index = 0; index < maximumByLength; index++) {
    if (!roadMarkingFrameInPath(run, station + index * spacing)) break;
    maximumCount++;
  }
  return maximumCount;
}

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

export function markingRibbonMaterial(color, map = null) {
  return new THREE.MeshStandardMaterial({
    color,
    map,
    transparent: Boolean(map),
    alphaTest: map ? 0.15 : 0,
    depthWrite: !map,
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
