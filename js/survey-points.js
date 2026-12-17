const FORMAT_COLUMNS = {
  PNEZD: { id: 0, northing: 1, easting: 2, elevation: 3, description: 4 },
  PENZD: { id: 0, easting: 1, northing: 2, elevation: 3, description: 4 },
  PNEZ: { id: 0, northing: 1, easting: 2, elevation: 3 },
  PENZ: { id: 0, easting: 1, northing: 2, elevation: 3 },
  NEZ: { northing: 0, easting: 1, elevation: 2 },
  ENZ: { easting: 0, northing: 1, elevation: 2 },
  XYZ: { easting: 0, northing: 1, elevation: 2 }
};

const HEADER_ALIASES = {
  id: new Set(['point', 'pointnumber', 'number', 'numero', 'punto', 'id', 'pt', 'no']),
  easting: new Set(['e', 'east', 'easting', 'este', 'x', 'xcoord', 'xcoordinate', 'longitude', 'lon']),
  northing: new Set(['n', 'north', 'northing', 'norte', 'y', 'ycoord', 'ycoordinate', 'latitude', 'lat']),
  elevation: new Set(['z', 'elevation', 'elev', 'elevacion', 'altitude', 'height', 'cota', 'nivel']),
  description: new Set(['description', 'desc', 'descripcion', 'code', 'codigo', 'feature', 'comment'])
};

const MAX_TIN_POINTS = 12000;
const MAX_SURVEY_POINTS = 250000;

