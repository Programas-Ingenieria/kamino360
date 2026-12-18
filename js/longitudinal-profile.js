import {
  profileVerticalCurveGeometry,
  sampleProfileAtStation
} from './landxml-parser.js?v=20261208-46';

const MAX_PROFILE_SAMPLES = 1201;
const PROFILE_SEGMENT_LENGTH = 1000;
const PROFILE_CHART_STATION_INTERVAL = 100;
const PROFILE_CHART_BOTTOM_MARGIN = 46;
const CURVE_CALLOUT_WIDTH = 132;
const CURVE_CALLOUT_HEIGHT = 84;
const CURVE_CALLOUT_LANE_HEIGHT = 106;
const PROFILE_BANDS = [
  { key: 'ground', label: 'COTA TERRENO NATURAL (m)', className: 'is-ground' },
  { key: 'design', label: 'COTAS RASANTE (m)', className: 'is-design' },
  { key: 'subgrade', label: 'COTA SUBRASANTE (m)', className: 'is-subgrade' },
  { key: 'earthwork', label: 'ALTURA CORTE / RELLENO (m)', className: 'is-cut' },
  { key: 'slope', label: 'PENDIENTE RASANTE (%)', className: 'is-slope' },
  { key: 'verticalGeometry', label: 'CURVA VERTICAL', className: 'is-design' },
  { key: 'horizontalGeometry', label: 'ALINEAMIENTO HORIZONTAL', className: 'is-ground' },
  { key: 'cutHeight', label: 'ALTURA DE CORTE (m)', className: 'is-cut' },
  { key: 'fillHeight', label: 'ALTURA DE RELLENO (m)', className: 'is-fill' }
];
const DEFAULT_PROFILE_BANDS = PROFILE_BANDS
  .slice(0, 7)
  .map(band => band.key);
const NATURAL_GROUND_PATTERN =
  /terreno\s*(?:natural|existente|actual)?|natural\s*ground|existing\s*(?:ground|surface)|(?:^|[\s_-])(?:tn|eg|tg)(?:$|[\s_-])/i;
const SUBGRADE_PATTERN = /sub[\s_-]*rasante|sub[\s_-]*grade|\bdatum\b|p_datum/i;
const DESIGN_SURFACE_PATTERN =
  /corredor\s*general|rasante|design|proyecto|(?:^|[\s_-])top(?:$|[\s_-])/i;

function niceStep(range, targetCount = 6) {
  if (!Number.isFinite(range) || range <= 0) return 1;
  const raw = range / targetCount;
  const power = 10 ** Math.floor(Math.log10(raw));
  const fraction = raw / power;
  return (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * power;
}

function finiteNumber(value) {
  return Number.isFinite(value) ? value : null;
}

export function earthworkDifference(sample, reference = 'design') {
  const referenceElevation = sample?.[reference];
  if (!Number.isFinite(sample?.ground) || !Number.isFinite(referenceElevation)) {
    return null;
  }
  return referenceElevation - sample.ground;
}

export function moveSelectedBandKeys(order, selectedKeys, direction) {
  const reordered = order.slice();
  if (direction < 0) {
    for (let index = 1; index < reordered.length; index++) {
      const key = reordered[index];
      if (selectedKeys.has(key) && !selectedKeys.has(reordered[index - 1])) {
        reordered[index] = reordered[index - 1];
        reordered[index - 1] = key;
      }
    }
  } else {
    for (let index = reordered.length - 2; index >= 0; index--) {
      const key = reordered[index];
      if (selectedKeys.has(key) && !selectedKeys.has(reordered[index + 1])) {
        reordered[index] = reordered[index + 1];
        reordered[index + 1] = key;
      }
    }
  }
  return reordered;
}

export function findProfilePviAtPoint(profile, geometry, x, y, threshold = 14) {
  if (!profile?.points?.length || !geometry) return null;
  let nearest = null;
  profile.points.forEach((point, index) => {
    const station = Number(point.station);
    const elevation = Number.isFinite(point.elev) ? Number(point.elev) : Number(point.elevation);
    if (!Number.isFinite(station) || !Number.isFinite(elevation)) return;
    if (station < geometry.start || station > geometry.end) return;
    const pointX = geometry.plotLeft +
      (station - geometry.start) / geometry.range * geometry.plotWidth;
    const pointY = geometry.plotTop + geometry.plotHeight / 2 -
      (elevation - geometry.centerElevation) * geometry.verticalScale;
    const distance = Math.hypot(x - pointX, y - pointY);
    if (distance <= threshold && (!nearest || distance < nearest.distance)) {
      nearest = { index, point, station, elevation, distance };
    }
  });
  return nearest;
}

export function moveProfilePvi(profile, index, station, elevation) {
  const points = profile?.points;
  if (!Array.isArray(points) || !points[index]) return false;
  if (!Number.isFinite(station) || !Number.isFinite(elevation)) return false;
  const previousStation = Number(points[index].station);
  const previousElevation = Number.isFinite(points[index].elev)
    ? Number(points[index].elev)
    : Number(points[index].elevation);
  const before = points[index - 1];
  const after = points[index + 1];
  const attachedCurve = (profile.curves || []).find(curve =>
    Math.abs(Number(curve.station) - previousStation) < 1e-6
  );
  const curveHalfLength = Number.isFinite(attachedCurve?.length)
    ? attachedCurve.length / 2
    : 0;
  const minimum = Number.isFinite(before?.station)
    ? Number(before.station) + Math.max(0.01, curveHalfLength)
    : station;
  const maximum = Number.isFinite(after?.station)
    ? Number(after.station) - Math.max(0.01, curveHalfLength)
    : station;
  if (minimum > maximum) return false;
  const isEndpoint = index === 0 || index === points.length - 1;
  const nextStation = isEndpoint
    ? previousStation
    : Math.max(minimum, Math.min(maximum, station));

  points[index].station = nextStation;
  points[index].elev = elevation;
  points[index].elevation = elevation;
  points.sort((first, second) =>
    Number(first.station) - Number(second.station)
  );

  (profile.curves || []).forEach(curve => {
    const curveStation = Number(curve.station);
    const curveElevation = Number.isFinite(curve.elev)
      ? Number(curve.elev)
      : Number(curve.elevation);
    if (Math.abs(curveStation - previousStation) < 1e-6 &&
      (!Number.isFinite(previousElevation) ||
        Math.abs(curveElevation - previousElevation) < 1e-6)) {
      curve.station = nextStation;
      curve.elev = elevation;
      curve.elevation = elevation;
    }
  });
  return true;
}

export function createProfileFromTerrain(name, start, end, startElevation, endElevation) {
  if (![start, end, startElevation, endElevation].every(Number.isFinite) ||
    end <= start) return null;
  return {
    name: String(name || 'Rasante').trim() || 'Rasante',
    points: [
      { station: start, elev: startElevation, elevation: startElevation },
      { station: end, elev: endElevation, elevation: endElevation }
    ],
    curves: []
  };
}

export function assignAlignmentVerticalProfile(alignment, profile) {
  if (!alignment || !profile?.points?.length) return false;
  if (!Array.isArray(alignment.profiles)) alignment.profiles = [];
  const existingIndex = alignment.profiles.findIndex(candidate =>
    candidate.name === profile.name
  );
  if (existingIndex >= 0) alignment.profiles[existingIndex] = profile;
  else alignment.profiles.push(profile);
  alignment.externalProfile = profile;
  alignment.corridorReferenceProfile = profile;
  return true;
}

export function addProfilePvi(profile, station, elevation) {
  if (!profile || !Number.isFinite(station) || !Number.isFinite(elevation)) return -1;
  if (!Array.isArray(profile.points)) profile.points = [];
  const existingIndex = profile.points.findIndex(point =>
    Math.abs(Number(point.station) - station) < 0.01
  );
  if (existingIndex >= 0) {
    profile.points[existingIndex].elev = elevation;
    profile.points[existingIndex].elevation = elevation;
    return existingIndex;
  }
  let insertIndex = profile.points.findIndex(point =>
    Number(point.station) > station
  );
  if (insertIndex < 0) insertIndex = profile.points.length;
  profile.points.splice(insertIndex, 0, {
    station,
    elev: elevation,
    elevation
  });
  profile.curves = (profile.curves || []).filter(curve => {
    const curveStation = Number(curve.station);
    return Number.isFinite(curveStation) &&
      profile.points.some(point => Math.abs(Number(point.station) - curveStation) < 1e-6);
  });
  return insertIndex;
}

export function removeProfilePvi(profile, index) {
  if (!profile?.points || profile.points.length <= 2) return false;
  if (!profile.points[index]) return false;
  const removed = profile.points[index];
  profile.points.splice(index, 1);
  profile.curves = (profile.curves || []).filter(curve =>
    Math.abs(Number(curve.station) - Number(removed.station)) >= 1e-6
  );
  return true;
}

export function setProfilePviVerticalCurve(profile, pviIndex, length, type = 'automatic') {
  if (!profile?.points || !profile.points[pviIndex]) return null;
  if (!Number.isFinite(length) || length <= 0) return null;
  if (pviIndex <= 0 || pviIndex >= profile.points.length - 1) return null;
  const pvi = profile.points[pviIndex];
  const before = profile.points[pviIndex - 1];
  const after = profile.points[pviIndex + 1];
  const incomingSpan = pvi.station - before.station;
  const outgoingSpan = after.station - pvi.station;
  if (incomingSpan <= 0 || outgoingSpan <= 0 ||
    length > 2 * Math.min(incomingSpan, outgoingSpan)) return null;
  const incomingGrade = ((pvi.elev ?? pvi.elevation) - (before.elev ?? before.elevation)) / incomingSpan;
  const outgoingGrade = ((after.elev ?? after.elevation) - (pvi.elev ?? pvi.elevation)) / outgoingSpan;
  if (!Number.isFinite(incomingGrade) || !Number.isFinite(outgoingGrade)) return null;
  const automaticConcave = outgoingGrade > incomingGrade;
  if ((type === 'concave' && !automaticConcave) ||
    (type === 'convex' && automaticConcave)) return null;
  const concave = automaticConcave;
  const station = pvi.station;
  const elevation = pvi.elev ?? pvi.elevation;
  profile.curves = (profile.curves || []).filter(curve =>
    Math.abs(Number(curve.station) - station) >= 1e-6
  );
  const curve = {
    station,
    elev: elevation,
    elevation,
    length,
    concave
  };
  profile.curves.push(curve);
  profile.curves.sort((first, second) => first.station - second.station);
  return curve;
}

export function removeProfilePviVerticalCurve(profile, pviIndex) {
  const pvi = profile?.points?.[pviIndex];
  if (!pvi) return false;
  const station = pvi.station;
  const before = profile.curves?.length || 0;
  profile.curves = (profile.curves || []).filter(curve =>
    Math.abs(Number(curve.station) - station) >= 1e-6
  );
  return profile.curves.length !== before;
}

function surfaceName(surface) {
  return `${surface.trackName || ''} ${surface.name || ''}`.trim();
}

function isSubgradeSurface(surface) {
  return SUBGRADE_PATTERN.test(surfaceName(surface));
}

function isDesignSurface(surface) {
  const name = surfaceName(surface);
  return DESIGN_SURFACE_PATTERN.test(name) &&
    !SUBGRADE_PATTERN.test(name) &&
    !NATURAL_GROUND_PATTERN.test(name);
}

function elevationAtOffset(surface, offset, designElevation) {
  const points = surface.points || [];
  for (let index = 0; index < points.length - 1; index++) {
    const first = points[index];
    const second = points[index + 1];
    if (![first.offset, first.elevation, second.offset, second.elevation].every(Number.isFinite)) {
      continue;
    }
    if (Math.abs(first.offset - offset) < 1e-6) {
      return first.elevation + (surface.relative ? designElevation : 0);
    }
    if ((first.offset <= offset && second.offset >= offset) ||
      (first.offset >= offset && second.offset <= offset)) {
      const span = second.offset - first.offset;
      if (Math.abs(span) < 1e-8) continue;
      const fraction = (offset - first.offset) / span;
      const elevation = first.elevation + (second.elevation - first.elevation) * fraction;
      return elevation + (surface.relative ? designElevation : 0);
    }
  }
  const nearest = points
    .filter(point => Number.isFinite(point.offset) && Number.isFinite(point.elevation))
    .reduce((best, point) =>
      !best || Math.abs(point.offset - offset) < Math.abs(best.offset - offset) ? point : best,
    null);
  if (!nearest || Math.abs(nearest.offset - offset) > 0.5) return null;
  return nearest.elevation + (surface.relative ? designElevation : 0);
}

function sectionGroundSamples(alignment, getDesignElevation) {
  return (alignment.crossSections || [])
    .filter(section => Number.isFinite(section.station))
    .map(section => {
      const surface = (section.surfaces || []).find(item =>
        NATURAL_GROUND_PATTERN.test(`${item.trackName || ''} ${item.name || ''}`)
      );
      if (!surface) return null;
      const design = getDesignElevation(section.station) ?? 0;
      const elevation = elevationAtOffset(surface, 0, design);
      return Number.isFinite(elevation) ? { station: section.station, elevation } : null;
    })
    .filter(Boolean)
    .sort((first, second) => first.station - second.station);
}

function sectionSurfaceSamples(alignment, matchesSurface, getDesignElevation) {
  return (alignment.crossSections || [])
    .filter(section => Number.isFinite(section.station))
    .map(section => {
      const surface = (section.surfaces || []).find(matchesSurface);
      if (!surface) return null;
      const design = getDesignElevation(section.station);
      if (surface.relative && !Number.isFinite(design)) return null;
      const elevation = elevationAtOffset(surface, 0, design ?? 0);
      return Number.isFinite(elevation) ? { station: section.station, elevation } : null;
    })
    .filter(Boolean)
    .sort((first, second) => first.station - second.station);
}

function interpolateSamples(samples, station) {
  if (!samples.length) return null;
  let low = 0;
  let high = samples.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (samples[middle].station < station) low = middle + 1;
    else high = middle;
  }
  if (low === 0) return samples[0].elevation;
  const before = samples[low - 1];
  const after = samples[low];
  const span = after.station - before.station;
  if (span <= 0) return before.elevation;
  const fraction = Math.max(0, Math.min(1, (station - before.station) / span));
  return before.elevation + (after.elevation - before.elevation) * fraction;
}

