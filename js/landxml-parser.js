// Parser LandXML basado en regex (sin DOMParser, sin dependencias)
export function decodeLandXML(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const hasUtf16LeBom = bytes[0] === 0xff && bytes[1] === 0xfe;
  const hasUtf16BeBom = bytes[0] === 0xfe && bytes[1] === 0xff;
  const looksUtf16Le = bytes[0] === 0x3c && bytes[1] === 0x00;
  const looksUtf16Be = bytes[0] === 0x00 && bytes[1] === 0x3c;
  let encoding = hasUtf16BeBom || looksUtf16Be
    ? 'utf-16be'
    : hasUtf16LeBom || looksUtf16Le
      ? 'utf-16le'
      : 'utf-8';

  if (encoding === 'utf-8') {
    const declaration = new TextDecoder('windows-1252').decode(bytes.subarray(0, 512));
    const declaredEncoding = declaration.match(/^\uFEFF?\s*<\?xml\b[^>]*\bencoding\s*=\s*["']([^"']+)["']/i)?.[1];
    if (declaredEncoding) {
      const normalizedEncoding = declaredEncoding.trim().toLowerCase().replace(/_/g, '-');
      if (normalizedEncoding === 'utf-16') encoding = 'utf-16le';
      else if (/^(?:iso-8859-1|latin-1|latin1|windows-1252|cp1252)$/.test(normalizedEncoding)) {
        encoding = 'windows-1252';
      } else {
        encoding = normalizedEncoding;
      }
    }
  }

  return new TextDecoder(encoding).decode(bytes);
}

function profileLowerBound(points, target) {
  let low = 0;
  let high = points.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (points[middle].station < target) low = middle + 1;
    else high = middle;
  }
  return low;
}

function profilePointElevation(point) {
  return Number.isFinite(point.elev) ? point.elev : point.elevation;
}

export function profileVerticalCurveGeometry(profile, curve) {
  const points = profile?.points || [];
  const length = Number(curve?.length);
  const elevation = curve && profilePointElevation(curve);
  if (points.length < 3 || !Number.isFinite(curve?.station) ||
    !Number.isFinite(elevation) || !Number.isFinite(length) || length <= 0) {
    return null;
  }

  const pviIndex = profileLowerBound(points, curve.station);
  if (pviIndex <= 0 || pviIndex >= points.length - 1) return null;
  const pvi = points[pviIndex];
  const before = points[pviIndex - 1];
  const after = points[pviIndex + 1];
  const beforeElevation = profilePointElevation(before);
  const afterElevation = profilePointElevation(after);
  const incomingSpan = curve.station - before.station;
  const outgoingSpan = after.station - curve.station;
  const pcvStation = curve.station - length / 2;
  const ptvStation = curve.station + length / 2;
  if (Math.abs(pvi.station - curve.station) > 1e-6 ||
    Math.abs(profilePointElevation(pvi) - elevation) > 1e-6 ||
    incomingSpan <= 0 || outgoingSpan <= 0 ||
    pcvStation < before.station || ptvStation > after.station ||
    !Number.isFinite(beforeElevation) || !Number.isFinite(afterElevation)) {
    return null;
  }

  const incomingGrade = (elevation - beforeElevation) / incomingSpan;
  const outgoingGrade = (afterElevation - elevation) / outgoingSpan;
  if (!Number.isFinite(incomingGrade) || !Number.isFinite(outgoingGrade)) return null;
  const gradeDifference = Math.abs((outgoingGrade - incomingGrade) * 100);
  return {
    station: curve.station,
    elevation,
    length,
    pcvStation,
    pcvElevation: elevation - incomingGrade * length / 2,
    ptvStation,
    ptvElevation: elevation + outgoingGrade * length / 2,
    incomingGrade,
    outgoingGrade,
    gradeDifference,
    k: gradeDifference > 0 ? length / gradeDifference : null,
    concave: outgoingGrade > incomingGrade
  };
}

export function sampleProfileAtStation(profile, station) {
  const points = profile?.points || [];
  if (!points.length || !Number.isFinite(station)) return null;
  const linearElevationAt = target => {
    const upperIndex = profileLowerBound(points, target);
    if (upperIndex <= 0) return profilePointElevation(points[0]);
    if (upperIndex >= points.length) return profilePointElevation(points[points.length - 1]);
    const before = points[upperIndex - 1];
    const after = points[upperIndex];
    const span = after.station - before.station;
    const beforeElevation = profilePointElevation(before);
    const afterElevation = profilePointElevation(after);
    if (![beforeElevation, afterElevation].every(Number.isFinite)) return null;
    if (span <= 0) return beforeElevation;
    return beforeElevation +
      (afterElevation - beforeElevation) * (target - before.station) / span;
  };

  for (const curve of profile.curves || []) {
    const geometry = profileVerticalCurveGeometry(profile, curve);
    if (!geometry || station < geometry.pcvStation || station > geometry.ptvStation) continue;
    const distance = station - geometry.pcvStation;
    return geometry.pcvElevation + geometry.incomingGrade * distance +
      (geometry.outgoingGrade - geometry.incomingGrade) * distance ** 2 / (2 * geometry.length);
  }

  return linearElevationAt(station);
}