function normalizeHeader(value) {
  return String(value || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .replace(/(?:meters?|feet|ft|cm|mm|m)$/, '');
}

function splitDelimitedLine(line, delimiter) {
  if (delimiter === 'whitespace') return line.trim().split(/\s+/);
  const fields = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"') {
      if (quoted && line[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === delimiter && !quoted) {
      fields.push(field.trim());
      field = '';
    } else {
      field += character;
    }
  }
  fields.push(field.trim());
  return fields;
}

function detectDelimiter(lines) {
  const candidates = ['\t', ';', ',', 'whitespace'];
  let bestDelimiter = ',';
  let bestScore = [-1, -1];
  candidates.forEach(delimiter => {
    const counts = lines.slice(0, 20)
      .map(line => splitDelimitedLine(line, delimiter).length)
      .filter(count => count > 1);
    if (!counts.length) return;
    const frequencies = new Map();
    counts.forEach(count => frequencies.set(count, (frequencies.get(count) || 0) + 1));
    const consistency = Math.max(...frequencies.values());
    const columns = Math.max(...counts);
    if (consistency > bestScore[0] ||
        (consistency === bestScore[0] && columns > bestScore[1])) {
      bestDelimiter = delimiter;
      bestScore = [consistency, columns];
    }
  });
  return bestDelimiter;
}

function parseCoordinate(value, delimiter) {
  let text = String(value || '').trim().replace(/[\s\u00a0]/g, '');
  if (!text) return NaN;
  if (delimiter !== ',') {
    const comma = text.lastIndexOf(',');
    const period = text.lastIndexOf('.');
    if (comma >= 0 && period >= 0) {
      text = comma > period
        ? text.replace(/\./g, '').replace(',', '.')
        : text.replace(/,/g, '');
    } else if (comma >= 0) {
      text = text.replace(',', '.');
    }
  }
  const number = Number(text);
  return Number.isFinite(number) ? number : NaN;
}

function headerColumns(fields) {
  const columns = {};
  fields.forEach((field, index) => {
    const token = normalizeHeader(field);
    Object.entries(HEADER_ALIASES).forEach(([key, aliases]) => {
      if (aliases.has(token) && columns[key] === undefined) columns[key] = index;
    });
  });
  return Number.isInteger(columns.easting) &&
    Number.isInteger(columns.northing) &&
    Number.isInteger(columns.elevation)
    ? columns
    : null;
}

export function parseSurveyPointText(text, format = 'auto') {
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('El archivo de puntos está vacío o no es texto válido.');
  }
  const requestedFormat = String(format || 'auto').toUpperCase();
  if (requestedFormat !== 'AUTO' && !FORMAT_COLUMNS[requestedFormat]) {
    throw new Error(`Formato de puntos no admitido: ${format}.`);
  }

  const sourceLines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const contentLines = sourceLines
    .map((raw, index) => ({ raw: raw.trim(), line: index + 1 }))
    .filter(({ raw }) => raw && !raw.startsWith('#') && !raw.startsWith('//'));
  if (!contentLines.length) throw new Error('No se encontraron filas de puntos.');

  const delimiter = detectDelimiter(contentLines.map(({ raw }) => raw));
  const firstFields = splitDelimitedLine(contentLines[0].raw, delimiter);
  const detectedColumns = headerColumns(firstFields);
  const hasHeader = Boolean(detectedColumns);
  const columns = detectedColumns || FORMAT_COLUMNS[requestedFormat === 'AUTO' ? 'PNEZD' : requestedFormat];
  const dataLines = hasHeader ? contentLines.slice(1) : contentLines;
  const points = [];
  const issues = [];
  let skippedRows = 0;

  dataLines.forEach(({ raw, line }) => {
    const fields = splitDelimitedLine(raw, delimiter);
    const coordinates = {
      easting: parseCoordinate(fields[columns.easting], delimiter),
      northing: parseCoordinate(fields[columns.northing], delimiter),
      elevation: parseCoordinate(fields[columns.elevation], delimiter)
    };
    if (Object.values(coordinates).some(value => !Number.isFinite(value))) {
      skippedRows += 1;
      if (issues.length < 100) {
        issues.push({ line, message: 'coordenadas incompletas o no numéricas' });
      }
      return;
    }
    if (points.length >= MAX_SURVEY_POINTS) {
      throw new Error(`El archivo supera el límite de ${MAX_SURVEY_POINTS} puntos por grupo.`);
    }
    points.push({
      id: fields[columns.id] || String(points.length + 1),
      easting: coordinates.easting,
      northing: coordinates.northing,
      elevation: coordinates.elevation,
      description: columns.description === undefined
        ? ''
        : fields.slice(columns.description).join(delimiter === 'whitespace' ? ' ' : delimiter)
    });
  });

  if (!points.length) {
    const detail = issues.length ? ` Primera fila inválida: línea ${issues[0].line}.` : '';
    throw new Error(`No se encontraron puntos con coordenadas válidas.${detail}`);
  }
  return {
    points,
    issues,
    skippedRows,
    delimiter: delimiter === 'whitespace' ? 'espacios' : delimiter === '\t' ? 'tabulador' : delimiter,
    hasHeader
  };
}

function normalizedPoint(point, centerX, centerY, scale) {
  return {
    x: (point.x - centerX) / scale,
    y: (point.y - centerY) / scale
  };
}

function circumcircle(a, b, c) {
  const denominator = 2 * (
    a.x * (b.y - c.y) +
    b.x * (c.y - a.y) +
    c.x * (a.y - b.y)
  );
  if (Math.abs(denominator) < 1e-14) return null;
  const aSquared = a.x * a.x + a.y * a.y;
  const bSquared = b.x * b.x + b.y * b.y;
  const cSquared = c.x * c.x + c.y * c.y;
  const x = (
    aSquared * (b.y - c.y) +
    bSquared * (c.y - a.y) +
    cSquared * (a.y - b.y)
  ) / denominator;
  const y = (
    aSquared * (c.x - b.x) +
    bSquared * (a.x - c.x) +
    cSquared * (b.x - a.x)
  ) / denominator;
  const radiusSquared = (x - a.x) ** 2 + (y - a.y) ** 2;
  return { x, y, radiusSquared };
}

function orientedTriangle(a, b, c, points) {
  const cross = (points[b].x - points[a].x) * (points[c].y - points[a].y) -
    (points[b].y - points[a].y) * (points[c].x - points[a].x);
  if (Math.abs(cross) < 1e-14) return null;
  if (cross < 0) [b, c] = [c, b];
  const circle = circumcircle(points[a], points[b], points[c]);
  return circle ? { a, b, c, ...circle } : null;
}

