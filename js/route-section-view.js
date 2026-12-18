const MATERIALS = [
  { key: 'asphalt', label: 'ASFALTO', pattern: /asfalto|asphalt/i, color: '#d9e2ec', fill: '#8797a8' },
  { key: 'base', label: 'BASE', pattern: /(?:^|[\s_-])base(?:$|[\s_-])/i, color: '#f0b64d', fill: '#c9aa62' },
  { key: 'subbase', label: 'SUBBASE', pattern: /sub[\s_-]*base/i, color: '#e6d27a', fill: '#e1c66c' },
  { key: 'gutter', label: 'CUNETA', pattern: /cuneta|gutter|ditch/i, color: '#35b8d5', fill: '#79c5dc' },
  { key: 'wall', label: 'MURO', pattern: /muro|wall/i, color: '#c1c9d2', fill: '#aeb4bb' },
  { key: 'borrow', label: 'MAT. PRESTAMO', pattern: /pr[eé]stamo|borrow/i, color: '#d59a70', fill: '#c99b73' },
  { key: 'own', label: 'MAT. PROPIO', pattern: /propio|ground\s*fill|material\s*fill/i, color: '#c0a789', fill: '#bba58e' }
];

function surfaceName(surface) {
  return `${surface.trackName || ''} ${surface.name || ''}`.trim();
}

function surfaceDescription(surface) {
  const codes = [...new Set((surface.points || []).flatMap(point => point.codes || []))].join(' ');
  return `${surfaceName(surface)} ${codes}`.trim();
}

function isNaturalGround(surface) {
  return /(?:^|[\s_-])terreno(?:\s+(?:natural|existente|actual))?(?:$|[\s_-])|superficie\s+(?:natural|existente)|natural\s+ground|existing\s+(?:ground|surface)|(?:^|[\s_-])(?:tn|eg|tg)(?:$|[\s_-])/i
    .test(surfaceDescription(surface));
}

function isSubgrade(surface) {
  return /sub[\s_-]*rasante|sub[\s_-]*grade|\bdatum\b|p_datum/i
    .test(surfaceDescription(surface));
}

function isCutSlope(surface) {
  return /talud[\s_-]*(?:de[\s_-]*)?corte|(?:^|[\s_-])t[\s_-]*corte(?:$|[\s_-])|cut[\s_-]*slope|excavation[\s_-]*slope/i
    .test(surfaceDescription(surface));
}

function isFillSlope(surface) {
  return /talud[\s_-]*(?:de[\s_-]*)?relleno|(?:^|[\s_-])t[\s_-]*relleno(?:$|[\s_-])|fill[\s_-]*slope|ground[\s_-]*fill|embankment[\s_-]*slope/i
    .test(surfaceDescription(surface));
}

function surfaceMaterial(surface) {
  const name = surfaceName(surface);
  return MATERIALS.find(material => material.pattern.test(name)) || null;
}

function polygonArea(points) {
  if (!Array.isArray(points) || points.length < 3) return 0;
  let twiceArea = 0;
  for (let index = 0; index < points.length; index++) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    if (![current.offset, current.elevation, next.offset, next.elevation].every(Number.isFinite)) continue;
    twiceArea += current.offset * next.elevation - next.offset * current.elevation;
  }
  return Math.abs(twiceArea) / 2;
}

function sectionEdgeKey(first, second, relative) {
  const key = point => `${Math.round(point.offset * 100)},${Math.round(point.elevation * 100)}`;
  return `${relative ? 'relative' : 'absolute'}:${[key(first), key(second)].sort().join('|')}`;
}

function isSegmentContainedBy(segment, container, tolerance = 0.005) {
  if (segment.relative !== container.relative || segment.length >= container.length - tolerance) {
    return false;
  }
  const dx = container.second.offset - container.first.offset;
  const dy = container.second.elevation - container.first.elevation;
  const distanceFromLine = point =>
    Math.abs(dx * (point.elevation - container.first.elevation) -
      dy * (point.offset - container.first.offset)) / container.length;
  if (
    distanceFromLine(segment.first) > tolerance ||
    distanceFromLine(segment.second) > tolerance
  ) {
    return false;
  }
  const projection = point =>
    ((point.offset - container.first.offset) * dx +
      (point.elevation - container.first.elevation) * dy) / container.length;
  const start = projection(segment.first);
  const end = projection(segment.second);
  return Math.min(start, end) >= -tolerance &&
    Math.max(start, end) <= container.length + tolerance;
}