export function resampleCrossSectionsAtInterval(
  crossSections,
  interval,
  maxSections = 10000,
  options = {}
) {
  const sections = (crossSections || [])
    .filter(section => Number.isFinite(section.station))
    .slice()
    .sort((a, b) => a.station - b.station);
  if (sections.length < 2 || !Number.isFinite(interval) || interval <= 0) return sections;

  const start = sections[0].station;
  const end = sections[sections.length - 1].station;
  if (!(end > start)) return sections;

  const sameSectionSignature = (left, right) => {
    const leftSurfaces = left.surfaces || [];
    const rightSurfaces = right.surfaces || [];
    if (leftSurfaces.length !== rightSurfaces.length) return false;
    for (let surfaceIndex = 0; surfaceIndex < leftSurfaces.length; surfaceIndex++) {
      const leftSurface = leftSurfaces[surfaceIndex];
      const rightSurface = rightSurfaces[surfaceIndex];
      if ((leftSurface.name || '') !== (rightSurface.name || '') ||
        (leftSurface.trackName || '') !== (rightSurface.trackName || '') ||
        Boolean(leftSurface.relative) !== Boolean(rightSurface.relative) ||
        Boolean(leftSurface.closedArea) !== Boolean(rightSurface.closedArea)) return false;
    }
    return true;
  };
  const stations = new Set([start, end]);
  const regularSteps = Math.floor((end - start) / interval);
  if (regularSteps + 1 > maxSections) {
    const minimumInterval = (end - start) / (maxSections - 1);
    throw new RangeError(
      `Esta frecuencia generaría más de ${maxSections} secciones. ` +
      `Usa ${minimumInterval.toFixed(2)} m o más para este baseline.`
    );
  }
  for (let step = 1; step <= regularSteps; step++) {
    const station = start + step * interval;
    if (station < end - 1e-6) stations.add(station);
  }
  for (let index = 1; index < sections.length; index++) {
    if (!sameSectionSignature(sections[index - 1], sections[index])) {
      stations.add(sections[index - 1].station);
      stations.add(sections[index].station);
    }
  }
  if (stations.size > maxSections) {
    throw new RangeError(
      `Los cambios de componentes requieren más de ${maxSections} secciones para este baseline.`
    );
  }

  const pointCodes = point => point.codes || (point.code ? [point.code] : []);
  const compatibleSurfaceKey = surface => JSON.stringify([
    surface.name || '',
    surface.trackName || '',
    Boolean(surface.relative),
    Boolean(surface.closedArea)
  ]);
  const samePoint = (a, b) =>
    Math.hypot(a.offset - b.offset, a.elevation - b.elevation) <= 1e-5;
  const alignClosedPoints = (before, after) => {
    const beforeClosed = before.length > 2 && samePoint(before[0], before[before.length - 1]);
    const afterClosed = after.length > 2 && samePoint(after[0], after[after.length - 1]);
    const ringA = beforeClosed ? before.slice(0, -1) : before;
    const ringB = afterClosed ? after.slice(0, -1) : after;
    if (ringA.length !== ringB.length) return null;
    const center = ring => ring.reduce((result, point) => ({
      offset: result.offset + point.offset / ring.length,
      elevation: result.elevation + point.elevation / ring.length
    }), { offset: 0, elevation: 0 });
    const centerA = center(ringA);
    const centerB = center(ringB);
    const codesMatch = (a, b) =>
      JSON.stringify(pointCodes(a).slice().sort()) ===
      JSON.stringify(pointCodes(b).slice().sort());
    let bestIndices = null;
    let bestCost = Infinity;
    for (const reverse of [false, true]) {
      for (let shift = 0; shift < ringA.length; shift++) {
        const indices = [];
        let cost = 0;
        for (let index = 0; index < ringA.length; index++) {
          const nextIndex = reverse
            ? (shift - index + ringA.length) % ringA.length
            : (index + shift) % ringA.length;
          const a = ringA[index];
          const b = ringB[nextIndex];
          if (!codesMatch(a, b)) {
            cost = Infinity;
            break;
          }
          const offset = (a.offset - centerA.offset) - (b.offset - centerB.offset);
          const elevation = (a.elevation - centerA.elevation) - (b.elevation - centerB.elevation);
          cost += offset * offset + elevation * elevation;
          indices.push(nextIndex);
        }
        if (cost < bestCost) {
          bestCost = cost;
          bestIndices = indices;
        }
      }
    }
    return bestIndices
      ? { before: ringA, after: bestIndices.map(index => ringB[index]), close: beforeClosed }
      : null;
  };
  const interpolateSurface = (before, after, fraction) => {
    let beforePoints = before.points || [];
    let afterPoints = after.points || [];
    const isClosed = before.closedArea || after.closedArea ||
      (beforePoints.length > 2 && samePoint(beforePoints[0], beforePoints[beforePoints.length - 1])) ||
      (afterPoints.length > 2 && samePoint(afterPoints[0], afterPoints[afterPoints.length - 1]));
    let closeOutput = false;
    if (isClosed) {
      const aligned = alignClosedPoints(beforePoints, afterPoints);
      if (!aligned) return null;
      beforePoints = aligned.before;
      afterPoints = aligned.after;
      closeOutput = aligned.close;
    } else if (beforePoints.length !== afterPoints.length) {
      return null;
    }
    const points = [];
    for (let index = 0; index < beforePoints.length; index++) {
      const a = beforePoints[index];
      const b = afterPoints[index];
      if (!Number.isFinite(a.offset) || !Number.isFinite(a.elevation) ||
        !Number.isFinite(b.offset) || !Number.isFinite(b.elevation)) return null;
      points.push({
        ...a,
        offset: a.offset + (b.offset - a.offset) * fraction,
        elevation: a.elevation + (b.elevation - a.elevation) * fraction
      });
    }
    if (closeOutput && points.length) points.push({ ...points[0] });
    return { ...before, closedArea: isClosed, points };
  };
  const interpolateSection = (before, after, station) => {
    const span = after.station - before.station;
    if (span <= 0) return { station, surfaces: [] };
    const fraction = (station - before.station) / span;
    const afterByKey = new Map();
    (after.surfaces || []).forEach(surface => {
      const key = compatibleSurfaceKey(surface);
      const matches = afterByKey.get(key) || [];
      matches.push(surface);
      afterByKey.set(key, matches);
    });
    const used = new Map();
    const surfaces = (before.surfaces || []).flatMap(surface => {
      const key = compatibleSurfaceKey(surface);
      const matches = afterByKey.get(key) || [];
      const matchIndex = used.get(key) || 0;
      const next = matches[matchIndex];
      used.set(key, matchIndex + 1);
      if (!next) return [];
      const interpolated = interpolateSurface(surface, next, fraction);
      return interpolated ? [interpolated] : [];
    });
    return { station, surfaces };
  };

  const sampled = [];
  const selectedSections = new Set();
  let rightIndex = 0;
  Array.from(stations).sort((a, b) => a - b).forEach(station => {
    while (rightIndex < sections.length && sections[rightIndex].station < station - 1e-6) {
      rightIndex++;
    }
    const exact = sections[rightIndex];
    if (exact && Math.abs(exact.station - station) <= 1e-6) {
      if (!selectedSections.has(rightIndex)) {
        sampled.push(exact);
        selectedSections.add(rightIndex);
      }
      return;
    }
    const before = sections[rightIndex - 1];
    const after = sections[rightIndex];
    if (options.interpolate === false && before && after) {
      const selectedIndex = station - before.station < after.station - station
        ? rightIndex - 1
        : rightIndex;
      if (!selectedSections.has(selectedIndex)) {
        sampled.push(sections[selectedIndex]);
        selectedSections.add(selectedIndex);
      }
      return;
    }
    sampled.push(before && after
      ? interpolateSection(before, after, station)
      : { station, surfaces: [] });
  });
  return sampled;
}