export function triangulateSurveyPoints(inputPoints) {
  if (!Array.isArray(inputPoints) || inputPoints.length < 3) {
    throw new Error('Se necesitan al menos 3 puntos para crear una superficie TIN.');
  }
  if (inputPoints.length > MAX_TIN_POINTS) {
    throw new Error(`El grupo contiene ${inputPoints.length} puntos; el máximo por TIN es ${MAX_TIN_POINTS}. Divide el archivo en grupos más pequeños.`);
  }

  const uniquePoints = [];
  const seenCoordinates = new Map();
  let duplicates = 0;
  inputPoints.forEach(point => {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z)) {
      throw new Error('El conjunto contiene coordenadas no finitas.');
    }
    const key = `${Math.round(point.x * 1e6)},${Math.round(point.y * 1e6)}`;
    if (seenCoordinates.has(key)) {
      duplicates += 1;
      return;
    }
    seenCoordinates.set(key, uniquePoints.length);
    uniquePoints.push(point);
  });
  if (uniquePoints.length < 3) {
    throw new Error('Se necesitan al menos 3 posiciones XY distintas para crear una superficie TIN.');
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  uniquePoints.forEach(point => {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
  });
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const scale = Math.max(maxX - minX, maxY - minY);
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new Error('Los puntos no cubren un área horizontal.');
  }
  const normalized = uniquePoints.map(point => normalizedPoint(point, centerX, centerY, scale));
  const pointCount = normalized.length;
  normalized.push(
    { x: -32, y: -1 },
    { x: 32, y: -1 },
    { x: 0, y: 32 }
  );
  let triangles = [orientedTriangle(pointCount, pointCount + 1, pointCount + 2, normalized)];

  let randomSeed = 0x6d2b79f5;
  const order = Array.from({ length: pointCount }, (_, index) => index);
  for (let index = order.length - 1; index > 0; index -= 1) {
    randomSeed = Math.imul(randomSeed ^ (randomSeed >>> 15), randomSeed | 1);
    randomSeed ^= randomSeed + Math.imul(randomSeed ^ (randomSeed >>> 7), randomSeed | 61);
    const randomValue = ((randomSeed ^ (randomSeed >>> 14)) >>> 0) / 4294967296;
    const swapIndex = Math.floor(randomValue * (index + 1));
    [order[index], order[swapIndex]] = [order[swapIndex], order[index]];
  }

  order.forEach(pointIndex => {
    const point = normalized[pointIndex];
    const badIndices = [];
    for (let index = 0; index < triangles.length; index += 1) {
      const triangle = triangles[index];
      const dx = point.x - triangle.x;
      const dy = point.y - triangle.y;
      if (dx * dx + dy * dy <= triangle.radiusSquared + 1e-12) badIndices.push(index);
    }
    if (!badIndices.length) {
      throw new Error('No se pudo triangular el conjunto; verifica que no tenga puntos extremos inválidos.');
    }
    const boundary = new Map();
    const addEdge = (a, b) => {
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      const edge = boundary.get(key);
      if (edge) edge.count += 1;
      else boundary.set(key, { a, b, count: 1 });
    };
    badIndices.forEach(index => {
      const triangle = triangles[index];
      addEdge(triangle.a, triangle.b);
      addEdge(triangle.b, triangle.c);
      addEdge(triangle.c, triangle.a);
    });
    const removed = new Set(badIndices);
    triangles = triangles.filter((_, index) => !removed.has(index));
    boundary.forEach(edge => {
      if (edge.count !== 1) return;
      const triangle = orientedTriangle(edge.a, edge.b, pointIndex, normalized);
      if (triangle) triangles.push(triangle);
    });
  });

  const faces = triangles
    .filter(triangle =>
      triangle.a < pointCount && triangle.b < pointCount && triangle.c < pointCount
    )
    .map(({ a, b, c }) => [a, b, c]);
  if (!faces.length) {
    throw new Error('Los puntos son colineales o no forman un área triangulable.');
  }
  return { points: uniquePoints, faces, duplicates };
}