function sectionSurfaceMap(section) {
  const counts = new Map();
  return new Map((section?.surfaces || []).map(surface => {
    const points = surface.points || [];
    const codes = [...new Set(points.flatMap(point => point.codes || []))]
      .map(code => code.toLowerCase())
      .sort()
      .join('|');
    const offsets = points.map(point => point.offset).filter(Number.isFinite);
    const middleOffset = offsets.length
      ? (Math.min(...offsets) + Math.max(...offsets)) / 2
      : 0;
    const side = middleOffset < -1e-4 ? 'left' : middleOffset > 1e-4 ? 'right' : 'center';
    const baseKey = `${(surface.trackName || surface.name || 'surface').toLowerCase()}|${codes}|${side}`;
    const occurrence = counts.get(baseKey) || 0;
    counts.set(baseKey, occurrence + 1);
    return [`${baseKey}#${occurrence}`, surface];
  }));
}

function interpolateSurfaces(before, after, fraction) {
  const beforeMap = sectionSurfaceMap(before);
  const afterMap = sectionSurfaceMap(after);
  const keys = new Set([...beforeMap.keys(), ...afterMap.keys()]);
  const surfaces = [];
  keys.forEach(key => {
    const first = beforeMap.get(key);
    const second = afterMap.get(key);
    if (!first || !second) {
      const nearest = fraction < 0.5 ? first : second;
      if (nearest) surfaces.push(nearest);
      return;
    }
    if (first.points.length !== second.points.length || first.relative !== second.relative) {
      surfaces.push(fraction < 0.5 ? first : second);
      return;
    }
    surfaces.push({
      ...first,
      points: first.points.map((point, index) => ({
        ...point,
        offset: point.offset + (second.points[index].offset - point.offset) * fraction,
        elevation: point.elevation + (second.points[index].elevation - point.elevation) * fraction
      })),
      closedArea: first.closedArea && second.closedArea
    });
  });
  return surfaces;
}

function sectionElevationAtOffset(surface, offset, profileElevation, allowNearest = true) {
  const points = surface.points || [];
  let best = null;
  let bestDistance = Infinity;
  const segmentCount = surface.closedArea ? points.length : Math.max(0, points.length - 1);
  for (let index = 0; index < segmentCount; index++) {
    const first = points[index];
    if (!Number.isFinite(first.offset) || !Number.isFinite(first.elevation)) continue;
    const firstElevation = first.elevation + (surface.relative ? profileElevation : 0);
    if (Math.abs(first.offset - offset) < 1e-6) return firstElevation;
    const second = points[index + 1] || (surface.closedArea ? points[0] : null);
    if (!Number.isFinite(second?.offset) || !Number.isFinite(second?.elevation)) continue;
    const minOffset = Math.min(first.offset, second.offset);
    const maxOffset = Math.max(first.offset, second.offset);
    if (offset >= minOffset && offset <= maxOffset && maxOffset - minOffset > 1e-6) {
      const fraction = (offset - first.offset) / (second.offset - first.offset);
      const elevation = firstElevation +
        (second.elevation - first.elevation) * fraction;
      const distance = Math.abs((first.offset + second.offset) / 2 - offset);
      if (distance < bestDistance) {
        best = elevation;
        bestDistance = distance;
      }
    }
  }
  if (best !== null) return best;
  if (!allowNearest) return null;
  const nearest = points.reduce((selected, point) =>
    Number.isFinite(point.offset) && Number.isFinite(point.elevation) &&
      (!selected || Math.abs(point.offset - offset) < Math.abs(selected.offset - offset))
      ? point
      : selected,
  null);
  return nearest
    ? nearest.elevation + (surface.relative ? profileElevation : 0)
    : null;
}