function profileSampleAtStation(samples, station) {
  let low = 0;
  let high = samples.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (samples[middle].station < station) low = middle + 1;
    else high = middle;
  }
  const upperIndex = Math.min(low, samples.length - 1);
  const exact = Math.abs(samples[upperIndex].station - station) < 0.01;
  const before = samples[exact ? upperIndex : Math.max(0, upperIndex - 1)];
  const after = samples[upperIndex];
  const span = after.station - before.station;
  const fraction = exact || span <= 0
    ? 0
    : Math.max(0, Math.min(1, (station - before.station) / span));
  const valueAt = key => {
    if (exact) return finiteNumber(before[key]);
    if (!Number.isFinite(before[key]) || !Number.isFinite(after[key])) return null;
    return before[key] + (after[key] - before[key]) * fraction;
  };
  let nearestIndex = upperIndex;
  if (!exact && upperIndex > 0 &&
    station - samples[upperIndex - 1].station < samples[upperIndex].station - station) {
    nearestIndex--;
  }
  const slopeBefore = samples[Math.max(0, nearestIndex - 1)];
  const slopeAfter = samples[Math.min(samples.length - 1, nearestIndex + 1)];
  const slopeSpan = slopeAfter.station - slopeBefore.station;
  const slope = slopeSpan > 0 &&
    Number.isFinite(slopeBefore.design) &&
    Number.isFinite(slopeAfter.design)
    ? (slopeAfter.design - slopeBefore.design) / slopeSpan * 100
    : null;
  return {
    station,
    ground: valueAt('ground'),
    design: valueAt('design'),
    subgrade: valueAt('subgrade'),
    slope
  };
}

function profileElevationAt(profile, station) {
  return sampleProfileAtStation(profile, station);
}

function selectProfileSources(alignment) {
  const profiles = [alignment.externalProfile, ...(alignment.profiles || [])]
    .filter(profile => profile?.points?.length);
  const isSubgradeProfile = profile => SUBGRADE_PATTERN.test(profile.name || '');
  const subgradeProfile = profiles.find(isSubgradeProfile) || null;
  const designProfile = profiles.find(profile =>
    !isSubgradeProfile(profile) &&
    /rasante|design|proyecto|(?:^|[\s_-])rs(?:$|[\s_-])/i.test(profile.name || '')
  ) || profiles.find(profile => !isSubgradeProfile(profile)) || null;
  return { designProfile, subgradeProfile, hasProfiles: profiles.length > 0 };
}

export function profileStations(alignment, start, end) {
  const length = end - start;
  const regularCount = Math.max(2, Math.ceil(length) + 1);
  const stations = [];
  const criticalStations = [start, end];
  for (let index = 0; index < regularCount; index++) {
    stations.push(start + length * index / (regularCount - 1));
  }
  (alignment.points || []).forEach(point => {
    if (Number.isFinite(point.station) && point.station >= start && point.station <= end) {
      stations.push(point.station);
      criticalStations.push(point.station);
    }
  });
  (alignment.crossSections || []).forEach(section => {
    if (Number.isFinite(section.station) && section.station >= start && section.station <= end) {
      stations.push(section.station);
    }
  });
  (alignment.planGeometryPoints || []).forEach(point => {
    if (Number.isFinite(point.station) && point.station >= start && point.station <= end) {
      stations.push(point.station);
      criticalStations.push(point.station);
    }
  });
  [alignment.externalProfile, ...(alignment.profiles || [])].forEach(profile => {
    (profile?.points || []).forEach(point => {
      if (Number.isFinite(point.station) && point.station >= start && point.station <= end) {
        stations.push(point.station);
        criticalStations.push(point.station);
      }
    });
    (profile?.curves || []).forEach(curve => {
      const length = Number(curve.length);
      if (!Number.isFinite(curve.station) || !Number.isFinite(length) || length <= 0) return;
      [curve.station - length / 2, curve.station + length / 2].forEach(station => {
        if (station >= start && station <= end) stations.push(station);
      });
    });
  });
  const sorted = stations.sort((first, second) => first - second)
    .filter((station, index, values) => index === 0 || station - values[index - 1] > 0.01);
  if (sorted.length <= MAX_PROFILE_SAMPLES) return sorted;
  const critical = criticalStations.sort((first, second) => first - second)
    .filter((station, index, values) =>
      index === 0 || station - values[index - 1] > 0.01
    );
  if (critical.length >= MAX_PROFILE_SAMPLES) {
    return Array.from({ length: MAX_PROFILE_SAMPLES }, (_, index) =>
      critical[Math.round(index * (critical.length - 1) / (MAX_PROFILE_SAMPLES - 1))]
    );
  }
  const protectedStations = new Set(critical);
  const candidates = sorted.filter(station => !protectedStations.has(station));
  const remainingSlots = MAX_PROFILE_SAMPLES - critical.length;
  const sampled = Array.from({ length: Math.min(remainingSlots, candidates.length) }, (_, index) =>
    candidates[Math.round(index * (candidates.length - 1) /
      Math.max(1, Math.min(remainingSlots, candidates.length) - 1))]
  );
  sampled.forEach(station => protectedStations.add(station));
  return Array.from(protectedStations).sort((first, second) => first - second);
}

function stationLabel(station, formatStation) {
  return formatStation
    ? formatStation(station)
    : `Km ${Math.floor(station / 1000)}+${(station % 1000).toFixed(2).padStart(6, '0')}`;
}

function horizontalGeometryAtStation(alignment, station) {
  const planPoint = (alignment?.planGeometryPoints || []).find(point =>
    Number.isFinite(point.station) &&
    Math.abs(point.station - station) <= 0.05
  );
  if (planPoint) return {
    type: planPoint.geometryType,
    planPoint: true
  };
  const segments = alignment?.horizontalGeometry || [];
  return segments.find((segment, index) =>
    station >= segment.startStation &&
    (station < segment.endStation ||
      (index === segments.length - 1 && station <= segment.endStation))
  ) || null;
}

function horizontalGeometryLabel(segment) {
  if (!segment) return '—';
  if (segment.planPoint) {
    if (segment.type === 'pi') return 'PI · Punto de intersección';
    if (segment.type === 'pc') return 'PC · Inicio de curva';
    if (segment.type === 'pt') return 'PT · Fin de curva';
  }
  if (segment.type === 'curve') {
    const side = typeof segment.clockwise === 'boolean'
      ? segment.clockwise ? ' derecha' : ' izquierda'
      : '';
    const radius = Number.isFinite(segment.radius)
      ? ` · R=${segment.radius.toFixed(0)} m`
      : '';
    return `Curva${side}${radius}`;
  }
  if (segment.type === 'spiral') return `Espiral · L=${segment.length.toFixed(0)} m`;
  return `Tangente · L=${segment.length.toFixed(0)} m`;
}