function deriveWallSurface(surfaces) {
  const fill = surfaces.find(surface => /relleno[\s_-]*muro/i.test(surface.name));
  const crown = surfaces.find(surface => /^corona$/i.test(surface.name));
  const hasExplicitWall = surfaces.some(surface =>
    /(?:^|[\s_-])(?:muro|wall)(?:$|[\s_-])/i.test(surface.name) &&
    !/relleno[\s_-]*muro/i.test(surface.name)
  );
  if (!fill || !crown || hasExplicitWall || fill.points.length < 4 || crown.points.length < 2) return null;

  const ring = fill.points.slice();
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (Math.hypot(first.offset - last.offset, first.elevation - last.elevation) < 0.01) ring.pop();

  const top = crown.points.slice().sort((a, b) => a.offset - b.offset);
  const leftTop = top[0];
  const rightTop = top[top.length - 1];
  const nearestIndex = point => ring.reduce((best, candidate, index) => {
    const distance = Math.hypot(candidate.offset - point.offset, candidate.elevation - point.elevation);
    return distance < best.distance ? { index, distance } : best;
  }, { index: -1, distance: Infinity });
  const leftMatch = nearestIndex(leftTop);
  const rightMatch = nearestIndex(rightTop);
  if (leftMatch.distance > 0.01 || rightMatch.distance > 0.01) return null;

  const count = ring.length;
  const forwardDistance = (rightMatch.index - leftMatch.index + count) % count;
  const backwardDistance = (leftMatch.index - rightMatch.index + count) % count;
  const direction = forwardDistance > 1 && backwardDistance === 1
    ? 1
    : backwardDistance > 1 && forwardDistance === 1
      ? -1
      : 0;
  if (!direction) return null;

  const findBottom = (startIndex, step, stopIndex, topElevation) => {
    let index = startIndex;
    let previousElevation = topElevation;
    for (let distance = 1; distance < count; distance++) {
      index = (index + step + count) % count;
      if (index === stopIndex) return -1;
      const point = ring[index];
      const next = ring[(index + step + count) % count];
      if (
        point.elevation < previousElevation - 0.01 &&
        point.elevation < topElevation - 0.01 &&
        point.elevation <= next.elevation + 0.025
      ) return index;
      previousElevation = point.elevation;
    }
    return -1;
  };

  const leftBottomIndex = findBottom(leftMatch.index, direction, rightMatch.index, leftTop.elevation);
  const rightBottomIndex = findBottom(rightMatch.index, -direction, leftMatch.index, rightTop.elevation);
  if (leftBottomIndex < 0 || rightBottomIndex < 0) return null;
  const leftBottom = ring[leftBottomIndex];
  const rightBottom = ring[rightBottomIndex];
  if (
    Math.abs(leftBottom.elevation - rightBottom.elevation) > 0.1 ||
    Math.abs(leftBottom.offset - rightBottom.offset) < 0.05 ||
    Math.min(leftTop.elevation, rightTop.elevation) - Math.max(leftBottom.elevation, rightBottom.elevation) < 0.1
  ) return null;

  const points = [leftTop];
  let index = leftMatch.index;
  while (index !== leftBottomIndex) {
    index = (index + direction + count) % count;
    points.push(ring[index]);
  }
  points.push(rightBottom);
  index = rightBottomIndex;
  while (index !== rightMatch.index) {
    index = (index + direction + count) % count;
    points.push(ring[index]);
  }
  points.push(leftTop);
  return { name: 'Muro (inferido)', points, relative: true, closedArea: true };
}

function deriveBenchSlopeSurfaces(surfaces) {
  const benches = surfaces.filter(surface => /banqueta|berm/i.test(surface.name));
  const explicitSlopes = surfaces.filter(surface =>
    /talud[\s_-]*(?:corte|relleno)|^t[\s_-]*(?:corte|relleno)$/i.test(surface.name)
  );
  const topLines = surfaces.filter(surface =>
    /^top$/i.test(surface.name) && surface.points.length === 2
  );

  return topLines.flatMap(top => {
    const pointCodes = point => (point.codes || []).map(code => code.toLowerCase());
    const hinge = top.points.find(point => pointCodes(point).includes('hinge'));
    const daylight = top.points.find(point => pointCodes(point).includes('daylight'));
    const linksDaylight = Boolean(hinge && daylight);
    const touchesBench = top.points.some(point => benches.some(bench =>
      bench.points.some(benchPoint =>
        Math.hypot(point.offset - benchPoint.offset, point.elevation - benchPoint.elevation) <= 0.02
      )
    ));
    if (!touchesBench && !linksDaylight) return [];

    const [a, b] = top.points;
    const inner = hinge || (Math.abs(a.offset) <= Math.abs(b.offset) ? a : b);
    const outer = inner === a ? b : a;
    if (Math.abs(outer.offset) - Math.abs(inner.offset) < 0.25) return [];

    const elevationChange = outer.elevation - inner.elevation;
    if (Math.abs(elevationChange) < 0.05) return [];
    const name = elevationChange > 0
      ? 'Talud-Corte Banqueta'
      : 'Talud-Relleno Banqueta';
    const duplicatesSlope = explicitSlopes.some(slope => slope.points.length === 2 &&
      ((Math.hypot(slope.points[0].offset - a.offset, slope.points[0].elevation - a.elevation) <= 0.02 &&
        Math.hypot(slope.points[1].offset - b.offset, slope.points[1].elevation - b.elevation) <= 0.02) ||
       (Math.hypot(slope.points[0].offset - b.offset, slope.points[0].elevation - b.elevation) <= 0.02 &&
        Math.hypot(slope.points[1].offset - a.offset, slope.points[1].elevation - a.elevation) <= 0.02))
    );
    if (duplicatesSlope) return [];

    return [{ name, points: [a, b], relative: top.relative }];
  });
}