export class RouteSectionView {
  constructor({
    canvas,
    table,
    tableTitle,
    tableBody,
    emptyMessage,
    materialMessage,
    levels,
    naturalElevation,
    designElevation,
    subgradeElevation,
    volumeNote,
    exaggerationControl,
    verticalExaggeration,
    verticalExaggerationValue,
    profileElevationAt,
    sampleNaturalTerrain
  }) {
    this.canvas = canvas;
    this.table = table;
    this.tableTitle = tableTitle;
    this.tableBody = tableBody;
    this.emptyMessage = emptyMessage;
    this.materialMessage = materialMessage;
    this.levels = levels;
    this.naturalElevation = naturalElevation;
    this.designElevation = designElevation;
    this.subgradeElevation = subgradeElevation;
    this.volumeNote = volumeNote;
    this.exaggerationControl = exaggerationControl;
    this.verticalExaggeration = verticalExaggeration;
    this.verticalExaggerationValue = verticalExaggerationValue;
    this.baseCanvasHeight = Number.parseFloat(window.getComputedStyle(canvas).height) || 320;
    this.profileElevationAt = profileElevationAt;
    this.sampleNaturalTerrain = sampleNaturalTerrain;
    this.cache = null;
    this.currentAlignment = null;
    this.currentStation = null;
    this.verticalExaggeration.addEventListener('input', () => {
      this.updateVerticalExaggerationValue();
      if (this.currentAlignment && Number.isFinite(this.currentStation)) {
        this.render(this.currentAlignment, this.currentStation);
      }
    });
    this.updateVerticalExaggerationValue();
  }

  updateVerticalExaggerationValue() {
    const value = Number(this.verticalExaggeration.value);
    this.verticalExaggerationValue.textContent =
      `${Number.isInteger(value) ? value : value.toFixed(1)}×`;
  }

  areaCache(alignment) {
    if (this.cache?.alignment === alignment) return this.cache;
    const sections = (alignment.crossSections || [])
      .filter(section => Number.isFinite(section.station))
      .slice()
      .sort((a, b) => a.station - b.station);
    const areas = sections.map(section => {
      const values = Object.fromEntries(MATERIALS.map(material => [material.key, 0]));
      (section.surfaces || []).forEach(surface => {
        if (!surface.closedArea) return;
        const material = surfaceMaterial(surface);
        if (material) values[material.key] += polygonArea(surface.points);
      });
      return { station: section.station, values };
    });
    const presentMaterials = MATERIALS.filter(material =>
      areas.some(section => section.values[material.key] > 1e-6)
    );
    const cumulative = areas.map(() => Object.fromEntries(
      presentMaterials.map(material => [material.key, 0])
    ));
    for (let index = 1; index < areas.length; index++) {
      const distance = Math.max(0, areas[index].station - areas[index - 1].station);
      presentMaterials.forEach(material => {
        const key = material.key;
        cumulative[index][key] = cumulative[index - 1][key] +
          (areas[index - 1].values[key] + areas[index].values[key]) / 2 * distance;
      });
    }
    this.cache = { alignment, sections, areas, presentMaterials, cumulative };
    return this.cache;
  }

  sectionAt(sections, station) {
    let upperIndex = sections.findIndex(section => section.station >= station);
    if (upperIndex < 0) upperIndex = sections.length - 1;
    if (upperIndex === 0 || sections.length === 1) {
      return { section: sections[upperIndex], before: sections[upperIndex], after: sections[upperIndex], fraction: 0 };
    }
    const before = sections[upperIndex - 1];
    const after = sections[upperIndex];
    const distance = after.station - before.station;
    const fraction = distance > 0
      ? Math.max(0, Math.min(1, (station - before.station) / distance))
      : 0;
    return { section: before, before, after, fraction };
  }

  materialAreaAtStation(alignment, station) {
    if (!alignment || !Number.isFinite(station)) return null;
    const cache = this.areaCache(alignment);
    if (!cache.areas.length || !cache.presentMaterials.length) return null;
    const { before, after, fraction } = this.sectionAt(cache.areas, station);
    return cache.presentMaterials.reduce((total, material) => {
      const area = before.values[material.key] +
        (after.values[material.key] - before.values[material.key]) * fraction;
      return total + area;
    }, 0);
  }