function layoutCurveAnnotations(curves, start, range, plotLeft, plotWidth) {
  const laneEnds = [];
  return curves.map(curve => {
    const centerX = plotLeft + (curve.station - start) / range * plotWidth;
    const boxLeft = Math.max(
      plotLeft,
      Math.min(plotLeft + plotWidth - CURVE_CALLOUT_WIDTH, centerX - CURVE_CALLOUT_WIDTH / 2)
    );
    let lane = laneEnds.findIndex(end => boxLeft >= end + 4);
    if (lane < 0) lane = laneEnds.length;
    laneEnds[lane] = boxLeft + CURVE_CALLOUT_WIDTH;
    return { curve, centerX, boxLeft, lane };
  });
}

export class LongitudinalProfileView {
  constructor({
    dialog,
    title,
    status,
    summaryRange,
    summaryLength,
    summaryStation,
    summaryGround,
    summaryDesign,
    summarySubgrade,
    summaryArea,
    summaryEarthwork,
    getMaterialAreaAtStation,
    canvas,
    currentMarker,
    currentTooltip,
    segmentPrevious,
    segmentNext,
    segmentLabel,
    tableHead,
    tableBody,
    showGround,
    showDesign,
    showSubgrade,
    showEarthwork,
    earthworkReference,
    earthworkSummaryLabel,
    bandSelect,
    addBandButton,
    moveBandUpButton,
    moveBandDownButton,
    removeBandsButton,
    showCurveLabels,
    showSlopeLabels,
    verticalExaggeration,
    verticalExaggerationValue,
    fitButton,
    closeButton,
    formatStation,
    profileName,
    createProfileButton,
    addPviButton,
    removePviButton,
    pviTableBody,
    curveType,
    curveLength,
    addCurveButton,
    removeCurveButton,
    onProfileChanged
  }) {
    this.dialog = dialog;
    this.title = title;
    this.status = status;
    this.summaryRange = summaryRange;
    this.summaryLength = summaryLength;
    this.summaryStation = summaryStation;
    this.summaryGround = summaryGround;
    this.summaryDesign = summaryDesign;
    this.summarySubgrade = summarySubgrade;
    this.summaryArea = summaryArea;
    this.summaryEarthwork = summaryEarthwork;
    this.getMaterialAreaAtStation = getMaterialAreaAtStation;
    this.canvas = canvas;
    this.currentMarker = currentMarker;
    this.currentTooltip = currentTooltip;
    this.segmentPrevious = segmentPrevious;
    this.segmentNext = segmentNext;
    this.segmentLabel = segmentLabel;
    this.tableHead = tableHead;
    this.tableBody = tableBody;
    this.showGround = showGround;
    this.showDesign = showDesign;
    this.showSubgrade = showSubgrade;
    this.showEarthwork = showEarthwork;
    this.earthworkReference = earthworkReference;
    this.earthworkSummaryLabel = earthworkSummaryLabel;
    this.bandSelect = bandSelect;
    this.addBandButton = addBandButton;
    this.moveBandUpButton = moveBandUpButton;
    this.moveBandDownButton = moveBandDownButton;
    this.removeBandsButton = removeBandsButton;
    this.activeBandKeys = DEFAULT_PROFILE_BANDS.slice();
    this.selectedBandKeys = new Set();
    this.showCurveLabels = showCurveLabels;
    this.showSlopeLabels = showSlopeLabels;
    this.verticalExaggeration = verticalExaggeration;
    this.verticalExaggerationValue = verticalExaggerationValue;
    this.formatStation = formatStation;
    this.onProfileChanged = onProfileChanged || null;
    this.profileName = profileName;
    this.createProfileButton = createProfileButton;
    this.addPviButton = addPviButton;
    this.removePviButton = removePviButton;
    this.pviTableBody = pviTableBody;
    this.selectedPviIndex = null;
    this.curveType = curveType;
    this.curveLength = curveLength;
    this.addCurveButton = addCurveButton;
    this.removeCurveButton = removeCurveButton;
    this.pviToolMode = null;
    this.closeButton = closeButton;
    this.samples = [];
    this.currentStation = null;
    this.currentMarkerX = null;
    this.currentBandStation = null;
    this.chartGeometry = null;
    this.requestId = 0;
    this.profileContext = null;
    this.segmentIndex = 0;
    this.segmentCount = 0;
    this.curves = [];
    this.draggedPvi = null;
    this.canvas.addEventListener('pointerdown', event => this.handlePviPointerDown(event));
    this.canvas.addEventListener('pointermove', event => this.handlePviPointerMove(event));
    this.canvas.addEventListener('pointerup', event => this.handlePviPointerUp(event));
    this.canvas.addEventListener('pointerleave', event => this.handlePviPointerUp(event));

    this.createProfileButton?.addEventListener('click', () => this.createProfileFromTerrain());
    this.addPviButton?.addEventListener('click', () => this.setPviToolMode('add'));
    this.removePviButton?.addEventListener('click', () => this.setPviToolMode('remove'));
    this.addCurveButton?.addEventListener('click', () => this.setPviToolMode('curve'));
    this.removeCurveButton?.addEventListener('click', () => this.setPviToolMode('removeCurve'));
    this.pviTableBody?.addEventListener('click', event => {
      const applyButton = event.target.closest('button[data-apply-pvi]');
      if (applyButton) {
        this.applyPviEditorRow(Number(applyButton.dataset.applyPvi));
        return;
      }
      const row = event.target.closest('tr[data-pvi-index]');
      if (!row) return;
      this.selectedPviIndex = Number(row.dataset.pviIndex);
      this.renderPviEditor();
      this.drawChart();
    });

    [
      this.showGround,
      this.showDesign,
      this.showSubgrade,
      this.showEarthwork,
      this.showCurveLabels,
      this.showSlopeLabels
    ]
      .forEach(control => control.addEventListener('input', () => this.render()));
    this.earthworkReference.addEventListener('change', () => {
      this.updateEarthworkReferenceLabel();
      this.updateCurrentSummary();
      this.render();
    });
    this.bandSelect.addEventListener('change', () => {
      this.addBandButton.disabled = !this.bandSelect.value;
    });
    this.addBandButton.addEventListener('click', () => {
      const key = this.bandSelect.value;
      if (!PROFILE_BANDS.some(band => band.key === key) ||
        this.activeBandKeys.includes(key)) return;
      this.activeBandKeys.push(key);
      this.updateBandControls();
      this.renderBands();
    });
    this.moveBandUpButton.addEventListener('click', () => this.moveSelectedBands(-1));
    this.moveBandDownButton.addEventListener('click', () => this.moveSelectedBands(1));
    this.removeBandsButton.addEventListener('click', () => {
      if (!this.selectedBandKeys.size) return;
      this.activeBandKeys = this.activeBandKeys.filter(key =>
        !this.selectedBandKeys.has(key)
      );
      this.selectedBandKeys.clear();
      this.updateBandControls();
      this.renderBands();
    });
    this.tableBody.addEventListener('change', event => {
      if (!event.target.matches('input[data-band-select]')) return;
      if (event.target.checked) {
        this.selectedBandKeys.add(event.target.dataset.bandSelect);
      } else {
        this.selectedBandKeys.delete(event.target.dataset.bandSelect);
      }
      this.updateBandControls();
    });
    this.tableHead.addEventListener('change', event => {
      if (!event.target.matches('input[data-band-select-all]')) return;
      this.selectedBandKeys.clear();
      if (event.target.checked) {
        this.activeBandKeys.forEach(key => this.selectedBandKeys.add(key));
      }
      this.tableBody.querySelectorAll('input[data-band-select]').forEach(input => {
        input.checked = this.selectedBandKeys.has(input.dataset.bandSelect);
      });
      this.updateBandControls();
    });
    this.updateEarthworkReferenceLabel();
    this.updateBandControls();
    this.verticalExaggeration.addEventListener('input', () => {
      this.updateVerticalExaggerationValue();
      this.render();
    });
    this.segmentPrevious.addEventListener('click', () => this.requestSegment(this.segmentIndex - 1));
    this.segmentNext.addEventListener('click', () => this.requestSegment(this.segmentIndex + 1));
    this.fitButton = fitButton;
    this.fitButton.addEventListener('click', () => {
      this.verticalExaggeration.value = '1';
      this.updateVerticalExaggerationValue();
      this.render();
    });
    this.updateVerticalExaggerationValue();
    this.closeButton.addEventListener('click', () => this.dialog.close());
    this.dialog.addEventListener('close', () => {
      this.requestId++;
      this.profileContext = null;
      this.currentMarker.hidden = true;
      this.currentMarkerX = null;
    });
    window.addEventListener('resize', () => {
      if (this.dialog.open) {
        this.drawChart();
      }
    });
  }