export function parseLandXML(sourceText) {
  const needsMarkupNormalization = /<\/?[\w.-]+:|\s[\w.-]+\s*=\s*'/.test(sourceText);
  const text = needsMarkupNormalization
    ? sourceText.replace(/<[^>]*>/g, tag => {
      if (tag.startsWith('<?') || tag.startsWith('<!')) return tag;
      return tag
        .replace(/(^<\/?)[\w.-]+:/, '$1')
        .replace(/(\s[\w.-]+\s*=\s*)'([^']*)'/g, '$1"$2"');
    })
    : sourceText;
  const result = {
    surfaces: [],
    alignments: [],
    profiles: [],
    roadways: [],
    featureLines: [],
    solids: [],
    pipeNetworks: []
  };
  const sectionNameCache = new Map();
  const trackNameCache = new Map();
  const pointCodeCache = new Map();

  const roadwayRegex = /<Roadway\b([^>]*)\/?>/gi;
  let roadwayMatch;
  while ((roadwayMatch = roadwayRegex.exec(text)) !== null) {
    const name = (roadwayMatch[1].match(/\bname="([^"]*)"/i) || [])[1];
    if (name) result.roadways.push({ name });
  }

  // --- Superficies ---
  const surfRegex = /<Surface\b([^>]*)>([\s\S]*?)<\/Surface>/gi;
  let sm;
  while ((sm = surfRegex.exec(text)) !== null) {
    const attrs = sm[1];
    const name = (attrs.match(/\bname="([^"]*)"/i) || [])[1] || 'Surface';
    const body = sm[2];
    const metadata = {
      description: (attrs.match(/\b(?:desc|description)="([^"]*)"/i) || [])[1] || '',
      type: (attrs.match(/\b(?:type|surfType)="([^"]*)"/i) || [])[1] || '',
      layer: (attrs.match(/\blayer="([^"]*)"/i) || [])[1] || '',
      state: (attrs.match(/\bstate="([^"]*)"/i) || [])[1] || ''
    };
    const points = [];
    const idMap = {};
    const pntsMatch = body.match(/<Pnts\b[^>]*>([\s\S]*?)<\/Pnts>/i);
    if (pntsMatch) {
      const pRegex = /<P\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/P>/gi;
      let pm;
      while ((pm = pRegex.exec(pntsMatch[1])) !== null) {
        const id = pm[1];
        const coords = pm[2].trim().split(/\s+/).map(Number);
        if (coords.length >= 3) {
          points.push({ id, x: coords[0], y: coords[1], z: coords[2] });
          idMap[id] = points.length - 1;
        }
      }
    }
    if (!points.length) {
      const pntListMatch = body.match(/<PntList3D\b[^>]*>([\s\S]*?)<\/PntList3D>/i);
      if (pntListMatch) {
        const values = pntListMatch[1].trim().split(/\s+/).map(Number);
        for (let index = 0; index + 2 < values.length; index += 3) {
          if (![values[index], values[index + 1], values[index + 2]].every(Number.isFinite)) continue;
          const id = String(points.length + 1);
          points.push({
            id,
            x: values[index],
            y: values[index + 1],
            z: values[index + 2]
          });
          idMap[id] = points.length - 1;
        }
      }
      if (!points.length) {
        const pointRegex = /<(?:Pnt|Point)\b([^>]*)>([\s\S]*?)<\/(?:Pnt|Point)>/gi;
        let pointMatch;
        while ((pointMatch = pointRegex.exec(body)) !== null) {
          const pointAttrs = pointMatch[1];
          const pointBody = pointMatch[2];
          const attrValue = name => (pointAttrs.match(new RegExp(`\\b${name}="([^"]*)"`, 'i')) || [])[1];
          const attrCoordinate = name => Number(attrValue(name));
          let x = attrCoordinate('x');
          let y = attrCoordinate('y');
          let z = attrCoordinate('z');
          if (![x, y, z].every(Number.isFinite)) {
            const coordinateMatch = pointBody.match(/<Coord\b[^>]*>([\s\S]*?)<\/Coord>/i);
            const values = (coordinateMatch?.[1] || pointBody)
              .trim().split(/\s+/).map(Number);
            [x, y, z] = values;
          }
          if (![x, y, z].every(Number.isFinite)) continue;
          const id = attrValue('id') || String(points.length + 1);
          points.push({ id, x, y, z });
          idMap[id] = points.length - 1;
        }
      }
    }
    const faces = [];
    let hasHiddenFaces = false;
    const facesMatch = body.match(/<Faces\b[^>]*>([\s\S]*?)<\/Faces>/i);
    if (facesMatch) {
      const fRegex = /<F([^>]*)>([\s\S]*?)<\/F>/gi;
      let fm;
      while ((fm = fRegex.exec(facesMatch[1])) !== null) {
        if (/\bi\s*=\s*["']1["']/i.test(fm[1])) {
          hasHiddenFaces = true;
          continue;
        }
        const ids = fm[2].trim().split(/\s+/);
        if (ids.length >= 3) {
          const i0 = idMap[ids[0]], i1 = idMap[ids[1]], i2 = idMap[ids[2]];
          if (i0 !== undefined && i1 !== undefined && i2 !== undefined) {
            faces.push([i0, i1, i2]);
          }
        }
      }
    }
    if (!faces.length) {
      const triangleRegex = /<(?:F|Face|Triangle)\b([^>]*)>([\s\S]*?)<\/(?:F|Face|Triangle)>/gi;
      let triangleMatch;
      while ((triangleMatch = triangleRegex.exec(body)) !== null) {
        const ids = triangleMatch[2].trim().split(/\s+/);
        if (ids.length < 3) continue;
        const indices = ids.slice(0, 3).map(id => idMap[id]);
        if (indices.every(index => Number.isInteger(index))) faces.push(indices);
      }
    }
    if (points.length > 0) {
      const searchableMetadata = [
        name,
        metadata.description,
        metadata.type,
        metadata.layer,
        metadata.state
      ].join(' ');
      const isGradingSurface = /(?:explanaci[oó]n|plataforma|grading|grade|terrapl[eé]n|subrasante|relleno|desmonte|finished\s*ground|existing\s*ground)/i
        .test(searchableMetadata);
      result.surfaces.push({
        name,
        points,
        faces,
        hasHiddenFaces,
        ...metadata,
        isGradingSurface
      });
    }
  }

  const attributeValue = (attrs, name) =>
    (attrs.match(new RegExp(`\\b${name}="([^"]*)"`, 'i')) || [])[1] || '';

  const parsePointList = body => {
    const list = body.match(/<PntList3D\b[^>]*>([\s\S]*?)<\/PntList3D>/i);
    if (!list) return [];
    const values = list[1].trim().split(/\s+/).map(Number);
    const points = [];
    for (let index = 0; index + 2 < values.length; index += 3) {
      if (![values[index], values[index + 1], values[index + 2]].every(Number.isFinite)) continue;
      points.push({ x: values[index], y: values[index + 1], z: values[index + 2] });
    }
    return points;
  };

  const featureRegex = /<FeatureLine\b([^>]*)>([\s\S]*?)<\/FeatureLine>/gi;
  let featureMatch;
  while ((featureMatch = featureRegex.exec(text)) !== null) {
    const attrs = featureMatch[1];
    const points = parsePointList(featureMatch[2]);
    if (points.length < 2) continue;
    result.featureLines.push({
      name: attributeValue(attrs, 'name') || 'Feature Line',
      description: attributeValue(attrs, 'desc') || attributeValue(attrs, 'description'),
      type: attributeValue(attrs, 'type') || attributeValue(attrs, 'featureType'),
      layer: attributeValue(attrs, 'layer'),
      points
    });
  }

  const solidRegex = /<Solid\b([^>]*)>([\s\S]*?)<\/Solid>/gi;
  let solidMatch;
  while ((solidMatch = solidRegex.exec(text)) !== null) {
    const attrs = solidMatch[1];
    const body = solidMatch[2];
    const points = parsePointList(body);
    const faces = [];
    const faceRegex = /<(?:F|Face|Triangle)\b[^>]*>([\s\S]*?)<\/(?:F|Face|Triangle)>/gi;
    let faceMatch;
    while ((faceMatch = faceRegex.exec(body)) !== null) {
      const ids = faceMatch[1].trim().split(/\s+/).map(Number);
      if (ids.length >= 3 && ids.slice(0, 3).every(Number.isInteger)) {
        faces.push(ids.slice(0, 3).map(index => index - 1));
      }
    }
    if (points.length < 3) continue;
    result.solids.push({
      name: attributeValue(attrs, 'name') || 'Solid',
      description: attributeValue(attrs, 'desc') || attributeValue(attrs, 'description'),
      type: attributeValue(attrs, 'type') || attributeValue(attrs, 'solidType'),
      layer: attributeValue(attrs, 'layer'),
      points,
      faces
    });
  }

  const pipeNetworkRegex = /<PipeNetwork\b([^>]*)>([\s\S]*?)<\/PipeNetwork>/gi;
  let networkMatch;
  while ((networkMatch = pipeNetworkRegex.exec(text)) !== null) {
    const networkAttrs = networkMatch[1];
    const body = networkMatch[2];
    const pipes = [];
    const pipeRegex = /<Pipe\b([^>]*)>([\s\S]*?)<\/Pipe>/gi;
    let pipeMatch;
    while ((pipeMatch = pipeRegex.exec(body)) !== null) {
      const attrs = pipeMatch[1];
      const pipeBody = pipeMatch[2];
      const points = parsePointList(pipeBody);
      if (!points.length) {
        const parseChildPoint = tag => {
          const match = pipeBody.match(
            new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i')
          );
          if (!match) return null;
          const text = match[1];
          const coordinate = text.match(/<Coord\b[^>]*>([\s\S]*?)<\/Coord>/i);
          const point = text.match(/<(?:Pnt|Point)\b[^>]*>([\s\S]*?)<\/(?:Pnt|Point)>/i);
          const values = (coordinate?.[1] || point?.[1] || text)
            .trim().split(/\s+/).map(Number);
          if (values.length < 2 || !values.slice(0, 2).every(Number.isFinite)) return null;
          return { x: values[0], y: values[1], z: Number.isFinite(values[2]) ? values[2] : 0 };
        };
        const startPoint = parseChildPoint('Start');
        const endPoint = parseChildPoint('End');
        if (startPoint) points.push(startPoint);
        if (endPoint) points.push(endPoint);
      }
      const start = points[0] || null;
      const end = points[points.length - 1] || null;
      if (!start || !end) continue;
      pipes.push({
        name: attributeValue(attrs, 'name') || `Pipe ${pipes.length + 1}`,
        type: attributeValue(attrs, 'type') || attributeValue(attrs, 'pipeType'),
        size: attributeValue(attrs, 'size') || attributeValue(attrs, 'diameter'),
        material: attributeValue(attrs, 'material'),
        slope: attributeValue(attrs, 'slope'),
        length: attributeValue(attrs, 'length'),
        upstreamInvert: attributeValue(attrs, 'upstreamInvert') ||
          attributeValue(attrs, 'invertStart'),
        downstreamInvert: attributeValue(attrs, 'downstreamInvert') ||
          attributeValue(attrs, 'invertEnd'),
        start,
        end
      });
    }
    const structures = [];
    const structureRegex = /<(?:Structure|Struct)\b([^>]*)>([\s\S]*?)<\/(?:Structure|Struct)>/gi;
    let structureMatch;
    while ((structureMatch = structureRegex.exec(body)) !== null) {
      const attrs = structureMatch[1];
      const structureBody = structureMatch[2];
      const center = structureBody.match(/<Center\b[^>]*>([\s\S]*?)<\/Center>/i);
      const values = (center?.[1] || '').trim().split(/\s+/).map(Number);
      if (values.length < 2 || !values.slice(0, 2).every(Number.isFinite)) continue;
      structures.push({
        name: attributeValue(attrs, 'name') || `Structure ${structures.length + 1}`,
        type: attributeValue(attrs, 'type') || attributeValue(attrs, 'structureType'),
        rimElevation: attributeValue(attrs, 'rimElevation') ||
          attributeValue(attrs, 'rim'),
        sumpElevation: attributeValue(attrs, 'sumpElevation') ||
          attributeValue(attrs, 'sump'),
        invertElevation: attributeValue(attrs, 'invertElevation') ||
          attributeValue(attrs, 'invert'),
        x: values[0],
        y: values[1],
        z: Number.isFinite(values[2]) ? values[2] : 0
      });
    }
    if (pipes.length || structures.length) {
      result.pipeNetworks.push({
        name: attributeValue(networkAttrs, 'name') || 'Pipe Network',
        description: attributeValue(networkAttrs, 'desc') ||
          attributeValue(networkAttrs, 'description'),
        type: attributeValue(networkAttrs, 'type'),
        pipes,
        structures
      });
    }
  }

  // --- Alineamientos ---
  const alignRegex = /<Alignment\b[^>]*name="([^"]*)"[^>]*>([\s\S]*?)<\/Alignment>/gi;
  let am;
  while ((am = alignRegex.exec(text)) !== null) {
    const name = am[1] || 'Alignment';
    const body = am[2];
    const pts = [];
    const horizontalGeometry = [];
    const cgMatch = body.match(/<CoordGeom>([\s\S]*?)<\/CoordGeom>/i);
    if (cgMatch) {
      const cg = cgMatch[1];
        const segmentRegex = /<(Line|Curve|Spiral)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
        let segment;
        let distance = 0;
        const stationStart = parseFloat((am[0].match(/\bstaStart="([^"]+)"/i) || [])[1]) || 0;
        const addPoint = (x, y, z, station) => {
          const previous = pts[pts.length - 1];
          if (previous && Math.hypot(x - previous.x, y - previous.y) < 1e-6) {
            previous.station = station;
            return;
          }
          pts.push({ x, y, z, station });
        };
        while ((segment = segmentRegex.exec(cg)) !== null) {
          const type = segment[1].toLowerCase();
          const attrs = segment[2];
          const body = segment[3];
          const startMatch = body.match(/<Start\b[^>]*>([\s\S]*?)<\/Start>/i);
          const endMatch = body.match(/<End\b[^>]*>([\s\S]*?)<\/End>/i);
          if (!startMatch || !endMatch) continue;
          const start = startMatch[1].trim().split(/\s+/).map(Number);
          const end = endMatch[1].trim().split(/\s+/).map(Number);
          if (start.length < 2 || end.length < 2) continue;

          const segmentLength = parseFloat((attrs.match(/\blength="([^"]+)"/i) || [])[1]);
          const chordLength = Math.hypot(end[0] - start[0], end[1] - start[1]);
          const length = Number.isFinite(segmentLength) && segmentLength > 0 ? segmentLength : chordLength;
          const centerMatch = body.match(/<Center\b[^>]*>([\s\S]*?)<\/Center>/i);
          const center = centerMatch ? centerMatch[1].trim().split(/\s+/).map(Number) : null;
          let samples = Math.max(1, Math.ceil(length / 5));
          let startAngle = 0;
          let angleDelta = 0;
          let radius = 0;
          let clockwise = null;
          if (type === 'curve' && center && center.length >= 2) {
            radius = Math.hypot(start[0] - center[0], start[1] - center[1]);
            startAngle = Math.atan2(start[1] - center[1], start[0] - center[0]);
            const endAngle = Math.atan2(end[1] - center[1], end[0] - center[0]);
            angleDelta = endAngle - startAngle;
            const rotation = (attrs.match(/\brot="([^"]+)"/i) || [])[1] || 'cw';
            const northingFirst = Math.abs(start[0]) > 1e6 && Math.abs(start[1]) < 1e6;
            clockwise = (rotation.toLowerCase() === 'cw') !== northingFirst;
            const deltaDegrees = parseFloat((attrs.match(/\bdelta="([^"]+)"/i) || [])[1]);
            if (Number.isFinite(deltaDegrees)) {
              angleDelta = (clockwise ? -1 : 1) * Math.abs(deltaDegrees) * Math.PI / 180;
            } else if (clockwise && angleDelta > 0) {
              angleDelta -= 2 * Math.PI;
            } else if (!clockwise && angleDelta < 0) {
              angleDelta += 2 * Math.PI;
            }
            samples = Math.max(samples, Math.ceil(Math.abs(angleDelta) / (Math.PI / 60)));
          }
          horizontalGeometry.push({
            type,
            startStation: stationStart + distance,
            endStation: stationStart + distance + length,
            length,
            radius: radius > 0 ? radius : null,
            clockwise
          });
          samples = Math.max(1, Math.min(2000, samples));

          for (let i = 0; i <= samples; i++) {
            const t = i / samples;
            let x, y;
            if (type === 'curve' && radius > 0) {
              const angle = startAngle + angleDelta * t;
              x = center[0] + radius * Math.cos(angle);
              y = center[1] + radius * Math.sin(angle);
            } else {
              x = start[0] + (end[0] - start[0]) * t;
              y = start[1] + (end[1] - start[1]) * t;
            }
            addPoint(x, y, (start[2] || 0) + ((end[2] || 0) - (start[2] || 0)) * t, stationStart + distance + length * t);
          }
          distance += length;
        }
    }
    const clean = [];
    pts.forEach(p => {
      if (clean.length === 0 || Math.hypot(p.x-clean[clean.length-1].x, p.y-clean[clean.length-1].y) > 1e-6) clean.push(p);
    });
    const stationStart = parseFloat((am[0].match(/\bstaStart="([^"]+)"/i) || [])[1]) || 0;
    const length = parseFloat((am[0].match(/\blength="([^"]+)"/i) || [])[1]) || 0;
    const crossSections = [];
    let sourceCrossSectionCount = 0;
    const crossSectRegex = /<CrossSect\b([^>]*)>([\s\S]*?)<\/CrossSect>/gi;
    let csm;
    while ((csm = crossSectRegex.exec(body)) !== null) {
      sourceCrossSectionCount++;
      const station = parseFloat((csm[1].match(/\bsta="([^"]+)"/i) || [])[1]);
      if (!Number.isFinite(station)) continue;
      const surfaces = [];
      const sectionSurfaceRegex = /<(CrossSectSurf|DesignCrossSectSurf)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
      let ssm;
      while ((ssm = sectionSurfaceRegex.exec(csm[2])) !== null) {
        const type = ssm[1];
        const attrs = ssm[2];
        const sectionBody = ssm[3];
        const nameMatch = attrs.match(/\bname="([^"]*)"/i);
        const rawSectionName = nameMatch ? nameMatch[1] : '';
        let sectionName = sectionNameCache.get(rawSectionName);
        if (sectionName === undefined) {
          sectionName = rawSectionName;
          sectionNameCache.set(rawSectionName, sectionName);
        }
        const isGutterOrWater = /cuneta|gutter|ditch|agua|water|flow|flujo|r[ií]o|river|arroyo|quebrada|stream/i.test(sectionName);
        const isKnownSection = /terreno natural|natural ground|existing ground|corredor general|^top$|^datum$|material list|asfalto|base|subbase|subrasante|subgrade|material[_\s-]*propio|material(?:[_\s-]*de)?[_\s-]*pr[eé]stamo|borrow|cuneta|banqueta|berm|hombro|shoulder|muro|wall|relleno|ground fill|fill|desbroce|clearing|corte|excavaci[oó]n|ground removed|cut|solado|concreto|concrete|corona|tal[oó]n|agua|aguas|water|flow|flujo|r[ií]o|river|arroyo|quebrada|stream/i.test(sectionName);
        const hasCodedPoints = /<CrossSectPnt\b[^>]*\bcode\s*=/i.test(sectionBody);
        const hasClosedArea = /\bclosedArea\s*=\s*["']true["']/i.test(attrs);
        const hasPointList = /<PntList2D\b[^>]*>/i.test(sectionBody);
        if (type !== 'DesignCrossSectSurf' && !isGutterOrWater &&
          !isKnownSection && !hasCodedPoints && !hasClosedArea && !hasPointList) continue;
        const pntMatch = sectionBody.match(/<PntList2D\b[^>]*>([\s\S]*?)<\/PntList2D>/i);
        const codedPointMatches = [...sectionBody.matchAll(/<CrossSectPnt\b([^>]*)>([\s\S]*?)<\/CrossSectPnt>/gi)];
        const points = [];
        if (codedPointMatches.length) {
          codedPointMatches.forEach(pointMatch => {
            const values = pointMatch[2].trim().split(/\s+/).map(Number);
            if (values.length < 2 || !Number.isFinite(values[0]) || !Number.isFinite(values[1])) return;
            const codeMatch = pointMatch[1].match(/\bcode\s*=\s*["']([^"']*)["']/i);
            const codeText = codeMatch?.[1] || '';
            let codes = pointCodeCache.get(codeText);
            if (codes === undefined) {
              codes = codeText
                ? codeText.split(/[;,|]/).map(code => code.trim()).filter(Boolean)
                : [];
              pointCodeCache.set(codeText, codes);
            }
            points.push(codes.length
              ? { offset: values[0], elevation: values[1], codes }
              : { offset: values[0], elevation: values[1] });
          });
        } else if (pntMatch) {
          const values = pntMatch[1].trim().split(/\s+/).map(Number).filter(Number.isFinite);
          for (let i = 0; i + 1 < values.length; i += 2) {
            points.push({ offset: values[i], elevation: values[i + 1] });
          }
        }
        if (points.length >= 2 && (
          sectionName.trim() ||
          points.some(point => point.codes?.length)
        )) {
          let trackName = trackNameCache.get(sectionName);
          if (trackName === undefined) {
            trackName = sectionName
              .replace(/^.*?\s+-\s+[^-]+\s+-\s+material list\s+-\s+\(\d+\)\s+-\s*/i, '')
              .replace(/[\s_-]*\(.*?\)\s*$/i, '')
              .replace(/\s+/g, ' ')
              .trim();
            trackNameCache.set(sectionName, trackName);
          }
          surfaces.push({
            name: sectionName,
            trackName,
            points,
            relative: type === 'DesignCrossSectSurf',
            closedArea: /\bclosedArea\s*=\s*["']true["']/i.test(attrs)
          });
        }
      }
      surfaces.push(...deriveBenchSlopeSurfaces(surfaces));
      const inferredWall = deriveWallSurface(surfaces);
      if (inferredWall) surfaces.push(inferredWall);
      crossSections.push({ station, surfaces });
    }

    const alignmentProfiles = [];
    const profAlignRegex = /<ProfAlign\b([^>]*)>([\s\S]*?)<\/ProfAlign>/gi;
    let pam;
    while ((pam = profAlignRegex.exec(body)) !== null) {
      const profileName = (pam[1].match(/\bname="([^"]*)"/i) || [])[1] || 'Profile';
      const profilePoints = [];
      const profileCurves = [];
      const pviRegex = /<(PVI|ParaCurve)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
      let pvi;
      while ((pvi = pviRegex.exec(pam[2])) !== null) {
        const attrs = pvi[2];
        const station = parseFloat((attrs.match(/\b(?:station|sta)="([^"]+)"/i) || [])[1]);
        const elevation = parseFloat((attrs.match(/\b(?:elev|elevation)="([^"]+)"/i) || [])[1]);
        const pair = pvi[3].trim().split(/\s+/).map(Number);
        const sta = Number.isFinite(station) ? station : pair[0];
        const elev = Number.isFinite(elevation) ? elevation : pair[1];
        if (Number.isFinite(sta) && Number.isFinite(elev)) {
          profilePoints.push({ station: sta, elev });
          const curveLength = parseFloat((attrs.match(/\blength="([^"]+)"/i) || [])[1]);
          if (pvi[1].toLowerCase() === 'paracurve' &&
            Number.isFinite(curveLength) && curveLength > 0) {
            profileCurves.push({ station: sta, elev, length: curveLength });
          }
        }
      }
      const pviAttributeRegex = /<PVI\b([^>]*)\/?>/gi;
      while ((pvi = pviAttributeRegex.exec(pam[2])) !== null) {
        const station = parseFloat((pvi[1].match(/\b(?:station|sta)="([^"]+)"/i) || [])[1]);
        const elevation = parseFloat((pvi[1].match(/\b(?:elev|elevation)="([^"]+)"/i) || [])[1]);
        if (Number.isFinite(station) && Number.isFinite(elevation)
          && !profilePoints.some(point => Math.abs(point.station - station) < 1e-6)) {
          profilePoints.push({ station, elev: elevation });
        }
      }
      if (profilePoints.length) {
        profilePoints.sort((a, b) => a.station - b.station);
        alignmentProfiles.push({
          name: profileName,
          points: profilePoints,
          curves: profileCurves.sort((a, b) => a.station - b.station)
        });
      }
    }
      const designSpeeds = [];
      const speedFeatureRegex = /<Feature\b[^>]*name="SpeedStation"[^>]*>([\s\S]*?)<\/Feature>/gi;
      let speedFeature;
      while ((speedFeature = speedFeatureRegex.exec(body)) !== null) {
        const stationMatch = speedFeature[1].match(/<Property\b[^>]*label="station"[^>]*value="([^"]+)"/i);
        const speedMatch = speedFeature[1].match(/<Property\b[^>]*label="speed"[^>]*value="([^"]+)"/i);
        const station = Number.parseFloat(stationMatch?.[1]);
        const speed = Number.parseFloat(speedMatch?.[1]);
        if (Number.isFinite(station) && Number.isFinite(speed) && speed > 0) {
          designSpeeds.push({ station, speed });
        }
      }
      designSpeeds.sort((a, b) => a.station - b.station);
    if (clean.length >= 2) {
      result.alignments.push({
          name,
          points: clean,
          horizontalGeometry,
          stationStart,
          length,
          crossSections,
          crossSectionsSourceCount: sourceCrossSectionCount,
          profiles: alignmentProfiles,
          designSpeeds
      });
      alignmentProfiles.forEach(profile => result.profiles.push({
        name: `${name} - ${profile.name}`,
        points: profile.points,
        curves: profile.curves
      }));
    }

    // Perfiles
    const profRegex = /<Profile\b[^>]*name="([^"]*)"[^>]*>([\s\S]*?)<\/Profile>/gi;
    let pm;
    while ((pm = profRegex.exec(body)) !== null) {
      const pname = pm[1] || 'Profile';
      const pbody = pm[2];
      const pvis = [];
      const pviRegex = /<PVI\b[^>]*station="([^"]*)"[^>]*elev="([^"]*)"[^>]*\/?>/gi;
      const pviRegex2 = /<PVI\b[^>]*sta="([^"]*)"[^>]*elevation="([^"]*)"[^>]*\/?>/gi;
      let pvm;
      while ((pvm = pviRegex.exec(pbody)) !== null) pvis.push({ station: parseFloat(pvm[1]), elev: parseFloat(pvm[2]) });
      while ((pvm = pviRegex2.exec(pbody)) !== null) pvis.push({ station: parseFloat(pvm[1]), elev: parseFloat(pvm[2]) });
      const pTagRegex = /<P[^>]*>([\s\S]*?)<\/P>/gi;
      let ptm;
      while ((ptm = pTagRegex.exec(pbody)) !== null) {
        const coords = ptm[1].trim().split(/\s+/).map(Number);
        if (coords.length >= 2) pvis.push({ station: coords[0], elev: coords[1] });
      }
      if (pvis.length > 0) result.profiles.push({ name: pname, points: pvis });
    }
  }

  // Perfiles sueltos
  const profsRegex = /<Profiles>([\s\S]*?)<\/Profiles>/gi;
  let prm;
  while ((prm = profsRegex.exec(text)) !== null) {
    const profRegex = /<Profile\b[^>]*name="([^"]*)"[^>]*>([\s\S]*?)<\/Profile>/gi;
    let pm;
    while ((pm = profRegex.exec(prm[1])) !== null) {
      const pname = pm[1] || 'Profile';
      const pbody = pm[2];
      const pvis = [];
      const pviRegex = /<PVI\b[^>]*station="([^"]*)"[^>]*elev="([^"]*)"[^>]*\/?>/gi;
      const pviRegex2 = /<PVI\b[^>]*sta="([^"]*)"[^>]*elevation="([^"]*)"[^>]*\/?>/gi;
      let pvm;
      while ((pvm = pviRegex.exec(pbody)) !== null) pvis.push({ station: parseFloat(pvm[1]), elev: parseFloat(pvm[2]) });
      while ((pvm = pviRegex2.exec(pbody)) !== null) pvis.push({ station: parseFloat(pvm[1]), elev: parseFloat(pvm[2]) });
      const pTagRegex = /<P[^>]*>([\s\S]*?)<\/P>/gi;
      let ptm;
      while ((ptm = pTagRegex.exec(pbody)) !== null) {
        const coords = ptm[1].trim().split(/\s+/).map(Number);
        if (coords.length >= 2) pvis.push({ station: coords[0], elev: coords[1] });
      }
      if (pvis.length > 0) result.profiles.push({ name: pname, points: pvis });
    }
  }

  return result;
}
export function parseLandXMLBuffer(buffer) {
  return parseLandXML(decodeLandXML(buffer));
}