  render(alignment, station) {
    if (!alignment || !Number.isFinite(station)) {
      this.showEmpty('Selecciona una progresiva válida para ver la sección transversal.');
      return;
    }
    const cache = this.areaCache(alignment);
    const sectionPosition = cache.sections.length
      ? this.sectionAt(cache.sections, station)
      : null;
    const surfaces = sectionPosition
      ? interpolateSurfaces(
        sectionPosition.before,
        sectionPosition.after,
        sectionPosition.fraction
      )
      : [];
    let sampledNaturalTerrain = null;
    const hasDrawableNaturalGround = surfaces.some(surface =>
      isNaturalGround(surface) &&
      (surface.points || []).filter(point =>
        Number.isFinite(point.offset) && Number.isFinite(point.elevation)
      ).length >= 2
    );
    if (!hasDrawableNaturalGround && this.sampleNaturalTerrain) {
      sampledNaturalTerrain = this.sampleNaturalTerrain(alignment, station, surfaces);
      if (sampledNaturalTerrain?.points?.length >= 2) surfaces.push(sampledNaturalTerrain);
    }
    const hasDesignProfile = Boolean(
      alignment.externalProfile?.points?.length ||
      alignment.profiles?.some(profile => profile.points?.length)
    );
    const profileValue = hasDesignProfile ? this.profileElevationAt(alignment, station) : null;
    const profileElevation = Number.isFinite(profileValue) ? profileValue : 0;
    const drawableSurfaces = surfaces.filter(surface =>
      surface.points?.some(point => Number.isFinite(point.offset) && Number.isFinite(point.elevation))
    );
    if (!drawableSurfaces.length) {
      this.showEmpty(cache.sections.length
        ? 'No hay geometría transversal disponible para esta progresiva.'
        : 'Carga una superficie para generar secciones a lo largo de este alineamiento.');
      return;
    }
    this.currentAlignment = alignment;
    this.currentStation = station;
    this.emptyMessage.hidden = true;
    this.canvas.hidden = false;
    this.exaggerationControl.hidden = false;
    this.drawSection(drawableSurfaces, station, profileElevation, alignment.name);
    this.renderLevels(drawableSurfaces, profileElevation, hasDesignProfile);
    this.renderQuantities(cache, station);
  }

  showEmpty(message) {
    this.currentAlignment = null;
    this.currentStation = null;
    this.emptyMessage.textContent = message;
    this.emptyMessage.hidden = false;
    this.canvas.hidden = true;
    this.exaggerationControl.hidden = true;
    this.table.hidden = true;
    this.tableTitle.hidden = true;
    this.materialMessage.hidden = true;
    this.levels.hidden = true;
    this.levels.closest('.route-cross-section-data')?.classList.remove('has-levels');
    this.subgradeElevation.textContent = '--';
    this.volumeNote.hidden = true;
    this.tableBody.replaceChildren();
  }

  renderLevels(surfaces, profileElevation, hasDesignProfile) {
    const natural = surfaces.find(isNaturalGround);
    const subgrade = surfaces.find(isSubgrade);
    const ground = natural
      ? sectionElevationAtOffset(natural, 0, profileElevation)
      : null;
    const subgradeValue = subgrade
      ? sectionElevationAtOffset(subgrade, 0, profileElevation, false)
      : null;
    const hasGroundElevation = Number.isFinite(ground) && (hasDesignProfile || !natural?.relative);
    const hasSubgradeElevation = Number.isFinite(subgradeValue) &&
      (hasDesignProfile || !subgrade?.relative);
    this.naturalElevation.textContent = hasGroundElevation ? `${ground.toFixed(2)} m` : '--';
    this.designElevation.textContent = hasDesignProfile ? `${profileElevation.toFixed(2)} m` : '--';
    this.subgradeElevation.textContent = hasSubgradeElevation ? `${subgradeValue.toFixed(2)} m` : '--';
    this.levels.hidden = !hasGroundElevation && !hasDesignProfile && !hasSubgradeElevation;
    this.levels.closest('.route-cross-section-data')?.classList.toggle('has-levels', !this.levels.hidden);
  }