  async open({
    alignment,
    path,
    sampleTerrainAtStation,
    getDesignElevation,
    hasDesignProfile,
    currentStation,
    onProfileChanged
  }) {
    this.onProfileChanged = onProfileChanged || this.onProfileChanged;
    this.requestId++;
    if (!this.dialog.open) this.dialog.showModal();
    this.profileContext = null;
    this.samples = [];
    this.curves = [];
    this.currentStation = currentStation;
    this.currentBandStation = null;
    this.updateCurrentSummary();
    this.currentMarkerX = null;
    this.updateCurrentMarker();
    this.tableHead.replaceChildren();
    this.tableBody.replaceChildren();
    this.updateBandControls();

    const orderedPath = (path || [])
      .filter(point =>
        Number.isFinite(point.station) &&
        Number.isFinite(point.x) &&
        Number.isFinite(point.z)
      )
      .slice()
      .sort((first, second) => first.station - second.station);
    if (orderedPath.length < 2) {
      this.segmentIndex = 0;
      this.segmentCount = 0;
      this.curves = [];
      this.segmentLabel.textContent = 'Tramo --';
      this.segmentPrevious.disabled = true;
      this.segmentNext.disabled = true;
      this.title.textContent = alignment?.name || 'Alineamiento';
      this.status.textContent = 'Carga un alineamiento para generar el perfil longitudinal.';
      this.summaryRange.textContent = '--';
      this.summaryLength.textContent = '--';
      this.summaryGround.textContent = '--';
      this.summaryDesign.textContent = '--';
      this.summarySubgrade.textContent = '--';
      this.drawChart();
      return;
    }

    const start = orderedPath[0].station;
    const end = orderedPath[orderedPath.length - 1].station;
    const { designProfile, subgradeProfile, hasProfiles } = selectProfileSources(alignment);
    const profileDesignAt = station => profileElevationAt(designProfile, station);
    const fallbackDesignAt = station => {
      if (hasProfiles || !hasDesignProfile) return null;
      return finiteNumber(getDesignElevation(station));
    };
    const designReferenceAt = station =>
      profileDesignAt(station) ?? fallbackDesignAt(station);
    const designSections = sectionSurfaceSamples(
      alignment,
      isDesignSurface,
      designReferenceAt
    );
    const designAt = station =>
      profileDesignAt(station) ??
      interpolateSamples(designSections, station) ??
      fallbackDesignAt(station);
    const subgradeSections = sectionSurfaceSamples(
      alignment,
      isSubgradeSurface,
      designAt
    );
    const sectionGround = sectionGroundSamples(alignment, designAt);
    this.title.textContent = alignment.name || 'Alineamiento activo';
    const context = {
      alignment,
      fullStart: start,
      fullEnd: end,
      sampleTerrainAtStation,
      designProfile,
      subgradeProfile,
      subgradeSections,
      sectionGround
    };
    context.designAt = station =>
      profileElevationAt(context.designProfile, station) ??
      interpolateSamples(designSections, station) ??
      fallbackDesignAt(station);
    this.profileContext = context;
    this.segmentCount = Math.max(1, Math.ceil((end - start) / PROFILE_SEGMENT_LENGTH));
    await this.loadSegment(this.segmentIndexForStation(currentStation));
  }

  requestSegment(index) {
    this.loadSegment(index).catch(error => {
      console.error('Error actualizando el tramo del perfil longitudinal:', error);
      const message = error instanceof Error ? error.message : String(error);
      this.status.textContent = `No se pudo actualizar el tramo del perfil: ${message}`;
    });
  }

  async loadSegment(index) {
    const context = this.profileContext;
    if (!context || !this.segmentCount) return;
    const segmentIndex = Math.max(0, Math.min(this.segmentCount - 1, index));
    const requestId = ++this.requestId;
    this.segmentIndex = segmentIndex;
    const start = context.fullStart + segmentIndex * PROFILE_SEGMENT_LENGTH;
    const end = Math.min(context.fullEnd, start + PROFILE_SEGMENT_LENGTH);
    this.curves = (context.designProfile?.curves || [])
      .map(curve => profileVerticalCurveGeometry(context.designProfile, curve))
      .filter(curve => curve && curve.station >= start && curve.station <= end)
      .sort((first, second) => first.station - second.station);
    const stations = profileStations(context.alignment, start, end);
    this.segmentLabel.textContent =
      `Tramo ${segmentIndex + 1} de ${this.segmentCount} · ` +
      `${stationLabel(start, this.formatStation)} — ${stationLabel(end, this.formatStation)}`;
    this.segmentPrevious.disabled = segmentIndex === 0;
    this.segmentNext.disabled = segmentIndex >= this.segmentCount - 1;
    this.summaryRange.textContent =
      `${stationLabel(start, this.formatStation)} — ${stationLabel(end, this.formatStation)}`;
    this.summaryLength.textContent = `${(end - start).toFixed(2)} m`;
    this.status.textContent = `Calculando perfil longitudinal · ${stations.length} estaciones…`;
    this.samples = [];
    this.currentBandStation = null;
    this.updateCurrentSummary();
    this.tableHead.replaceChildren();
    this.tableBody.replaceChildren();
    this.updateCurrentMarker();

    const samples = [];
    const batchSize = 24;
    for (let index = 0; index < stations.length; index += batchSize) {
      if (requestId !== this.requestId) return;
      const batch = stations.slice(index, index + batchSize);
      batch.forEach(station => {
        const design = finiteNumber(context.designAt(station));
        const subgrade = profileElevationAt(context.subgradeProfile, station) ??
          interpolateSamples(context.subgradeSections, station);
        const sampledTerrain = context.sampleTerrainAtStation(station);
        const ground = Number.isFinite(sampledTerrain)
          ? sampledTerrain
          : interpolateSamples(context.sectionGround, station);
        samples.push({
          station,
          ground: finiteNumber(ground),
          design,
          subgrade: finiteNumber(subgrade)
        });
      });
      this.status.textContent =
        `Muestreando terreno natural · ${Math.min(index + batch.length, stations.length)} / ${stations.length}`;
      await new Promise(resolve => requestAnimationFrame(() => resolve()));
    }
    if (requestId !== this.requestId) return;

    this.samples = samples;
    this.renderPviEditor();
    this.updateCurrentSummary();
    const hasProfileData = samples.some(sample =>
      Number.isFinite(sample.ground) ||
      Number.isFinite(sample.design) ||
      Number.isFinite(sample.subgrade)
    );
    this.status.textContent = hasProfileData
      ? 'Perfil generado · Las cotas superiores siguen la progresiva actual.'
      : 'No se encontraron cotas de terreno, rasante o subrasante para este alineamiento.';
    this.render();
  }

  render() {
    this.drawChart();
    this.renderBands();
    this.renderPviEditor();
  }