  renderQuantities(cache, station) {
    const { areas, presentMaterials, cumulative } = cache;
    if (!presentMaterials.length) {
      this.table.hidden = true;
      this.tableTitle.hidden = true;
      this.materialMessage.textContent =
        'No hay superficies cerradas de materiales reconocidos; se muestra la geometría disponible.';
      this.materialMessage.hidden = false;
      this.volumeNote.hidden = true;
      return;
    }
    this.tableBody.replaceChildren();
    const first = areas[0];
    let lowerIndex = -1;
    let upperIndex = areas.findIndex(section => section.station >= station);
    if (upperIndex < 0) upperIndex = areas.length - 1;
    if (station <= first.station || areas.length === 1) {
      lowerIndex = 0;
      upperIndex = 0;
    } else {
      lowerIndex = Math.max(0, upperIndex - 1);
    }
    const before = areas[lowerIndex];
    const after = areas[upperIndex];
    const span = after.station - before.station;
    const fraction = span > 0
      ? Math.max(0, Math.min(1, (station - before.station) / span))
      : 0;
    const partialDistance = station <= first.station
      ? 0
      : Math.max(0, Math.min(span, station - before.station));

    presentMaterials.forEach(material => {
      const key = material.key;
      const area = before.values[key] + (after.values[key] - before.values[key]) * fraction;
      const volume = (before.values[key] + area) / 2 * partialDistance;
      const accumulated = cumulative[lowerIndex][key] + volume;
      const row = document.createElement('tr');
      const name = document.createElement('th');
      name.scope = 'row';
      name.textContent = material.label;
      name.style.borderLeftColor = material.color;
      row.append(name);
      [area, volume, accumulated].forEach(value => {
        const cell = document.createElement('td');
        cell.textContent = value.toFixed(2);
        row.append(cell);
      });
      this.tableBody.append(row);
    });
    this.table.hidden = false;
    this.tableTitle.hidden = false;
    this.materialMessage.hidden = true;
    this.volumeNote.textContent =
      'Volúmenes estimados con el promedio de áreas entre secciones consecutivas.';
    this.volumeNote.hidden = false;
  }

  drawSection(surfaces, station, profileElevation, alignmentName) {
    const context = this.canvas.getContext('2d');
    if (!context) {
      this.showEmpty('No se pudo dibujar la sección transversal en este navegador.');
      return;
    }
    const width = Math.max(320, this.canvas.clientWidth || 640);
    const naturalSurface = surfaces.find(isNaturalGround);
    const slopeKinds = new Map(surfaces.map(surface => [
      surface,
      this.slopeKind(surface, naturalSurface, profileElevation)
    ]));
    const renderedSurfaces = new Map(surfaces.map(surface => [
      surface,
      slopeKinds.get(surface) === 'fill'
        ? this.projectFillSlopeToTerrain(surface, naturalSurface, profileElevation)
        : surface
    ]));
    const points = surfaces.flatMap(surface => {
      const rendered = renderedSurfaces.get(surface);
      return rendered.points
      .filter(point => Number.isFinite(point.offset) && Number.isFinite(point.elevation))
      .map(point => ({
        offset: point.offset,
        elevation: point.elevation + (rendered.relative ? profileElevation : 0)
      }));
    });
    if (!points.length) return;
    let minX = Math.min(...points.map(point => point.offset));
    let maxX = Math.max(...points.map(point => point.offset));
    let minY = Math.min(...points.map(point => point.elevation));
    let maxY = Math.max(...points.map(point => point.elevation));
    const halfWidth = Math.max(10, Math.abs(minX), Math.abs(maxX)) + 0.35;
    const elevationPadding = Math.max(0.5, (maxY - minY) * 0.06);
    const dataHeight = Math.max(1, maxY - minY + elevationPadding * 2);
    const plotWidth = width - 60;
    const horizontalUnitsPerPixel = plotWidth / (halfWidth * 2);
    const exaggeration = Number(this.verticalExaggeration.value);
    const verticalUnitsPerPixel = horizontalUnitsPerPixel *
      (Number.isFinite(exaggeration) && exaggeration > 0 ? exaggeration : 1);
    const height = Math.max(
      210,
      this.baseCanvasHeight,
      Math.ceil(dataHeight * verticalUnitsPerPixel + 48)
    );
    this.canvas.style.height = `${height}px`;
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(width * scale);
    this.canvas.height = Math.round(height * scale);
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.clearRect(0, 0, width, height);
    context.fillStyle = '#151d27';
    context.fillRect(0, 0, width, height);

    const plot = { left: 48, right: width - 12, top: 18, bottom: height - 30 };
    const plotHeight = plot.bottom - plot.top;
    const centerElevation = (minY + maxY) / 2;
    const worldHalfWidth = plotWidth / (2 * horizontalUnitsPerPixel);
    const worldHalfHeight = plotHeight / (2 * verticalUnitsPerPixel);
    const worldMinX = -worldHalfWidth;
    const worldMaxX = worldHalfWidth;
    const worldMinY = centerElevation - worldHalfHeight;
    const worldMaxY = centerElevation + worldHalfHeight;
    const xAt = offset => plot.left + plotWidth / 2 + offset * horizontalUnitsPerPixel;
    const yAt = elevation => plot.top + plotHeight / 2 -
      (elevation - centerElevation) * verticalUnitsPerPixel;

    context.font = '10px Segoe UI, sans-serif';
    context.lineWidth = 0.8;
    context.textAlign = 'right';
    context.textBaseline = 'middle';
    for (let value = Math.ceil(worldMinY); value <= worldMaxY; value += 1) {
      const y = yAt(value);
      context.strokeStyle = value % 5 === 0 ? '#354351' : '#2a3743';
      context.beginPath();
      context.moveTo(plot.left, y);
      context.lineTo(plot.right, y);
      context.stroke();
      context.fillStyle = '#c5d0da';
      context.fillText(value.toFixed(0), plot.left - 5, y);
    }
    context.textAlign = 'center';
    context.textBaseline = 'top';
    for (let value = Math.ceil(worldMinX); value <= worldMaxX; value += 1) {
      const x = xAt(value);
      context.strokeStyle = value % 5 === 0 ? '#354351' : '#26323e';
      context.beginPath();
      context.moveTo(x, plot.top);
      context.lineTo(x, plot.bottom);
      context.stroke();
      context.fillStyle = '#c5d0da';
      context.fillText(value.toFixed(0), x, plot.bottom + 5);
    }
    context.strokeStyle = '#d93036';
    context.lineWidth = 1.4;
    context.beginPath();
    context.moveTo(xAt(0), plot.top);
    context.lineTo(xAt(0), plot.bottom);
    context.stroke();
    const axisLabel = 'CL.';
    context.font = 'bold 9px Segoe UI, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'top';
    const labelWidth = Math.min(
      context.measureText(axisLabel).width + 10,
      plotWidth - 12
    );
    const labelLeft = Math.max(
      plot.left + 6,
      Math.min(xAt(0) - labelWidth / 2, plot.right - labelWidth - 6)
    );
    context.fillStyle = 'rgba(21,29,39,.92)';
    context.fillRect(labelLeft, plot.top + 3, labelWidth, 15);
    context.fillStyle = '#ff8b91';
    context.fillText(axisLabel, labelLeft + labelWidth / 2, plot.top + 5, labelWidth - 8);
    context.strokeStyle = '#718091';
    context.lineWidth = 1;
    context.strokeRect(plot.left, plot.top, plot.right - plot.left, plot.bottom - plot.top);

    const orderedSurfaces = surfaces.slice().sort((first, second) => {
      const rank = surface => {
        if (isNaturalGround(surface)) return -1;
        if (slopeKinds.get(surface)) return 20;
        const material = surfaceMaterial(surface);
        if (material?.key === 'subbase') return 0;
        if (material?.key === 'base') return 1;
        if (material?.key === 'asphalt') return 2;
        if (material) return 3;
        if (isSubgrade(surface)) return 4;
        return 4;
      };
      return rank(first) - rank(second);
    });
    orderedSurfaces.filter(surface => surface.closedArea).forEach(surface => {
      const slopeKind = slopeKinds.get(surface);
      const style = this.surfaceStyle(surface, slopeKind);
      const rendered = renderedSurfaces.get(surface);
      const valid = rendered.points.filter(point =>
        Number.isFinite(point.offset) && Number.isFinite(point.elevation)
      );
      if (valid.length < 3) return;
      context.beginPath();
      valid.forEach((point, index) => {
        const x = xAt(point.offset);
        const y = yAt(point.elevation + (rendered.relative ? profileElevation : 0));
        if (index === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      });
      context.closePath();
      context.fillStyle = style.fill;
      context.fill();
    });
    context.lineCap = 'round';
    context.lineJoin = 'round';
    const edges = [];
    const slopeMarkers = [];
    orderedSurfaces.forEach((surface, surfaceOrder) => {
      const slopeKind = slopeKinds.get(surface);
      const style = this.surfaceStyle(surface, slopeKind);
      const rendered = renderedSurfaces.get(surface);
      const valid = rendered.points.filter(point =>
        Number.isFinite(point.offset) && Number.isFinite(point.elevation)
      );
      if (valid.length < 2) return;
      if (slopeKind) slopeMarkers.push({ rendered, valid, style });
      const segmentCount = rendered.closedArea ? valid.length : valid.length - 1;
      for (let index = 0; index < segmentCount; index++) {
        const first = valid[index];
        const second = valid[(index + 1) % valid.length];
        const length = Math.hypot(first.offset - second.offset, first.elevation - second.elevation);
        if (length < 1e-4) continue;
        edges.push({
          first,
          second,
          length,
          lineWidth: isNaturalGround(surface) ? 2.4 : slopeKind ? 2.6 : isSubgrade(surface) ? 1.8 : 1.2,
          relative: rendered.relative,
          stroke: style.stroke,
          surfaceOrder
        });
      }
    });

    const edgeGroups = new Map();
    edges.forEach(edge => {
      const key = `${edge.relative}:${edge.stroke}`;
      if (!edgeGroups.has(key)) edgeGroups.set(key, []);
      edgeGroups.get(key).push(edge);
    });
    const coveredEdges = new Set();
    edgeGroups.forEach(group => {
      const longestFirst = group.slice().sort((first, second) => second.length - first.length);
      longestFirst.forEach((edge, index) => {
        if (longestFirst.slice(0, index).some(container =>
          container.lineWidth >= edge.lineWidth &&
          isSegmentContainedBy(edge, container)
        )) {
          coveredEdges.add(edge);
        }
      });
    });

    const drawnEdges = new Set();
    edges
      .filter(edge => !coveredEdges.has(edge))
      .sort((first, second) => first.surfaceOrder - second.surfaceOrder)
      .forEach(edge => {
        const edgeKey = sectionEdgeKey(edge.first, edge.second, edge.relative);
        if (drawnEdges.has(edgeKey)) return;
        drawnEdges.add(edgeKey);
        context.strokeStyle = edge.stroke;
        context.lineWidth = edge.lineWidth;
        context.beginPath();
        context.moveTo(
          xAt(edge.first.offset),
          yAt(edge.first.elevation + (edge.relative ? profileElevation : 0))
        );
        context.lineTo(
          xAt(edge.second.offset),
          yAt(edge.second.elevation + (edge.relative ? profileElevation : 0))
        );
        context.stroke();
      });

    slopeMarkers.forEach(({ rendered, valid, style }) => {
      context.fillStyle = style.stroke;
      valid.forEach(point => {
        if (!/hinge|daylight/i.test((point.codes || []).join(' '))) return;
        context.beginPath();
        context.arc(
          xAt(point.offset),
          yAt(point.elevation + (rendered.relative ? profileElevation : 0)),
          2.4,
          0,
          Math.PI * 2
        );
        context.fill();
      });
    });

    context.font = '9px Segoe UI, sans-serif';
    context.textAlign = 'left';
    context.textBaseline = 'top';
    context.fillStyle = '#c5d0da';
    context.fillText('Cota (m)', 5, 2);
    context.textAlign = 'right';
    context.fillText('Offset (m)', plot.right, height - 12);
    if (surfaces.some(isNaturalGround)) {
      context.textAlign = 'left';
      context.fillStyle = '#75d69a';
      context.fillText('Terreno natural', plot.left + 5, plot.top + 4);
    }
    context.font = '9px Segoe UI, sans-serif';
    context.textBaseline = 'top';
    context.textAlign = 'left';
    const legendItems = [
      { label: 'Corte', color: '#ff9b54' },
      { label: 'Relleno', color: '#45c4de' }
    ].filter(item => [...slopeKinds.values()].includes(item.label === 'Corte' ? 'cut' : 'fill'));
    const legendX = Math.max(
      plot.left + 90,
      plot.right - legendItems.length * 52
    );
    legendItems.forEach((item, index) => {
      const x = legendX + index * 52;
      context.strokeStyle = item.color;
      context.lineWidth = 2.6;
      context.beginPath();
      context.moveTo(x, 7);
      context.lineTo(x + 9, 7);
      context.stroke();
      context.fillStyle = item.color;
      context.fillText(item.label, x + 12, 2);
    });
  }

  projectFillSlopeToTerrain(surface, naturalSurface, profileElevation) {
    if (surface.closedArea || !naturalSurface) return surface;
    const hingeIndex = surface.points.findIndex(point =>
      (point.codes || []).some(code => /^hinge$/i.test(code.trim()))
    );
    const daylightIndex = surface.points.findIndex(point =>
      (point.codes || []).some(code => /^daylight$/i.test(code.trim()))
    );
    if (hingeIndex < 0 || daylightIndex < 0) return surface;

    const hinge = surface.points[hingeIndex];
    const daylight = surface.points[daylightIndex];
    const hingeElevation = hinge.elevation + (surface.relative ? profileElevation : 0);
    const groundAtHinge = sectionElevationAtOffset(
      naturalSurface, hinge.offset, profileElevation, false
    );
    const groundAtDaylight = sectionElevationAtOffset(
      naturalSurface, daylight.offset, profileElevation, false
    );
    if (
      !Number.isFinite(groundAtHinge) ||
      !Number.isFinite(groundAtDaylight) ||
      groundAtHinge >= hingeElevation - 0.03 ||
      groundAtDaylight >= hingeElevation - 0.03
    ) {
      return surface;
    }

    const terrainElevation = surface.relative
      ? groundAtDaylight - profileElevation
      : groundAtDaylight;
    if (Math.abs(daylight.elevation - terrainElevation) < 0.03) return surface;

    const points = surface.points.slice();
    points[daylightIndex] = { ...daylight, elevation: terrainElevation };
    return { ...surface, points };
  }

  slopeKind(surface, naturalSurface, profileElevation) {
    if (isCutSlope(surface)) return 'cut';
    if (isFillSlope(surface)) return 'fill';
    const daylight = surface.points?.find(point =>
      (point.codes || []).some(code => /^daylight$/i.test(code.trim()))
    );
    if (!daylight || !naturalSurface) return null;
    const ground = sectionElevationAtOffset(naturalSurface, daylight.offset, profileElevation, false);
    if (!Number.isFinite(ground)) return null;
    const design = daylight.elevation + (surface.relative ? profileElevation : 0);
    if (ground > design + 0.03) return 'cut';
    if (ground < design - 0.03) return 'fill';
    return null;
  }

  surfaceStyle(surface, slopeKind = null) {
    if (isNaturalGround(surface)) {
      return { stroke: '#75d69a', fill: '#18803822' };
    }
    if (slopeKind === 'cut') {
      return { stroke: '#ff9b54', fill: '#ff9b5422' };
    }
    if (slopeKind === 'fill') {
      return { stroke: '#45c4de', fill: '#45c4de22' };
    }
    if (isSubgrade(surface)) {
      return { stroke: '#c4b5fd', fill: '#c4b5fd22' };
    }
    const material = surfaceMaterial(surface);
    if (material) return { stroke: material.color, fill: `${material.fill}55` };
    const name = surfaceName(surface);
    if (/agua|water|flujo|flow|r[ií]o|river/i.test(name)) {
      return { stroke: '#1686a8', fill: '#79c5dc44' };
    }
    if (/talud|slope|corte|cut|relleno|fill/i.test(name)) {
      return { stroke: '#ff9b54', fill: '#ff9b5422' };
    }
    return { stroke: '#aab6c2', fill: '#8b949e18' };
  }
}