  renderPviEditor() {
    if (!this.pviTableBody) return;
    this.pviTableBody.replaceChildren();
    const profile = this.profileContext?.designProfile;
    if (!profile?.points?.length) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 6;
      cell.textContent = 'Crea o selecciona una rasante para editar sus PVI.';
      row.append(cell);
      this.pviTableBody.append(row);
      return;
    }
    profile.points.forEach((point, index) => {
      const station = Number(point.station);
      const elevation = Number.isFinite(point.elev) ? point.elev : point.elevation;
      const curve = (profile.curves || []).find(item =>
        Math.abs(Number(item.station) - station) < 1e-6
      );
      const row = document.createElement('tr');
      row.dataset.pviIndex = String(index);
      if (this.selectedPviIndex === index) row.classList.add('is-selected');
      const label = document.createElement('th');
      label.scope = 'row';
      label.textContent = `PVI ${index + 1}${index === 0 || index === profile.points.length - 1 ? ' · extremo' : ''}`;
      row.append(label);
      const makeInput = (name, value, step, min = null) => {
        const cell = document.createElement('td');
        const input = document.createElement('input');
        input.type = 'number';
        input.dataset.pviField = name;
        input.step = step;
        input.value = Number.isFinite(value) ? String(value) : '';
        if (name === 'station' && (index === 0 || index === profile.points.length - 1)) {
          input.disabled = true;
          input.title = 'La progresiva inicial/final está fijada por el alineamiento.';
        }
        if (min !== null) input.min = String(min);
        input.setAttribute('aria-label',
          `${name === 'station' ? 'Progresiva' : name === 'elevation' ? 'Cota' : 'Longitud'} del PVI ${index + 1}`);
        cell.append(input);
        return cell;
      };
      row.append(makeInput('station', station, '0.01'));
      row.append(makeInput('elevation', elevation, '0.001'));
      const curveCell = document.createElement('td');
      const curveSelect = document.createElement('select');
      curveSelect.dataset.pviField = 'curveType';
      [
        ['none', 'Sin curva'],
        ['convex', 'Convexa'],
        ['concave', 'Cóncava']
      ].forEach(([value, text]) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = text;
        curveSelect.append(option);
      });
      curveSelect.value = curve
        ? curve.concave ? 'concave' : 'convex'
        : 'none';
      curveCell.append(curveSelect);
      row.append(curveCell);
      row.append(makeInput('curveLength', curve?.length, '0.01', 0));
      const actionCell = document.createElement('td');
      const applyButton = document.createElement('button');
      applyButton.type = 'button';
      applyButton.dataset.applyPvi = String(index);
      applyButton.textContent = 'Aplicar';
      actionCell.append(applyButton);
      row.append(actionCell);
      this.pviTableBody.append(row);
    });
  }

  applyPviEditorRow(index) {
    const profile = this.profileContext?.designProfile;
    const row = this.pviTableBody?.querySelector(`tr[data-pvi-index="${index}"]`);
    const point = profile?.points?.[index];
    if (!row || !point) return;
    const value = field => Number(row.querySelector(`[data-pvi-field="${field}"]`)?.value);
    const station = value('station');
    const elevation = value('elevation');
    const curveType = row.querySelector('[data-pvi-field="curveType"]')?.value;
    const curveLengthInput = row.querySelector('[data-pvi-field="curveLength"]');
    const curveLength = Number(curveLengthInput?.value);
    if (![station, elevation].every(Number.isFinite)) {
      this.status.textContent = 'La progresiva y la cota del PVI deben ser valores válidos.';
      return;
    }
    const previousStation = point.station;
    const previousElevation = point.elev ?? point.elevation;
    if (!moveProfilePvi(profile, index, station, elevation)) {
      this.status.textContent = 'No se pudo mover el PVI sin cruzar los PVI vecinos.';
      return;
    }
    const movedPoint = profile.points[index];
    const curve = (profile.curves || []).find(item =>
      Math.abs(Number(item.station) - previousStation) < 1e-6
    );
    if (curve) {
      curve.station = movedPoint.station;
      curve.elev = movedPoint.elev;
      curve.elevation = movedPoint.elev;
    }
    if (curveType === 'none') {
      removeProfilePviVerticalCurve(profile, index);
    } else {
      if (!Number.isFinite(curveLength) || curveLength <= 0 ||
        !setProfilePviVerticalCurve(profile, index, curveLength, curveType)) {
        point.station = previousStation;
        point.elev = previousElevation;
        point.elevation = previousElevation;
        if (curve) {
          curve.station = previousStation;
          curve.elev = previousElevation;
          curve.elevation = previousElevation;
        }
        this.status.textContent =
          'La curva debe caber entre PVI vecinos y coincidir con el sentido de las pendientes. ' +
          'Ajusta cota o usa Automática.';
        return;
      }
    }
    this.selectedPviIndex = index;
    this.onProfileChanged?.(profile);
    this.loadSegment(this.segmentIndex).catch(error =>
      console.error('Error aplicando edición numérica del PVI:', error)
    );
    this.status.textContent =
      `PVI ${index + 1} aplicado: ${stationLabel(movedPoint.station, this.formatStation)} · ` +
      `${movedPoint.elev.toFixed(3)} m.`;
  }

  updateVerticalExaggerationValue() {
    const value = Number(this.verticalExaggeration.value);
    if (this.verticalExaggerationValue) {
      this.verticalExaggerationValue.textContent =
        `${Number.isInteger(value) ? value : value.toFixed(1)}×`;
    }
  }

  updateEarthworkReferenceLabel() {
    const label = this.earthworkReference.value === 'subgrade' ? 'SUBRASANTE' : 'RASANTE';
    this.earthworkSummaryLabel.textContent = `CORTE / RELLENO A ${label}:`;
  }

  updateBandControls() {
    const availableBands = PROFILE_BANDS.filter(band =>
      !this.activeBandKeys.includes(band.key)
    );
    const selectedKey = this.bandSelect.value;
    this.bandSelect.replaceChildren();
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = availableBands.length
      ? 'Selecciona una guitarra...'
      : 'Todas las guitarras están agregadas';
    this.bandSelect.append(placeholder);
    availableBands.forEach(band => {
      const option = document.createElement('option');
      option.value = band.key;
      option.textContent = band.label;
      this.bandSelect.append(option);
    });
    if (availableBands.some(band => band.key === selectedKey)) {
      this.bandSelect.value = selectedKey;
    }
    this.bandSelect.disabled = availableBands.length === 0;
    this.addBandButton.disabled = !availableBands.length || !this.bandSelect.value;
    const activeSelectedCount = this.activeBandKeys.filter(key =>
      this.selectedBandKeys.has(key)
    ).length;
    this.removeBandsButton.disabled = activeSelectedCount === 0;
    this.moveBandUpButton.disabled = !this.canMoveSelectedBands(-1);
    this.moveBandDownButton.disabled = !this.canMoveSelectedBands(1);
    const selectAll = this.tableHead.querySelector('input[data-band-select-all]');
    if (selectAll) {
      selectAll.checked = this.activeBandKeys.length > 0 &&
        activeSelectedCount === this.activeBandKeys.length;
      selectAll.indeterminate = activeSelectedCount > 0 &&
        activeSelectedCount < this.activeBandKeys.length;
    }
  }

  canMoveSelectedBands(direction) {
    return this.activeBandKeys.some((key, index) => {
      if (!this.selectedBandKeys.has(key)) return false;
      const neighborIndex = index + direction;
      return neighborIndex >= 0 &&
        neighborIndex < this.activeBandKeys.length &&
        !this.selectedBandKeys.has(this.activeBandKeys[neighborIndex]);
    });
  }

  moveSelectedBands(direction) {
    if (!this.canMoveSelectedBands(direction)) return;
    this.activeBandKeys = moveSelectedBandKeys(
      this.activeBandKeys,
      this.selectedBandKeys,
      direction
    );
    this.updateBandControls();
    this.renderBands();
  }

  updateCurrentSummary() {
    this.summaryStation.textContent = Number.isFinite(this.currentStation)
      ? stationLabel(this.currentStation, this.formatStation)
      : '--';
    const firstStation = this.samples[0]?.station;
    const lastStation = this.samples[this.samples.length - 1]?.station;
    const sample = this.samples.length &&
      Number.isFinite(this.currentStation) &&
      this.currentStation >= firstStation &&
      this.currentStation <= lastStation
      ? profileSampleAtStation(this.samples, this.currentStation)
      : null;
    const formatElevation = value =>
      Number.isFinite(value) ? `${value.toFixed(2)} m` : '--';
    this.summaryGround.textContent = formatElevation(sample?.ground);
    this.summaryDesign.textContent = formatElevation(sample?.design);
    this.summarySubgrade.textContent = formatElevation(sample?.subgrade);
    const earthwork = sample
      ? earthworkDifference(sample, this.earthworkReference.value)
      : null;
    const earthworkType = earthwork > 0 ? 'Relleno' : earthwork < 0 ? 'Corte' : 'Nivel';
    this.summaryEarthwork.textContent = Number.isFinite(earthwork)
      ? `${earthwork > 0 ? '+' : ''}${earthwork.toFixed(2)} m (${earthworkType})`
      : '--';
    const area = this.profileContext && Number.isFinite(this.currentStation)
      ? this.getMaterialAreaAtStation(this.profileContext.alignment, this.currentStation)
      : null;
    this.summaryArea.textContent = Number.isFinite(area) ? area.toFixed(2) : '--';
  }

  segmentIndexForStation(station) {
    if (!this.profileContext || !Number.isFinite(station) || !this.segmentCount) return 0;
    const distance = Math.max(0, station - this.profileContext.fullStart);
    return Math.max(0, Math.min(
      this.segmentCount - 1,
      Math.floor(distance / PROFILE_SEGMENT_LENGTH)
    ));
  }

  setCurrentStation(station, followRoute = false) {
    this.currentStation = Number.isFinite(station) ? station : null;
    if (followRoute && Number.isFinite(this.currentStation) && this.profileContext) {
      const targetIndex = this.segmentIndexForStation(this.currentStation);
      if (targetIndex !== this.segmentIndex) this.requestSegment(targetIndex);
    }
    this.updateCurrentSummary();
    this.updateCurrentMarker();
    if (!Number.isFinite(this.currentBandStation) ||
      !Number.isFinite(this.currentStation) ||
      Math.abs(this.currentStation - this.currentBandStation) >= 0.5) {
      this.renderBands();
    }
  }

  updateCurrentMarker() {
    const first = this.samples[0]?.station;
    const last = this.samples[this.samples.length - 1]?.station;
    if (!this.dialog.open || this.samples.length < 2 ||
      !Number.isFinite(this.currentStation) ||
      !Number.isFinite(first) || !Number.isFinite(last) ||
      this.currentStation < first || this.currentStation > last) {
      this.currentMarker.hidden = true;
      this.currentTooltip.hidden = true;
      this.currentMarkerX = null;
      return;
    }

    const width = Math.max(320, this.canvas.clientWidth || 900);
    const x = Math.round((66 + (this.currentStation - first) /
      Math.max(1, last - first) * (width - 84)) * 10) / 10;
    if (this.currentMarkerX !== x) {
      this.currentMarker.style.transform = `translateX(${x}px)`;
      this.currentMarkerX = x;
    }
    const sample = profileSampleAtStation(this.samples, this.currentStation);
    const difference = earthworkDifference(sample, this.earthworkReference.value);
    const earthwork = difference > 0 ? 'Relleno' : difference < 0 ? 'Corte' : 'Nivel';
    const referenceLabel = this.earthworkReference.value === 'subgrade'
      ? 'Subrasante'
      : 'Rasante';
    const formatElevation = value => Number.isFinite(value) ? `${value.toFixed(2)} m` : '—';
    const delta = Number.isFinite(difference)
      ? `Terreno → ${referenceLabel}: Δ ${difference > 0 ? '+' : ''}${difference.toFixed(2)} m (${earthwork})`
      : 'Δ: —';
    const label = stationLabel(this.currentStation, this.formatStation);
    this.currentMarker.title = `Progresiva actual · ${label}`;
    this.currentMarker.setAttribute('aria-label', `Progresiva actual: ${label}`);
    this.currentMarker.hidden = false;
    const geometry = this.chartGeometry;
    if (!geometry) {
      this.currentTooltip.hidden = true;
      return;
    }
    const stationText = label.replace(/^Km\s*/, '');
    this.currentTooltip.textContent = [
      `PROG.: ${stationText} m`,
      `Terreno: ${formatElevation(sample.ground)}`,
      `Rasante: ${formatElevation(sample.design)}`,
      `Subrasante: ${formatElevation(sample.subgrade)}`,
      delta
    ].join('\n');
    this.currentTooltip.hidden = false;
    const tooltipWidth = this.currentTooltip.offsetWidth || Math.min(width - 16, 420);
    const tooltipHeight = this.currentTooltip.offsetHeight || 30;
    const left = Math.max(8, Math.min(width - tooltipWidth - 8, x + 12));
    const lineYPositions = [];
    if (this.showGround.checked && Number.isFinite(sample.ground)) {
      lineYPositions.push(geometry.plotTop + geometry.plotHeight / 2 -
        (sample.ground - geometry.centerElevation) * geometry.verticalScale);
    }
    if (this.showDesign.checked && Number.isFinite(sample.design)) {
      lineYPositions.push(geometry.plotTop + geometry.plotHeight / 2 -
        (sample.design - geometry.centerElevation) * geometry.verticalScale);
    }
    if (this.showSubgrade.checked && Number.isFinite(sample.subgrade)) {
      lineYPositions.push(geometry.plotTop + geometry.plotHeight / 2 -
        (sample.subgrade - geometry.centerElevation) * geometry.verticalScale);
    }
    const upperLineY = lineYPositions.length
      ? Math.min(...lineYPositions)
      : geometry.plotTop + geometry.plotHeight / 2;
    const lowerLineY = lineYPositions.length
      ? Math.max(...lineYPositions)
      : upperLineY;
    const aboveTop = upperLineY - tooltipHeight - 8;
    const belowTop = lowerLineY + 8;
    const top = aboveTop >= geometry.plotTop + 4
      ? aboveTop
      : belowTop + tooltipHeight <= geometry.plotBottom - 4
        ? belowTop
        : Math.max(
          geometry.plotTop + 4,
          Math.min(geometry.plotBottom - tooltipHeight - 4, aboveTop)
        );
    this.currentTooltip.style.left = `${left}px`;
    this.currentTooltip.style.top = `${top}px`;
  }

  pointerPosition(event) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * (this.canvas.clientWidth / rect.width),
      y: (event.clientY - rect.top) * (this.canvas.clientHeight / rect.height)
    };
  }

  setPviToolMode(mode) {
    this.pviToolMode = this.pviToolMode === mode ? null : mode;
    this.addPviButton?.setAttribute('aria-pressed',
      String(this.pviToolMode === 'add'));
    this.removePviButton?.setAttribute('aria-pressed',
      String(this.pviToolMode === 'remove'));
    this.addCurveButton?.setAttribute('aria-pressed',
      String(this.pviToolMode === 'curve'));
    this.removeCurveButton?.setAttribute('aria-pressed',
      String(this.pviToolMode === 'removeCurve'));
    this.canvas.style.cursor =
      this.pviToolMode === 'add' ? 'copy' :
      this.pviToolMode === 'remove' ? 'not-allowed' :
      this.pviToolMode === 'removeCurve' ? 'not-allowed' : 'crosshair';
    if (this.pviToolMode === 'add') {
      this.status.textContent = 'Haga clic en el perfil para agregar un PVI.';
    } else if (this.pviToolMode === 'remove') {
      this.status.textContent = 'Haga clic sobre un PVI para eliminarlo.';
    } else if (this.pviToolMode === 'curve') {
      this.status.textContent = 'Haga clic sobre un PVI para agregar una curva vertical.';
    } else if (this.pviToolMode === 'removeCurve') {
      this.status.textContent = 'Haga clic sobre un PVI para quitar su curva vertical.';
    } else {
      this.status.textContent = 'Modo PVI terminado.';
    }
  }

  async createProfileFromTerrain() {
    const context = this.profileContext;
    if (!context) {
      this.status.textContent = 'Cargue primero un alineamiento horizontal.';
      return;
    }
    const start = context.fullStart;
    const end = context.fullEnd;
    let startElevation = await context.sampleTerrainAtStation?.(start);
    let endElevation = await context.sampleTerrainAtStation?.(end);
    if (!Number.isFinite(startElevation)) {
      startElevation = this.samples.find(sample => Number.isFinite(sample.ground))?.ground;
    }
    if (!Number.isFinite(endElevation)) {
      endElevation = [...this.samples].reverse()
        .find(sample => Number.isFinite(sample.ground))?.ground;
    }
    if (!Number.isFinite(startElevation) || !Number.isFinite(endElevation)) {
      startElevation = 0;
      endElevation = 0;
      this.status.textContent =
        'Terreno sin cota disponible; perfil creado en 0.00 m. Agregue o arrastre PVI.';
    }
    const profile = createProfileFromTerrain(
      this.profileName?.value,
      start,
      end,
      startElevation,
      endElevation
    );
    context.designProfile = profile;
    context.designAt = station => profileElevationAt(profile, station);
    context.hasProfiles = true;
    assignAlignmentVerticalProfile(context.alignment, profile);
    this.status.textContent =
      `Perfil "${profile.name}" creado desde el terreno con dos PVI iniciales.`;
    this.onProfileChanged?.(profile);
    await this.loadSegment(this.segmentIndex);
  }

  handlePviPointerDown(event) {
    const position = this.pointerPosition(event);
    if (this.pviToolMode === 'curve' || this.pviToolMode === 'removeCurve') {
      if (!this.profileContext?.designProfile?.points?.length || !this.chartGeometry) return;
      const hit = findProfilePviAtPoint(
        this.profileContext.designProfile,
        this.chartGeometry,
        position.x,
        position.y
      );
      if (!hit) return;
      event.preventDefault();
      this.selectedPviIndex = hit.index;
      this.renderPviEditor();
      const profile = this.profileContext.designProfile;
      if (this.pviToolMode === 'removeCurve') {
        if (!removeProfilePviVerticalCurve(profile, hit.index)) {
          this.status.textContent = 'El PVI seleccionado no tiene curva vertical.';
          return;
        }
        this.status.textContent = 'Curva vertical eliminada.';
      } else {
        const length = Number(this.curveLength?.value);
        if (!Number.isFinite(length) || length <= 0) {
          this.status.textContent = 'La longitud de curva debe ser mayor que cero.';
          return;
        }
        const curve = setProfilePviVerticalCurve(
          profile,
          hit.index,
          length,
          this.curveType?.value || 'automatic'
        );
        if (!curve) {
          this.status.textContent =
            'La curva no cabe entre los PVI vecinos o el sentido de las pendientes no coincide. ' +
            'El tipo convexo/cóncavo lo determinan las cotas antes y después del PVI.';
          return;
        }
        this.status.textContent =
          `Curva ${curve.concave ? 'cóncava' : 'convexa'} agregada: ` +
          `L=${length.toFixed(2)} m en PVI ${stationLabel(curve.station, this.formatStation)}.`;
      }
      this.onProfileChanged?.(profile);
      this.loadSegment(this.segmentIndex).catch(error =>
        console.error('Error actualizando curva vertical:', error)
      );
      return;
    }
    if (this.pviToolMode === 'add') {
      if (!this.profileContext?.designProfile?.points?.length || !this.chartGeometry) {
        this.status.textContent = 'Primero cree el perfil vertical desde el terreno.';
        return;
      }
      event.preventDefault();
      const geometry = this.chartGeometry;
      const station = geometry.start +
        (position.x - geometry.plotLeft) / geometry.plotWidth * geometry.range;
      const elevation = geometry.centerElevation -
        (position.y - geometry.plotTop - geometry.plotHeight / 2) / geometry.verticalScale;
      const profile = this.profileContext.designProfile;
      addProfilePvi(profile, station, elevation);
      this.status.textContent =
        `PVI agregado · P=${stationLabel(station, this.formatStation)} · Cota=${elevation.toFixed(3)} m`;
      this.onProfileChanged?.(profile);
      this.loadSegment(this.segmentIndex).catch(error =>
        console.error('Error agregando PVI:', error)
      );
      return;
    }
    if (this.pviToolMode === 'remove') {
      if (!this.profileContext?.designProfile?.points?.length || !this.chartGeometry) return;
      const hit = findProfilePviAtPoint(
        this.profileContext.designProfile,
        this.chartGeometry,
        position.x,
        position.y
      );
      if (!hit) return;
      event.preventDefault();
      this.selectedPviIndex = hit.index;
      this.renderPviEditor();
      const profile = this.profileContext.designProfile;
      if (!removeProfilePvi(profile, hit.index)) {
        this.status.textContent = 'El perfil necesita al menos dos PVI.';
        return;
      }
      this.status.textContent = 'PVI eliminado.';
      this.onProfileChanged?.(profile);
      this.loadSegment(this.segmentIndex).catch(error =>
        console.error('Error eliminando PVI:', error)
      );
      return;
    }
    if (!this.profileContext?.designProfile?.points?.length || !this.chartGeometry) return;
    const hit = findProfilePviAtPoint(
      this.profileContext.designProfile,
      this.chartGeometry,
      position.x,
      position.y
    );
    if (!hit) return;
    event.preventDefault();
    this.selectedPviIndex = hit.index;
    this.renderPviEditor();
    this.canvas.setPointerCapture?.(event.pointerId);
    this.canvas.style.cursor = 'grabbing';
    this.draggedPvi = {
      index: hit.index,
      originalStation: hit.station,
      originalElevation: hit.elevation,
      pointerId: event.pointerId
    };
  }

  handlePviPointerMove(event) {
    if (!this.draggedPvi || this.draggedPvi.pointerId !== event.pointerId) {
      if (this.draggedPvi || !this.chartGeometry) return;
      const position = this.pointerPosition(event);
      const hit = findProfilePviAtPoint(
        this.profileContext?.designProfile,
        this.chartGeometry,
        position.x,
        position.y
      );
      this.canvas.style.cursor = hit ? 'grab' : 'crosshair';
      return;
    }
    const position = this.pointerPosition(event);
    const geometry = this.chartGeometry;
    const station = geometry.start +
      (position.x - geometry.plotLeft) / geometry.plotWidth * geometry.range;
    const elevation = geometry.centerElevation -
      (position.y - geometry.plotTop - geometry.plotHeight / 2) / geometry.verticalScale;
    moveProfilePvi(
      this.profileContext.designProfile,
      this.draggedPvi.index,
      station,
      elevation
    );
    const point = this.profileContext.designProfile.points[this.draggedPvi.index];
    if (point) {
      this.status.textContent =
        `PVI · P = ${stationLabel(point.station, this.formatStation)} · ` +
        `Cota = ${point.elev.toFixed(3)} m`;
    }
    this.loadSegment(this.segmentIndex).catch(error =>
      console.error('Error actualizando PVI del perfil longitudinal:', error)
    );
  }

  handlePviPointerUp(event) {
    if (!this.draggedPvi) return;
    if (event.pointerId !== undefined && this.draggedPvi.pointerId !== event.pointerId) return;
    const profile = this.profileContext?.designProfile;
    this.canvas.releasePointerCapture?.(this.draggedPvi.pointerId);
    this.canvas.style.cursor = 'crosshair';
    this.draggedPvi = null;
    if (!profile) return;
    this.status.textContent = `Perfil "${profile.name || 'Rasante'}" actualizado.`;
    this.onProfileChanged?.(profile);
  }

  drawChart() {
    const context = this.canvas.getContext('2d');
    if (!context) {
      this.status.textContent = 'Este navegador no permite dibujar el perfil longitudinal.';
      return;
    }
    const width = Math.max(320, this.canvas.clientWidth || 900);
    const groundVisible = this.showGround.checked;
    const designVisible = this.showDesign.checked;
    const subgradeVisible = this.showSubgrade.checked;
    const earthworkReference = this.earthworkReference.value;
    const earthworkReferenceVisible = earthworkReference === 'subgrade'
      ? subgradeVisible
      : designVisible;
    const earthworkVisible = this.showEarthwork.checked &&
      groundVisible &&
      earthworkReferenceVisible;
    const elevations = this.samples.flatMap(sample => [
      groundVisible ? sample.ground : null,
      designVisible ? sample.design : null,
      subgradeVisible ? sample.subgrade : null
    ]).concat(
      this.showCurveLabels.checked ? this.curves.map(curve => curve.elevation) : []
    ).filter(Number.isFinite);
    const exaggeration = Number(this.verticalExaggeration.value) || 1;
    const baseMin = elevations.length ? Math.min(...elevations) : 0;
    const baseMax = elevations.length ? Math.max(...elevations) : 0;
    const centerElevation = (baseMin + baseMax) / 2;
    const start = this.samples.length ? this.samples[0].station : 0;
    const end = this.samples.length ? this.samples[this.samples.length - 1].station : 1;
    const range = Math.max(1, end - start);
    const plotWidth = width - 84;
    const curveAnnotations = this.showCurveLabels.checked
      ? layoutCurveAnnotations(this.curves, start, range, 66, plotWidth)
      : [];
    const annotationLaneCount = curveAnnotations.reduce(
      (count, annotation) => Math.max(count, annotation.lane + 1),
      0
    );
    const chartHeaderHeight = width <= 700 ? 74 : 50;
    const plotTop = chartHeaderHeight + annotationLaneCount * CURVE_CALLOUT_LANE_HEIGHT;
    const verticalPixelsPerMeter = plotWidth / range * exaggeration;
    const requiredPlotHeight = Math.max(0.5, baseMax - baseMin) *
      verticalPixelsPerMeter * 1.08;
    const height = Math.max(
      300,
      plotTop + PROFILE_CHART_BOTTOM_MARGIN + 160,
      Math.min(2400, Math.ceil(requiredPlotHeight + plotTop + PROFILE_CHART_BOTTOM_MARGIN))
    );
    this.canvas.style.height = `${height}px`;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(width * pixelRatio);
    this.canvas.height = Math.round(height * pixelRatio);
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.fillStyle = '#121a23';
    context.fillRect(0, 0, width, height);
    if (!this.samples.length || !elevations.length) {
      this.chartGeometry = null;
      this.updateCurrentMarker();
      return;
    }

    const plot = {
      left: 66,
      right: width - 18,
      top: plotTop,
      bottom: height - PROFILE_CHART_BOTTOM_MARGIN
    };
    this.currentMarker.style.top = `${plot.top}px`;
    this.currentMarker.style.bottom = `${PROFILE_CHART_BOTTOM_MARGIN}px`;
    const plotHeight = plot.bottom - plot.top;
    const actualVerticalScale = plotWidth / range * exaggeration;
    this.chartGeometry = {
      plotTop: plot.top,
      plotBottom: plot.bottom,
      plotHeight,
      plotLeft: plot.left,
      plotWidth,
      centerElevation,
      verticalScale: actualVerticalScale,
      start,
      end,
      range
    };
    const visibleElevationRange = plotHeight / actualVerticalScale;
    const minElevation = centerElevation - visibleElevationRange / 2;
    const maxElevation = centerElevation + visibleElevationRange / 2;
    const xAt = station => plot.left + (station - start) / range * plotWidth;
    const yAt = elevation => plot.top + plotHeight / 2 -
      (elevation - centerElevation) * actualVerticalScale;

    context.font = '11px Segoe UI, sans-serif';
    context.lineWidth = 1;
    context.textAlign = 'right';
    context.textBaseline = 'middle';
    const yStep = niceStep(visibleElevationRange, 6);
    for (let value = Math.ceil(minElevation / yStep) * yStep; value <= maxElevation; value += yStep) {
      const y = yAt(value);
      context.strokeStyle = '#344351';
      context.beginPath();
      context.moveTo(plot.left, y);
      context.lineTo(plot.right, y);
      context.stroke();
      context.fillStyle = '#c1ccd6';
      context.fillText(value.toFixed(yStep < 1 ? 1 : 0), plot.left - 8, y);
    }

    const xStep = niceStep(range, Math.max(4, Math.floor(plotWidth / 90)));
    context.textAlign = 'center';
    context.textBaseline = 'top';
    const startStationLabel = stationLabel(start, this.formatStation).replace(/^Km\s*/, '');
    const endStationLabel = stationLabel(end, this.formatStation).replace(/^Km\s*/, '');
    const startLabelWidth = context.measureText(startStationLabel).width;
    const endLabelWidth = context.measureText(endStationLabel).width;
    for (let station = Math.ceil(start / xStep) * xStep; station <= end; station += xStep) {
      const x = xAt(station);
      context.strokeStyle = '#2c3946';
      context.beginPath();
      context.moveTo(x, plot.top);
      context.lineTo(x, plot.bottom);
      context.stroke();
      context.fillStyle = '#c1ccd6';
      const label = stationLabel(station, this.formatStation).replace(/^Km\s*/, '');
      const halfLabelWidth = context.measureText(label).width / 2;
      if (x - halfLabelWidth > plot.left + startLabelWidth + 6 &&
        x + halfLabelWidth < plot.right - endLabelWidth - 6) {
        context.fillText(label, x, plot.bottom + 7);
      }
    }
    context.textAlign = 'left';
    context.fillText(startStationLabel, plot.left, plot.bottom + 7);
    context.textAlign = 'right';
    context.fillText(endStationLabel, plot.right, plot.bottom + 7);

    context.save();
    context.beginPath();
    context.rect(plot.left, plot.top, plotWidth, plotHeight);
    context.clip();
    if (earthworkVisible) {
      for (let index = 1; index < this.samples.length; index++) {
        const before = this.samples[index - 1];
        const after = this.samples[index];
        const beforeReference = before[earthworkReference];
        const afterReference = after[earthworkReference];
        if (![before.ground, beforeReference, after.ground, afterReference].every(Number.isFinite)) {
          continue;
        }
        const firstDifference = before.ground - beforeReference;
        const secondDifference = after.ground - afterReference;
        const fillArea = (first, second, isCut) => {
          context.beginPath();
          context.moveTo(xAt(first.station), yAt(first.ground));
          context.lineTo(xAt(second.station), yAt(second.ground));
          context.lineTo(xAt(second.station), yAt(second[earthworkReference]));
          context.lineTo(xAt(first.station), yAt(first[earthworkReference]));
          context.closePath();
          context.fillStyle = isCut ? 'rgba(255, 133, 102, .2)' : 'rgba(67, 201, 164, .2)';
          context.fill();
        };
        if (firstDifference * secondDifference < 0) {
          const fraction = Math.abs(firstDifference) /
            (Math.abs(firstDifference) + Math.abs(secondDifference));
          const crossing = {
            station: before.station + (after.station - before.station) * fraction,
            ground: before.ground + (after.ground - before.ground) * fraction,
            [earthworkReference]: beforeReference +
              (afterReference - beforeReference) * fraction
          };
          fillArea(before, crossing, firstDifference > 0);
          fillArea(crossing, after, secondDifference > 0);
        } else {
          fillArea(before, after, firstDifference >= 0);
        }
      }
    }

    const drawSeries = (key, color) => {
      context.beginPath();
      context.strokeStyle = color;
      context.lineWidth = 2.2;
      let drawing = false;
      this.samples.forEach(sample => {
        if (!Number.isFinite(sample[key])) {
          drawing = false;
          return;
        }
        const x = xAt(sample.station);
        const y = yAt(sample[key]);
        if (drawing) context.lineTo(x, y);
        else context.moveTo(x, y);
        drawing = true;
      });
      context.stroke();
    };
    if (groundVisible) drawSeries('ground', '#78d6a0');
    if (designVisible) drawSeries('design', '#79b8ff');
    if (subgradeVisible) drawSeries('subgrade', '#d2a8ff');

    context.restore();
    if (this.showSlopeLabels.checked) {
      this.drawTangentGrades(context, xAt, yAt, plot, start);
    }
    context.strokeStyle = '#687989';
    context.lineWidth = 1;
    context.strokeRect(plot.left, plot.top, plotWidth, plotHeight);
    context.save();
    context.fillStyle = '#d2dde6';
    context.font = '11px Segoe UI, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'bottom';
    context.fillText('Progresiva', plot.left + plotWidth / 2, height - 4);
    context.translate(15, plot.top + plotHeight / 2);
    context.rotate(-Math.PI / 2);
    context.textBaseline = 'top';
    context.fillText('Cota (m)', 0, 0);
    context.restore();
    this.drawCurveAnnotations(context, curveAnnotations, xAt, yAt, plot, chartHeaderHeight);
    const profilePoints = this.profileContext?.designProfile?.points || [];
    profilePoints.forEach((point, index) => {
      if (!Number.isFinite(point.station) ||
        point.station < start || point.station > end) return;
      const elevation = Number.isFinite(point.elev) ? point.elev : point.elevation;
      if (!Number.isFinite(elevation)) return;
      const x = xAt(point.station);
      const y = yAt(elevation);
      const radius = this.selectedPviIndex === index ? 6 : 4;
      context.beginPath();
      context.moveTo(x, y - radius);
      context.lineTo(x + radius, y);
      context.lineTo(x, y + radius);
      context.lineTo(x - radius, y);
      context.closePath();
      context.fillStyle = this.selectedPviIndex === index ? '#ffd166' : '#32e6e2';
      context.fill();
      context.strokeStyle = '#14252b';
      context.lineWidth = 1;
      context.stroke();
    });
    this.updateCurrentMarker();
  }

  drawTangentGrades(context, xAt, yAt, plot, start) {
    context.save();
    context.font = '10px Segoe UI, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    const labels = [];
    for (let index = 0; index < this.curves.length - 1; index++) {
      const before = this.curves[index];
      const after = this.curves[index + 1];
      const tangentStart = before.ptvStation;
      const tangentEnd = after.pcvStation;
      const tangentLength = tangentEnd - tangentStart;
      const middleStation = (tangentStart + tangentEnd) / 2;
      if (tangentLength < 45 || middleStation < start ||
        middleStation > this.samples[this.samples.length - 1]?.station) continue;

      const sampleStartStation = Math.max(start, tangentStart, middleStation - 12);
      const sampleEndStation = Math.min(
        this.samples[this.samples.length - 1].station,
        tangentEnd,
        middleStation + 12
      );
      if (sampleEndStation <= sampleStartStation) continue;
      const sampleBefore = profileSampleAtStation(this.samples, sampleStartStation);
      const sampleAfter = profileSampleAtStation(this.samples, sampleEndStation);
      const elevationKey = Number.isFinite(sampleBefore.subgrade) &&
        Number.isFinite(sampleAfter.subgrade)
        ? 'subgrade'
        : 'design';
      if (!Number.isFinite(sampleBefore[elevationKey]) ||
        !Number.isFinite(sampleAfter[elevationKey])) continue;
      const grade = (sampleAfter[elevationKey] - sampleBefore[elevationKey]) /
        (sampleEndStation - sampleStartStation) * 100;
      const label = `S=${grade.toFixed(2)}%`;
      const x1 = xAt(sampleStartStation);
      const y1 = yAt(sampleBefore[elevationKey]);
      const x2 = xAt(sampleEndStation);
      const y2 = yAt(sampleAfter[elevationKey]);
      let angle = Math.atan2(y2 - y1, x2 - x1);
      if (angle > Math.PI / 2 || angle < -Math.PI / 2) angle += Math.PI;
      labels.push({
        x: (x1 + x2) / 2,
        y: (y1 + y2) / 2,
        angle,
        label,
        width: context.measureText(label).width + 10
      });
    }
    const laneEnds = [];
    labels.forEach(({ x, y, angle, label, width }) => {
      const left = x - width / 2;
      let lane = laneEnds.findIndex(end => left >= end + 6);
      if (lane < 0) lane = laneEnds.length;
      if (lane >= 3) return;
      laneEnds[lane] = left + width;
      const labelY = Math.max(5, Math.min(20, 10 + lane * 5));
      context.save();
      context.translate(x, y);
      context.rotate(angle);
      context.fillStyle = 'rgba(18, 26, 35, .9)';
      context.fillRect(-width / 2, labelY - 8, width, 16);
      context.fillStyle = '#e2eaf1';
      context.fillText(label, 0, labelY);
      context.restore();
    });
    context.restore();
  }

  drawCurveAnnotations(context, annotations, xAt, yAt, plot, chartHeaderHeight) {
    if (!annotations.length) return;
    const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));
    const stationText = station =>
      stationLabel(station, this.formatStation).replace(/^Km\s*/, '');
    context.save();
    context.font = '8.5px Segoe UI, sans-serif';
    context.textAlign = 'left';
    context.textBaseline = 'middle';
    annotations.forEach(({ curve, centerX, boxLeft, lane }) => {
      const boxTop = chartHeaderHeight + lane * CURVE_CALLOUT_LANE_HEIGHT;
      const boxBottom = boxTop + CURVE_CALLOUT_HEIGHT;
      const dimensionY = boxBottom + 7;
      const pcvX = clamp(xAt(curve.pcvStation), plot.left, plot.right);
      const ptvX = clamp(xAt(curve.ptvStation), plot.left, plot.right);
      const pcvY = clamp(yAt(curve.pcvElevation), plot.top, plot.bottom);
      const ptvY = clamp(yAt(curve.ptvElevation), plot.top, plot.bottom);
      const pviY = clamp(yAt(curve.elevation), plot.top, plot.bottom);
      const accent = curve.concave ? '#61c79a' : '#f0a27f';

      context.strokeStyle = '#b7c5d1';
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(pcvX, dimensionY);
      context.lineTo(pcvX, pcvY);
      context.moveTo(ptvX, dimensionY);
      context.lineTo(ptvX, ptvY);
      context.moveTo(pcvX, dimensionY);
      context.lineTo(ptvX, dimensionY);
      context.stroke();

      context.fillStyle = '#dce6ee';
      context.beginPath();
      context.moveTo(pcvX, dimensionY);
      context.lineTo(pcvX + 6, dimensionY - 3);
      context.lineTo(pcvX + 6, dimensionY + 3);
      context.closePath();
      context.fill();
      context.beginPath();
      context.moveTo(ptvX, dimensionY);
      context.lineTo(ptvX - 6, dimensionY - 3);
      context.lineTo(ptvX - 6, dimensionY + 3);
      context.closePath();
      context.fill();

      context.fillStyle = 'rgba(18, 26, 35, .96)';
      context.fillRect(boxLeft, boxTop, CURVE_CALLOUT_WIDTH, CURVE_CALLOUT_HEIGHT);
      context.strokeStyle = accent;
      context.lineWidth = 1.2;
      context.strokeRect(boxLeft, boxTop, CURVE_CALLOUT_WIDTH, CURVE_CALLOUT_HEIGHT);
      context.textAlign = 'center';
      context.fillStyle = accent;
      context.font = 'bold 9.5px Segoe UI, sans-serif';
      context.fillText(curve.concave ? 'Cóncava' : 'Convexa',
        boxLeft + CURVE_CALLOUT_WIDTH / 2, boxTop + 9);
      context.textAlign = 'left';
      context.fillStyle = '#e6edf3';
      context.font = '8.5px Segoe UI, sans-serif';
      const lines = [
        `PIV = ${stationText(curve.station)}`,
        `ELEV. = ${curve.elevation.toFixed(2)} m`,
        `PCV = ${stationText(curve.pcvStation)} · ${curve.pcvElevation.toFixed(2)}`,
        `PTV = ${stationText(curve.ptvStation)} · ${curve.ptvElevation.toFixed(2)}`,
        `LCV = ${curve.length.toFixed(2)} m · A = ${curve.gradeDifference.toFixed(2)}%`,
        `K = ${Number.isFinite(curve.k) ? curve.k.toFixed(2) : '—'} m/%`
      ];
      lines.forEach((line, index) =>
        context.fillText(line, boxLeft + 5, boxTop + 19 + index * 10.2)
      );

      context.fillStyle = accent;
      context.beginPath();
      context.moveTo(centerX, pviY - 4);
      context.lineTo(centerX + 4, pviY);
      context.lineTo(centerX, pviY + 4);
      context.lineTo(centerX - 4, pviY);
      context.closePath();
      context.fill();
    });
    context.restore();
  }

  renderBands() {
    this.tableHead.replaceChildren();
    this.tableBody.replaceChildren();
    this.updateBandControls();
    if (!this.samples.length) {
      this.currentBandStation = Number.isFinite(this.currentStation)
        ? this.currentStation
        : null;
      return;
    }
    const firstStation = this.samples[0].station;
    const lastStation = this.samples[this.samples.length - 1].station;
    const stations = [firstStation];
    for (
      let station = (Math.floor(firstStation / PROFILE_CHART_STATION_INTERVAL) + 1) *
        PROFILE_CHART_STATION_INTERVAL;
      station < lastStation;
      station += PROFILE_CHART_STATION_INTERVAL
    ) {
      stations.push(station);
    }
    if (Number.isFinite(this.currentStation) &&
      this.currentStation >= firstStation &&
      this.currentStation <= lastStation) {
      stations.push(this.currentStation);
    }
    if (lastStation - stations[stations.length - 1] > 0.01) stations.push(lastStation);
    stations.sort((first, second) => first - second);
    const uniqueStations = stations.filter((station, index, values) =>
      index === 0 || station - values[index - 1] > 0.01
    );
    const selected = uniqueStations.map(station => {
      const sample = profileSampleAtStation(this.samples, station);
      const difference = earthworkDifference(sample, this.earthworkReference.value);
      const curve = this.curves.find(item =>
        station >= item.pcvStation && station <= item.ptvStation
      );
      return {
        ...sample,
        earthwork: difference,
        cutHeight: Number.isFinite(difference) ? Math.max(0, -difference) : null,
        fillHeight: Number.isFinite(difference) ? Math.max(0, difference) : null,
        verticalGeometry: curve
          ? `${curve.concave ? 'Cóncava' : 'Convexa'} · L=${curve.length.toFixed(0)} m`
          : 'Tangente',
        horizontalGeometry: horizontalGeometryLabel(
          horizontalGeometryAtStation(this.profileContext?.alignment, station)
        ),
      };
    });
    const header = document.createElement('tr');
    const corner = document.createElement('th');
    corner.scope = 'col';
    const selectAllLabel = document.createElement('label');
    selectAllLabel.className = 'longitudinal-profile-band-select-all';
    const selectAll = document.createElement('input');
    selectAll.type = 'checkbox';
    selectAll.dataset.bandSelectAll = 'true';
    selectAll.setAttribute('aria-label', 'Seleccionar todas las guitarras');
    const cornerText = document.createElement('span');
    cornerText.textContent = 'PROGRESIVA (Km)';
    selectAllLabel.append(selectAll, cornerText);
    corner.append(selectAllLabel);
    header.append(corner);
    selected.forEach(sample => {
      const cell = document.createElement('th');
      cell.scope = 'col';
      cell.dataset.station = String(sample.station);
      cell.textContent = stationLabel(sample.station, this.formatStation);
      if (Number.isFinite(this.currentStation) &&
        Math.abs(sample.station - this.currentStation) <= 0.01) {
        cell.dataset.currentStation = 'true';
        cell.classList.add('is-current-station');
      }
      header.append(cell);
    });
    this.tableHead.append(header);

    const rows = this.activeBandKeys
      .map(key => PROFILE_BANDS.find(band => band.key === key))
      .filter(Boolean);
    rows.forEach(definition => {
      const row = document.createElement('tr');
      row.className = definition.className;
      const label = document.createElement('th');
      label.scope = 'row';
      const bandLabel = document.createElement('label');
      bandLabel.className = 'longitudinal-profile-band-label';
      const bandCheckbox = document.createElement('input');
      bandCheckbox.type = 'checkbox';
      bandCheckbox.dataset.bandSelect = definition.key;
      bandCheckbox.checked = this.selectedBandKeys.has(definition.key);
      bandCheckbox.setAttribute('aria-label', `Seleccionar ${definition.label}`);
      const bandName = document.createElement('span');
      bandName.textContent = definition.key === 'earthwork'
        ? `ALTURA CORTE / RELLENO A ${
          this.earthworkReference.value === 'subgrade' ? 'SUBRASANTE' : 'RASANTE'
        } (m)`
        : definition.label;
      bandLabel.append(bandCheckbox, bandName);
      label.append(bandLabel);
      row.append(label);
      selected.forEach(sample => {
        const cell = document.createElement('td');
        cell.dataset.station = String(sample.station);
        if (Number.isFinite(this.currentStation) &&
          Math.abs(sample.station - this.currentStation) <= 0.01) {
          cell.classList.add('is-current-station');
        }
        const value = sample[definition.key];
        if (Number.isFinite(value)) {
          cell.textContent = definition.key === 'earthwork'
            ? `${value > 0 ? '+' : ''}${value.toFixed(2)}`
            : definition.key === 'slope'
              ? value.toFixed(2)
              : value.toFixed(2);
        } else {
          cell.textContent = typeof value === 'string' ? value : '—';
        }
        row.append(cell);
      });
      this.tableBody.append(row);
    });
    this.updateBandControls();
    this.currentBandStation = Number.isFinite(this.currentStation)
      ? this.currentStation
      : null;
    const currentHeader = this.tableHead.querySelector('th[data-current-station]');
    const wrapper = this.tableHead.closest('.longitudinal-profile-table-wrap');
    const cornerCell = this.tableHead.rows[0]?.cells[0];
    if (!currentHeader || !wrapper || !cornerCell ||
      wrapper.clientWidth <= cornerCell.getBoundingClientRect().width) return;
    const wrapperRect = wrapper.getBoundingClientRect();
    const headerRect = currentHeader.getBoundingClientRect();
    const visibleLeft = wrapperRect.left + cornerCell.getBoundingClientRect().width + 4;
    const visibleRight = wrapperRect.right - 4;
    if (headerRect.left < visibleLeft) {
      wrapper.scrollLeft -= visibleLeft - headerRect.left;
    } else if (headerRect.right > visibleRight) {
      wrapper.scrollLeft += headerRect.right - visibleRight;
    }
  }
}
