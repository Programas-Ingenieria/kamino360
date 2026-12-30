import {
  parseLandXML,
  resampleCrossSectionsAtInterval,
  sampleProfileAtStation
} from './landxml-parser.js?v=20261228-corridor-shape-detection-1';
export { parseLandXML, corridorComponentStyles };
export { resampleCrossSectionsAtInterval };

import * as THREE from 'three';
import {
  addMarkingRibbons,
  DEFAULT_EDGE_INSET,
  MARKING_COLORS,
  resolveRoadMarkingSpec,
  roadMarkingPathFromSamples
} from './markings.js?v=20261225-point-code-normative-style-1';

function connectedFaceGroups(faces) {
  const parent = new Int32Array(faces.length);
  for (let i = 0; i < parent.length; i++) parent[i] = i;
  const find = index => {
    while (parent[index] !== index) {
      parent[index] = parent[parent[index]];
      index = parent[index];
    }
    return index;
  };
  const union = (a, b) => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent[rootB] = rootA;
  };
  const edgeOwner = new Map();
  faces.forEach((face, faceIndex) => {
    const [a, b, c] = face;
    [[a, b], [b, c], [c, a]].forEach(([u, v]) => {
      const key = u < v ? `${u},${v}` : `${v},${u}`;
      const owner = edgeOwner.get(key);
      if (owner === undefined) edgeOwner.set(key, faceIndex);
      else union(faceIndex, owner);
    });
  });
  const groups = new Map();
  faces.forEach((face, faceIndex) => {
    const root = find(faceIndex);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(faceIndex);
  });
  return Array.from(groups.values());
}

function groupStats(group, faces, points) {
  const used = new Set();
  group.forEach(faceIndex => faces[faceIndex].slice(0, 3).forEach(index => used.add(index)));
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  let cx = 0, cy = 0;
  used.forEach(index => {
    const point = points[index];
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
    cx += point.x;
    cy += point.y;
  });
  const count = Math.max(used.size, 1);
  return {
    faces: group.length,
    points: used.size,
    center: { x: cx / count, y: cy / count },
    radius: Math.hypot(maxX - minX, maxY - minY) * 0.5
  };
}

export function surfaceModelOrigin(surface) {
  const points = surface.points || [];
  if (!points.length) return { x: 0, y: 0, elevation: 0 };
  const origin = points.reduce((sum, point) => {
    sum.x += point.x;
    sum.y += point.y;
    sum.elevation += point.z;
    return sum;
  }, { x: 0, y: 0, elevation: 0 });
  origin.x /= points.length;
  origin.y /= points.length;
  origin.elevation /= points.length;
  origin.xIsNorthing = Math.abs(origin.x) > 1000000 &&
    Math.abs(origin.y) < 1000000;
  return origin;
}

export function horizontalToScene(point, origin) {
  const swapAxes = Boolean(origin?.xIsNorthing);
  const easting = swapAxes ? point.y : point.x;
  const northing = swapAxes ? point.x : point.y;
  const originEasting = swapAxes ? origin.y : origin.x;
  const originNorthing = swapAxes ? origin.x : origin.y;
  return {
    x: easting - originEasting,
    z: originNorthing - northing
  };
}

export function surfaceToMesh(surface, vertExag = 1, modelOrigin = null, options = {}) {
  const points = surface.points || [];
  const faces = surface.faces || [];
  const validFaces = faces.filter(face =>
    Array.isArray(face) &&
    face.length >= 3 &&
    face.slice(0, 3).every(index => Number.isInteger(index) && index >= 0 && index < points.length)
  );
  const edgeLength = (a, b) => Math.hypot(points[a].x - points[b].x, points[a].y - points[b].y);
  let filteredFaces = validFaces;
  if (!surface.hasHiddenFaces) {
    const edgeLengths = [];
    validFaces.forEach(face => {
      edgeLengths.push(
        edgeLength(face[0], face[1]),
        edgeLength(face[1], face[2]),
        edgeLength(face[2], face[0])
      );
    });
    edgeLengths.sort((a, b) => a - b);
    const edgeLimit = edgeLengths.length
      ? edgeLengths[Math.floor((edgeLengths.length - 1) * 0.99)] * 2
      : Infinity;
    filteredFaces = validFaces.filter(face =>
      edgeLength(face[0], face[1]) <= edgeLimit &&
      edgeLength(face[1], face[2]) <= edgeLimit &&
      edgeLength(face[2], face[0]) <= edgeLimit
    );
  }
  let renderFaces = filteredFaces;
  let farGroups = [];
  let visibleFaceCount = renderFaces.length;
  if (filteredFaces.length > 1) {
    const groups = connectedFaceGroups(filteredFaces);
    if (groups.length > 1) {
      const stats = groups.map(group => groupStats(group, filteredFaces, points));
      const mainIndex = stats.reduce((best, stat, index) => stat.faces > stats[best].faces ? index : best, 0);
      const main = stats[mainIndex];
      const farDistance = Math.max(500, main.radius * 3);
      const nearbyGroups = [];
      groups.forEach((group, index) => {
        if (index === mainIndex) return;
        const distance = Math.hypot(
          stats[index].center.x - main.center.x,
          stats[index].center.y - main.center.y
        );
        if (distance > farDistance) farGroups.push({ group, distance });
        else nearbyGroups.push(group);
      });
      if (farGroups.length) {
        const ordered = [groups[mainIndex], ...nearbyGroups, ...farGroups.map(item => item.group)];
        renderFaces = [];
        ordered.forEach(group => group.forEach(faceIndex => renderFaces.push(filteredFaces[faceIndex])));
        visibleFaceCount = groups[mainIndex].length +
          nearbyGroups.reduce((sum, group) => sum + group.length, 0);
      } else {
        farGroups = [];
      }
    }
  }
  const usedPointIndices = new Set();
  renderFaces.forEach(face => face.slice(0, 3).forEach(index => usedPointIndices.add(index)));
  const renderPoints = renderFaces.length
    ? Array.from(usedPointIndices, index => points[index])
    : points;
  const renderIndex = new Map(Array.from(usedPointIndices, (index, i) => [index, i]));
  const renderIndices = [];
  renderFaces.forEach(face => {
    renderIndices.push(renderIndex.get(face[0]), renderIndex.get(face[1]), renderIndex.get(face[2]));
  });
  let cx = 0, cy = 0, cz = 0;
  renderPoints.forEach(p => { cx += p.x; cy += p.y; cz += p.z; });
  if (renderPoints.length > 0) { cx /= renderPoints.length; cy /= renderPoints.length; cz /= renderPoints.length; }
  if (modelOrigin) {
    const swapAxes = Boolean(modelOrigin.xIsNorthing);
    cx = swapAxes ? modelOrigin.y : modelOrigin.x;
    cy = swapAxes ? modelOrigin.x : modelOrigin.y;
    cz = modelOrigin.elevation;
  }
  let minElevation = Infinity;
  let maxElevation = -Infinity;
  const elevationPoints = farGroups.length
    ? (() => {
      const visiblePoints = new Set();
      renderFaces.slice(0, visibleFaceCount)
        .forEach(face => face.slice(0, 3).forEach(index => visiblePoints.add(index)));
      return Array.from(visiblePoints, index => points[index]);
    })()
    : renderPoints;
  elevationPoints.forEach(p => {
    minElevation = Math.min(minElevation, p.z);
    maxElevation = Math.max(maxElevation, p.z);
  });
  const elevationRange = Math.max(maxElevation - minElevation, 1);
  const surfaceTexture = options.terrainTexture
    ? componentSurfaceTexture('natural-ground')
    : null;
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(renderPoints.length * 3);
  const colors = new Float32Array(renderPoints.length * 3);
  const uvs = surfaceTexture ? new Float32Array(renderPoints.length * 2) : null;
  const low = new THREE.Color(0x6f7f45);
  const mid = new THREE.Color(0x91a85d);
  const high = new THREE.Color(0xc7bea1);
  renderPoints.forEach((p, i) => {
    const swapAxes = Boolean(modelOrigin?.xIsNorthing);
    const easting = swapAxes ? p.y : p.x;
    const northing = swapAxes ? p.x : p.y;
    pos[i*3] = easting - cx;
    pos[i*3+1] = (p.z - cz) * vertExag;
    pos[i*3+2] = cy - northing;
    const t = THREE.MathUtils.clamp((p.z - minElevation) / elevationRange, 0, 1);
    const color = t < 0.65
      ? low.clone().lerp(mid, t / 0.65)
      : mid.clone().lerp(high, (t - 0.65) / 0.35);
    colors[i*3] = color.r;
    colors[i*3+1] = color.g;
    colors[i*3+2] = color.b;
    if (uvs) {
      uvs[i*2] = pos[i*3] / 12;
      uvs[i*2+1] = pos[i*3+2] / 12;
    }
  });
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  if (uvs) geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (renderIndices.length > 0) {
    geo.setIndex(renderIndices);
  }
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    map: surfaceTexture,
    bumpMap: surfaceTexture ? componentBumpTexture('natural-ground') : null,
    bumpScale: surfaceTexture ? 0.055 : 0,
    vertexColors: !surfaceTexture,
    roughness: 0.78,
    metalness: 0.02,
    side: THREE.DoubleSide
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = surface.name || 'Superficie LandXML';
  mesh.userData.source = 'LandXML TIN';
  mesh.userData.coordinateOrigin = { x: cx, y: cy };
  mesh.userData.coordinateElevation = cz;
  mesh.userData.filteredTriangles = faces.length - renderFaces.length;
  if (farGroups.length && visibleFaceCount > 0) {
    const mainIndexCount = visibleFaceCount * 3;
    geo.setDrawRange(0, mainIndexCount);
    const mainBox = new THREE.Box3();
    for (let i = 0; i < mainIndexCount; i++) {
      const vertex = renderIndices[i];
      mainBox.expandByPoint(new THREE.Vector3(pos[vertex * 3], pos[vertex * 3 + 1], pos[vertex * 3 + 2]));
    }
    mesh.userData.mainBox = mainBox;
    mesh.userData.mainIndexCount = mainIndexCount;
    mesh.userData.totalIndexCount = renderIndices.length;
    mesh.userData.islandCount = farGroups.length;
    mesh.userData.islandFaces = renderIndices.length / 3 - visibleFaceCount;
    mesh.userData.islandDistance = Math.max(...farGroups.map(item => item.distance));
  }
  if (surfaceTexture) mesh.userData.materialDescription = 'Textura de terreno de la biblioteca local';
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  return mesh;
}

export function alignmentToPoints(alignment, vertExag = 1, modelOrigin = alignmentModelOrigin(alignment)) {
  const pts = alignment.points;
  const origin = modelOrigin;
  const swapAxes = Boolean(origin?.xIsNorthing);
  const originEasting = swapAxes ? origin.y : origin.x;
  const originNorthing = swapAxes ? origin.x : origin.y;
  const scenePoint = (p, elevation) => {
    const point = new THREE.Vector3(
      (swapAxes ? p.y : p.x) - originEasting,
      (elevation - origin.elevation) * vertExag,
      originNorthing - (swapAxes ? p.x : p.y)
    );
    point.station = p.station;
    return point;
  };
  if (alignment.externalProfile?.points?.length) {
    return pts.map(p => {
      const station = Number.isFinite(p.station) ? p.station : alignment.stationStart;
      const point = scenePoint(p, profileElevationAt(alignment, station));
      point.station = station;
      return point;
    });
  }

  const profiles = (alignment.crossSections || []).map(section => {
    const surface = section.surfaces.find(item => !item.relative && /corredor general/i.test(item.name))
      || section.surfaces.find(item => !item.relative && /terreno natural|natural ground/i.test(item.name));
    if (!surface) return null;
    const ordered = surface.points.slice().sort((a, b) => a.offset - b.offset);
    let next = ordered.findIndex(point => point.offset >= 0);
    if (next < 0) next = ordered.length - 1;
    const a = ordered[Math.max(0, next - 1)];
    const b = ordered[next];
    const span = b.offset - a.offset;
    const t = span > 0 ? THREE.MathUtils.clamp(-a.offset / span, 0, 1) : 0;
    return {
      station: section.station,
      elevation: surface.relative
        ? profileElevationAt(alignment, section.station) + THREE.MathUtils.lerp(a.elevation, b.elevation, t)
        : THREE.MathUtils.lerp(a.elevation, b.elevation, t)
    };
  }).filter(Boolean).sort((a, b) => a.station - b.station);

  if (profiles.length) {
    const elevationAt = station => {
      let next = profiles.findIndex(point => point.station >= station);
      if (next < 0) next = profiles.length - 1;
      const a = profiles[Math.max(0, next - 1)];
      const b = profiles[next];
      const span = b.station - a.station;
      const t = span > 0 ? THREE.MathUtils.clamp((station - a.station) / span, 0, 1) : 0;
      return THREE.MathUtils.lerp(a.elevation, b.elevation, t);
    };
    return pts.map(p => {
      const station = Number.isFinite(p.station) ? p.station : alignment.stationStart;
      const point = scenePoint(p, elevationAt(station));
      point.station = station;
      return point;
    });
  }

  if (designProfile(alignment)?.points?.length) {
    return pts.map(p => {
      const station = Number.isFinite(p.station) ? p.station : alignment.stationStart;
      const point = scenePoint(p, profileElevationAt(alignment, station));
      point.station = station;
      return point;
    });
  }

  return pts.map(p => {
    return scenePoint(p, p.z);
  });
}

export function profileToPoints(profile) {
  return profile.points.map(p => ({ station: p.station, elev: p.elev }));
}

function designProfile(alignment) {
  if (alignment.corridorReferenceProfile?.points?.length) {
    return alignment.corridorReferenceProfile;
  }
  if (alignment.externalProfile?.points?.length) return alignment.externalProfile;
  const profiles = alignment.profiles || [];
  return profiles.find(profile => /rs|rasante|design|proyecto/i.test(profile.name)) || profiles[0];
}

export function profileElevationAt(alignment, station) {
  return sampleProfileAtStation(designProfile(alignment), station) ?? 0;
}

export function alignmentModelOrigin(alignment) {
  const points = alignment.points || [];
  const count = Math.max(points.length, 1);
  const origin = points.reduce((sum, point) => {
    sum.x += point.x;
    sum.y += point.y;
    return sum;
  }, { x: 0, y: 0, elevation: 0 });
  origin.x /= count;
  origin.y /= count;
  origin.xIsNorthing = Math.abs(origin.x) > 1000000 &&
    Math.abs(origin.y) < 1000000;

  const natural = [];
  (alignment.crossSections || []).forEach(section => {
    section.surfaces.forEach(surface => {
      if (!/terreno natural|natural ground|existing ground/i.test(surface.name)) return;
      surface.points.forEach(point => natural.push(point.elevation));
    });
  });
  origin.elevation = natural.length
    ? natural.reduce((sum, elevation) => sum + elevation, 0) / natural.length
    : (designProfile(alignment)?.points || []).reduce((sum, point, _, points) => sum + point.elev / points.length, 0);
  return origin;
}

const WALL_PANEL_LENGTH_METERS = 2;
const WALL_PANEL_HEIGHT_METERS = 1;
let wallTexture = null;
const componentTextures = new Map();
let corridorAsphaltTexture = null;

export function setCorridorAsphaltTexture(texture) {
  corridorAsphaltTexture = texture || null;
  componentTextures.delete('asphalt');
}

function wallSurfaceTexture() {
  if (wallTexture) return wallTexture;
  if (typeof document === 'undefined') {
    wallTexture = headlessTexture();
    return wallTexture;
  }

  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No se pudo crear la textura del muro.');

  const width = canvas.width;
  const height = canvas.height;
  const gradient = context.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, '#adb0aa');
  gradient.addColorStop(0.5, '#929793');
  gradient.addColorStop(1, '#777e7a');
  context.fillStyle = gradient;
  context.fillRect(0, 0, width, height);
  let seed = 17;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let i = 0; i < 14000; i++) {
    const tone = Math.floor(95 + random() * 90);
    context.fillStyle = `rgba(${tone},${tone},${tone},${0.05 + random() * 0.16})`;
    context.fillRect(random() * width, random() * height, 1 + random() * 2, 1 + random() * 3);
  }
  for (let i = 0; i < 90; i++) {
    const x = random() * width;
    context.strokeStyle = `rgba(48,53,50,${0.07 + random() * 0.09})`;
    context.lineWidth = 1.5 + random() * 1.5;
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x + (random() - 0.5) * 8, height);
    context.stroke();
  }

  context.strokeStyle = 'rgba(47,52,49,0.48)';
  context.lineWidth = 4;
  context.strokeRect(1, 1, width - 2, height - 2);
  context.strokeStyle = 'rgba(242,243,238,0.52)';
  context.lineWidth = 2;
  context.strokeRect(4, 4, width - 8, height - 8);
  context.strokeStyle = 'rgba(53,58,55,0.25)';
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(0, height / 2);
  context.lineTo(width, height / 2);
  context.stroke();

  [[92, 82], [420, 82], [92, 190], [420, 190]].forEach(([x, y]) => {
    context.fillStyle = 'rgba(45,49,47,0.58)';
    context.beginPath();
    context.arc(x, y, 5, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = 'rgba(223,225,220,0.55)';
    context.beginPath();
    context.arc(x - 1, y - 1, 1.6, 0, Math.PI * 2);
    context.fill();
  });

  wallTexture = new THREE.CanvasTexture(canvas);
  wallTexture.wrapS = THREE.RepeatWrapping;
  wallTexture.wrapT = THREE.RepeatWrapping;
  wallTexture.colorSpace = THREE.SRGBColorSpace;
  return wallTexture;
}

const componentTextureSeeds = {
  asphalt: 113,
  'asphalt-weathered': 114,
  'asphalt-new': 115,
  'asphalt-floor': 116,
  'asphalt-snow': 117,
  'sidewalk-concrete': 118,
  'flowing-water': 119,
  base: 23,
  subbase: 31,
  subgrade: 37,
  aggregate: 23,
  'compacted-gravel': 24,
  'river-gravel': 25,
  'sandy-gravel': 26,
  sand: 27,
  'natural-soil': 28,
  concrete: 41,
  'rigid-concrete-pavement': 1441,
  'concrete-floor': 42,
  'concrete-painted': 44,
  'concrete-moss': 45,
  'concrete-debris': 46,
  'concrete-gravel': 47,
  'concrete-rock': 48,
  'concrete-terrazzo': 49,
  'concrete-stone': 50,
  stucco: 51,
  plaster: 52,
  'red-soil': 54,
  'mossy-cobblestone': 55,
  'sandy-gravel-2': 56,
  'coast-sand': 57,
  'bicolour-gravel': 58,
  'pebble-floor': 59,
  'rock-tile': 60,
  'river-pebbles': 61,
  'shell-gravel': 62,
  'snow-floor': 63,
  'grass-ground': 64,
  ceramic: 43,
  solado: 97,
  'natural-ground': 53,
  grass: 71,
  rock: 89,
  'gabion-cage': 223,
  'gabion-rock': 225,
  riprap: 227,
  earth: 67,
  'borrow-earth': 79,
  afirmado: 127,
  brick: 131,
  'black-earth': 137,
  'red-earth': 139,
  'pool-mosaic': 149,
  wood: 151,
  water: 107,
  'grass-dense': 73,
  'grass-dry': 75,
  'grass-short': 77,
  'bamboo-wood': 161,
  'bark': 163,
  'blue-metal': 167,
  'blue-plaster': 169,
  'wooden-floor': 171,
  'cliff-rock': 173,
  'defense-wall': 175,
  'wood-floor': 177,
  'farm-soil': 179,
  'flamed-wood': 181,
  'ganges-pebbles': 183,
  'gravel-floor-2': 185,
  'gravel-floor-3': 187,
  'gravel-floor-4': 189,
  'gravelly-sand': 191,
  'gray-rocks': 193,
  'green-rust-metal': 195,
  'camphor-bark': 197,
  'leaf-gravel': 199,
  'leafy-grass': 201,
  'flour': 203,
  'marble-cliff': 205,
  'rusty-metal-grate': 207,
  'metal-plate': 209,
  'moon-dusted': 211,
  'moon-flat': 213,
  'old-mosaic': 215,
  'wood-osb': 217,
  'stone-wall-02': 219,
  'plaster-wall': 221,
  'plaster-wall-03': 223,
  'rock-01': 225,
  'rock-wall': 227,
  'rocks-ground': 229,
  'rocky-terrain': 231,
  'rosewood': 233,
  'rusty-metal': 235,
  'brown-tile': 237,
  'parquet': 239,
  'patterned-pavers': 241,
  'white-stucco-02': 243,
  'withered-grass': 245,
  'worn-mossy-plaster': 247
};

const polyHavenTextureFiles = {
  cobblestone: 'cobblestone_05',
  'concrete-pavers': 'concrete_pavers_02',
  'brick-pavement': 'brick_pavement_04',
  'stone-wall': 'stone_wall',
  'concrete-pavement': 'concrete_pavement_02',
  'clay-roof-tiles': 'clay_roof_tiles'
};

const suppliedSurfaceTextureFiles = {
  'natural-ground': 'miu_grass_diff_1k.jpg',
  asphalt: 'miu_asphalt_new_diff_1k.jpg',
  'asphalt-weathered': 'miu_asphalt_02_diff_4k.jpg',
  'asphalt-floor': 'miu_asphalt_floor_diff_4k.jpg',
  'asphalt-snow': 'miu_asphalt_snow_diff_4k.jpg',
  base: 'miu_gravel_floor_04_diff_4k.jpg',
  subbase: 'miu_gravel_floor_02_diff_4k.jpg',
  subgrade: 'miu_soil_diff_1k.jpg',
  aggregate: 'miu_gravel_compacted_diff_1k.jpg',
  'compacted-gravel': 'miu_gravel_compacted_diff_1k.jpg',
  'river-gravel': 'miu_river_gravel_diff_1k.jpg',
  'sandy-gravel': 'miu_gravel_sandy_diff_1k.jpg',
  sand: 'miu_sand_diff_1k.jpg',
  'natural-soil': 'miu_soil_diff_1k.jpg',
  concrete: 'miu_concrete_diff_1k.jpg',
  'concrete-floor': 'miu_concrete_floor_01_diff_4k.jpg',
  'concrete-painted': 'miu_painted_concrete_02_diff_4k.jpg',
  'concrete-moss': 'miu_concrete_moss_diff_4k.jpg',
  'concrete-debris': 'miu_concrete_debris_diff_4k.jpg',
  'concrete-gravel': 'miu_gravel_embedded_concrete_diff_4k.jpg',
  'concrete-gravel-2': 'miu_gravel_embedded_concrete_02_diff_4k.jpg',
  'concrete-rock': 'miu_rock_embedded_concrete_diff_4k.jpg',
  'concrete-terrazzo': 'miu_terrazzo_tiles_diff_4k.jpg',
  'concrete-stone': 'miu_stone_tiles_02_diff_4k.jpg',
  plaster: 'miu_plastered_wall_05_diff_4k.jpg',
  stucco: 'miu_white_stucco_diff_4k.jpg',
  'red-soil': 'miu_red_dirt_mud_01_diff_4k.jpg',
  'mossy-cobblestone': 'miu_mossy_cobblestone_diff_4k.jpg',
  'sandy-gravel-2': 'miu_sandy_gravel_02_diff_4k.jpg',
  'coast-sand': 'miu_coast_sand_05_diff_4k.jpg',
  'bicolour-gravel': 'miu_bicolour_gravel_diff_4k.jpg',
  'pebble-floor': 'miu_multicolored_pebble_floor_diff_4k.jpg',
  'rock-tile': 'miu_rock_tile_floor_diff_4k.jpg',
  'river-pebbles': 'miu_dry_river_pebbles_diff_4k.jpg',
  'shell-gravel': 'miu_shell_floor_01_diff_4k.jpg',
  'snow-floor': 'miu_snow_floor_diff_4k.jpg',
  'grass-ground': 'miu_grass_ground_diff_4k.jpg',
  afirmado: 'miu_gravel_sandy_diff_1k.jpg',
  earth: 'miu_soil_diff_1k.jpg',
  'borrow-earth': 'miu_gravel_sandy_diff_1k.jpg',
  'red-earth': 'miu_red_earth_diff_1k.jpg',
  grass: 'miu_grass_diff_1k.jpg',
  'grass-short': 'miu_grass_sparse_diff_1k.jpg',
  'grass-dense': 'miu_grass_dense_diff_1k.jpg',
  'grass-dry': 'miu_grass_dry_diff_1k.jpg',
  rock: 'miu_rock_terrain_diff_1k.jpg',
  'bamboo-wood': 'miu_bamboo_veneer_diff_4k.jpg',
  bark: 'miu_bark_brown_02_diff_4k.jpg',
  'blue-metal': 'miu_blue_metal_plate_diff_4k.jpg',
  'blue-plaster': 'miu_blue_plaster_wall_diff_4k.jpg',
  'brown-tile': 'miu_brown_floor_tiles_diff_4k.jpg',
  'cliff-rock': 'miu_cliff_side_diff_4k.jpg',
  'defense-wall': 'miu_defense_wall_diff_4k.jpg',
  parquet: 'miu_diagonal_parquet_diff_4k.jpg',
  'farm-soil': 'miu_farm_soil_diff_4k.jpg',
  'flamed-wood': 'miu_flamed_black_veneer_diff_4k.jpg',
  'ganges-pebbles': 'miu_ganges_river_pebbles_diff_4k.jpg',
  'gravel-floor-2': 'miu_gravel_floor_02_diff_4k.jpg',
  'gravel-floor-3': 'miu_gravel_floor_03_diff_4k.jpg',
  'gravel-floor-4': 'miu_gravel_floor_04_diff_4k.jpg',
  'gravelly-sand': 'miu_gravelly_sand_diff_4k.jpg',
  'gray-rocks': 'miu_gray_rocks_diff_4k.jpg',
  riprap: 'miu_gray_rocks_diff_4k.jpg',
  'green-rust-metal': 'miu_green_metal_rust_diff_4k.jpg',
  'gabion-cage': 'miu_gray_rocks_diff_4k.jpg',
  'camphor-bark': 'miu_japanese_camphor_bark_diff_4k.jpg',
  'leaf-gravel': 'miu_leaf_scattered_gravel_diff_4k.jpg',
  'leafy-grass': 'miu_leafy_grass_diff_4k.jpg',
  flour: 'miu_macro_flour_diff_4k.jpg',
  'marble-cliff': 'miu_marble_cliff_05_diff_4k.jpg',
  'rusty-metal-grate': 'miu_metal_grate_rusty_diff_4k.jpg',
  'metal-plate': 'miu_metal_plate_diff_4k.jpg',
  'moon-dusted': 'miu_moon_dusted_02_diff_4k.jpg',
  'moon-flat': 'miu_moon_flat_macro_01_diff_4k.jpg',
  'old-mosaic': 'miu_old_mosaic_floor_diff_4k.jpg',
  'wood-osb': 'miu_oriented_strand_board_diff_4k.jpg',
  'patterned-pavers': 'miu_patterned_concrete_pavers_03_diff_4k.jpg',
  'stone-wall-02': 'miu_plaster_stone_wall_02_diff_4k.jpg',
  'plaster-wall': 'miu_plastered_wall_03_diff_4k.jpg',
  'plaster-wall-05': 'miu_plastered_wall_05_diff_4k.jpg',
  'rock-01': 'miu_rock_01_diff_4k.jpg',
  'rock-wall': 'miu_rock_wall_17_diff_4k.jpg',
  'rocks-ground': 'miu_rocks_ground_01_diff_4k.jpg',
  'rocky-terrain': 'miu_rocky_terrain_03_diff_4k.jpg',
  rosewood: 'miu_rosewood_veneer1_diff_4k.jpg',
  'rusty-metal': 'miu_rusty_metal_diff_4k.jpg',
  'leafy-grass': 'miu_leafy_grass_diff_4k.jpg',
  'sparse-grass': 'miu_sparse_grass_diff_4k.jpg',
  'defense-wall': 'miu_defense_wall_diff_4k.jpg',
  'farm-soil': 'miu_farm_soil_diff_4k.jpg',
  'white-stucco-02': 'miu_white_stucco_02_diff_4k.jpg',
  'withered-grass': 'miu_withered_grass_diff_4k.jpg',
  'worn-mossy-plaster': 'miu_worn_mossy_plasterwall_diff_4k.jpg'
};
function textureRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function drawGabionMesh(context, width, height) {
  const radius = width / 45;
  const columnStep = radius * 1.5;
  const rowStep = radius * Math.sqrt(3);
  const columns = Math.round(width / columnStep);
  const rows = Math.round(height / rowStep);
  const drawWire = (color, lineWidth, offset) => {
    context.save();
    context.translate(offset, offset);
    context.strokeStyle = color;
    context.lineWidth = lineWidth;
    for (let column = -1; column <= columns; column++) {
      for (let row = -1; row <= rows; row++) {
        const centerX = (column + 0.5) * columnStep;
        const centerY = (row + 0.5) * rowStep +
          (Math.abs(column) % 2) * rowStep / 2;
        context.beginPath();
        for (let point = 0; point < 6; point++) {
          const angle = point * Math.PI / 3;
          const x = centerX + radius * Math.cos(angle);
          const y = centerY + radius * Math.sin(angle);
          if (point === 0) context.moveTo(x, y);
          else context.lineTo(x, y);
        }
        context.closePath();
        context.stroke();
      }
    }
    context.restore();
  };
  drawWire('rgba(24,28,29,0.86)', 2.8, 0);
  drawWire('rgba(165,179,183,0.94)', 1.15, -0.65);
  drawWire('rgba(240,245,243,0.76)', 0.45, -1.15);
}

const headlessTexture = (() => {
  let texture = null;
  return () => {
    if (!texture) {
      texture = new THREE.Texture();
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
    }
    return texture;
  };
})();

function componentSurfaceTexture(family) {
  if (componentTextures.has(family)) return componentTextures.get(family);
  if (family === 'asphalt' && corridorAsphaltTexture) {
    componentTextures.set(family, corridorAsphaltTexture);
    return corridorAsphaltTexture;
  }
  if (typeof document === 'undefined') {
    componentTextures.set(family, headlessTexture());
    return componentTextures.get(family);
  }

  const suppliedAsset = suppliedSurfaceTextureFiles[family];
  if (suppliedAsset) {
    const url = `assets/textures/${suppliedAsset}`;
    if (family === 'sidewalk-concrete') {
      const canvas = document.createElement('canvas');
      canvas.width = 1024;
      canvas.height = 1024;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('No se pudo crear la textura de vereda.');
      const texture = new THREE.CanvasTexture(canvas);
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.anisotropy = 8;
      texture.colorSpace = THREE.SRGBColorSpace;
      new THREE.TextureLoader().load(url, source => {
        context.drawImage(source.image, 0, 0, canvas.width, canvas.height);
        context.lineCap = 'butt';
        [0, canvas.width / 2, canvas.width].forEach(position => {
          context.strokeStyle = 'rgba(55,58,56,0.24)';
          context.lineWidth = 2.5;
          context.beginPath();
          context.moveTo(position, 0);
          context.lineTo(position, canvas.height);
          context.stroke();
        });
        [0, canvas.height / 2, canvas.height].forEach(position => {
          context.strokeStyle = 'rgba(55,58,56,0.24)';
          context.lineWidth = 2.5;
          context.beginPath();
          context.moveTo(0, position);
          context.lineTo(canvas.width, position);
          context.stroke();
        });
        source.dispose();
        texture.needsUpdate = true;
      }, undefined, error => {
        console.error(`No se pudo cargar la textura de material "${family}" (${url}).`, error);
      });
      componentTextures.set(family, texture);
      return texture;
    }
    if (family === 'gabion-cage') {
      const canvas = document.createElement('canvas');
      canvas.width = 1024;
      canvas.height = 512;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('No se pudo crear la textura de gavión.');
      context.fillStyle = '#70716c';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingQuality = 'high';
      const texture = new THREE.CanvasTexture(canvas);
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.anisotropy = 8;
      texture.colorSpace = THREE.SRGBColorSpace;
      new THREE.TextureLoader().load(url, source => {
        context.drawImage(source.image, 0, 0, canvas.width, canvas.height);
        drawGabionMesh(context, canvas.width, canvas.height);
        source.dispose();
        texture.needsUpdate = true;
      }, undefined, error => {
        console.error(`No se pudo cargar la textura de material "${family}" (${url}).`, error);
      });
      componentTextures.set(family, texture);
      return texture;
    }
    const texture = new THREE.TextureLoader().load(url, undefined, undefined, error => {
      console.error(`No se pudo cargar la textura de material "${family}" (${url}).`, error);
    });
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 8;
    texture.colorSpace = THREE.SRGBColorSpace;
    componentTextures.set(family, texture);
    return texture;
  }

  const polyHavenAsset = polyHavenTextureFiles[family];
  if (polyHavenAsset) {
    const texture = new THREE.TextureLoader().load(
      `assets/textures/${polyHavenAsset}_diff_1k.jpg`
    );
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 8;
    texture.colorSpace = THREE.SRGBColorSpace;
    componentTextures.set(family, texture);
    return texture;
  }

  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No se pudo crear la textura del componente.');
  const size = canvas.width;
  const random = textureRandom(componentTextureSeeds[family] || 97);

  const speckles = (count, minRadius, maxRadius, colors, alphaMin, alphaMax) => {
    for (let i = 0; i < count; i++) {
      context.globalAlpha = alphaMin + random() * (alphaMax - alphaMin);
      context.fillStyle = colors[Math.floor(random() * colors.length)];
      const radius = minRadius + random() * (maxRadius - minRadius);
      context.beginPath();
      context.ellipse(
        random() * size,
        random() * size,
        radius,
        radius * (0.45 + random() * 0.9),
        random() * Math.PI,
        0,
        Math.PI * 2
      );
      context.fill();
    }
    context.globalAlpha = 1;
  };

  if (family === 'gabion-cage') {
    const stoneColors = ['#aaa79d', '#c1bba9', '#d0c8b7', '#919891', '#a29d92', '#bbb5a8'];
    const columns = 8;
    const rows = 8;
    const cellWidth = size / columns;
    const cellHeight = size / rows;
    context.fillStyle = '#575b56';
    context.fillRect(0, 0, size, size);
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const centerX = (column + 0.5) * cellWidth;
        const centerY = (row + 0.5) * cellHeight;
        const points = Array.from({ length: 8 }, (_, index) => {
          const angle = index * Math.PI / 4;
          const radius = cellWidth * (0.39 + random() * 0.06);
          return {
            x: centerX + Math.cos(angle) * radius,
            y: centerY + Math.sin(angle) * radius
          };
        });
        const gradient = context.createLinearGradient(
          centerX - cellWidth * 0.4,
          centerY - cellHeight * 0.4,
          centerX + cellWidth * 0.4,
          centerY + cellHeight * 0.4
        );
        const stoneColor = stoneColors[Math.floor(random() * stoneColors.length)];
        gradient.addColorStop(0, '#e0d8c6');
        gradient.addColorStop(0.18, stoneColor);
        gradient.addColorStop(1, '#6d7069');
        context.beginPath();
        points.forEach((point, index) => {
          if (index === 0) context.moveTo(point.x, point.y);
          else context.lineTo(point.x, point.y);
        });
        context.closePath();
        context.fillStyle = gradient;
        context.fill();
        context.strokeStyle = 'rgba(35,38,35,0.76)';
        context.lineWidth = 2.5;
        context.stroke();
        context.save();
        context.clip();
        speckles(18, 0.5, 2.2, ['#e1dac9', '#656962', '#454a46'], 0.14, 0.36);
        context.restore();
      }
    }

    const meshSpacing = 24;
    for (let offset = 0; offset <= size; offset += meshSpacing) {
      context.strokeStyle = 'rgba(26,30,31,0.9)';
      context.lineWidth = 4;
      context.beginPath();
      context.moveTo(offset, 0);
      context.lineTo(offset, size);
      context.moveTo(0, offset);
      context.lineTo(size, offset);
      context.stroke();
      context.strokeStyle = 'rgba(203,210,210,0.94)';
      context.lineWidth = 2;
      context.beginPath();
      context.moveTo(offset - 1, 0);
      context.lineTo(offset - 1, size);
      context.moveTo(0, offset - 1);
      context.lineTo(size, offset - 1);
      context.stroke();
    }
    context.strokeStyle = 'rgba(224,228,225,0.95)';
    context.lineWidth = 3;
    context.strokeRect(2, 2, size - 4, size - 4);
  } else if (family === 'flowing-water') {
    const imageData = context.createImageData(size, size);
    const data = imageData.data;
    const tau = Math.PI * 2;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const longWave = Math.sin(tau * (2 * v + 0.18 * Math.sin(tau * 2 * u)));
        const crossWave = Math.sin(tau * (5 * u + 0.32 * Math.sin(tau * 3 * v)));
        const crest = Math.pow(0.5 + 0.5 * Math.sin(tau * (3 * v - 2 * u)), 5);
        const shade = 0.88 + 0.07 * longWave + 0.035 * crossWave + 0.035 * crest;
        const index = (y * size + x) * 4;
        data[index] = Math.round(132 * shade);
        data[index + 1] = Math.round(193 * shade);
        data[index + 2] = Math.round(204 * shade);
        data[index + 3] = 255;
      }
    }
    context.putImageData(imageData, 0, 0);
  } else if (family === 'water') {
    const imageData = context.createImageData(size, size);
    const data = imageData.data;
    const tau = Math.PI * 2;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const streakA = Math.sin(tau * (2 * u - 3 * v) + 0.7 * Math.sin(tau * (u + 2 * v)));
        const streakB = Math.sin(tau * (4 * u + 3 * v) + 0.5 * Math.cos(tau * (2 * u - v)));
        const swirl = Math.sin(tau * (u + 2 * v) + 0.6 * streakA);
        const crest = Math.pow(0.5 + 0.5 * Math.sin(tau * (3 * u - 5 * v) + 0.6 * streakB), 4);
        const shade = 0.84 + 0.08 * streakA + 0.05 * swirl + 0.06 * crest;
        const idx = (y * size + x) * 4;
        data[idx] = Math.min(255, Math.round(74 * shade));
        data[idx + 1] = Math.min(255, Math.round(169 * shade));
        data[idx + 2] = Math.min(255, Math.round(181 * shade));
        data[idx + 3] = 255;
      }
    }
    context.putImageData(imageData, 0, 0);
  } else if (family === 'asphalt-new') {
    context.fillStyle = '#1f2224';
    context.fillRect(0, 0, size, size);
    speckles(18000, 0.25, 1.15, ['#303437', '#151719', '#45494b', '#242729', '#565a5c'], 0.10, 0.36);
  } else if (family === 'asphalt') {
    context.fillStyle = '#43474a';
    context.fillRect(0, 0, size, size);
    speckles(14000, 0.4, 1.6, ['#5c6063', '#71757a', '#34383a', '#82868a'], 0.14, 0.5);
    context.strokeStyle = 'rgba(18,19,20,0.35)';
    context.lineWidth = 1;
    for (let i = 0; i < 14; i++) {
      const x = random() * size;
      context.beginPath();
      context.moveTo(x, 0);
      for (let y = 0; y <= size; y += 32) context.lineTo(x + (random() - 0.5) * 6, y);
      context.stroke();
    }
  } else if (family === 'asphalt-weathered') {
    context.fillStyle = '#6d7072';
    context.fillRect(0, 0, size, size);
    for (let i = 0; i < 26; i++) {
      const cx = random() * size;
      const cy = random() * size;
      const rx = 18 + random() * 60;
      const ry = rx * (0.35 + random() * 0.5);
      const tone = 118 + Math.floor(random() * 40);
      const gradient = context.createRadialGradient(cx, cy, 0, cx, cy, Math.max(rx, ry));
      gradient.addColorStop(0, `rgba(${tone},${tone + 2},${tone + 4},${0.10 + random() * 0.16})`);
      gradient.addColorStop(1, 'rgba(109,112,114,0)');
      context.fillStyle = gradient;
      context.save();
      context.translate(cx, cy);
      context.scale(1, ry / rx);
      context.translate(-cx, -cy);
      context.beginPath();
      context.arc(cx, cy, rx, 0, Math.PI * 2);
      context.fill();
      context.restore();
    }
    for (let i = 0; i < 12; i++) {
      context.strokeStyle = `rgba(24,25,26,${0.1 + random() * 0.16})`;
      context.lineWidth = 0.4 + random() * 0.6;
      context.beginPath();
      let x = random() * size;
      let y = random() * size;
      context.moveTo(x, y);
      const steps = 4 + Math.floor(random() * 5);
      for (let step = 0; step < steps; step++) {
        x += (random() - 0.5) * 90;
        y += (random() - 0.5) * 60;
        context.lineTo(x, y);
      }
      context.stroke();
    }
    speckles(15000, 0.3, 1.3, ['#9a9d9f', '#565a5c', '#86898b', '#b0b2b3', '#45484a'], 0.14, 0.42);
  } else if (family === 'base') {
    context.fillStyle = '#6f7479';
    context.fillRect(0, 0, size, size);
    speckles(3200, 1.4, 5.2, ['#54585d', '#868c92', '#43474b', '#9ea4aa', '#61666b'], 0.38, 0.85);
    speckles(10000, 0.4, 1.3, ['#383b3f', '#b2b7bd'], 0.14, 0.38);
  } else if (family === 'subbase') {
    context.fillStyle = '#baa583';
    context.fillRect(0, 0, size, size);
    speckles(2800, 1.6, 6.0, ['#9b8563', '#ceb996', '#7e6a4c', '#dfd0b3', '#ad9773'], 0.36, 0.82);
    speckles(9500, 0.4, 1.3, ['#6f5e45', '#e8dcc6'], 0.12, 0.36);
  } else if (family === 'subgrade') {
    context.fillStyle = '#917355';
    context.fillRect(0, 0, size, size);
    speckles(520, 8, 36, ['#7b6045', '#a58565', '#69513a'], 0.16, 0.36);
    speckles(2200, 1.0, 3.8, ['#6b523b', '#b99c7a', '#7f6449'], 0.22, 0.55);
    speckles(8500, 0.4, 1.5, ['#5c4733', '#c8ae8d'], 0.12, 0.35);
  } else if (family === 'aggregate') {
    context.fillStyle = '#a99a82';
    context.fillRect(0, 0, size, size);
    speckles(2600, 1.5, 5.5, ['#8f7f66', '#c2b49b', '#7a6c56', '#d8cbb3', '#9c8d74'], 0.35, 0.8);
    speckles(9000, 0.4, 1.2, ['#6f6352', '#e0d6c2'], 0.1, 0.35);
  } else if (family === 'sidewalk-concrete') {
    const imageData = context.createImageData(size, size);
    const data = imageData.data;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const broadVariation =
          Math.sin(Math.PI * 2 * (u * 1.6 + v * 0.7)) * 2.2 +
          Math.cos(Math.PI * 2 * (v * 1.2 - u * 0.4)) * 1.6;
        const grain = (random() - 0.5) * 4.5;
        const value = Math.max(0, Math.min(255, Math.round(213 + broadVariation + grain)));
        const index = (y * size + x) * 4;
        data[index] = value;
        data[index + 1] = Math.min(255, value + 1);
        data[index + 2] = Math.min(255, value + 2);
        data[index + 3] = 255;
      }
    }
    context.putImageData(imageData, 0, 0);
    context.lineCap = 'butt';
    [0, size / 2, size].forEach(position => {
      context.strokeStyle = 'rgba(255,255,255,0.28)';
      context.lineWidth = 2;
      context.beginPath();
      context.moveTo(position - 1, 0);
      context.lineTo(position - 1, size);
      context.stroke();
      context.strokeStyle = 'rgba(75,77,75,0.2)';
      context.lineWidth = 2;
      context.beginPath();
      context.moveTo(position + 1, 0);
      context.lineTo(position + 1, size);
      context.stroke();
    });
  } else if (family === 'concrete') {
    context.fillStyle = '#d8d7d1';
    context.fillRect(0, 0, size, size);
    speckles(220, 18, 65, ['#cccbc4', '#e3e2dc', '#c3c1ba'], 0.05, 0.14);
    speckles(6500, 0.4, 1.2, ['#a7a59d', '#ecebe5'], 0.07, 0.24);
    context.strokeStyle = 'rgba(130,128,120,0.14)';
    for (let i = 0; i < 6; i++) {
      const y = random() * size;
      context.beginPath();
      context.moveTo(0, y);
      context.lineTo(size, y + (random() - 0.5) * 6);
      context.stroke();
    }
  } else if (family === 'rigid-concrete-pavement') {
    context.fillStyle = '#b9bbb5';
    context.fillRect(0, 0, size, size);
    speckles(650, 1.2, 5.2, ['#d1d0c8', '#aaa89f', '#c0bdb3', '#a29f96'], 0.08, 0.2);
    speckles(6200, 0.45, 2.2, ['#8f918b', '#d7d6cf', '#aaa9a1', '#777a75'], 0.1, 0.3);
    speckles(22000, 0.15, 0.75, ['#cfcfc8', '#9c9d96', '#e6e5de'], 0.08, 0.24);
    context.lineWidth = 0.45;
    for (let y = 3; y < size; y += 13) {
      context.strokeStyle = random() > 0.5
        ? 'rgba(91,94,89,0.035)'
        : 'rgba(242,241,235,0.045)';
      context.beginPath();
      context.moveTo(0, y);
      for (let x = 0; x < size; x += 64) {
        context.lineTo(x + 64, y + (random() - 0.5) * 2);
      }
      context.stroke();
    }
  } else if (family === 'ceramic') {
    context.fillStyle = '#aaa69c';
    context.fillRect(0, 0, size, size);
    const tileColors = ['#e1ddd2', '#d5d0c4', '#e8e4da', '#cbc7bd', '#d9d7d0'];
    for (let y = 0; y < size; y += 64) {
      for (let x = 0; x < size; x += 64) {
        context.fillStyle = tileColors[Math.floor(random() * tileColors.length)];
        context.fillRect(x + 2, y + 2, 60, 60);
        context.globalAlpha = 0.2;
        context.fillStyle = '#ffffff';
        context.fillRect(x + 4, y + 4, 56, 4);
        context.globalAlpha = 1;
      }
    }
  } else if (family === 'solado') {
    const gradient = context.createLinearGradient(0, 0, 0, size);
    gradient.addColorStop(0, '#56686d');
    gradient.addColorStop(0.5, '#687a7f');
    gradient.addColorStop(1, '#485b60');
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
    speckles(1800, 1.2, 4.5, ['#829195', '#425357', '#73858a', '#35484c'], 0.22, 0.58);
    speckles(7500, 0.4, 1.2, ['#a2afb1', '#334549'], 0.12, 0.34);
    context.strokeStyle = 'rgba(28,39,42,0.24)';
    context.lineWidth = 3;
    for (let y = 0; y < size; y += 128) {
      context.beginPath();
      context.moveTo(0, y);
      context.lineTo(size, y);
      context.stroke();
    }
  } else if (family === 'borrow-earth') {
    const gradient = context.createLinearGradient(0, 0, 0, size);
    gradient.addColorStop(0, '#b48b55');
    gradient.addColorStop(0.48, '#c6a16c');
    gradient.addColorStop(1, '#a77c49');
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
    speckles(900, 5, 24, ['#b08546', '#d6ac6b', '#987038', '#8e704c'], 0.2, 0.48);
    speckles(12000, 0.5, 2.4, ['#876332', '#e0be83', '#6f5c43'], 0.16, 0.42);
  } else if (family === 'earth') {
    const gradient = context.createLinearGradient(0, 0, 0, size);
    gradient.addColorStop(0, '#77543a');
    gradient.addColorStop(0.45, '#8a6546');
    gradient.addColorStop(1, '#694a34');
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
    for (let y = 35; y < size; y += 55 + random() * 35) {
      context.strokeStyle = `rgba(52,37,25,${0.13 + random() * 0.12})`;
      context.lineWidth = 2 + random() * 4;
      context.beginPath();
      context.moveTo(0, y);
      for (let x = 0; x <= size; x += 48) {
        context.lineTo(x, y + (random() - 0.5) * 14);
      }
      context.stroke();
    }
    speckles(900, 5, 22, ['#64462f', '#9d7654', '#b08a65'], 0.16, 0.42);
    speckles(11000, 0.5, 2.2, ['#59402e', '#b18b67', '#806047'], 0.14, 0.38);
  } else if (family === 'afirmado') {
    context.fillStyle = '#91836d';
    context.fillRect(0, 0, size, size);
    speckles(1800, 4, 18, ['#756a58', '#b7a88c', '#625a4c', '#c4b79f'], 0.22, 0.5);
    speckles(8500, 0.5, 2.1, ['#5e5548', '#d2c4aa', '#827664'], 0.14, 0.38);
  } else if (family === 'brick') {
    context.fillStyle = '#c9beb0';
    context.fillRect(0, 0, size, size);
    const brickColors = ['#9e4938', '#ad5843', '#914132', '#b26049', '#a24d3b'];
    for (let y = 0, row = 0; y < size; y += 32, row++) {
      const offset = row % 2 ? -32 : 0;
      for (let x = offset; x < size; x += 64) {
        context.fillStyle = brickColors[Math.floor(random() * brickColors.length)];
        context.fillRect(x + 2, y + 2, 60, 28);
        context.globalAlpha = 0.16;
        context.fillStyle = random() > 0.5 ? '#e5a18a' : '#572a24';
        context.fillRect(x + 3, y + 3, 58, 4);
        context.globalAlpha = 1;
      }
    }
    speckles(5000, 0.3, 1.1, ['#7e382d', '#d08368', '#6c332b'], 0.08, 0.24);
  } else if (family === 'black-earth') {
    const gradient = context.createLinearGradient(0, 0, 0, size);
    gradient.addColorStop(0, '#453a31');
    gradient.addColorStop(0.5, '#332b25');
    gradient.addColorStop(1, '#28231f');
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
    speckles(1000, 3, 18, ['#57483a', '#211d19', '#665441'], 0.18, 0.42);
    speckles(12000, 0.4, 2.2, ['#76634c', '#181614', '#4b4035'], 0.12, 0.34);
  } else if (family === 'red-earth') {
    const gradient = context.createLinearGradient(0, 0, 0, size);
    gradient.addColorStop(0, '#a45338');
    gradient.addColorStop(0.5, '#91432f');
    gradient.addColorStop(1, '#783728');
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
    speckles(900, 4, 22, ['#bc6746', '#713326', '#a94e34'], 0.17, 0.4);
    speckles(11000, 0.4, 2.2, ['#6c3025', '#d17b52', '#8e3d2c'], 0.13, 0.36);
  } else if (family === 'pool-mosaic') {
    context.fillStyle = '#d7e4df';
    context.fillRect(0, 0, size, size);
    const tileColors = ['#087fae', '#1295c4', '#1b80b5', '#43afd0', '#0b6f9d', '#5bc0d6'];
    for (let y = 0; y < size; y += 32) {
      for (let x = 0; x < size; x += 32) {
        context.fillStyle = tileColors[Math.floor(random() * tileColors.length)];
        context.fillRect(x + 2, y + 2, 28, 28);
        context.globalAlpha = 0.18;
        context.fillStyle = '#d9f3f5';
        context.fillRect(x + 3, y + 3, 26, 3);
        context.globalAlpha = 1;
      }
    }
  } else if (family === 'wood') {
    const gradient = context.createLinearGradient(0, 0, 0, size);
    gradient.addColorStop(0, '#9b6b42');
    gradient.addColorStop(0.5, '#b88250');
    gradient.addColorStop(1, '#805432');
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
    for (let i = 0; i < 30; i++) {
      const baseY = random() * size;
      const phase = random() * Math.PI * 2;
      context.strokeStyle = random() > 0.48
        ? 'rgba(74,43,24,0.28)'
        : 'rgba(232,180,118,0.24)';
      context.lineWidth = 1 + random() * 4;
      context.beginPath();
      context.moveTo(0, baseY);
      for (let x = 0; x <= size; x += 24) {
        context.lineTo(x, baseY + Math.sin(x / 54 + phase) * (2 + random() * 5));
      }
      context.stroke();
    }
    for (let i = 0; i < 4; i++) {
      const x = random() * size;
      const y = random() * size;
      context.strokeStyle = 'rgba(75,44,25,0.32)';
      context.lineWidth = 2;
      context.beginPath();
      context.ellipse(x, y, 5 + random() * 7, 12 + random() * 8, Math.PI / 2, 0, Math.PI * 2);
      context.stroke();
    }
  } else if (family === 'natural-ground' || family === 'grass') {
    context.fillStyle = family === 'grass' ? '#5f8a3d' : '#6d8b4a';
    context.fillRect(0, 0, size, size);
    speckles(180, 25, 80, ['#557d36', '#7fa257', '#8f9a5e', '#4c7030'], 0.12, 0.3);
    for (let i = 0; i < 9000; i++) {
      context.globalAlpha = 0.15 + random() * 0.35;
      const green = 90 + random() * 80;
      context.fillStyle = `rgb(${40 + random() * 35},${green},${30 + random() * 30})`;
      context.fillRect(random() * size, random() * size, 1, 2 + random() * 3);
    }
    context.globalAlpha = 1;
  } else if (['grass-dense', 'grass-dry', 'grass-short'].includes(family)) {
    const profiles = {
      'grass-dense': {
        base: '#315c2b',
        speckles: ['#244b22', '#467537', '#658f47', '#223e1b'],
        blades: ['#294f24', '#3d6c31', '#527f3c', '#70974d'],
        count: 15000,
        minHeight: 2,
        heightRange: 5
      },
      'grass-dry': {
        base: '#9e8a4c',
        speckles: ['#806f3e', '#c2a75a', '#d5bd79', '#887342'],
        blades: ['#8d783e', '#a28d4e', '#b69e58', '#c7ae68'],
        count: 8000,
        minHeight: 2,
        heightRange: 5
      },
      'grass-short': {
        base: '#6b9845',
        speckles: ['#527b36', '#81a956', '#94b45d', '#476f31'],
        blades: ['#557f39', '#6f9848', '#83a953', '#9ab966'],
        count: 12000,
        minHeight: 1,
        heightRange: 3
      }
    }[family];
    context.fillStyle = profiles.base;
    context.fillRect(0, 0, size, size);
    speckles(900, 0.8, 3.2, profiles.speckles, 0.16, 0.4);
    for (let i = 0; i < profiles.count; i++) {
      context.globalAlpha = 0.18 + random() * 0.42;
      context.fillStyle = profiles.blades[Math.floor(random() * profiles.blades.length)];
      context.fillRect(
        random() * size,
        random() * size,
        1,
        profiles.minHeight + random() * profiles.heightRange
      );
    }
    context.globalAlpha = 1;
  } else if (family === 'rock') {
    context.fillStyle = '#9a8463';
    context.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y += 18 + random() * 26) {
      context.globalAlpha = 0.18 + random() * 0.25;
      context.fillStyle = ['#7d684c', '#b39a76', '#c2ab86', '#8a7457'][Math.floor(random() * 4)];
      const height = 8 + random() * 26;
      context.beginPath();
      context.moveTo(0, y);
      for (let x = 0; x <= size; x += 32) context.lineTo(x, y + (random() - 0.5) * 8);
      context.lineTo(size, y + height);
      for (let x = size; x >= 0; x -= 32) context.lineTo(x, y + height + (random() - 0.5) * 8);
      context.closePath();
      context.fill();
    }
    context.globalAlpha = 1;
    speckles(2200, 1, 5, ['#6f5c44', '#cdb894', '#8d7758'], 0.25, 0.6);
    context.strokeStyle = 'rgba(60,48,34,0.4)';
    for (let i = 0; i < 18; i++) {
      let x = random() * size;
      let y = random() * size;
      context.beginPath();
      context.moveTo(x, y);
      for (let k = 0; k < 6; k++) {
        x += (random() - 0.5) * 40;
        y += (random() - 0.2) * 30;
        context.lineTo(x, y);
      }
      context.stroke();
    }
  } else {
    context.fillStyle = '#8a7458';
    context.fillRect(0, 0, size, size);
    speckles(500, 10, 45, ['#7a6549', '#9d8664', '#6c5940'], 0.15, 0.35);
    speckles(8000, 0.5, 2, ['#5f4f39', '#b39c78'], 0.1, 0.35);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  texture.colorSpace = THREE.SRGBColorSpace;
  componentTextures.set(family, texture);
  return texture;
}

const componentBumpTextures = new Map();
const componentRoughnessTextures = new Map();

function waterNormalTexture(layer = 1) {
  const key = `water-normal-${layer}`;
  if (componentBumpTextures.has(key)) return componentBumpTextures.get(key);

  const size = 256;
  const data = new Uint8Array(size * size * 4);
  const tau = Math.PI * 2;
  const waves = layer === 1
    ? [
        { kx: 2, ky: 1, amp: 0.28, phase: 0.4 },
        { kx: 3, ky: -2, amp: 0.22, phase: 1.7 },
        { kx: 4, ky: 2, amp: 0.17, phase: 2.5 },
        { kx: 5, ky: -3, amp: 0.14, phase: 0.9 },
        { kx: 7, ky: 3, amp: 0.11, phase: 3.8 },
        { kx: 8, ky: -4, amp: 0.09, phase: 5.1 },
        { kx: 11, ky: 5, amp: 0.06, phase: 1.3 },
        { kx: 13, ky: -6, amp: 0.045, phase: 4.4 }
      ]
    : [
        { kx: 3, ky: 2, amp: 0.24, phase: 2.1 },
        { kx: 4, ky: -3, amp: 0.20, phase: 0.5 },
        { kx: 6, ky: 3, amp: 0.15, phase: 4.0 },
        { kx: 7, ky: -4, amp: 0.12, phase: 1.9 },
        { kx: 9, ky: 5, amp: 0.09, phase: 3.3 },
        { kx: 12, ky: -5, amp: 0.07, phase: 5.7 },
        { kx: 15, ky: 7, amp: 0.05, phase: 2.8 },
        { kx: 18, ky: -8, amp: 0.035, phase: 0.7 }
      ];

  const slopeScale = layer === 1 ? 0.108 : 0.082;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      let dhdu = 0;
      let dhdv = 0;
      for (let i = 0; i < waves.length; i++) {
        const w = waves[i];
        const arg = tau * (w.kx * u + w.ky * v) + w.phase;
        const c = Math.cos(arg) * w.amp;
        dhdu += c * w.kx;
        dhdv += c * w.ky;
      }
      const nx = -dhdu * slopeScale;
      const ny = -dhdv * slopeScale;
      const nz = 1;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      const idx = (y * size + x) * 4;
      data[idx] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  componentBumpTextures.set(key, texture);
  return texture;
}

function flowingWaterNormalTexture(layer) {
  const key = `flowing-water-normal-${layer}`;
  if (componentBumpTextures.has(key)) return componentBumpTextures.get(key);
  const texture = waterNormalTexture(layer).clone();
  texture.needsUpdate = true;
  componentBumpTextures.set(key, texture);
  return texture;
}

export function updateFlowingWater(deltaSeconds) {
  if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) {
    throw new RangeError('El tiempo de actualización del agua debe ser un número no negativo.');
  }
  if (deltaSeconds === 0) return;

  const surface = componentTextures.get('flowing-water');
  if (surface) surface.offset.x = (surface.offset.x + deltaSeconds * 0.12) % 1;
  const firstWave = componentBumpTextures.get('flowing-water-normal-1');
  if (firstWave) {
    firstWave.offset.x = (firstWave.offset.x + deltaSeconds * 0.09) % 1;
    firstWave.offset.y = (firstWave.offset.y + deltaSeconds * 0.025) % 1;
  }
  const secondWave = componentBumpTextures.get('flowing-water-normal-2');
  if (secondWave) {
    secondWave.offset.x = (secondWave.offset.x - deltaSeconds * 0.065 + 1) % 1;
    secondWave.offset.y = (secondWave.offset.y + deltaSeconds * 0.04) % 1;
  }
}

function waterRoughnessTexture() {
  const key = 'water-roughness';
  if (componentBumpTextures.has(key)) return componentBumpTextures.get(key);

  const size = 256;
  const data = new Uint8Array(size * size * 4);
  const tau = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const wave = 0.5
        + 0.25 * Math.sin(tau * (3 * u + 2 * v) + 0.7)
        + 0.15 * Math.cos(tau * (5 * u - 4 * v) + 1.9)
        + 0.10 * Math.sin(tau * (8 * u + 5 * v) + 3.1);
      const rough = Math.round((0.025 + 0.085 * THREE.MathUtils.clamp(wave, 0, 1)) * 255);
      const idx = (y * size + x) * 4;
      data[idx] = rough;
      data[idx + 1] = rough;
      data[idx + 2] = rough;
      data[idx + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  componentBumpTextures.set(key, texture);
  return texture;
}

const componentRoughnessProfiles = {
  asphalt: { lo: 0.8, hi: 0.98, polish: 0.55 },
  'asphalt-new': { lo: 0.86, hi: 0.97, polish: 0.25 },
  'asphalt-weathered': { lo: 0.82, hi: 1, polish: 0.4 },
  'asphalt-floor': { lo: 0.85, hi: 0.97, polish: 0.3 },
  'asphalt-snow': { lo: 0.9, hi: 1, polish: 0.1 },
  concrete: { lo: 0.76, hi: 0.95, polish: 0.3 },
  'sidewalk-concrete': { lo: 0.88, hi: 0.95, polish: 0.14 },
  'rigid-concrete-pavement': { lo: 0.78, hi: 0.96, polish: 0.25 },
  'concrete-pavement': { lo: 0.78, hi: 0.95, polish: 0.28 },
  'concrete-pavers': { lo: 0.76, hi: 0.94, polish: 0.24 },
  cobblestone: { lo: 0.82, hi: 0.98, polish: 0.18 },
  'brick-pavement': { lo: 0.82, hi: 0.96, polish: 0.12 },
  ceramic: { lo: 0.68, hi: 0.9, polish: 0.35 },
  solado: { lo: 0.8, hi: 0.95, polish: 0.25 },
  stucco: { lo: 0.8, hi: 0.95, polish: 0.15 },
  plaster: { lo: 0.82, hi: 0.96, polish: 0.12 },
  grass: { lo: 0.93, hi: 1, polish: 0 },
  'grass-dense': { lo: 0.93, hi: 1, polish: 0 },
  'grass-dry': { lo: 0.92, hi: 1, polish: 0 },
  'grass-short': { lo: 0.94, hi: 1, polish: 0 },
  'natural-ground': { lo: 0.9, hi: 1, polish: 0.05 },
  earth: { lo: 0.9, hi: 1, polish: 0.05 },
  'borrow-earth': { lo: 0.9, hi: 1, polish: 0.05 },
  'black-earth': { lo: 0.9, hi: 1, polish: 0.05 },
  'red-earth': { lo: 0.9, hi: 1, polish: 0.05 },
  'red-soil': { lo: 0.9, hi: 1, polish: 0.05 },
  'farm-soil': { lo: 0.9, hi: 1, polish: 0.05 },
  'natural-soil': { lo: 0.9, hi: 1, polish: 0.05 },
  base: { lo: 0.88, hi: 1, polish: 0.08 },
  subbase: { lo: 0.88, hi: 1, polish: 0.08 },
  subgrade: { lo: 0.9, hi: 1, polish: 0.05 },
  aggregate: { lo: 0.88, hi: 1, polish: 0.08 },
  'compacted-gravel': { lo: 0.88, hi: 1, polish: 0.08 },
  'river-gravel': { lo: 0.88, hi: 1, polish: 0.08 },
  'sandy-gravel': { lo: 0.9, hi: 1, polish: 0.06 },
  'sandy-gravel-2': { lo: 0.9, hi: 1, polish: 0.06 },
  sand: { lo: 0.92, hi: 1, polish: 0.03 },
  'coast-sand': { lo: 0.92, hi: 1, polish: 0.03 },
  afirmado: { lo: 0.9, hi: 1, polish: 0.05 },
  rock: { lo: 0.86, hi: 1, polish: 0.1 },
  riprap: { lo: 0.88, hi: 0.99, polish: 0.04 },
  'gabion-cage': { lo: 0.94, hi: 1, polish: 0.02 },
  'rocks-ground': { lo: 0.92, hi: 1, polish: 0.04 },
  'gray-rocks': { lo: 0.92, hi: 1, polish: 0.03 },
  wood: { lo: 0.74, hi: 0.95, polish: 0.15 },
  'bamboo-wood': { lo: 0.74, hi: 0.95, polish: 0.15 },
  'wooden-floor': { lo: 0.74, hi: 0.95, polish: 0.15 },
  bark: { lo: 0.85, hi: 1, polish: 0.05 },
  brick: { lo: 0.82, hi: 0.96, polish: 0.1 },
  'pool-mosaic': { lo: 0.66, hi: 0.9, polish: 0.35 },
  'blue-metal': { lo: 0.5, hi: 0.85, polish: 0.3 },
  'metal-plate': { lo: 0.45, hi: 0.8, polish: 0.3 },
  'rusty-metal': { lo: 0.6, hi: 0.92, polish: 0.15 },
  'rusty-metal-grate': { lo: 0.6, hi: 0.92, polish: 0.15 },
  'green-rust-metal': { lo: 0.6, hi: 0.92, polish: 0.15 },
  snow: { lo: 0.9, hi: 1, polish: 0.05 },
  'snow-floor': { lo: 0.9, hi: 1, polish: 0.05 },
  'moon-dusted': { lo: 0.95, hi: 1, polish: 0.02 },
  'moon-flat': { lo: 0.95, hi: 1, polish: 0.02 }
};

function componentRoughnessTexture(family) {
  if (family === 'water' || family === 'flowing-water') return waterRoughnessTexture();
  if (componentRoughnessTextures.has(family)) return componentRoughnessTextures.get(family);

  const size = 256;
  const data = new Uint8Array(size * size * 4);
  const random = textureRandom((componentTextureSeeds[family] || 97) + 2000);
  const profile = componentRoughnessProfiles[family] || { lo: 0.8, hi: 1, polish: 0.15 };
  const range = profile.hi - profile.lo;
  const phaseA = random() * Math.PI * 2;
  const phaseB = random() * Math.PI * 2;
  const phaseC = random() * Math.PI * 2;
  const freqA = 2 + Math.floor(random() * 3);
  const freqB = 3 + Math.floor(random() * 4);
  const freqC = 5 + Math.floor(random() * 5);
  const smooth = (edge0, edge1, x) => {
    const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const field =
        Math.sin(u * Math.PI * 2 * freqA + phaseA) *
        Math.cos(v * Math.PI * 2 * freqB + phaseB) *
        Math.sin((u * 0.7 + v * 1.3) * Math.PI * 2 * freqC + phaseC);
      const blotch = field * 0.5 + 0.5;
      const grain = random();
      let t = blotch * 0.7 + grain * 0.3;
      if (profile.polish > 0) {
        const mask = smooth(0.55, 0.85, blotch);
        t *= 1 - profile.polish * mask;
      }
      t = THREE.MathUtils.clamp(t + (grain - 0.5) * 0.1, 0, 1);
      const roughness = profile.lo + t * range;
      const value = Math.round(roughness * 255);
      const index = (y * size + x) * 4;
      data[index] = value;
      data[index + 1] = value;
      data[index + 2] = value;
      data[index + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  componentRoughnessTextures.set(family, texture);
  return texture;
}

function componentBumpTexture(family) {
  if (componentBumpTextures.has(family)) return componentBumpTextures.get(family);
  if (typeof document === 'undefined') {
    componentBumpTextures.set(family, headlessTexture());
    return componentBumpTextures.get(family);
  }

  const size = family === 'gabion-cage' ? 512 : 256;
  const height = family === 'gabion-cage' ? 256 : size;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No se pudo crear el relieve del componente.');
  const random = textureRandom((componentTextureSeeds[family] || 97) + 1000);
  context.fillStyle = '#808080';
  context.fillRect(0, 0, size, height);

  const config = {
    asphalt: { count: 12000, min: 0.4, max: 1.6, contrast: 70, alpha: [0.15, 0.5] },
    'asphalt-new': { count: 9000, min: 0.25, max: 1.1, contrast: 55, alpha: [0.08, 0.28] },
    'asphalt-weathered': { count: 7000, min: 0.35, max: 1.1, contrast: 38, alpha: [0.08, 0.24] },
    'rigid-concrete-pavement': { count: 6500, min: 0.35, max: 1.1, contrast: 48, alpha: [0.1, 0.32] },
    'concrete-pavement': { count: 6200, min: 0.4, max: 1.2, contrast: 52, alpha: [0.1, 0.34] },
    'concrete-pavers': { count: 4800, min: 0.5, max: 1.5, contrast: 68, alpha: [0.12, 0.38] },
    cobblestone: { count: 5200, min: 0.6, max: 2.2, contrast: 82, alpha: [0.16, 0.48] },
    'brick-pavement': { count: 5000, min: 0.5, max: 2, contrast: 78, alpha: [0.14, 0.44] },
    base: { count: 3600, min: 1.0, max: 3.6, contrast: 95, alpha: [0.22, 0.65] },
    subbase: { count: 3200, min: 1.2, max: 4.2, contrast: 100, alpha: [0.22, 0.65] },
    subgrade: { count: 4200, min: 0.8, max: 3.2, contrast: 85, alpha: [0.18, 0.52] },
    aggregate: { count: 3000, min: 1.2, max: 4, contrast: 110, alpha: [0.25, 0.7] },
    'compacted-gravel': { count: 3000, min: 1.2, max: 4, contrast: 110, alpha: [0.25, 0.7] },
    'river-gravel': { count: 3200, min: 1.2, max: 4.2, contrast: 110, alpha: [0.25, 0.7] },
    'sandy-gravel': { count: 2800, min: 1.0, max: 3.6, contrast: 95, alpha: [0.22, 0.65] },
    sand: { count: 1800, min: 0.5, max: 2, contrast: 56, alpha: [0.12, 0.38] },
    'natural-soil': { count: 4200, min: 0.8, max: 3.2, contrast: 85, alpha: [0.18, 0.52] },
    concrete: { count: 6000, min: 0.4, max: 1.2, contrast: 50, alpha: [0.12, 0.32] },
    'sidewalk-concrete': { count: 1800, min: 0.2, max: 0.7, contrast: 12, alpha: [0.03, 0.09] },
    ceramic: { count: 1800, min: 0.4, max: 1.2, contrast: 38, alpha: [0.08, 0.22] },
    solado: { count: 7000, min: 0.5, max: 1.6, contrast: 75, alpha: [0.16, 0.42] },
    earth: { count: 4000, min: 0.8, max: 3.5, contrast: 90, alpha: [0.15, 0.5] },
    'borrow-earth': { count: 4000, min: 0.8, max: 3.5, contrast: 90, alpha: [0.15, 0.5] },
    afirmado: { count: 3200, min: 1.1, max: 4, contrast: 100, alpha: [0.2, 0.56] },
    brick: { count: 3800, min: 0.5, max: 2, contrast: 72, alpha: [0.14, 0.42] },
    'black-earth': { count: 4600, min: 0.6, max: 2.6, contrast: 86, alpha: [0.18, 0.52] },
    'red-earth': { count: 4400, min: 0.6, max: 2.6, contrast: 90, alpha: [0.17, 0.5] },
    'pool-mosaic': { count: 1800, min: 0.4, max: 1.1, contrast: 42, alpha: [0.1, 0.28] },
    wood: { count: 5000, min: 0.5, max: 2.8, contrast: 78, alpha: [0.12, 0.34] },
    rock: { count: 2600, min: 1, max: 5, contrast: 120, alpha: [0.2, 0.6] },
    riprap: { count: 1800, min: 1.6, max: 6, contrast: 48, alpha: [0.08, 0.2] },
    'gabion-cage': { count: 9000, min: 0.6, max: 3.2, contrast: 88, alpha: [0.16, 0.5] },
    'gray-rocks': { count: 5200, min: 1.5, max: 7, contrast: 115, alpha: [0.2, 0.58] },
    'rocks-ground': { count: 6200, min: 1, max: 5.5, contrast: 110, alpha: [0.2, 0.56] },
    grass: { count: 7000, min: 0.6, max: 1.6, contrast: 50, alpha: [0.1, 0.35] },
    'grass-dense': { count: 9800, min: 0.4, max: 1.4, contrast: 58, alpha: [0.12, 0.38] },
    'grass-dry': { count: 6500, min: 0.8, max: 2.5, contrast: 68, alpha: [0.16, 0.46] },
    'grass-short': { count: 11200, min: 0.3, max: 1, contrast: 42, alpha: [0.08, 0.28] },
    'natural-ground': { count: 7000, min: 0.6, max: 1.8, contrast: 55, alpha: [0.1, 0.35] },
    water: { count: 2200, min: 0.8, max: 3.2, contrast: 85, alpha: [0.12, 0.38] }
  }[family] || { count: 4000, min: 0.8, max: 2.5, contrast: 80, alpha: [0.15, 0.45] };

  for (let i = 0; i < config.count; i++) {
    const value = Math.max(0, Math.min(255, 128 + (random() - 0.5) * config.contrast));
    context.fillStyle = `rgba(${value},${value},${value},${config.alpha[0] + random() * (config.alpha[1] - config.alpha[0])})`;
    const radius = config.min + random() * (config.max - config.min);
    if (['gabion-cage', 'gray-rocks', 'rocks-ground', 'riprap'].includes(family)) {
      const x = random() * size;
      const y = random() * height;
      context.beginPath();
      context.ellipse(x, y, radius, radius * (0.5 + random()), random() * Math.PI, 0, Math.PI * 2);
      context.fill();
    } else {
      context.beginPath();
      context.ellipse(random() * size, random() * height, radius, radius * (0.5 + random()), random() * Math.PI, 0, Math.PI * 2);
      context.fill();
    }
  }
  if (family === 'gabion-cage') drawGabionMesh(context, size, height);
  if (family === 'rock') {
    for (let y = 0; y < size; y += 16 + random() * 22) {
      const value = random() > 0.5 ? 205 : 60;
      context.fillStyle = `rgba(${value},${value},${value},0.28)`;
      context.fillRect(0, y, size, 4 + random() * 10);
    }
  } else if (family === 'brick' || family === 'pool-mosaic' || family === 'ceramic') {
    context.strokeStyle = 'rgba(42,42,42,0.42)';
    context.lineWidth = 2;
    const cellHeight = family === 'ceramic' ? 64 : 32;
    const cellWidth = family === 'brick' || family === 'ceramic' ? 64 : 32;
    for (let y = 0, row = 0; y <= size; y += cellHeight, row++) {
      context.beginPath();
      context.moveTo(0, y);
      context.lineTo(size, y);
      context.stroke();
      const step = cellWidth;
      const offset = family === 'brick' && row % 2 ? 32 : 0;
      for (let x = offset; x <= size; x += step) {
        context.beginPath();
        context.moveTo(x, y);
        context.lineTo(x, Math.min(size, y + cellHeight));
        context.stroke();
      }
    }
  } else if (family === 'wood') {
    context.strokeStyle = 'rgba(48,35,25,0.28)';
    context.lineWidth = 2;
    for (let y = 0; y < size; y += 16) {
      context.beginPath();
      context.moveTo(0, y);
      for (let x = 0; x <= size; x += 24) {
        context.lineTo(x, y + Math.sin(x / 54 + y) * 3);
      }
      context.stroke();
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  componentBumpTextures.set(family, texture);
  return texture;
}

const componentNormalTextures = new Map();

function componentNormalTexture(family) {
  if (componentNormalTextures.has(family)) return componentNormalTextures.get(family);
  const fallback = () => {
    const texture = headlessTexture();
    componentNormalTextures.set(family, texture);
    return texture;
  };
  if (typeof document === 'undefined') return fallback();

  const bump = componentBumpTexture(family);
  const source = bump?.image;
  if (!source || typeof source.width !== 'number' || typeof document.createElement !== 'function') {
    return fallback();
  }

  const size = source.width;
  const height = source.height || size;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context || typeof context.drawImage !== 'function' || typeof context.getImageData !== 'function') {
    return fallback();
  }
  context.drawImage(source, 0, 0);
  const pixels = context.getImageData(0, 0, size, height).data;

  const data = new Uint8Array(size * height * 4);
  const strength = 2.2;
  const heightAt = (x, y) => {
    const wrappedX = (x + size) % size;
    const wrappedY = (y + height) % height;
    const index = (wrappedY * size + wrappedX) * 4;
    return (pixels[index] + pixels[index + 1] + pixels[index + 2]) / 765;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < size; x++) {
      const dx = heightAt(x + 1, y) - heightAt(x - 1, y);
      const dy = heightAt(x, y + 1) - heightAt(x, y - 1);
      const nx = -dx * strength;
      const ny = dy * strength;
      const nz = 1;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      const index = (y * size + x) * 4;
      data[index] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      data[index + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      data[index + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      data[index + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(data, size, height, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  componentNormalTextures.set(family, texture);
  return texture;
}

function componentNormalScale(family) {
  if (family === 'sidewalk-concrete') return 0.12;
  if (family === 'riprap') return 0.24;
  if (/gabion/.test(family)) return 0.5;
  if (/metal|grate/.test(family)) return 0.3;
  if (/concrete|ceramic|stucco|plaster|solado|mosaic|tile/.test(family)) return 0.38;
  if (/rock|cliff|stone-wall|boulder/.test(family)) return 0.7;
  if (/grass|earth|soil|ground|slope|terrain/.test(family)) return 0.55;
  if (/wood|bark/.test(family)) return 0.5;
  if (family === 'asphalt-weathered') return 0.22;
  if (/asphalt/.test(family)) return 0.5;
  return 0.5;
}

function componentTextureFamily(style) {
  if (style.materialKey) {
    const preset = corridorMaterialPresets.find(item => item.key === style.materialKey);
    if (preset?.textureFamily) return preset.textureFamily;
  }
  if (style.key === 'wall') return null;
  if (style.key === 'water') return 'water';
  if (style.key === 'solado') return 'solado';
  if (style.key === 'asphalt-new') return 'asphalt-new';
  if (style.key === 'asphalt-weathered') return 'asphalt-weathered';
  if (style.key === 'asphalt-floor') return 'asphalt-floor';
  if (style.key === 'asphalt-snow') return 'asphalt-snow';
  if (style.key === 'asphalt') return 'asphalt';
  if (style.key === 'base') return 'base';
  if (style.key === 'subbase') return 'subbase';
  if (style.key === 'subgrade') return 'subgrade';
  if (style.key === 'concrete-floor') return 'concrete-floor';
  if (style.key === 'concrete-painted') return 'concrete-painted';
  if (style.key === 'concrete-moss') return 'concrete-moss';
  if (style.key === 'concrete-debris') return 'concrete-debris';
  if (style.key === 'concrete-gravel') return 'concrete-gravel';
  if (style.key === 'concrete-rock') return 'concrete-rock';
  if (style.key === 'rigid-pavement') return 'rigid-concrete-pavement';
  if (style.key === 'concrete-terrazzo') return 'concrete-terrazzo';
  if (style.key === 'concrete-stone') return 'concrete-stone';
  if (['gutter', 'wall-footing', 'wall-coping', 'wall-toe', 'concrete'].includes(style.key)) return 'concrete';
  if (['cut-slope', 'fill-slope', 'ground-removed', 'ground-fill'].includes(style.key)) return 'earth';
  if (style.key === 'bench') return 'grass';
  if (style.key === 'borrow-material') return 'borrow-earth';
  if (['wall-fill', 'own-material'].includes(style.key)) return 'earth';
  return null;
}

const waterMaterialProperties = {
  color: 0x168c9b,
  textureFamily: 'water',
  roughness: 0.035,
  bumpScale: 0.025,
  transparent: true,
  opacity: 0.78,
  physical: { clearcoat: 1, clearcoatRoughness: 0.025, ior: 1.333, envMapIntensity: 2.35 }
};

const flowingWaterMaterialProperties = {
  color: 0xffffff,
  textureFamily: 'flowing-water',
  roughness: 0.075,
  bumpScale: 0.018,
  transparent: true,
  opacity: 0.86,
  physical: { clearcoat: 1, clearcoatRoughness: 0.035, ior: 1.333, envMapIntensity: 1.8 }
};

export const corridorMaterialPresets = [
  { key: 'original', label: 'Original', color: 0x8b949e },
  { key: 'asphalt', label: 'Asfalto', color: 0x292d30, textureFamily: 'asphalt', roughness: 0.88, bumpScale: 0.015 },
  { key: 'asphalt-new', label: 'Asfalto nuevo', color: 0x1f2224, textureFamily: 'asphalt-new', roughness: 0.72, bumpScale: 0.008 },
  { key: 'asphalt-weathered', label: 'Asfalto envejecido', color: 0x292d30, textureFamily: 'asphalt-weathered', roughness: 0.94, bumpScale: 0.008 },
  { key: 'asphalt-floor', label: 'Asfalto industrial', color: 0x34383a, textureFamily: 'asphalt-floor', roughness: 0.82, bumpScale: 0.014 },
  { key: 'asphalt-snow', label: 'Asfalto nevado', color: 0x5f6567, textureFamily: 'asphalt-snow', roughness: 0.9, bumpScale: 0.015 },
  { key: 'concrete', label: 'Concreto', color: 0xb8b5aa, textureFamily: 'concrete', roughness: 0.82, bumpScale: 0.012 },
  { key: 'concrete-floor', label: 'Concreto pulido', color: 0xb0aea5, textureFamily: 'concrete-floor', roughness: 0.68, bumpScale: 0.008 },
  { key: 'concrete-painted', label: 'Concreto pintado', color: 0xc8c5ba, textureFamily: 'concrete-painted', roughness: 0.74, bumpScale: 0.01 },
  { key: 'concrete-moss', label: 'Concreto con musgo', color: 0x8f957f, textureFamily: 'concrete-moss', roughness: 0.92, bumpScale: 0.022 },
  { key: 'concrete-debris', label: 'Concreto con escombros', color: 0x99988f, textureFamily: 'concrete-debris', roughness: 0.96, bumpScale: 0.032 },
  { key: 'concrete-gravel', label: 'Concreto con grava', color: 0x9d9a8e, textureFamily: 'concrete-gravel', roughness: 0.94, bumpScale: 0.028 },
  { key: 'concrete-rock', label: 'Concreto con roca', color: 0x85877f, textureFamily: 'concrete-rock', roughness: 0.96, bumpScale: 0.032 },
  { key: 'concrete-terrazzo', label: 'Terrazzo', color: 0xbdb8ab, textureFamily: 'concrete-terrazzo', roughness: 0.72, bumpScale: 0.018 },
  { key: 'concrete-stone', label: 'Losas de piedra', color: 0xaaa89f, textureFamily: 'concrete-stone', roughness: 0.84, bumpScale: 0.025 },
  { key: 'ceramic', label: 'Cerámica', color: 0xd8d4ca, textureFamily: 'ceramic', roughness: 0.3, bumpScale: 0.01, physical: { clearcoat: 0.45, clearcoatRoughness: 0.22 } },
  { key: 'glazing', label: 'Acristalamiento', color: 0x9ecbd8, roughness: 0.08, transparent: true, opacity: 0.3, physical: { transmission: 0.55, ior: 1.52, thickness: 0.08, clearcoat: 0.9 } },
  { key: 'gabion-mesh', label: 'Malla galvanizada de gavión', color: 0x89969d, roughness: 0.46, metalness: 0.76 },
  { key: 'gabion-cage', label: 'Gavión: piedra y malla visible', color: 0xffffff, textureFamily: 'gabion-cage', roughness: 0.96, bumpScale: 0.035 },
  { key: 'gabion-rock', label: 'Piedra para gaviones', color: 0x777970, textureFamily: 'gray-rocks', roughness: 0.98, bumpScale: 0.055 },
  { key: 'masonry', label: 'Mampostería', color: 0xa34b39, textureFamily: 'brick', roughness: 0.9, bumpScale: 0.03 },
  { key: 'metal', label: 'Metal', color: 0x87939b, roughness: 0.32, metalness: 0.88, physical: { envMapIntensity: 1.2 } },
  { key: 'metallic-paint', label: 'Pintura metálica', color: 0x718493, roughness: 0.24, metalness: 0.62, physical: { clearcoat: 0.85, clearcoatRoughness: 0.16 } },
  { key: 'mirror', label: 'Espejo', color: 0xe2e8eb, roughness: 0.035, metalness: 0.96, physical: { envMapIntensity: 1.8 } },
  { key: 'plastic', label: 'Plástico', color: 0x5d91a5, roughness: 0.28, physical: { clearcoat: 0.75, clearcoatRoughness: 0.2 } },
  { key: 'solid-glass', label: 'Vidrio sólido', color: 0xb8e0e8, roughness: 0.04, transparent: true, opacity: 0.4, physical: { transmission: 0.78, ior: 1.52, thickness: 0.2 } },
  { key: 'stone', label: 'Piedra', color: 0x9a8463, textureFamily: 'rock', roughness: 0.92, bumpScale: 0.04 },
  { key: 'cobblestone', label: 'Adoquín / Empedrado', color: 0x77756d, textureFamily: 'cobblestone', roughness: 0.9, bumpScale: 0.045 },
  { key: 'concrete-pavers', label: 'Adoquín de concreto', color: 0xaaa9a2, textureFamily: 'concrete-pavers', roughness: 0.84, bumpScale: 0.032 },
  { key: 'sidewalk-pavers', label: 'Vereda adoquinada', color: 0xb5b2a8, textureFamily: 'concrete-pavers', roughness: 0.88, bumpScale: 0.026 },
  { key: 'brick-pavement', label: 'Adoquín / Emboquillado', color: 0x9f5a43, textureFamily: 'brick-pavement', roughness: 0.88, bumpScale: 0.035 },
  { key: 'stone-wall', label: 'Piedra de muro', color: 0x918575, textureFamily: 'stone-wall', roughness: 0.92, bumpScale: 0.05 },
  { key: 'concrete-pavement', label: 'Pavimento semirrígido', color: 0xa9aaa4, textureFamily: 'concrete-pavement', roughness: 0.86, bumpScale: 0.012 },
  { key: 'rigid-pavement', label: 'Pavimento rígido de concreto', color: 0xb9bbb8, textureFamily: 'rigid-concrete-pavement', roughness: 0.92, bumpScale: 0.008 },
  { key: 'clay-roof-tiles', label: 'Tejas / Enchape cerámico', color: 0xb56d45, textureFamily: 'clay-roof-tiles', roughness: 0.72, bumpScale: 0.025 },
  { key: 'wall-paint', label: 'Pintura de muro', color: 0xd5cfbf, roughness: 0.91 },
  { key: 'water', label: 'Agua', ...waterMaterialProperties },
  { key: 'water-style', label: 'Estilo Agua', ...waterMaterialProperties },
  { key: 'flowing-water', label: 'Agua en movimiento', ...flowingWaterMaterialProperties },
  { key: 'wood', label: 'Madera', color: 0x9b6b42, textureFamily: 'wood', roughness: 0.72, bumpScale: 0.025 },
  { key: 'bamboo-wood', label: 'Bambú laminado', color: 0xc2a875, textureFamily: 'bamboo-wood', roughness: 0.68, bumpScale: 0.018 },
  { key: 'rosewood', label: 'Madera de palo de rosa', color: 0x70412f, textureFamily: 'rosewood', roughness: 0.68, bumpScale: 0.022 },
  { key: 'flamed-wood', label: 'Madera negra flameada', color: 0x312c27, textureFamily: 'flamed-wood', roughness: 0.7, bumpScale: 0.022 },
  { key: 'wood-osb', label: 'Tablero OSB', color: 0xb28b5d, textureFamily: 'wood-osb', roughness: 0.84, bumpScale: 0.028 },
  { key: 'camphor-bark', label: 'Corteza de alcanforero', color: 0x675444, textureFamily: 'camphor-bark', roughness: 0.94, bumpScale: 0.038 },
  { key: 'bark', label: 'Corteza marrón', color: 0x6c5541, textureFamily: 'bark', roughness: 0.94, bumpScale: 0.04 },
  { key: 'brown-tile', label: 'Cerámica marrón', color: 0x9a7b5c, textureFamily: 'brown-tile', roughness: 0.58, bumpScale: 0.012 },
  { key: 'parquet', label: 'Parquet diagonal', color: 0x966c43, textureFamily: 'parquet', roughness: 0.64, bumpScale: 0.018 },
  { key: 'old-mosaic', label: 'Mosaico antiguo', color: 0xada493, textureFamily: 'old-mosaic', roughness: 0.66, bumpScale: 0.018 },
  { key: 'patterned-pavers', label: 'Adoquines de hormigón estampado', color: 0xaaa79d, textureFamily: 'patterned-pavers', roughness: 0.86, bumpScale: 0.034 },
  { key: 'generic', label: 'Genérico', color: 0x9ca3aa, roughness: 0.65 },
  { key: 'subbase', label: 'Subbase granular', color: 0xa69678, textureFamily: 'subbase', roughness: 0.96, bumpScale: 0.032 },
  { key: 'base', label: 'Base granular', color: 0x77756d, textureFamily: 'base', roughness: 0.94, bumpScale: 0.028 },
  { key: 'aggregate', label: 'Grava', color: 0xa99a78, textureFamily: 'aggregate', roughness: 0.94, bumpScale: 0.025 },
  { key: 'gravel-floor-2', label: 'Grava compacta tipo 2', color: 0x9c9588, textureFamily: 'gravel-floor-2', roughness: 0.96, bumpScale: 0.028 },
  { key: 'gravel-floor-3', label: 'Grava compacta tipo 3', color: 0x847c70, textureFamily: 'gravel-floor-3', roughness: 0.96, bumpScale: 0.028 },
  { key: 'gravel-floor-4', label: 'Grava compacta tipo 4', color: 0x777a72, textureFamily: 'gravel-floor-4', roughness: 0.96, bumpScale: 0.028 },
  { key: 'gravelly-sand', label: 'Arena gravosa', color: 0xaa997d, textureFamily: 'gravelly-sand', roughness: 0.97, bumpScale: 0.024 },
  { key: 'ganges-pebbles', label: 'Cantos rodados del Ganges', color: 0x7f8177, textureFamily: 'ganges-pebbles', roughness: 0.94, bumpScale: 0.038 },
  { key: 'leaf-gravel', label: 'Grava con hojas', color: 0x7d7967, textureFamily: 'leaf-gravel', roughness: 0.96, bumpScale: 0.034 },
  { key: 'compacted-gravel', label: 'Grava compactada', color: 0x97866a, textureFamily: 'compacted-gravel', roughness: 0.94, bumpScale: 0.026 },
  { key: 'river-gravel', label: 'Grava de río', color: 0x938b7c, textureFamily: 'river-gravel', roughness: 0.94, bumpScale: 0.032 },
  { key: 'sandy-gravel', label: 'Grava arenosa', color: 0xa18b69, textureFamily: 'sandy-gravel', roughness: 0.96, bumpScale: 0.024 },
  { key: 'sand', label: 'Arena', color: 0xc2a779, textureFamily: 'sand', roughness: 0.98, bumpScale: 0.018 },
  { key: 'afirmado', label: 'Afirmado', color: 0x91836d, textureFamily: 'afirmado', roughness: 0.92, bumpScale: 0.028 },
  { key: 'natural-soil', label: 'Suelo natural', color: 0x8a6546, textureFamily: 'natural-soil', roughness: 0.96, bumpScale: 0.032 },
  { key: 'subgrade', label: 'Subrasante', color: 0x8b806e, textureFamily: 'subgrade', roughness: 0.98, bumpScale: 0.03 },
  { key: 'own-material', label: 'Material propio', color: 0x8a6546, textureFamily: 'natural-soil', roughness: 0.96, bumpScale: 0.032 },
  { key: 'borrow-material', label: 'Material de préstamo', color: 0xa18b69, textureFamily: 'sandy-gravel', roughness: 0.96, bumpScale: 0.024 },
  { key: 'earth', label: 'Tierra', color: 0x8a6546, textureFamily: 'earth', roughness: 0.96, bumpScale: 0.035 },
  { key: 'black-earth', label: 'Tierra negra', color: 0x3b3028, textureFamily: 'black-earth', roughness: 0.98, bumpScale: 0.035 },
  { key: 'red-earth', label: 'Tierra roja', color: 0x984630, textureFamily: 'red-earth', roughness: 0.97, bumpScale: 0.035 },
  { key: 'brick', label: 'Ladrillo', color: 0xa34b39, textureFamily: 'brick', roughness: 0.88, bumpScale: 0.025 },
  { key: 'solado', label: 'Solado', color: 0x687a7f, textureFamily: 'solado', roughness: 0.86, bumpScale: 0.02 },
  { key: 'pool-mosaic', label: 'Mosaico azul piscina', color: 0x168bb5, textureFamily: 'pool-mosaic', roughness: 0.32, bumpScale: 0.01 },
  { key: 'steel', label: 'Acero', color: 0x9ea8b0, roughness: 0.3, metalness: 0.78 },
  { key: 'grass', label: 'Césped', color: 0x5f8a3d, textureFamily: 'grass', roughness: 0.94, bumpScale: 0.018 },
  { key: 'grass-short', label: 'Césped corto', color: 0x6b9845, textureFamily: 'grass-short', roughness: 0.92, bumpScale: 0.012 },
  { key: 'grass-dense', label: 'Césped denso', color: 0x315c2b, textureFamily: 'grass-dense', roughness: 0.96, bumpScale: 0.026 },
  { key: 'grass-dry', label: 'Césped seco', color: 0x9e8a4c, textureFamily: 'grass-dry', roughness: 0.98, bumpScale: 0.022 },
  { key: 'grass-ground', label: 'Terreno con césped', color: 0x617e3f, textureFamily: 'grass-ground', roughness: 0.94, bumpScale: 0.024 },
  { key: 'leafy-grass', label: 'Césped con hojas', color: 0x526f35, textureFamily: 'leafy-grass', roughness: 0.96, bumpScale: 0.026 },
  { key: 'sparse-grass', label: 'Césped ralo', color: 0x7b8054, textureFamily: 'sparse-grass', roughness: 0.97, bumpScale: 0.022 },
  { key: 'withered-grass', label: 'Césped marchito', color: 0x9b8e5e, textureFamily: 'withered-grass', roughness: 0.98, bumpScale: 0.024 },
  { key: 'plaster', label: 'Pared estucada', color: 0xb6b1a5, textureFamily: 'plaster', roughness: 0.88, bumpScale: 0.018 },
  { key: 'stucco', label: 'Estuco blanco', color: 0xd3d0c4, textureFamily: 'stucco', roughness: 0.86, bumpScale: 0.018 },
  { key: 'red-soil', label: 'Barro rojo', color: 0x984630, textureFamily: 'red-soil', roughness: 0.96, bumpScale: 0.035 },
  { key: 'mossy-cobblestone', label: 'Adoquín musgoso', color: 0x696d60, textureFamily: 'mossy-cobblestone', roughness: 0.94, bumpScale: 0.04 },
  { key: 'sandy-gravel-2', label: 'Grava arenosa gruesa', color: 0x9b8668, textureFamily: 'sandy-gravel-2', roughness: 0.96, bumpScale: 0.03 },
  { key: 'coast-sand', label: 'Arena costera', color: 0xc7b58f, textureFamily: 'coast-sand', roughness: 0.98, bumpScale: 0.018 },
  { key: 'bicolour-gravel', label: 'Grava bicolor', color: 0x91877a, textureFamily: 'bicolour-gravel', roughness: 0.94, bumpScale: 0.028 },
  { key: 'pebble-floor', label: 'Piso de piedras multicolor', color: 0x7e8179, textureFamily: 'pebble-floor', roughness: 0.94, bumpScale: 0.035 },
  { key: 'rock-tile', label: 'Piso de losas de roca', color: 0x77766f, textureFamily: 'rock-tile', roughness: 0.92, bumpScale: 0.032 },
  { key: 'river-pebbles', label: 'Cantos rodados', color: 0x8d897f, textureFamily: 'river-pebbles', roughness: 0.94, bumpScale: 0.036 },
  { key: 'shell-gravel', label: 'Piso con conchas marinas', color: 0xb8ad9a, textureFamily: 'shell-gravel', roughness: 0.94, bumpScale: 0.026 },
  { key: 'snow-floor', label: 'Nieve compactada', color: 0xe2e6e6, textureFamily: 'snow-floor', roughness: 0.92, bumpScale: 0.018 },
  { key: 'cliff-rock', label: 'Roca de acantilado', color: 0x817768, textureFamily: 'cliff-rock', roughness: 0.96, bumpScale: 0.05 },
  { key: 'riprap', label: 'Enrocado de protección', color: 0x777970, textureFamily: 'riprap', roughness: 0.96, bumpScale: 0.025 },
  { key: 'gray-rocks', label: 'Rocas grises', color: 0x777970, textureFamily: 'gray-rocks', roughness: 0.96, bumpScale: 0.05 },
  { key: 'rock-01', label: 'Roca tipo 1', color: 0x7b7971, textureFamily: 'rock-01', roughness: 0.96, bumpScale: 0.05 },
  { key: 'rocks-ground', label: 'Terreno rocoso', color: 0x817b70, textureFamily: 'rocks-ground', roughness: 0.97, bumpScale: 0.052 },
  { key: 'rocky-terrain', label: 'Terreno rocoso irregular', color: 0x746f64, textureFamily: 'rocky-terrain', roughness: 0.97, bumpScale: 0.055 },
  { key: 'marble-cliff', label: 'Acantilado de mármol', color: 0x99968c, textureFamily: 'marble-cliff', roughness: 0.88, bumpScale: 0.045 },
  { key: 'rock-wall', label: 'Muro de roca', color: 0x8b8172, textureFamily: 'rock-wall', roughness: 0.96, bumpScale: 0.052 },
  { key: 'stone-wall-02', label: 'Muro de piedra irregular', color: 0x948b7c, textureFamily: 'stone-wall-02', roughness: 0.94, bumpScale: 0.05 },
  { key: 'blue-metal', label: 'Chapa metálica azul', color: 0x456f91, textureFamily: 'blue-metal', roughness: 0.42, metalness: 0.78, bumpScale: 0.012 },
  { key: 'metal-plate', label: 'Chapa metálica lisa', color: 0x7d8588, textureFamily: 'metal-plate', roughness: 0.38, metalness: 0.82, bumpScale: 0.012 },
  { key: 'rusty-metal', label: 'Metal oxidado', color: 0x745445, textureFamily: 'rusty-metal', roughness: 0.72, metalness: 0.55, bumpScale: 0.032 },
  { key: 'rusty-metal-grate', label: 'Rejilla metálica oxidada', color: 0x716d62, textureFamily: 'rusty-metal-grate', roughness: 0.7, metalness: 0.62, bumpScale: 0.028 },
  { key: 'green-rust-metal', label: 'Metal verde oxidado', color: 0x667365, textureFamily: 'green-rust-metal', roughness: 0.68, metalness: 0.58, bumpScale: 0.032 },
  { key: 'blue-plaster', label: 'Pared de yeso azul', color: 0x7890a0, textureFamily: 'blue-plaster', roughness: 0.88, bumpScale: 0.022 },
  { key: 'plaster-wall', label: 'Pared de yeso gris', color: 0xb1afa5, textureFamily: 'plaster-wall', roughness: 0.88, bumpScale: 0.022 },
  { key: 'worn-mossy-plaster', label: 'Yeso envejecido con musgo', color: 0x78806b, textureFamily: 'worn-mossy-plaster', roughness: 0.92, bumpScale: 0.028 },
  { key: 'white-stucco-02', label: 'Estuco blanco texturado', color: 0xd8d6cd, textureFamily: 'white-stucco-02', roughness: 0.88, bumpScale: 0.022 },
  { key: 'moon-dusted', label: 'Terreno lunar polvoriento', color: 0x77776f, textureFamily: 'moon-dusted', roughness: 0.98, bumpScale: 0.02 },
  { key: 'moon-flat', label: 'Terreno lunar plano', color: 0x85857e, textureFamily: 'moon-flat', roughness: 0.98, bumpScale: 0.018 },
  { key: 'defense-wall', label: 'Muro defensivo', color: 0x77776f, textureFamily: 'defense-wall', roughness: 0.94, bumpScale: 0.04 },
  { key: 'farm-soil', label: 'Suelo agrícola', color: 0x775840, textureFamily: 'farm-soil', roughness: 0.96, bumpScale: 0.034 },
  { key: 'rock', label: 'Roca', color: 0x9a8463, textureFamily: 'rock', roughness: 0.92, bumpScale: 0.04 },
  { key: 'cyclopean-concrete', label: 'Concreto ciclópeo', color: 0x9a958c, textureFamily: 'concrete-rock', roughness: 0.96, bumpScale: 0.03 },
  { key: 'sidewalk-concrete', label: 'Vereda de concreto', color: 0xb5b2a8, textureFamily: 'sidewalk-concrete', roughness: 0.9, bumpScale: 0.01 },
  { key: 'embankment', label: 'Terraplén', color: 0x96704e, textureFamily: 'earth', roughness: 0.97, bumpScale: 0.035 },
  { key: 'cut-material', label: 'Material de corte', color: 0x8a5a3c, textureFamily: 'red-earth', roughness: 0.97, bumpScale: 0.035 },
  { key: 'soil-cement', label: 'Suelo-cemento', color: 0xa89f8d, textureFamily: 'concrete-stone', roughness: 0.9, bumpScale: 0.026 },
  { key: 'stabilized-soil', label: 'Suelo estabilizado', color: 0x8f7d5f, textureFamily: 'afirmado', roughness: 0.95, bumpScale: 0.028 },
  { key: 'crushed-stone', label: 'Piedra chancada', color: 0x9a8f78, textureFamily: 'aggregate', roughness: 0.95, bumpScale: 0.03 }
].sort((a, b) => a.label.localeCompare(b.label, 'es', { sensitivity: 'base' }));

const corridorOriginalMaterials = new WeakMap();

function disposeComponentMaterial(material) {
  if (Array.isArray(material)) material.forEach(item => item?.dispose());
  else material?.dispose();
}

export function applyCorridorMaterialPreset(mesh, presetKey) {
  const preset = corridorMaterialPresets.find(item => item.key === presetKey);
  if (!preset) throw new Error(`Material de corredor desconocido: ${presetKey}`);
  const isFlowingWaterPreset = presetKey === 'flowing-water';
  const isWaterPreset = presetKey === 'water' || presetKey === 'water-style' || isFlowingWaterPreset;
  const isWater2 = mesh.isWater === true || mesh.userData.water2 === true;
  if (!corridorOriginalMaterials.has(mesh)) corridorOriginalMaterials.set(mesh, mesh.material);
  const original = corridorOriginalMaterials.get(mesh);

  if (presetKey === 'original') {
    if (mesh.material !== original) disposeComponentMaterial(mesh.material);
    mesh.material = original;
    if (isWater2) {
      const waterColor = original.uniforms?.color?.value ||
        (original.color?.isColor ? original.color : null);
      if (waterColor) waterColor.setHex(0xffffff);
    }
    delete mesh.userData.materialPreset;
    return;
  }

  if (isWater2 && (!isFlowingWaterPreset || mesh.isWater === true)) {
    if (mesh.material !== original) disposeComponentMaterial(mesh.material);
    mesh.material = original;
    const waterColor = original.uniforms?.color?.value ||
      (original.color?.isColor ? original.color : null);
    if (!waterColor) throw new Error('El material de agua no tiene un color ajustable.');
    waterColor.setHex(isWaterPreset ? 0xffffff : preset.color);
    mesh.userData.materialPreset = presetKey;
    return;
  }

  const sourceMaterial = Array.isArray(original) ? original[0] : original;
  const materialOptions = {
    color: preset.color,
    transparent: Boolean(preset.transparent),
    opacity: preset.opacity ?? 1,
    depthWrite: !preset.transparent,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1
  };
  let replacement;

  if (mesh.isPoints) {
    replacement = new THREE.PointsMaterial({
      ...materialOptions,
      size: sourceMaterial.size ?? 0.08,
      sizeAttenuation: sourceMaterial.sizeAttenuation ?? true
    });
  } else if (mesh.isLine || mesh.isLineSegments || mesh.isLineLoop) {
    replacement = new THREE.LineBasicMaterial(materialOptions);
  } else {
    const isWater = isWaterPreset;
    const texture = preset.textureFamily ? componentSurfaceTexture(preset.textureFamily) : null;
    const bumpMap = preset.textureFamily && !isWater ? componentBumpTexture(preset.textureFamily) : null;
    const useNormalMap = Boolean(preset.textureFamily) && preset.textureFamily !== 'water' && !isWater;
    const normalScale = useNormalMap ? componentNormalScale(preset.textureFamily) : 0;
    const options = {
      ...materialOptions,
      color: texture ? 0xffffff : preset.color,
      map: texture,
      bumpMap,
      bumpScale: preset.bumpScale || 0,
      normalMap: useNormalMap ? componentNormalTexture(preset.textureFamily) : null,
      normalScale: useNormalMap ? new THREE.Vector2(normalScale, normalScale) : new THREE.Vector2(1, 1),
      roughness: preset.roughness,
      roughnessMap: preset.textureFamily ? componentRoughnessTexture(preset.textureFamily) : null,
      metalness: preset.metalness || 0,
      vertexColors: isFlowingWaterPreset && isWater2
        ? Boolean(mesh.geometry.getAttribute('color'))
        : sourceMaterial.vertexColors,
      side: THREE.DoubleSide,
      ...(isWater ? {
        normalMap: isFlowingWaterPreset
          ? flowingWaterNormalTexture(1)
          : waterNormalTexture(1),
        normalScale: new THREE.Vector2(0.95, 0.95),
        clearcoatNormalMap: isFlowingWaterPreset
          ? flowingWaterNormalTexture(2)
          : waterNormalTexture(2),
        clearcoatNormalScale: new THREE.Vector2(0.75, 0.75)
      } : {})
    };
    replacement = preset.physical
      ? new THREE.MeshPhysicalMaterial({ ...options, ...preset.physical })
      : new THREE.MeshStandardMaterial(options);
  }

  if (mesh.material !== original) disposeComponentMaterial(mesh.material);
  mesh.material = replacement;
  mesh.userData.materialPreset = presetKey;
}

export function applyCorridorComponentScales(mesh, textureScale, geometryScale) {
  if (!mesh?.geometry) {
    throw new TypeError('El componente del corredor no tiene geometría escalable.');
  }
  if (![textureScale, geometryScale].every(value =>
    Number.isFinite(value) && value > 0
  )) {
    throw new RangeError('Las escalas del componente deben ser números positivos.');
  }

  const geometry = mesh.geometry;
  const previousTextureScale = mesh.userData.corridorTextureScale || 1;
  const previousGeometryScale = mesh.userData.corridorGeometryScale || 1;
  if (Math.abs(textureScale - previousTextureScale) > 1e-8) {
    const uv = geometry.getAttribute('uv');
    if (uv) {
      const ratio = textureScale / previousTextureScale;
      for (let index = 0; index < uv.count; index++) {
        uv.setXY(index, uv.getX(index) * ratio, uv.getY(index) * ratio);
      }
      uv.needsUpdate = true;
    }
    mesh.userData.corridorTextureScale = textureScale;
  }

  if (Math.abs(geometryScale - previousGeometryScale) > 1e-8) {
    const position = geometry.getAttribute('position');
    if (position) {
      geometry.computeBoundingBox();
      const center = geometry.boundingBox.getCenter(new THREE.Vector3());
      const ratio = geometryScale / previousGeometryScale;
      for (let index = 0; index < position.count; index++) {
        position.setXYZ(
          index,
          center.x + (position.getX(index) - center.x) * ratio,
          center.y + (position.getY(index) - center.y) * ratio,
          center.z + (position.getZ(index) - center.z) * ratio
        );
      }
      position.needsUpdate = true;
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
    }
    mesh.userData.corridorGeometryScale = geometryScale;
  }
}

export function resetCorridorComponentMaterial(mesh) {
  if (!corridorOriginalMaterials.has(mesh)) return;
  const original = corridorOriginalMaterials.get(mesh);
  if (mesh.material !== original) disposeComponentMaterial(mesh.material);
  mesh.material = original;
  corridorOriginalMaterials.delete(mesh);
  delete mesh.userData.materialPreset;
}

function componentTileSize(textureFamily, style) {
  if (style.key === 'wall') return WALL_PANEL_LENGTH_METERS;
  if (['gabion-cage', 'gabion-rock'].includes(style.key) ||
      ['gabion-cage', 'gabion-rock'].includes(style.materialKey)) return 2.5;
  if (textureFamily === 'riprap' || style.key === 'riprap' ||
      style.materialKey === 'riprap') return 9;
  if (textureFamily === 'flowing-water') return 2.4;
  if (textureFamily === 'sidewalk-concrete') return 3.0;
  if (textureFamily === 'water') return 7;
  if (['base', 'subbase', 'subgrade', 'aggregate', 'compacted-gravel', 'river-gravel', 'sandy-gravel'].includes(textureFamily)) return 1.2;
  if (textureFamily === 'concrete-pavement') return 18.0;
  if (textureFamily === 'rigid-concrete-pavement') return 2.0;
  if (textureFamily === 'concrete' || String(textureFamily).startsWith('concrete-') || ['plaster', 'stucco', 'terrazzo'].includes(textureFamily)) return 2.0;
  if (['asphalt', 'asphalt-weathered', 'asphalt-new', 'asphalt-floor', 'asphalt-snow'].includes(textureFamily)) return 2.5;
  if (textureFamily === 'sand') return 4.0;
  return 3.0;
}

export function rigidPavementJointStations(startStation, endStation, contractionSpacing = 4.5, expansionSpacing = 27) {
  if (![startStation, endStation, contractionSpacing, expansionSpacing].every(Number.isFinite) ||
      endStation <= startStation || contractionSpacing < 2 || contractionSpacing > 15 ||
      expansionSpacing < contractionSpacing || expansionSpacing > 100) {
    throw new RangeError('Las progresivas y separaciones de juntas del pavimento son inválidas.');
  }
  const stations = [];
  for (let station = startStation + contractionSpacing; station < endStation - 1e-6; station += contractionSpacing) {
    stations.push({
      station,
      type: Math.abs(((station - startStation) / expansionSpacing) - Math.round((station - startStation) / expansionSpacing)) < 1e-6
        ? 'expansion'
        : 'contraction'
    });
  }
  return stations;
}

const waterSurfacePattern = /(?:^|[^a-záéíóúüñ])(?:agua|aguas|water|flow|flowing|flujo|r[ií]o|river|arroyo|quebrada|stream)(?:$|[^a-záéíóúüñ])/i;

const corridorComponentStyles = [
  // Materiales - patrones flexibles para funcionar con "nombre" o "CAPA: nombre"
  { key: 'asphalt-new', label: 'Asfalto nuevo', pattern: /asfalto\s*(?:nuevo|fresco)|nuevo\s*asfalto|new\s*asphalt/i, color: 0x1f2224, roughness: 0.72, infraworksColor: '#1f2224' },
  { key: 'asphalt-weathered', label: 'Asfalto envejecido', pattern: /asfalto\s*(?:envejecido|deteriorado|desgastado)|worn\s*asphalt|weathered\s*asphalt/i, color: 0x292d30, roughness: 0.94, infraworksColor: '#292d30' },
  { key: 'asphalt-snow', label: 'Asfalto nevado', pattern: /asfalto\s*(?:nevado|cubierto\s*de\s*nieve)|snow\s*asphalt/i, color: 0x5f6567, roughness: 0.9, infraworksColor: '#5f6567' },
  { key: 'asphalt', label: 'Asfalto', pattern: /asfalto|asphalt/i, color: 0x292d30, roughness: 0.88, infraworksColor: '#292d30' },
  { key: 'water', label: 'Estilo Agua', pattern: waterSurfacePattern, color: 0x168c9b, roughness: 0.2, infraworksColor: '#168c9b' },
  { key: 'subbase', label: 'Subbase', pattern: /subbase|sub-base/i, color: 0xb09a77, roughness: 0.96, infraworksColor: '#c9a84d' },
  // Base: busca "base" con o sin prefijo CAPA:
  { key: 'base', label: 'Base', pattern: /(?:CAPA:\s*)?base(?:$|[\s_(])/i, color: 0x887457, roughness: 0.94, infraworksColor: '#5d4a32' },
  { key: 'gutter', label: 'Cuneta', pattern: /cuneta|gutter|ditch/i, color: 0x9a9b97, roughness: 0.82, infraworksColor: '#9aa0a5' },
  { key: 'wall-footing', label: 'Zapata de muro', pattern: /zapata|footing|foundation/i, color: 0x989d99, roughness: 0.9, infraworksColor: '#9ea19f' },
  { key: 'wall-fill', label: 'Relleno de muro', pattern: /relleno[\s_-]*muro/i, color: 0x967451, roughness: 0.98, infraworksColor: '#6b4a30' },
  // Corona: flexible para "CAPA: corona" o "corona"
  { key: 'wall-coping', label: 'Corona de muro', pattern: /(?:CAPA:\s*)?corona$/i, color: 0xb9a57a, roughness: 0.9, infraworksColor: '#d4c48f' },
  { key: 'wall-toe', label: 'Talón de muro', pattern: /(?:CAPA:\s*)?l[_\s-]*tal[oó]n$/i, color: 0x747b82, roughness: 0.92, infraworksColor: '#5e6e72' },
  // Muro: flexible para ambos formatos
  { key: 'wall', label: 'Muro', pattern: /(?:CAPA:\s*)?(?:muro|wall)(?:$|[\s_-])/i, color: 0x777b7e, roughness: 0.9, infraworksColor: '#6b6e70' },
  { key: 'subgrade', label: 'Subrasante', pattern: /subrasante|subgrade/i, color: 0x8b806e, roughness: 0.98, infraworksColor: '#6b5b4a' },
  { key: 'own-material', label: 'Material propio', pattern: /mat\.?\s*propio|material[_\s-]*propio/i, color: 0xa5794d, roughness: 0.98, infraworksColor: '#8b7355' },
  { key: 'borrow-material', label: 'Material de préstamo', pattern: /mat\.?\s*prestamo|material(?:[_\s-]*de)?[_\s-]*prestamo|borrow/i, color: 0xd1a45e, roughness: 0.98, infraworksColor: '#c99d59' },
  // --- MATERIALES CRÍTICOS PARA INFRAESTRUCTURA VIAL ---
  { key: 'cut-slope', label: 'Talud de Corte', pattern: /(?:^|[^\w])(?:tc|talud[_\s-]*(?:de[_\s-]*)?corte|t[_\s-]*corte|cut[_\s-]*slope|slope[_\s-]*cut|excavation[_\s-]*slope|corte)(?:$|[^\w])/i, color: 0xb77d54, roughness: 0.98, infraworksColor: '#b36d2e' },
  { key: 'fill-slope', label: 'Talud de Relleno', pattern: /(?:^|[^\w])(?:tr|talud[_\s-]*(?:de[_\s-]*)?relleno|t[_\s-]*relleno|fill[_\s-]*slope|slope[_\s-]*fill|embankment[_\s-]*slope|ground[_\s-]*fill)(?:$|[^\w])|relleno$/i, color: 0x879a68, roughness: 0.98, infraworksColor: '#7d9a57' },
  { key: 'ground-removed', label: 'Desbroce / Corte', pattern: /(?:CAPA:\s*)?(?:desbroce|excavaci[oó]n|corte|ground removed)|cut\b/i, color: 0xa86843, roughness: 0.98, infraworksColor: '#a0522d' },
  { key: 'ground-fill', label: 'Relleno', pattern: /(?:CAPA:\s*)?ground[_\s-]*fill|relleno|fill\b/i, color: 0x71865a, roughness: 0.98, infraworksColor: '#6b8e23' },
  { key: 'solado', label: 'Solado', pattern: /(?:CAPA:\s*)?solado|plantilla|blinding/i, color: 0x63767b, roughness: 0.94, infraworksColor: '#5f9ea0' },
  { key: 'concrete-painted', label: 'Concreto pintado', pattern: /concreto\s*pintado|painted\s*concrete/i, color: 0xc8c5ba, roughness: 0.74, infraworksColor: '#c8c5ba' },
  { key: 'concrete-moss', label: 'Concreto con musgo', pattern: /concreto\s*(?:con\s*)?musgo|mossy\s*concrete/i, color: 0x8f957f, roughness: 0.92, infraworksColor: '#8f957f' },
  { key: 'concrete-debris', label: 'Concreto con escombros', pattern: /concreto\s*(?:con\s*)?(?:escombros|demolicion)|concrete\s*debris/i, color: 0x99988f, roughness: 0.96, infraworksColor: '#99988f' },
  { key: 'concrete-gravel', label: 'Concreto con grava', pattern: /concreto\s*(?:con\s*)?grava|gravel\s*embedded\s*concrete/i, color: 0x9d9a8e, roughness: 0.94, infraworksColor: '#9d9a8e' },
  { key: 'concrete-rock', label: 'Concreto con roca', pattern: /concreto\s*(?:con\s*)?roca|rock\s*embedded\s*concrete/i, color: 0x85877f, roughness: 0.96, infraworksColor: '#85877f' },
  { key: 'concrete-floor', label: 'Concreto pulido', pattern: /concreto\s*(?:pulido|industrial|de\s*piso)|concrete\s*(?:floor|polished)/i, color: 0xb0aea5, roughness: 0.68, infraworksColor: '#b0aea5' },
  { key: 'rigid-pavement', label: 'Pavimento rígido de concreto', pattern: /(?:pavimento\s+(?:de\s+)?concreto\s+r[ií]gid[oa]|pavimento\s+r[ií]gid[oa]|rigid\s+(?:plain\s+)?concrete\s+pavement|pcc\s+pavement)/i, color: 0xb9bbb8, roughness: 0.92, infraworksColor: '#b9bbb8' },
  { key: 'concrete-terrazzo', label: 'Terrazzo', pattern: /terrazzo/i, color: 0xbdb8ab, roughness: 0.72, infraworksColor: '#bdb8ab' },
  { key: 'concrete-stone', label: 'Concreto / Piedra natural', pattern: /losas?\s*de\s*concreto|concrete\s*stone|piedra\s*(?:natural|de\s*concreto)/i, color: 0xaaa89f, roughness: 0.84, infraworksColor: '#aaa89f' },
  { key: 'concrete', label: 'Concreto', pattern: /(?:CAPA:\s*)?concreto|concrete/i, color: 0xb5b7b2, roughness: 0.92, infraworksColor: '#a0522d' },
  // Borde de hombro y banquetas
  { key: 'shoulder-edge', label: 'Borde de Hombro', pattern: /(?:CAPA:\s*)?l[_\s-]*hombro$/i, color: 0x8bc34a, roughness: 0.88, infraworksColor: '#7aa131' },
  { key: 'bench', label: 'Banqueta', pattern: /(?:CAPA:\s*)?banqueta|berm|banqueta\b/i, color: 0x4f9b9b, roughness: 0.9, infraworksColor: '#3a9d6b' }
];

// Conjuntos de estilos por tipo de trabajo/escenario
const workTypeStyles = {
  highway: { // Autopista/Highway estándar
    include: ['asphalt', 'water', 'base', 'subbase', 'concrete', 'rigid-pavement', 'gutter', 'shoulder-edge', 'cut-slope', 'fill-slope', 'ground-removed', 'ground-fill', 'bench', 'subgrade', 'own-material', 'borrow-material', 'wall', 'wall-fill', 'wall-footing', 'wall-coping', 'wall-toe', 'solado'],
    exclude: ['water', 'cut-slope', 'fill-slope']
  },
  rural: { // Carretera Rural
    include: ['asphalt', 'water', 'base', 'subbase', 'gravel', 'ground-removed', 'cut-slope', 'fill-slope', 'bench', 'own-material'],
    exclude: ['water', 'concrete']
  },
  urban: { // Carretera Urbana
    include: ['asphalt', 'water', 'concrete', 'rigid-pavement', 'base', 'subbase', 'gutter', 'shoulder-edge', 'cut-slope', 'fill-slope', 'bench', 'wall', 'own-material'],
    exclude: ['cut-slope', 'fill-slope', 'ground-removed']
  },
  construction: { // Zona de Trabajo
    include: ['ground-removed', 'ground-fill', 'own-material', 'borrow-material', 'cut-slope', 'fill-slope'],
    exclude: ['asphalt', 'concrete', 'water']
  },
  maintenance: { // Mantenimiento
    include: ['asphalt', 'concrete', 'rigid-pavement', 'ground-fill', 'own-material'],
    exclude: ['cut-slope', 'fill-slope', 'ground-removed']
  },
  residential: { // Residencial
    include: ['asphalt', 'concrete', 'rigid-pavement', 'ground-fill', 'own-material', 'bench', 'solado'],
    exclude: ['cut-slope', 'fill-slope', 'ground-removed', 'borrow-material']
  },
  industrial: { // Industrial
    include: ['asphalt', 'concrete', 'rigid-pavement', 'ground-fill', 'own-material', 'borrow-material', 'wall'],
    exclude: ['cut-slope', 'fill-slope', 'ground-removed', 'bench', 'shoulder-edge']
  },
  bridge: { // Puente
    include: ['concrete', 'rigid-pavement', 'own-material', 'borrow-material'],
    exclude: ['asphalt', 'ground-removed', 'cut-slope', 'fill-slope', 'shoulder-edge']
  },
  tunnel: { // Túnel
    include: ['concrete', 'light', 'own-material'],
    exclude: ['asphalt', 'ground-removed', 'cut-slope', 'fill-slope', 'shoulder-edge']
  }
};

let activeWorkType = 'highway'; // Tipo de trabajo activo por defecto

// Mapeo de nombres amigables para mostrar en la UI
const workTypeDisplayNames = {
  highway: 'Autopista/Highway',
  rural: 'Carretera Rural',
  urban: 'Carretera Urbana',
  construction: 'Zona de Trabajo',
  maintenance: 'Mantenimiento',
  residential: 'Residencial',
  industrial: 'Industrial',
  bridge: 'Puente',
  tunnel: 'Túnel'
};

function profileEnvelope(points) {
  const sorted = points.slice().sort((a, b) => a.offset - b.offset);
  const groups = [];
  sorted.forEach(point => {
    let group = groups[groups.length - 1];
    if (!group || Math.abs(group.offset - point.offset) > 1e-4) {
      group = { offset: point.offset, min: point.elevation, max: point.elevation };
      groups.push(group);
    } else {
      group.min = Math.min(group.min, point.elevation);
      group.max = Math.max(group.max, point.elevation);
    }
  });
  return groups;
}

function sameSurfaceProfile(a, b, tolerance = 0.005) {
  return a.relative === b.relative &&
    a.closedArea === b.closedArea &&
    a.points.length === b.points.length &&
    a.points.every((point, index) =>
      Math.abs(point.offset - b.points[index].offset) <= tolerance &&
      Math.abs(point.elevation - b.points[index].elevation) <= tolerance
    );
}

function closedProfile(surface) {
  const points = surface.points;
  const isClosed = surface.closedArea === true || (
    points.length > 2 &&
    Math.hypot(
      points[0].offset - points[points.length - 1].offset,
      points[0].elevation - points[points.length - 1].elevation
    ) <= 1e-5
  );
  if (!isClosed) return null;

  const ring = points.map(point => ({
    offset: point.offset,
    elevation: point.elevation,
    codes: (point.codes || (point.code ? [point.code] : []))
      .map(code => String(code || '').trim())
      .filter(Boolean)
  }));
  if (ring.length > 1 &&
    Math.hypot(ring[0].offset - ring[ring.length - 1].offset, ring[0].elevation - ring[ring.length - 1].elevation) <= 1e-5) {
    ring.pop();
  }
  for (let i = ring.length - 1; i >= 0; i--) {
    const previous = ring[(i + ring.length - 1) % ring.length];
    if (Math.hypot(ring[i].offset - previous.offset, ring[i].elevation - previous.elevation) <= 1e-5) {
      ring.splice(i, 1);
    }
  }
  if (ring.length < 3) return null;

  let area = 0;
  ring.forEach((point, index) => {
    const next = ring[(index + 1) % ring.length];
    area += point.offset * next.elevation - next.offset * point.elevation;
  });
  if (Math.abs(area) <= 1e-6) return null;
  if (area < 0) ring.reverse();

  const start = ring.reduce((best, point, index) =>
    point.offset < ring[best].offset ||
    (point.offset === ring[best].offset && point.elevation < ring[best].elevation)
      ? index
      : best, 0);
  return ring.slice(start).concat(ring.slice(0, start));
}

function forEachSplitClosedSectionProfile(surface, callback) {
  const isSamePoint = (a, b) =>
    Math.hypot(a.offset - b.offset, a.elevation - b.elevation) <= 1e-5;
  let segmentStart = 0;
  let closedParts = 0;
  for (let index = 3; index < surface.points.length; index++) {
    if (!isSamePoint(surface.points[segmentStart], surface.points[index])) continue;
    closedParts++;
    segmentStart = index + 1;
    if (closedParts > 1) break;
  }
  const hasMultipleParts = closedParts > 1 ||
    (closedParts === 1 && surface.points.length - segmentStart >= 2);
  if (!hasMultipleParts) {
    callback(surface);
    return;
  }

  const parts = [];
  let current = [];

  surface.points.forEach(point => {
    current.push(point);
    if (current.length >= 4 && isSamePoint(current[0], point)) {
      parts.push(current);
      current = [];
    }
  });
  if (current.length >= 2) parts.push(current);
  if (parts.length <= 1) {
    callback(surface);
    return;
  }
  parts.forEach(points => callback({
    ...surface,
    points,
    closedArea: points.length > 2 && isSamePoint(points[0], points[points.length - 1])
  }));
}

function resampleClosedProfile(ring, count) {
  const segments = ring.map((point, index) => {
    const next = ring[(index + 1) % ring.length];
    return {
      start: point,
      end: next,
      length: Math.hypot(next.offset - point.offset, next.elevation - point.elevation)
    };
  });
  const perimeter = segments.reduce((sum, segment) => sum + segment.length, 0);
  if (perimeter <= 1e-6) return null;

  return Array.from({ length: count }, (_, index) => {
    let remaining = perimeter * index / count;
    for (const segment of segments) {
      if (remaining <= segment.length || segment === segments[segments.length - 1]) {
        const t = segment.length > 0 ? remaining / segment.length : 0;
        return {
          offset: THREE.MathUtils.lerp(segment.start.offset, segment.end.offset, t),
          elevation: THREE.MathUtils.lerp(segment.start.elevation, segment.end.elevation, t),
          codes: Array.from(new Set([
            ...(segment.start.codes || []),
            ...(segment.end.codes || [])
          ]))
        };
      }
      remaining -= segment.length;
    }
    return ring[0];
  });
}

function componentSide(surface) {
  const offsets = surface.points.map(point => point.offset);
  const center = (Math.min(...offsets) + Math.max(...offsets)) / 2;
  return center < -1e-3 ? 'izquierdo' : center > 1e-3 ? 'derecho' : 'central';
}

function componentTrackName(surface) {
  return String(surface.trackName || surface.name || '')
    .replace(/^.*?\s+-\s+[^-]+\s+-\s+material list\s+-\s+\(\d+\)\s+-\s*/i, '')
    .replace(/^\s*lm[-_\s]+carretera\s+-\s+[^\s-]+\s+-\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function splitGutterLoops(points) {
  const loops = [];
  let current = [];
  points.forEach(point => {
    if (current.length >= 3 &&
      Math.hypot(point.offset - current[0].offset, point.elevation - current[0].elevation) <= 1e-4) {
      loops.push(current);
      current = [];
      return;
    }
    if (current.length >= 3 && Math.abs(point.offset - current[current.length - 1].offset) > 1.5) {
      loops.push(current);
      current = [point];
      return;
    }
    current.push(point);
  });
  if (current.length >= 3) loops.push(current);
  return loops;
}

function cleanLoopPoints(points) {
  const cleaned = [];
  points.forEach(point => {
    const prev = cleaned[cleaned.length - 1];
    if (!prev || Math.hypot(point.offset - prev.offset, point.elevation - prev.elevation) > 1e-5) {
      cleaned.push({ offset: point.offset, elevation: point.elevation });
    }
  });
  if (cleaned.length > 1 &&
    Math.hypot(cleaned[0].offset - cleaned[cleaned.length - 1].offset, cleaned[0].elevation - cleaned[cleaned.length - 1].elevation) <= 1e-5) {
    cleaned.pop();
  }
  return cleaned;
}

function trapezoidalMeanElevation(path) {
  const sorted = path.slice().sort((a, b) => a.offset - b.offset);
  const span = sorted[sorted.length - 1].offset - sorted[0].offset;
  if (span <= 1e-6) {
    return sorted.reduce((sum, point) => sum + point.elevation, 0) / sorted.length;
  }
  let area = 0;
  for (let i = 0; i < sorted.length - 1; i++) {
    area += 0.5 * (sorted[i].elevation + sorted[i + 1].elevation) * (sorted[i + 1].offset - sorted[i].offset);
  }
  return area / span;
}

function buildWaterProfileFromChannel(channelProfile, surface) {
  if (channelProfile.length < 3) return null;
  let floorIndex = 1;
  for (let i = 2; i < channelProfile.length - 1; i++) {
    if (channelProfile[i].elevation < channelProfile[floorIndex].elevation) {
      floorIndex = i;
    }
  }
  const floorElevation = channelProfile[floorIndex].elevation;
  let leftRimElevation = -Infinity;
  for (let i = 0; i <= floorIndex; i++) {
    if (channelProfile[i].elevation > leftRimElevation) leftRimElevation = channelProfile[i].elevation;
  }
  let rightRimElevation = -Infinity;
  for (let i = floorIndex; i < channelProfile.length; i++) {
    if (channelProfile[i].elevation > rightRimElevation) rightRimElevation = channelProfile[i].elevation;
  }
  const rimElevation = Math.min(leftRimElevation, rightRimElevation);
  const depth = rimElevation - floorElevation;
  if (depth < 0.04) return null;

  const waterHeight = THREE.MathUtils.clamp(depth * 0.46, 0.055, Math.min(0.22, depth * 0.72));
  const waterLevel = floorElevation + waterHeight;
  const waterEdge = (a, b) => {
    if (waterLevel < Math.min(a.elevation, b.elevation) ||
      waterLevel > Math.max(a.elevation, b.elevation)) return null;
    const span = b.elevation - a.elevation;
    if (Math.abs(span) < 1e-8) return null;
    return THREE.MathUtils.lerp(a.offset, b.offset, (waterLevel - a.elevation) / span);
  };
  let leftOffset = null;
  for (let index = floorIndex - 1; index >= 0 && leftOffset === null; index--) {
    leftOffset = waterEdge(channelProfile[index], channelProfile[index + 1]);
  }
  let rightOffset = null;
  for (let index = floorIndex; index < channelProfile.length - 1 && rightOffset === null; index++) {
    rightOffset = waterEdge(channelProfile[index], channelProfile[index + 1]);
  }
  if (leftOffset === null || rightOffset === null || rightOffset - leftOffset < 0.04) return null;

  const interiorBed = channelProfile
    .filter(point => point.offset > leftOffset + 1e-5 && point.offset < rightOffset - 1e-5 && point.elevation <= waterLevel + 1e-5)
    .map(point => ({ offset: point.offset, elevation: point.elevation }));
  const bedPoints = [
    { offset: leftOffset, elevation: waterLevel },
    ...interiorBed,
    { offset: rightOffset, elevation: waterLevel }
  ];

  const trackName = `water:${componentTrackName(surface)}`;
  return {
    name: `Agua en cuneta (${componentTrackName(surface)})`,
    trackName,
    points: [
      { offset: leftOffset, elevation: waterLevel + 0.003 },
      { offset: rightOffset, elevation: waterLevel + 0.003 }
    ],
    bedPoints,
    waterLevel: waterLevel + 0.003,
    relative: surface.relative,
    closedArea: false
  };
}

function waterProfilesFromGutter(surface) {
  if (!/(?:cuneta|gutter|ditch)/i.test(surface.name)) return [];
  const rawPoints = surface.points || [];
  if (rawPoints.length < 3) return [];

  const loops = splitGutterLoops(rawPoints);
  if (loops.length) {
    const profiles = [];
    loops.forEach(loop => {
      const ring = cleanLoopPoints(loop);
      if (ring.length < 4) return;
      let area = 0;
      ring.forEach((point, index) => {
        const next = ring[(index + 1) % ring.length];
        area += point.offset * next.elevation - next.offset * point.elevation;
      });
      if (Math.abs(area) <= 1e-6) {
        const openSorted = ring.slice().sort((a, b) => a.offset - b.offset);
        const openProfile = buildWaterProfileFromChannel(openSorted, surface);
        if (openProfile) profiles.push(openProfile);
        return;
      }

      const leftIndex = ring.reduce((index, point, candidate) =>
        point.offset < ring[index].offset ? candidate : index, 0);
      const rightIndex = ring.reduce((index, point, candidate) =>
        point.offset > ring[index].offset ? candidate : index, 0);
      if (leftIndex === rightIndex) return;

      const walkRing = step => {
        const points = [];
        for (let index = leftIndex, count = 0; count <= ring.length; count++, index = (index + step + ring.length) % ring.length) {
          points.push(ring[index]);
          if (index === rightIndex) return points;
        }
        return [];
      };
      const paths = [walkRing(1), walkRing(-1)].filter(path => path.length >= 3);
      if (paths.length !== 2) return;

      // Elegir la cadena superior (canal abierto al aire), nunca la cara inferior de cimentación.
      const upperPath = paths.sort((a, b) => trapezoidalMeanElevation(b) - trapezoidalMeanElevation(a))[0];
      const channelProfile = upperPath
        .map(point => ({ offset: point.offset, elevation: point.elevation }))
        .sort((a, b) => a.offset - b.offset);
      const waterProfile = buildWaterProfileFromChannel(channelProfile, surface);
      if (waterProfile) profiles.push(waterProfile);
    });
    if (profiles.length) return profiles;
  }

  const openSorted = rawPoints
    .map(point => ({ offset: point.offset, elevation: point.elevation }))
    .sort((a, b) => a.offset - b.offset);
  const fallback = buildWaterProfileFromChannel(openSorted, surface);
  return fallback ? [fallback] : [];
}

function matchesComponentStyle(style, surface) {
  const isWater = waterSurfacePattern.test(surface.name);
  if (isWater) return style.key === 'water';
  if (style.key === 'gutter' &&
    /(?:^|[\s_-])(?:sub[\s_-]*base|base|relleno|fill|material|pavimento|asfalto|concreto|subrasante|subgrade)(?:$|[\s_-])/i.test(surface.name)) {
    return false;
  }
  if (style.key === 'cut-slope' || style.key === 'fill-slope') {
    return corridorSlopeStyleKey(surface.name) === style.key;
  }
  if (style.key === 'base' && /\bsub[\s_-]*base\b/i.test(surface.name)) return false;
  if (style.key === 'wall' &&
    /\b(?:zapata|footing|foundation|corona|coping|tal[oó]n|toe)\b/i.test(surface.name)) return false;
  if (style.key === 'wall' && /relleno[\s_-]*muro/i.test(surface.name)) return false;
  if (style.key === 'ground-fill' && /relleno[\s_-]*muro/i.test(surface.name)) return false;
  if (style.key === 'ground-removed' && corridorSlopeStyleKey(surface.name) === 'cut-slope') return false;
  if (style.key === 'ground-fill' && corridorSlopeStyleKey(surface.name) === 'fill-slope') return false;
  if (style.key === 'ground-removed' && /talud[\s_-]*corte|^t[\s_-]*corte$|^corte$/i.test(surface.name)) return false;
  if (style.key === 'ground-fill' && /talud[\s_-]*relleno|^t[\s_-]*relleno$/i.test(surface.name)) return false;
  if (style.key === 'ground-fill' && /ground[\s_-]*fill/i.test(surface.name)) return false;
  return style.pattern.test(surface.name);
}

function createComponentStyleMatcher() {
  const cache = new Map();
  return (style, surface) => {
    let styleCache = cache.get(style.key);
    if (!styleCache) {
      styleCache = new Map();
      cache.set(style.key, styleCache);
    }
    const name = surface.name;
    if (!styleCache.has(name)) {
      styleCache.set(name, matchesComponentStyle(style, surface));
    }
    return styleCache.get(name);
  };
}

function sampleProfileEnvelope(groups, offset) {
  let next = groups.findIndex(point => point.offset >= offset);
  if (next < 0) next = groups.length - 1;
  const a = groups[Math.max(0, next - 1)];
  const b = groups[next];
  const span = b.offset - a.offset;
  const t = span > 0 ? THREE.MathUtils.clamp((offset - a.offset) / span, 0, 1) : 0;
  return {
    min: THREE.MathUtils.lerp(a.min, b.min, t),
    max: THREE.MathUtils.lerp(a.max, b.max, t)
  };
}

function alignmentOffsetVector(tangent) {
  return new THREE.Vector2(-tangent.y, tangent.x);
}

function pathSegmentIndexAtStation(path, station) {
  let low = 0;
  let high = path.length - 2;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (path[middle + 1].station < station) low = middle + 1;
    else high = middle;
  }
  return low;
}

function alignmentFrameAt(path, station, origin) {
  const index = pathSegmentIndexAtStation(path, station);
  const a = path[index];
  const b = path[index + 1];
  const span = b.station - a.station;
  const t = span > 0 ? THREE.MathUtils.clamp((station - a.station) / span, 0, 1) : 0;
  const rawPosition = new THREE.Vector2(
    THREE.MathUtils.lerp(a.x, b.x, t),
    THREE.MathUtils.lerp(a.y, b.y, t)
  );
  const scenePosition = horizontalToScene(
    { x: rawPosition.x, y: rawPosition.y },
    origin
  );
  const sceneA = horizontalToScene(a, origin);
  const sceneB = horizontalToScene(b, origin);
  const position = new THREE.Vector2(scenePosition.x, scenePosition.z);
  const tangent = new THREE.Vector2(
    sceneB.x - sceneA.x,
    sceneB.z - sceneA.z
  ).normalize();
  return { position, right: alignmentOffsetVector(tangent) };
}

function componentMaterial(style, asphaltMap, surfaceMap, hasWallTexture) {
  const isWallFill = style.key === 'wall-fill';
  const hasAsphaltMap = style.key === 'asphalt' && asphaltMap;
  const textureFamily = componentTextureFamily(style);
  const hasSuppliedTexture = Boolean(suppliedSurfaceTextureFiles[textureFamily]) && Boolean(surfaceMap);
  const bumpFamily = hasWallTexture ? null : hasAsphaltMap ? 'asphalt' : textureFamily;
  const isSlopeEarth = ['cut-slope', 'fill-slope'].includes(style.key);
  const bumpScale = hasWallTexture ? 0.05
    : hasAsphaltMap ? 0.015
      : ['cut-slope', 'ground-removed'].includes(style.key) ? 0.075
        : ['base', 'subbase', 'subgrade', 'aggregate'].includes(textureFamily) ? 0.022
          : ['concrete', 'concrete-pavement', 'rigid-concrete-pavement'].includes(textureFamily) ? 0.01
            : bumpFamily ? 0.035 : 0;
  const useNormalMap = Boolean(bumpFamily) && bumpFamily !== 'water';
  const normalScale = useNormalMap ? componentNormalScale(bumpFamily) : 0;
  const material = new THREE.MeshStandardMaterial({
    color: hasWallTexture || hasAsphaltMap || hasSuppliedTexture || surfaceMap
      ? 0xffffff
      : isSlopeEarth ? 0x8f8066 : style.color,
    map: hasWallTexture ? wallSurfaceTexture() : hasAsphaltMap ? asphaltMap : surfaceMap,
    bumpMap: hasWallTexture ? wallSurfaceTexture() : bumpFamily ? componentBumpTexture(bumpFamily) : null,
    bumpScale: hasWallTexture ? 0.035 : bumpScale,
    normalMap: useNormalMap ? componentNormalTexture(bumpFamily) : null,
    normalScale: useNormalMap ? new THREE.Vector2(normalScale, normalScale) : new THREE.Vector2(1, 1),
    roughness: hasAsphaltMap ? 0.72 : style.roughness,
    roughnessMap: textureFamily ? componentRoughnessTexture(textureFamily) : null,
    metalness: 0,
    envMapIntensity: 0.45,
    transparent: isWallFill,
    opacity: isWallFill ? 0.38 : 1,
    depthWrite: !isWallFill,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    side: THREE.DoubleSide
  });
  return material;
}

function createComponentMesh(geometry, style, trackLabel, alignment, asphaltMap, surfaceMap, hasWallTexture) {
  const isWallFill = style.key === 'wall-fill';
  const isWater = style.key === 'water';
  const mesh = isWater
    ? new THREE.Mesh(geometry, new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.72,
        roughness: 0.18,
        metalness: 0.05,
        clearcoat: 0.35,
        side: THREE.DoubleSide,
        depthWrite: false
      }))
    : new THREE.Mesh(
        geometry,
        componentMaterial(style, asphaltMap, surfaceMap, hasWallTexture)
      );
  if (isWater) {
    mesh.material.depthWrite = false;
    mesh.material.side = THREE.DoubleSide;
  }
  mesh.name = `${style.label} (${trackLabel}) - ${alignment.name || 'Corredor'}`;
  mesh.userData.source = 'LandXML Corridor Component';
  mesh.userData.componentKey = style.key;
  const depthPriority = {
    'asphalt': 6,
    'concrete': 5,
    'gutter': 4,
    'base': 3,
    'subbase': 2,
    'subgrade': 1,
    'wall': 7,
    'wall-coping': 8,
    'wall-footing': 7,
    'wall-fill': 6,
    'wall-toe': 7
  };
  const depthOffset = (depthPriority[style.key] || 0) * 0.003;
  mesh.position.y += depthOffset;
  mesh.renderOrder = depthPriority[style.key] ? 10 + depthPriority[style.key] : 1;
  if (isWater) mesh.userData.water2 = true;
  if (isWater) {
    mesh.renderOrder = 2;
    mesh.castShadow = false;
  }
  if (hasWallTexture) mesh.userData.materialDescription = 'Concreto aparente texturizado (aproximación visual)';
  else if (surfaceMap) mesh.userData.materialDescription = `${componentTextureFamily(style)} procedural (aproximación visual)`;
  if (isWallFill) mesh.userData.materialDescription = 'Relleno contextual transparente para distinguir materiales internos';
  if (isWater) mesh.userData.materialDescription = 'Agua Water2 con reflejo, refracción, doble normal animado y gradiente por profundidad';
  const shadowlessStyles = new Set([
    'cut-slope', 'fill-slope', 'ground-removed', 'ground-fill',
    'own-material', 'borrow-material', 'subgrade', 'wall-fill'
  ]);
  if (!isWater && !shadowlessStyles.has(style.key)) mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function alignmentTangentAt(path, station, origin) {
  const firstStation = path[0].station;
  const lastStation = path[path.length - 1].station;
  const span = Math.max(Math.min(1, (lastStation - firstStation) * 0.1), 0.05);
  const s0 = Math.max(firstStation, station - span);
  const s1 = Math.min(lastStation, station + span);
  const a = alignmentFrameAt(path, s0, origin).position;
  const b = alignmentFrameAt(path, s1, origin).position;
  const dir = new THREE.Vector3(b.x - a.x, 0, b.y - a.y);
  if (dir.lengthSq() <= 1e-10) return new THREE.Vector3(0, 0, 1);
  return dir.normalize();
}

function alignClosedRings(rings) {
  if (!rings.length) return rings;
  const count = rings[0].length;
  if (!rings.every(ring => ring.length === count)) return rings;

  const centroid = ring => {
    let sumO = 0;
    let sumE = 0;
    ring.forEach(point => { sumO += point.offset; sumE += point.elevation; });
    return { offset: sumO / ring.length, elevation: sumE / ring.length };
  };

  const aligned = [rings[0]];
  let prevCentered = (() => {
    const c = centroid(rings[0]);
    return rings[0].map(p => ({ offset: p.offset - c.offset, elevation: p.elevation - c.elevation }));
  })();

  for (let row = 1; row < rings.length; row++) {
    const ring = rings[row];
    const c = centroid(ring);
    const centered = ring.map(p => ({ offset: p.offset - c.offset, elevation: p.elevation - c.elevation }));
    let bestShift = 0;
    let bestReverse = false;
    let bestCost = Infinity;
    for (const reverse of [false, true]) {
      for (let shift = 0; shift < count; shift++) {
        let cost = 0;
        for (let i = 0; i < count; i++) {
          const sourceIndex = reverse
            ? (shift - i + count) % count
            : (i + shift) % count;
          const p = centered[sourceIndex];
          const q = prevCentered[i];
          const doff = p.offset - q.offset;
          const delev = p.elevation - q.elevation;
          cost += doff * doff + delev * delev;
          const pCodes = new Set(ring[sourceIndex].codes || []);
          const qCodes = new Set(aligned[row - 1][i].codes || []);
          const exactCodeMatch = pCodes.size && qCodes.size &&
            Array.from(pCodes).some(code => qCodes.has(code));
          const noCodeMatch = pCodes.size && qCodes.size &&
            !Array.from(pCodes).some(code => qCodes.has(code));
          if (noCodeMatch) cost += 1000000;
          else if (exactCodeMatch) cost -= 100;
        }
        if (cost < bestCost) {
          bestCost = cost;
          bestShift = shift;
          bestReverse = reverse;
        }
      }
    }
    const ordered = bestReverse ? ring.slice().reverse() : ring;
    const rotated = bestShift === 0
      ? ordered
      : ordered.slice(bestShift).concat(ordered.slice(0, bestShift));
    aligned.push(rotated);
    prevCentered = rotated.map(p => ({ offset: p.offset - c.offset, elevation: p.elevation - c.elevation }));
  }
  return aligned;
}

function splitRingIntoSmoothChains(profiles, creaseDotThreshold = 0.94) {
  const count = profiles[0].length;
  const isCrease = new Array(count).fill(false);

  for (let i = 0; i < count; i++) {
    let minDot = 1;
    for (const ring of profiles) {
      const prev = ring[(i - 1 + count) % count];
      const curr = ring[i];
      const next = ring[(i + 1) % count];
      const ax = curr.offset - prev.offset;
      const ay = curr.elevation - prev.elevation;
      const bx = next.offset - curr.offset;
      const by = next.elevation - curr.elevation;
      const lenA = Math.hypot(ax, ay);
      const lenB = Math.hypot(bx, by);
      if (lenA > 1e-6 && lenB > 1e-6) {
        const dot = (ax * bx + ay * by) / (lenA * lenB);
        if (dot < minDot) minDot = dot;
      }
    }
    if (minDot < creaseDotThreshold) isCrease[i] = true;
  }

  const firstCrease = isCrease.findIndex(Boolean);
  if (firstCrease === -1) {
    return [Array.from({ length: count + 1 }, (_, step) => step % count)];
  }

  const chains = [];
  let chain = [firstCrease];
  for (let step = 1; step <= count; step++) {
    const idx = (firstCrease + step) % count;
    chain.push(idx);
    if (isCrease[idx] || step === count) {
      if (chain.length >= 2) chains.push(chain);
      if (step < count) chain = [idx];
    }
  }
  return chains;
}

function appendOrientedQuad(positions, indices, a, b, c, d, expectedNormal) {
  const pA = new THREE.Vector3(positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2]);
  const pB = new THREE.Vector3(positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2]);
  const pC = new THREE.Vector3(positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2]);
  const normal = pB.clone().sub(pA).cross(pC.clone().sub(pA));
  if (normal.lengthSq() > 1e-12 && expectedNormal && normal.dot(expectedNormal) < 0) {
    indices.push(a, c, b, c, d, b);
  } else {
    indices.push(a, b, c, c, b, d);
  }
}

function appendPlanarPolygonCap(
  positions, uvs, indices, ring2D, worldPoints, forwardDir, capSign,
  tileSize, vertExag, hasWallTexture
) {
  if (ring2D.length < 3) return;
  const triangles = THREE.ShapeUtils.triangulateShape(
    ring2D.map(point => new THREE.Vector2(point.offset, point.elevation)),
    []
  );
  if (!triangles.length) return;

  let minOffset = Infinity;
  let minElev = Infinity;
  ring2D.forEach(point => {
    if (point.offset < minOffset) minOffset = point.offset;
    if (point.elevation < minElev) minElev = point.elevation;
  });

  const base = positions.length / 3;
  const uTileSize = hasWallTexture ? WALL_PANEL_LENGTH_METERS : tileSize;
  const vTileSize = hasWallTexture ? WALL_PANEL_HEIGHT_METERS : tileSize;
  ring2D.forEach((point, idx) => {
    const wp = worldPoints[idx];
    positions.push(wp.x, wp.y, wp.z);
    uvs.push(
      (point.offset - minOffset) / uTileSize,
      (point.elevation - minElev) * vertExag / vTileSize
    );
  });

  triangles.forEach(([t0, t1, t2]) => {
    const p0 = worldPoints[t0];
    const p1 = worldPoints[t1];
    const p2 = worldPoints[t2];
    const triNormal = p1.clone().sub(p0).cross(p2.clone().sub(p0));
    if (triNormal.lengthSq() <= 1e-12) return;
    if (triNormal.dot(forwardDir) * capSign < 0) {
      indices.push(base + t0, base + t2, base + t1);
    } else {
      indices.push(base + t0, base + t1, base + t2);
    }
  });
}

function longitudinalUvDistances(worldRows) {
  const distances = [];
  worldRows.forEach((row, rowIndex) => {
    const previousRow = worldRows[rowIndex - 1];
    distances.push(row.map((point, columnIndex) => {
      if (!previousRow) return 0;
      return distances[rowIndex - 1][columnIndex] + point.distanceTo(previousRow[columnIndex]);
    }));
  });
  return distances;
}

function loftClosedComponentRun(alignment, sections, style, trackLabel, vertExag, origin, asphaltMap, surfaceMap, columnCount) {
  const path = alignment.points || [];
  const rawRings = sections.map(section => closedProfile(section.surface));
  if (rawRings.some(ring => !ring)) return null;

  const sameVertexCount = rawRings.every(ring => ring.length === rawRings[0].length);
  const profiles = sameVertexCount
    ? alignClosedRings(rawRings)
    : alignClosedRings(rawRings.map(ring => resampleClosedProfile(ring, columnCount)));
  if (profiles.some(profile => !profile)) return null;

  const positions = [];
  const uvs = [];
  const indices = [];
  const hasWallTexture = style.key === 'wall';
  const textureFamily = componentTextureFamily(style);
  const tileSize = componentTileSize(textureFamily, style);

  const frames = sections.map(section => alignmentFrameAt(path, section.station, origin));
  const profileElevations = sections.map(section =>
    section.surface.relative ? profileElevationAt(alignment, section.station) : 0
  );
  const worldRings = sections.map((section, row) => {
    const { position, right } = frames[row];
    const baseElev = profileElevations[row];
    return profiles[row].map(point => new THREE.Vector3(
      position.x + right.x * point.offset,
      (point.elevation + baseElev - origin.elevation) * vertExag,
      position.y + right.y * point.offset
    ));
  });
  const longitudinalDistances = longitudinalUvDistances(worldRings);

  const chains = splitRingIntoSmoothChains(profiles);
  const rowCount = sections.length;

  chains.forEach(chain => {
    const chainLen = chain.length;
    const base = positions.length / 3;

    sections.forEach((section, row) => {
      const profile = profiles[row];
      const baseElev = profileElevations[row];
      let arcDist = 0;
      for (let col = 0; col < chainLen; col++) {
        const ptIdx = chain[col];
        const pt = profile[ptIdx];
        if (col > 0) {
          const prevPt = profile[chain[col - 1]];
          arcDist += Math.hypot(
            pt.offset - prevPt.offset,
            (pt.elevation - prevPt.elevation) * vertExag
          );
        }
        const wp = worldRings[row][ptIdx];
        positions.push(wp.x, wp.y, wp.z);
        const u = hasWallTexture
          ? longitudinalDistances[row][ptIdx] / WALL_PANEL_LENGTH_METERS
          : longitudinalDistances[row][ptIdx] / tileSize;
        const v = hasWallTexture
          ? (pt.elevation + baseElev - origin.elevation) * vertExag / WALL_PANEL_HEIGHT_METERS
          : arcDist / tileSize;
        uvs.push(u, v);
      }
    });

    for (let row = 0; row < rowCount - 1; row++) {
      const { right } = frames[row];
      for (let col = 0; col < chainLen - 1; col++) {
        const p0 = profiles[row][chain[col]];
        const p1 = profiles[row][chain[col + 1]];
        const doff = p1.offset - p0.offset;
        const delev = p1.elevation - p0.elevation;
        const expectedNormal = new THREE.Vector3(right.x * delev, -doff, right.y * delev);
        const a = base + row * chainLen + col;
        const b = base + (row + 1) * chainLen + col;
        const c = base + row * chainLen + (col + 1);
        const d = base + (row + 1) * chainLen + (col + 1);
        appendOrientedQuad(positions, indices, a, b, c, d, expectedNormal);
      }
    }
  });

  const startForward = alignmentTangentAt(path, sections[0].station, origin);
  const endForward = alignmentTangentAt(path, sections[rowCount - 1].station, origin);
  appendPlanarPolygonCap(
    positions, uvs, indices, profiles[0], worldRings[0], startForward, -1,
    tileSize, vertExag, hasWallTexture
  );
  appendPlanarPolygonCap(
    positions, uvs, indices, profiles[rowCount - 1], worldRings[rowCount - 1], endForward, 1,
    tileSize, vertExag, hasWallTexture
  );

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = createComponentMesh(geometry, style, trackLabel, alignment, asphaltMap, surfaceMap, hasWallTexture);
  if (style.key === 'rigid-pavement') {
    const jointSections = sections.map(section => ({
      ...section,
      envelope: profileEnvelope(section.surface.points)
    })).filter(section => section.envelope.length >= 2);
    const jointGroup = createRigidPavementJointGroup(
      alignment,
      jointSections,
      jointSections.map(section => section.envelope),
      jointSections.map(section =>
        section.surface.relative ? profileElevationAt(alignment, section.station) : 0
      ),
      origin,
      vertExag
    );
    if (jointGroup) mesh.add(jointGroup);
  }
  return mesh;
}

function splitRowColumnsIntoSmoothChains(rows, isUpper, creaseDotThreshold = 0.94) {
  const colCount = rows[0].length;
  const isCrease = new Array(colCount).fill(false);
  const elevKey = isUpper ? 'max' : 'min';

  for (let col = 1; col < colCount - 1; col++) {
    let minDot = 1;
    for (const row of rows) {
      const prev = row[col - 1];
      const curr = row[col];
      const next = row[col + 1];
      const ax = curr.offset - prev.offset;
      const ay = curr[elevKey] - prev[elevKey];
      const bx = next.offset - curr.offset;
      const by = next[elevKey] - curr[elevKey];
      const lenA = Math.hypot(ax, ay);
      const lenB = Math.hypot(bx, by);
      if (lenA > 1e-6 && lenB > 1e-6) {
        const dot = (ax * bx + ay * by) / (lenA * lenB);
        if (dot < minDot) minDot = dot;
      }
    }
    if (minDot < creaseDotThreshold) isCrease[col] = true;
  }

  const chains = [];
  let chain = [0];
  for (let col = 1; col < colCount; col++) {
    chain.push(col);
    if (isCrease[col] || col === colCount - 1) {
      chains.push(chain);
      if (col < colCount - 1) chain = [col];
    }
  }
  return chains;
}

function sampleWaterBedElevation(bedPoints, offset) {
  if (!bedPoints || bedPoints.length < 2) return null;
  if (offset <= bedPoints[0].offset) return bedPoints[0].elevation;
  const last = bedPoints[bedPoints.length - 1];
  if (offset >= last.offset) return last.elevation;
  for (let i = 0; i < bedPoints.length - 1; i++) {
    const a = bedPoints[i];
    const b = bedPoints[i + 1];
    if (offset >= a.offset && offset <= b.offset) {
      const span = b.offset - a.offset;
      const t = span > 1e-8 ? (offset - a.offset) / span : 0;
      return THREE.MathUtils.lerp(a.elevation, b.elevation, t);
    }
  }
  return last.elevation;
}

function waterDepthColor(depthRatio, targetColor) {
  const shallowEdge = new THREE.Color(0x61b8f2);
  const midChannel = new THREE.Color(0x1680d1);
  const deepWater = new THREE.Color(0x0b4f9c);
  if (depthRatio < 0.25) {
    targetColor.copy(shallowEdge).lerp(midChannel, depthRatio / 0.25);
  } else {
    targetColor.copy(midChannel).lerp(deepWater, (depthRatio - 0.25) / 0.75);
  }
  return targetColor;
}

function waterDepthAlpha(depthRatio) {
  return THREE.MathUtils.lerp(0.75, 0.95, Math.pow(THREE.MathUtils.clamp(depthRatio, 0, 1), 0.55));
}

function loftWaterRun(alignment, sections, style, trackLabel, vertExag, origin) {
  const path = alignment.points || [];
  const WATER_TILE_U = 2.4;
  const WATER_TILE_V = 0.75;
  const COLS = 9;

  const prepared = sections.map(section => {
    const envelope = profileEnvelope(section.surface.points);
    if (envelope.length < 2) return null;
    const frame = alignmentFrameAt(path, section.station, origin);
    const baseElev = section.surface.relative ? profileElevationAt(alignment, section.station) : 0;
    const rawLeft = envelope[0].offset;
    const rawRight = envelope[envelope.length - 1].offset;
    const width = rawRight - rawLeft;
    if (width < 0.04) return null;
    const inset = Math.min(0.002, width * 0.012);
    const leftOffset = rawLeft + inset;
    const rightOffset = rawRight - inset;
    const leftElev = envelope[0].max;
    const rightElev = envelope[envelope.length - 1].max;
    const bedPoints = section.surface.bedPoints || null;
    const maxBedDepth = bedPoints
      ? Math.max(0.02, ...bedPoints.map(pt => Math.max(0, leftElev - pt.elevation)))
      : Math.max(0.08, width * 0.35);

    const toWorld = (offset, elev) => new THREE.Vector3(
      frame.position.x + frame.right.x * offset,
      (elev + baseElev - origin.elevation) * vertExag,
      frame.position.y + frame.right.y * offset
    );

    const colOffsets = Array.from({ length: COLS }, (_, c) => {
      const t = c / (COLS - 1);
      const offset = THREE.MathUtils.lerp(leftOffset, rightOffset, t);
      const surfElev = envelope.length === 2
        ? THREE.MathUtils.lerp(leftElev, rightElev, t)
        : sampleProfileEnvelope(envelope, offset).max;
      const bedElev = bedPoints ? sampleWaterBedElevation(bedPoints, offset) : null;
      const depth = bedElev !== null
        ? Math.max(0, surfElev - bedElev)
        : maxBedDepth * 4 * t * (1 - t);
      const depthRatio = THREE.MathUtils.clamp(depth / maxBedDepth, 0, 1);
      return {
        t,
        offset,
        elev: surfElev,
        world: toWorld(offset, surfElev),
        depthRatio
      };
    });

    return {
      station: section.station,
      width,
      baseElev,
      bedPoints,
      leftOffset,
      rightOffset,
      leftElev,
      rightElev,
      toWorld,
      cols: colOffsets
    };
  }).filter(Boolean);

  if (prepared.length < 2) return null;

  const positions = [];
  const colors = [];
  const uvs = [];
  const indices = [];
  const tempColor = new THREE.Color();
  const rows = [];
  let cumulativeArc = 0;

  for (let i = 0; i < prepared.length - 1; i++) {
    const secA = prepared[i];
    const secB = prepared[i + 1];
    const span = Math.max(0.01, secB.station - secA.station);
    const subSteps = Math.max(1, Math.min(20, Math.ceil(span / 1.5)));
    const startStep = i === 0 ? 0 : 1;
    for (let step = startStep; step <= subSteps; step++) {
      const f = step / subSteps;
      const rowCols = [];
      for (let c = 0; c < COLS; c++) {
        const colA = secA.cols[c];
        const colB = secB.cols[c];
        const world = colA.world.clone().lerp(colB.world, f);
        const depthRatio = THREE.MathUtils.lerp(colA.depthRatio, colB.depthRatio, f);
        const width = THREE.MathUtils.lerp(secA.width, secB.width, f);
        const t = c / (COLS - 1);
        rowCols.push({ world, depthRatio, width, t });
      }
      if (rows.length > 0) {
        const prevCenter = rows[rows.length - 1].cols[4].world;
        const currCenter = rowCols[4].world;
        cumulativeArc += Math.hypot(currCenter.x - prevCenter.x, currCenter.z - prevCenter.z);
      }
      rows.push({ arc: cumulativeArc, cols: rowCols });
    }
  }

  const base = 0;
  rows.forEach(row => {
    const u = row.arc / WATER_TILE_U;
    row.cols.forEach(col => {
      positions.push(col.world.x, col.world.y, col.world.z);
      waterDepthColor(col.depthRatio, tempColor);
      colors.push(tempColor.r, tempColor.g, tempColor.b, waterDepthAlpha(col.depthRatio));
      uvs.push(u, ((col.t - 0.5) * col.width) / WATER_TILE_V);
    });
  });

  const expectedUp = new THREE.Vector3(0, 1, 0);
  for (let r = 0; r < rows.length - 1; r++) {
    for (let c = 0; c < COLS - 1; c++) {
      const a = base + r * COLS + c;
      const b = base + (r + 1) * COLS + c;
      const cc = base + r * COLS + (c + 1);
      const d = base + (r + 1) * COLS + (c + 1);
      appendOrientedQuad(positions, indices, a, b, cc, d, expectedUp);
    }
  }

  // Tapas volumétricas en inicio y fin si existe perfil de fondo de cuneta
  [
    { sec: prepared[0], capSign: -1 },
    { sec: prepared[prepared.length - 1], capSign: 1 }
  ].forEach(({ sec, capSign }) => {
    if (!sec.bedPoints || sec.bedPoints.length < 3) return;
    const rawCap2D = sec.bedPoints.map((pt, idx) => ({
      offset: THREE.MathUtils.clamp(pt.offset, sec.leftOffset, sec.rightOffset),
      elevation: idx === 0 ? sec.leftElev : idx === sec.bedPoints.length - 1 ? sec.rightElev : pt.elevation
    }));
    const cap2D = cleanLoopPoints(rawCap2D);
    if (cap2D.length < 3) return;
    const capWorld = cap2D.map(pt => sec.toWorld(pt.offset, pt.elevation));
    const triangles = THREE.ShapeUtils.triangulateShape(
      cap2D.map(pt => new THREE.Vector2(pt.offset, pt.elevation)),
      []
    );
    if (!triangles.length) return;
    const forwardDir = alignmentTangentAt(path, sec.station, origin);
    const capBase = positions.length / 3;
    cap2D.forEach((pt, idx) => {
      const wp = capWorld[idx];
      positions.push(wp.x, wp.y, wp.z);
      const depth = Math.max(0, sec.leftElev - pt.elevation);
      const maxD = Math.max(0.02, ...sec.bedPoints.map(b => Math.max(0, sec.leftElev - b.elevation)));
      const ratio = THREE.MathUtils.clamp(depth / maxD, 0, 1);
      waterDepthColor(ratio, tempColor);
      colors.push(tempColor.r, tempColor.g, tempColor.b, waterDepthAlpha(ratio));
      uvs.push((pt.offset - sec.leftOffset) / WATER_TILE_V, (pt.elevation - sec.leftElev) / WATER_TILE_V);
    });
    triangles.forEach(([t0, t1, t2]) => {
      const p0 = capWorld[t0];
      const p1 = capWorld[t1];
      const p2 = capWorld[t2];
      const triNormal = p1.clone().sub(p0).cross(p2.clone().sub(p0));
      if (triNormal.lengthSq() <= 1e-12) return;
      if (triNormal.dot(forwardDir) * capSign < 0) {
        indices.push(capBase + t0, capBase + t2, capBase + t1);
      } else {
        indices.push(capBase + t0, capBase + t1, capBase + t2);
      }
    });
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('waterColor', new THREE.Float32BufferAttribute(colors, 4));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return createComponentMesh(geometry, style, trackLabel, alignment, null, null, false);
}

function createRigidPavementJointGroup(alignment, preparedSections, sampledRows, profileElevations, origin, vertExag) {
  if (!preparedSections.length || !sampledRows.length) return null;

  const firstStation = preparedSections[0].station;
  const lastStation = preparedSections[preparedSections.length - 1].station;
  if (!Number.isFinite(firstStation) || !Number.isFinite(lastStation) || lastStation <= firstStation) return null;

  const path = alignment.points || [];
  if (path.length < 2) return null;

  const sectionEnvelopeAt = rowIndex => {
    const row = sampledRows[rowIndex] || [];
    if (!row.length) return null;
    return {
      minOffset: Math.min(...row.map(point => point.offset)),
      maxOffset: Math.max(...row.map(point => point.offset)),
      row
    };
  };
  const envelopeAtStation = station => {
    let nextIndex = preparedSections.findIndex(section => section.station >= station);
    if (nextIndex < 0) nextIndex = preparedSections.length - 1;
    const rowIndex = THREE.MathUtils.clamp(nextIndex, 0, preparedSections.length - 1);
    const previousIndex = Math.max(0, rowIndex - 1);
    const nextEnvelope = sectionEnvelopeAt(rowIndex);
    const previousEnvelope = sectionEnvelopeAt(previousIndex);
    if (!nextEnvelope || !previousEnvelope) return null;
    const aStation = preparedSections[previousIndex].station;
    const bStation = preparedSections[rowIndex].station;
    const span = bStation - aStation;
    const t = span > 1e-6
      ? THREE.MathUtils.clamp((station - aStation) / span, 0, 1)
      : 0;
    return {
      minOffset: THREE.MathUtils.lerp(previousEnvelope.minOffset, nextEnvelope.minOffset, t),
      maxOffset: THREE.MathUtils.lerp(previousEnvelope.maxOffset, nextEnvelope.maxOffset, t)
    };
  };
  const elevationAtOffset = (rowIndex, offset) => {
    const row = sampledRows[rowIndex] || [];
    if (!row.length) return null;
    if (row.length === 1) return row[0].max;
    let nextIndex = row.findIndex(point => point.offset >= offset);
    if (nextIndex < 0) nextIndex = row.length - 1;
    if (nextIndex === 0) return row[0].max;
    const previous = row[nextIndex - 1];
    const next = row[nextIndex];
    const span = next.offset - previous.offset;
    const t = span > 1e-6
      ? THREE.MathUtils.clamp((offset - previous.offset) / span, 0, 1)
      : 0;
    return THREE.MathUtils.lerp(previous.max, next.max, t);
  };
  const pointAt = (station, offset) => {
    let nextIndex = preparedSections.findIndex(section => section.station >= station);
    if (nextIndex < 0) nextIndex = preparedSections.length - 1;
    const nextIndexSafe = THREE.MathUtils.clamp(nextIndex, 0, preparedSections.length - 1);
    const previousIndex = Math.max(0, nextIndexSafe - 1);
    const aStation = preparedSections[previousIndex].station;
    const bStation = preparedSections[nextIndexSafe].station;
    const span = bStation - aStation;
    const t = span > 1e-6
      ? THREE.MathUtils.clamp((station - aStation) / span, 0, 1)
      : 0;
    const elevationA = elevationAtOffset(previousIndex, offset);
    const elevationB = elevationAtOffset(nextIndexSafe, offset);
    const elevation = elevationA === null || elevationB === null
      ? null
      : THREE.MathUtils.lerp(elevationA, elevationB, t);
    if (!Number.isFinite(elevation)) return null;
    const frame = alignmentFrameAt(path, station, origin);
    if (!frame) return null;
    const baseElevation = THREE.MathUtils.lerp(
      profileElevations[previousIndex],
      profileElevations[nextIndexSafe],
      t
    );
    return new THREE.Vector3(
      frame.position.x + frame.right.x * offset,
      (elevation + baseElevation - origin.elevation) * vertExag + 0.006,
      frame.position.y + frame.right.y * offset
    );
  };

  const contractionVertices = [];
  const expansionVertices = [];
  rigidPavementJointStations(firstStation, lastStation).forEach(joint => {
    const envelope = envelopeAtStation(joint.station);
    if (!envelope) return;
    const left = pointAt(joint.station, envelope.minOffset);
    const right = pointAt(joint.station, envelope.maxOffset);
    if (!left || !right) return;
    const target = joint.type === 'expansion' ? expansionVertices : contractionVertices;
    target.push(left.x, left.y, left.z, right.x, right.y, right.z);
  });

  const longitudinalVertices = [];
  const globalMinOffset = Math.min(...sampledRows.flatMap(row => row.map(point => point.offset)));
  const globalMaxOffset = Math.max(...sampledRows.flatMap(row => row.map(point => point.offset)));
  if (globalMaxOffset - globalMinOffset >= 7) {
    const longitudinalBoundaries = [0];
    for (let offset = 3.75; offset < globalMaxOffset; offset += 3.75) longitudinalBoundaries.push(offset);
    for (let offset = -3.75; offset > globalMinOffset; offset -= 3.75) longitudinalBoundaries.push(offset);
    longitudinalBoundaries
      .filter(offset => offset > globalMinOffset + 0.15 && offset < globalMaxOffset - 0.15)
      .sort((a, b) => a - b)
      .forEach(offset => {
        let previousPoint = null;
        preparedSections.forEach(section => {
          const point = pointAt(section.station, offset);
          if (!point) return;
          if (previousPoint) {
            longitudinalVertices.push(
              previousPoint.x, previousPoint.y, previousPoint.z,
              point.x, point.y, point.z
            );
          }
          previousPoint = point;
        });
      });
  }

  const group = new THREE.Group();
  group.name = 'Juntas geométricas pavimento rígido';
  const addJointBands = (vertices, name, color, opacity, width) => {
    if (!vertices.length) return;
    const positions = [];
    const indices = [];
    for (let index = 0; index < vertices.length; index += 6) {
      const start = new THREE.Vector3(vertices[index], vertices[index + 1], vertices[index + 2]);
      const end = new THREE.Vector3(vertices[index + 3], vertices[index + 4], vertices[index + 5]);
      const directionX = end.x - start.x;
      const directionZ = end.z - start.z;
      const length = Math.hypot(directionX, directionZ);
      if (length <= 1e-6) continue;
      const halfWidth = width / 2;
      const normalX = -directionZ / length * halfWidth;
      const normalZ = directionX / length * halfWidth;
      const base = positions.length / 3;
      positions.push(
        start.x + normalX, start.y, start.z + normalZ,
        start.x - normalX, start.y, start.z - normalZ,
        end.x + normalX, end.y, end.z + normalZ,
        end.x - normalX, end.y, end.z - normalZ
      );
      indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
    }
    if (!indices.length) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const jointMesh = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1
      })
    );
    jointMesh.name = name;
    jointMesh.renderOrder = 20;
    jointMesh.raycast = () => {};
    group.add(jointMesh);
  };
  addJointBands(contractionVertices, 'Juntas de contracción', 0x4b4d49, 0.72, 0.012);
  addJointBands(expansionVertices, 'Juntas de dilatación selladas', 0x45413b, 0.9, 0.035);
  addJointBands(longitudinalVertices, 'Juntas longitudinales', 0x4b4d49, 0.76, 0.012);
  group.userData.rigidPavementJoints = true;
  return group;
}

function loftComponentRun(alignment, sections, style, trackLabel, vertExag, origin, asphaltMap, columnCount = 48) {
  const sectionCount = Math.max(
    alignment.crossSections?.length || 0,
    alignment.crossSectionsSourceCount || 0
  );
  if (sectionCount > 500) columnCount = Math.min(columnCount, 4);
  const path = alignment.points || [];
  const textureFamily = componentTextureFamily(style);
  const surfaceMap = textureFamily ? componentSurfaceTexture(textureFamily) : null;
  const polygonRun = sections.length >= 2 && sections.every(section => closedProfile(section.surface));
  if (polygonRun) {
    return loftClosedComponentRun(alignment, sections, style, trackLabel, vertExag, origin, asphaltMap, surfaceMap, columnCount);
  }

  const preparedSections = sections.map(section => ({
    ...section,
    envelope: profileEnvelope(section.surface.points)
  })).filter(section => section.envelope.length >= 2);
  if (preparedSections.length < 2) return null;

  const sameBreakpointCount = preparedSections.every(
    section => section.envelope.length === preparedSections[0].envelope.length && section.envelope.length <= 24
  );
  const effectiveCols = sameBreakpointCount
    ? Math.min(preparedSections[0].envelope.length, columnCount)
    : columnCount;

  const isRibbon = preparedSections.every(section =>
    section.envelope.every(point => point.max - point.min <= 1e-4)
  );
  const hasWallTexture = style.key === 'wall';
  const tileSize = componentTileSize(textureFamily, style);

  const frames = preparedSections.map(section => alignmentFrameAt(path, section.station, origin));
  const profileElevations = preparedSections.map(section =>
    section.surface.relative ? profileElevationAt(alignment, section.station) : 0
  );
  const sampledRows = preparedSections.map((section, rowIdx) => {
    const groups = section.envelope;
    if (sameBreakpointCount) {
      return groups.map(pt => ({ offset: pt.offset, min: pt.min, max: pt.max }));
    }
    const sectionMinOffset = groups[0].offset;
    const sectionMaxOffset = groups[groups.length - 1].offset;
    return Array.from({ length: effectiveCols }, (_, col) => {
      const offset = THREE.MathUtils.lerp(sectionMinOffset, sectionMaxOffset, col / (effectiveCols - 1));
      const elev = sampleProfileEnvelope(groups, offset);
      return { offset, min: elev.min, max: elev.max };
    });
  });

  const positions = [];
  const uvs = [];
  const indices = [];
  const rowCount = preparedSections.length;

  const toWorldPoint = (rowIdx, offset, elev) => {
    const { position, right } = frames[rowIdx];
    const baseElev = profileElevations[rowIdx];
    return new THREE.Vector3(
      position.x + right.x * offset,
      (elev + baseElev - origin.elevation) * vertExag,
      position.y + right.y * offset
    );
  };

  const emitSurface = (isUpper) => {
    const elevKey = isUpper ? 'max' : 'min';
    const expectedNormal = new THREE.Vector3(0, isUpper ? 1 : -1, 0);
    const chains = splitRowColumnsIntoSmoothChains(sampledRows, isUpper);
    const worldRows = sampledRows.map((rowPts, rowIdx) =>
      rowPts.map(pt => toWorldPoint(rowIdx, pt.offset, pt[elevKey]))
    );
    const longitudinalDistances = longitudinalUvDistances(worldRows);

    chains.forEach(chain => {
      const chainLen = chain.length;
      const base = positions.length / 3;
      sampledRows.forEach((rowPts, rowIdx) => {
        const baseElev = profileElevations[rowIdx];
        let arcDist = 0;
        for (let c = 0; c < chainLen; c++) {
          const colIdx = chain[c];
          const pt = rowPts[colIdx];
          if (c > 0) {
            const prev = rowPts[chain[c - 1]];
            arcDist += Math.hypot(
              pt.offset - prev.offset,
              (pt[elevKey] - prev[elevKey]) * vertExag
            );
          }
          const wp = worldRows[rowIdx][colIdx];
          positions.push(wp.x, wp.y, wp.z);
          const u = hasWallTexture
            ? longitudinalDistances[rowIdx][colIdx] / WALL_PANEL_LENGTH_METERS
            : longitudinalDistances[rowIdx][colIdx] / tileSize;
          const v = hasWallTexture
            ? (pt[elevKey] + baseElev - origin.elevation) * vertExag / WALL_PANEL_HEIGHT_METERS
            : arcDist / tileSize;
          uvs.push(u, v);
        }
      });

      for (let row = 0; row < rowCount - 1; row++) {
        for (let c = 0; c < chainLen - 1; c++) {
          const a = base + row * chainLen + c;
          const b = base + (row + 1) * chainLen + c;
          const cc = base + row * chainLen + (c + 1);
          const d = base + (row + 1) * chainLen + (c + 1);
          appendOrientedQuad(positions, indices, a, b, cc, d, expectedNormal);
        }
      }
    });
  };

  emitSurface(true);
  if (!isRibbon) {
    emitSurface(false);

    // Caras laterales izquierda y derecha con vértices independientes
    [0, effectiveCols - 1].forEach((colIdx, sideIndex) => {
      const hasThickness = sampledRows.some(row => row[colIdx].max - row[colIdx].min > 1e-4);
      if (!hasThickness) return;
      const sideSign = sideIndex === 0 ? -1 : 1;
      const base = positions.length / 3;
      const sidePoints = sampledRows.map((row, rowIdx) => {
        const pt = row[colIdx];
        return {
          low: toWorldPoint(rowIdx, pt.offset, pt.min),
          high: toWorldPoint(rowIdx, pt.offset, pt.max)
        };
      });
      const lowDistances = longitudinalUvDistances(sidePoints.map(points => [points.low]));
      const highDistances = longitudinalUvDistances(sidePoints.map(points => [points.high]));
      sampledRows.forEach((row, rowIdx) => {
        const pt = row[colIdx];
        const { low: wpLow, high: wpHigh } = sidePoints[rowIdx];
        positions.push(wpLow.x, wpLow.y, wpLow.z, wpHigh.x, wpHigh.y, wpHigh.z);
        const uTileSize = hasWallTexture ? WALL_PANEL_LENGTH_METERS : tileSize;
        const lowU = lowDistances[rowIdx][0] / uTileSize;
        const highU = highDistances[rowIdx][0] / uTileSize;
        const height = Math.abs(pt.max - pt.min) * vertExag;
        const vTileSize = hasWallTexture ? WALL_PANEL_HEIGHT_METERS : tileSize;
        uvs.push(lowU, 0, highU, height / vTileSize);
      });
      for (let row = 0; row < rowCount - 1; row++) {
        const { right } = frames[row];
        const expectedNormal = new THREE.Vector3(right.x * sideSign, 0, right.y * sideSign);
        const lowA = base + row * 2;
        const highA = lowA + 1;
        const lowB = base + (row + 1) * 2;
        const highB = lowB + 1;
        appendOrientedQuad(positions, indices, lowA, highA, lowB, highB, expectedNormal);
      }
    });

    // Tapas inicial y final con triangulación y UV 2D propios
    [0, rowCount - 1].forEach((rowIdx, endIndex) => {
      const rowPts = sampledRows[rowIdx];
      const capPolygon = [];
      for (let c = 0; c < rowPts.length; c++) {
        capPolygon.push({ offset: rowPts[c].offset, elevation: rowPts[c].max });
      }
      for (let c = rowPts.length - 1; c >= 0; c--) {
        const prev = capPolygon[capPolygon.length - 1];
        if (Math.hypot(rowPts[c].offset - prev.offset, rowPts[c].min - prev.elevation) > 1e-5) {
          capPolygon.push({ offset: rowPts[c].offset, elevation: rowPts[c].min });
        }
      }
      if (capPolygon.length > 2 &&
        Math.hypot(capPolygon[0].offset - capPolygon[capPolygon.length - 1].offset, capPolygon[0].elevation - capPolygon[capPolygon.length - 1].elevation) <= 1e-5) {
        capPolygon.pop();
      }
      if (capPolygon.length < 3) return;
      const capWorld = capPolygon.map(pt => toWorldPoint(rowIdx, pt.offset, pt.elevation));
      const forwardDir = alignmentTangentAt(path, preparedSections[rowIdx].station, origin);
      appendPlanarPolygonCap(
        positions, uvs, indices, capPolygon, capWorld, forwardDir, endIndex === 0 ? -1 : 1,
        tileSize, vertExag, hasWallTexture
      );
    });
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = createComponentMesh(geometry, style, trackLabel, alignment, asphaltMap, surfaceMap, hasWallTexture);
  if (style.key === 'rigid-pavement') {
    const jointGroup = createRigidPavementJointGroup(
      alignment, preparedSections, sampledRows, profileElevations, origin, vertExag
    );
    if (jointGroup) mesh.add(jointGroup);
  }
  return mesh;
}

function projectedPolygonArea(points) {
  let area = 0;
  points.forEach((point, index) => {
    const next = points[(index + 1) % points.length];
    area += point.x * next.z - next.x * point.z;
  });
  return Math.abs(area) * 0.5;
}

function projectedConvexHull(points) {
  const sorted = points
    .slice()
    .sort((a, b) => a.x - b.x || a.z - b.z)
    .filter((point, index, list) =>
      index === 0 || Math.hypot(point.x - list[index - 1].x, point.z - list[index - 1].z) > 1e-8
    );
  if (sorted.length <= 2) return sorted;

  const cross = (origin, a, b) =>
    (a.x - origin.x) * (b.z - origin.z) - (a.z - origin.z) * (b.x - origin.x);
  const lower = [];
  sorted.forEach(point => {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 1e-10) {
      lower.pop();
    }
    lower.push(point);
  });
  const upper = [];
  sorted.slice().reverse().forEach(point => {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 1e-10) {
      upper.pop();
    }
    upper.push(point);
  });
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

function cleanProjectedPolygon(points) {
  const clean = [];
  points.forEach(point => {
    const previous = clean[clean.length - 1];
    if (!previous || Math.hypot(point.x - previous.x, point.z - previous.z) > 1e-8) clean.push(point);
  });
  if (clean.length > 1 &&
    Math.hypot(clean[0].x - clean[clean.length - 1].x, clean[0].z - clean[clean.length - 1].z) <= 1e-8) {
    clean.pop();
  }
  return clean;
}

function splitProjectedPolygon(points, a, b, orientation) {
  const inside = [];
  const outside = [];
  const distance = point => orientation * (
    (b.x - a.x) * (point.z - a.z) - (b.z - a.z) * (point.x - a.x)
  );
  let previous = points[points.length - 1];
  let previousDistance = distance(previous);
  points.forEach(current => {
    const currentDistance = distance(current);
    if ((previousDistance < -1e-8 && currentDistance > 1e-8) ||
      (previousDistance > 1e-8 && currentDistance < -1e-8)) {
      const t = previousDistance / (previousDistance - currentDistance);
      const intersection = {
        x: THREE.MathUtils.lerp(previous.x, current.x, t),
        z: THREE.MathUtils.lerp(previous.z, current.z, t)
      };
      inside.push(intersection);
      outside.push(intersection);
    }
    if (currentDistance >= -1e-8) inside.push(current);
    if (currentDistance <= 1e-8) outside.push(current);
    previous = current;
    previousDistance = currentDistance;
  });
  return [cleanProjectedPolygon(inside), cleanProjectedPolygon(outside)];
}

function subtractProjectedTriangle(polygon, triangle) {
  const signedArea = triangle.reduce((area, point, index) => {
    const next = triangle[(index + 1) % triangle.length];
    return area + point.x * next.z - next.x * point.z;
  }, 0);
  if (Math.abs(signedArea) <= 1e-10) return [polygon];

  const orientation = Math.sign(signedArea);
  let remaining = polygon;
  const outsideParts = [];
  for (let edge = 0; edge < 3 && remaining.length >= 3; edge++) {
    const [inside, outside] = splitProjectedPolygon(
      remaining,
      triangle[edge],
      triangle[(edge + 1) % 3],
      orientation
    );
    if (outside.length >= 3 && projectedPolygonArea(outside) > 1e-10) outsideParts.push(outside);
    remaining = inside;
  }
  return outsideParts;
}

function collectDesignStations(allSections) {
  const stations = [];
  allSections.forEach(section => {
    if (!Number.isFinite(section.station)) return;
    if (!stations.length || Math.abs(section.station - stations[stations.length - 1]) > 1e-6) {
      stations.push(section.station);
    }
  });
  return stations;
}

function designStationKey(station) {
  return Math.round(station * 1e4);
}

function createMissingStationChecker(designStations, presentStations) {
  const presentKeys = new Set(presentStations.map(designStationKey));
  let cursor = 0;
  return (prevStation, nextStation) => {
    while (cursor < designStations.length && designStations[cursor] <= prevStation + 1e-4) {
      cursor++;
    }
    let probe = cursor;
    while (probe < designStations.length && designStations[probe] < nextStation - 1e-4) {
      if (!presentKeys.has(designStationKey(designStations[probe]))) return true;
      probe++;
    }
    return false;
  };
}

export function roadFootprintIndex(alignment, origin, cellSize = 4, padding = 0) {
  const sections = (alignment.crossSections || []).slice().sort((a, b) => a.station - b.station);
  const path = alignment.points || [];
  if (sections.length < 2 || path.length < 2) return { triangles: [], candidates: () => [] };

  const stationSteps = sections.slice(1)
    .map((section, index) => section.station - sections[index].station)
    .filter(step => step > 0)
    .sort((a, b) => a - b);
  const typicalStep = stationSteps.length
    ? stationSteps[Math.floor(stationSteps.length / 2)]
    : Infinity;
  const maxGap = Number.isFinite(typicalStep) ? Math.max(typicalStep * 4, 40) : Infinity;
  const designStations = collectDesignStations(sections);
  const tracks = new Map();
  sections.forEach(section => {
    if (!Number.isFinite(section.station)) return;
    section.surfaces.forEach(surface => {
      if (surface.points.length < 2 || !/asfalto|asphalt/i.test(surface.name)) return;
      let minOffset = Infinity;
      let maxOffset = -Infinity;
      surface.points.forEach(point => {
        minOffset = Math.min(minOffset, point.offset);
        maxOffset = Math.max(maxOffset, point.offset);
      });
      if (!Number.isFinite(minOffset) || !Number.isFinite(maxOffset) || maxOffset - minOffset <= 1e-6) return;
      minOffset -= padding;
      maxOffset += padding;

      const key = `${surface.name}\u0000${componentSide(surface)}`;
      if (!tracks.has(key)) tracks.set(key, []);
      const track = tracks.get(key);
      const previous = track[track.length - 1];
      if (previous && Math.abs(previous.station - section.station) <= 1e-6) {
        previous.minOffset = Math.min(previous.minOffset, minOffset);
        previous.maxOffset = Math.max(previous.maxOffset, maxOffset);
      } else {
        track.push({ station: section.station, minOffset, maxOffset });
      }
    });
  });

  const triangles = [];
  const cells = new Map();
  const candidateBuffer = [];
  const frameCache = new Map();
  const addToCell = (x, z, triangleIndex) => {
    const key = `${x},${z}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(triangleIndex);
  };
  const addTriangle = (a, b, c) => {
    const points = [a, b, c];
    if (projectedPolygonArea(points) <= 1e-10) return;
    const bounds = {
      minX: Math.min(a.x, b.x, c.x),
      maxX: Math.max(a.x, b.x, c.x),
      minZ: Math.min(a.z, b.z, c.z),
      maxZ: Math.max(a.z, b.z, c.z)
    };
    const indexed = triangles.push({ points, ...bounds }) - 1;
    for (let x = Math.floor(bounds.minX / cellSize); x <= Math.floor(bounds.maxX / cellSize); x++) {
      for (let z = Math.floor(bounds.minZ / cellSize); z <= Math.floor(bounds.maxZ / cellSize); z++) {
        addToCell(x, z, indexed);
      }
    }
  };
  const pointAt = (station, offset) => {
    let frame = frameCache.get(station);
    if (!frame) {
      frame = alignmentFrameAt(path, station, origin);
      frameCache.set(station, frame);
    }
    return {
      x: frame.position.x + frame.right.x * offset,
      z: frame.position.y + frame.right.y * offset
    };
  };

  tracks.forEach(track => {
    const hasMissingStation = createMissingStationChecker(
      designStations,
      track.map(item => item.station)
    );
    for (let index = 1; index < track.length; index++) {
      const previous = track[index - 1];
      const current = track[index];
      if (current.station - previous.station > maxGap || hasMissingStation(previous.station, current.station)) continue;
      const previousMin = pointAt(previous.station, previous.minOffset);
      const previousMax = pointAt(previous.station, previous.maxOffset);
      const currentMin = pointAt(current.station, current.minOffset);
      const currentMax = pointAt(current.station, current.maxOffset);
      const hull = projectedConvexHull([previousMin, currentMin, currentMax, previousMax]);
      for (let vertex = 1; vertex < hull.length - 1; vertex++) {
        addTriangle(hull[0], hull[vertex], hull[vertex + 1]);
      }
    }
  });

  const visitedTriangles = new Uint32Array(triangles.length);
  let queryId = 0;
  return {
    triangles,
    candidates(minX, maxX, minZ, maxZ) {
      const result = candidateBuffer;
      result.length = 0;
      queryId = (queryId + 1) >>> 0;
      if (queryId === 0) {
        visitedTriangles.fill(0);
        queryId = 1;
      }
      for (let x = Math.floor(minX / cellSize); x <= Math.floor(maxX / cellSize); x++) {
        for (let z = Math.floor(minZ / cellSize); z <= Math.floor(maxZ / cellSize); z++) {
          const bucket = cells.get(`${x},${z}`);
          if (!bucket) continue;
          for (let bucketIndex = 0; bucketIndex < bucket.length; bucketIndex++) {
            const triangleIndex = bucket[bucketIndex];
            if (visitedTriangles[triangleIndex] === queryId) continue;
            visitedTriangles[triangleIndex] = queryId;
            result.push(triangleIndex);
          }
        }
      }
      return result;
    }
  };
}

function terrainCutSlopeFootprintIndex(components, cellSize = 4) {
  const triangles = [];
  const cells = new Map();
  const largeTriangles = [];
  const addTriangle = points => {
    if (projectedPolygonArea(points) <= 1e-10) return;
    const bounds = {
      minX: Math.min(...points.map(point => point.x)),
      maxX: Math.max(...points.map(point => point.x)),
      minZ: Math.min(...points.map(point => point.z)),
      maxZ: Math.max(...points.map(point => point.z))
    };
    const triangleIndex = triangles.push({ points, ...bounds }) - 1;
    const minCellX = Math.floor(bounds.minX / cellSize);
    const maxCellX = Math.floor(bounds.maxX / cellSize);
    const minCellZ = Math.floor(bounds.minZ / cellSize);
    const maxCellZ = Math.floor(bounds.maxZ / cellSize);
    if ((maxCellX - minCellX + 1) * (maxCellZ - minCellZ + 1) > 512) {
      largeTriangles.push(triangleIndex);
      return;
    }
    for (let x = minCellX; x <= maxCellX; x++) {
      for (let z = minCellZ; z <= maxCellZ; z++) {
        const key = `${x},${z}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(triangleIndex);
      }
    }
  };

  components.forEach(component => {
    const slopeStyleKey = component.mesh?.userData?.slopeStyleKey || component.key;
    if (!['cut-slope', 'fill-slope'].includes(slopeStyleKey)) return;
    const geometry = component.mesh.geometry;
    const position = geometry?.attributes?.position;
    if (!position) return;
    const index = geometry.index;
    const triangleCount = index ? index.count / 3 : position.count / 3;
    for (let triangle = 0; triangle < triangleCount; triangle++) {
      const points = [0, 1, 2].map(vertex => {
        const vertexIndex = index ? index.getX(triangle * 3 + vertex) : triangle * 3 + vertex;
        return { x: position.getX(vertexIndex), z: position.getZ(vertexIndex) };
      });
      addTriangle(points);
    }
  });

  const candidateBuffer = [];
  return {
    triangles,
    candidates(minX, maxX, minZ, maxZ) {
      candidateBuffer.length = 0;
      for (let x = Math.floor(minX / cellSize); x <= Math.floor(maxX / cellSize); x++) {
        for (let z = Math.floor(minZ / cellSize); z <= Math.floor(maxZ / cellSize); z++) {
          const bucket = cells.get(`${x},${z}`);
          if (bucket) bucket.forEach(triangleIndex => candidateBuffer.push(triangleIndex));
        }
      }
      largeTriangles.forEach(triangleIndex => candidateBuffer.push(triangleIndex));
      return candidateBuffer;
    }
  };
}

function trimSlopeMeshToRoad(mesh, roadFootprint) {
  const geometry = mesh.geometry;
  const position = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  const normal = geometry.attributes.normal;
  const index = geometry.index;
  const triangleCount = index ? index.count / 3 : position.count / 3;
  const clippedPolygons = new Map();
  let addedVertexCount = 0;

  const vertexAt = vertexIndex => ({
    x: position.getX(vertexIndex),
    y: position.getY(vertexIndex),
    z: position.getZ(vertexIndex),
    u: uv ? uv.getX(vertexIndex) : 0,
    v: uv ? uv.getY(vertexIndex) : 0,
    nx: normal ? normal.getX(vertexIndex) : 0,
    ny: normal ? normal.getY(vertexIndex) : 1,
    nz: normal ? normal.getZ(vertexIndex) : 0
  });
  const triangleAt = triangleIndex => [0, 1, 2].map(vertex => {
    const vertexIndex = index ? index.getX(triangleIndex * 3 + vertex) : triangleIndex * 3 + vertex;
    return vertexAt(vertexIndex);
  });

  for (let triangleIndex = 0; triangleIndex < triangleCount; triangleIndex++) {
    const firstIndex = index ? index.getX(triangleIndex * 3) : triangleIndex * 3;
    const secondIndex = index ? index.getX(triangleIndex * 3 + 1) : triangleIndex * 3 + 1;
    const thirdIndex = index ? index.getX(triangleIndex * 3 + 2) : triangleIndex * 3 + 2;
    const x0 = position.getX(firstIndex), z0 = position.getZ(firstIndex);
    const x1 = position.getX(secondIndex), z1 = position.getZ(secondIndex);
    const x2 = position.getX(thirdIndex), z2 = position.getZ(thirdIndex);
    const area = Math.abs((x0 * z1 - x1 * z0 + x1 * z2 - x2 * z1 + x2 * z0 - x0 * z2) * 0.5);
    if (area <= 1e-10) continue;

    const bounds = {
      minX: Math.min(x0, x1, x2),
      maxX: Math.max(x0, x1, x2),
      minZ: Math.min(z0, z1, z2),
      maxZ: Math.max(z0, z1, z2)
    };
    const candidates = roadFootprint.candidates(bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ);
    if (!candidates.length) continue;
    let remaining = [[{ x: x0, z: z0 }, { x: x1, z: z1 }, { x: x2, z: z2 }]];
    for (const candidateIndex of candidates) {
      if (!remaining.length) break;
      const roadTriangle = roadFootprint.triangles[candidateIndex];
      if (roadTriangle.maxX < bounds.minX - 1e-8 || roadTriangle.minX > bounds.maxX + 1e-8 ||
        roadTriangle.maxZ < bounds.minZ - 1e-8 || roadTriangle.minZ > bounds.maxZ + 1e-8) continue;
      remaining = remaining.flatMap(part => subtractProjectedTriangle(part, roadTriangle.points));
    }

    const remainingArea = remaining.reduce((sum, part) => sum + projectedPolygonArea(part), 0);
    if (remainingArea >= area - Math.max(1e-8, area * 1e-6)) continue;

    const vertices = [vertexAt(firstIndex), vertexAt(secondIndex), vertexAt(thirdIndex)];
    const denominator =
      (vertices[1].z - vertices[2].z) * (vertices[0].x - vertices[2].x) +
      (vertices[2].x - vertices[1].x) * (vertices[0].z - vertices[2].z);
    if (Math.abs(denominator) <= 1e-12) continue;

    let triangleVertexCount = 0;
    remaining.forEach(part => {
      for (let vertex = 1; vertex < part.length - 1; vertex++) {
        const triangle = [part[0], part[vertex], part[vertex + 1]];
        if (projectedPolygonArea(triangle) > 1e-10) triangleVertexCount += 3;
      }
    });
    clippedPolygons.set(triangleIndex, remaining);
    addedVertexCount += triangleVertexCount;
  }

  if (!clippedPolygons.size) {
    mesh.userData.roadOverlapTrimApplied = true;
    return;
  }

  const baseVertexCount = position.count;
  const outputPositions = new Float32Array((baseVertexCount + addedVertexCount) * 3);
  const outputUvs = new Float32Array((baseVertexCount + addedVertexCount) * 2);
  const outputNormals = new Float32Array((baseVertexCount + addedVertexCount) * 3);
  for (let vertexIndex = 0; vertexIndex < baseVertexCount; vertexIndex++) {
    const positionOffset = vertexIndex * 3;
    const uvOffset = vertexIndex * 2;
    outputPositions[positionOffset] = position.getX(vertexIndex);
    outputPositions[positionOffset + 1] = position.getY(vertexIndex);
    outputPositions[positionOffset + 2] = position.getZ(vertexIndex);
    outputUvs[uvOffset] = uv ? uv.getX(vertexIndex) : 0;
    outputUvs[uvOffset + 1] = uv ? uv.getY(vertexIndex) : 0;
    outputNormals[positionOffset] = normal ? normal.getX(vertexIndex) : 0;
    outputNormals[positionOffset + 1] = normal ? normal.getY(vertexIndex) : 1;
    outputNormals[positionOffset + 2] = normal ? normal.getZ(vertexIndex) : 0;
  }

  const sourceIndexCount = index ? index.count : triangleCount * 3;
  const outputIndices = new Uint32Array(sourceIndexCount - clippedPolygons.size * 3 + addedVertexCount);
  let indexOffset = 0;
  let nextVertexIndex = baseVertexCount;
  const appendInterpolatedVertex = (vertices, denominator, point) => {
    const w0 = (
      (vertices[1].z - vertices[2].z) * (point.x - vertices[2].x) +
      (vertices[2].x - vertices[1].x) * (point.z - vertices[2].z)
    ) / denominator;
    const w1 = (
      (vertices[2].z - vertices[0].z) * (point.x - vertices[2].x) +
      (vertices[0].x - vertices[2].x) * (point.z - vertices[2].z)
    ) / denominator;
    const w2 = 1 - w0 - w1;
    const interpolate = key => vertices[0][key] * w0 + vertices[1][key] * w1 + vertices[2][key] * w2;
    let nx = interpolate('nx'), ny = interpolate('ny'), nz = interpolate('nz');
    const normalLength = Math.hypot(nx, ny, nz);
    if (normalLength > 1e-8) {
      nx /= normalLength;
      ny /= normalLength;
      nz /= normalLength;
    }

    const vertexIndex = nextVertexIndex++;
    const positionOffset = vertexIndex * 3;
    const uvOffset = vertexIndex * 2;
    outputPositions[positionOffset] = point.x;
    outputPositions[positionOffset + 1] = interpolate('y');
    outputPositions[positionOffset + 2] = point.z;
    outputUvs[uvOffset] = interpolate('u');
    outputUvs[uvOffset + 1] = interpolate('v');
    outputNormals[positionOffset] = nx;
    outputNormals[positionOffset + 1] = ny;
    outputNormals[positionOffset + 2] = nz;
    return vertexIndex;
  };

  for (let triangleIndex = 0; triangleIndex < triangleCount; triangleIndex++) {
    if (!clippedPolygons.has(triangleIndex)) {
      for (let vertex = 0; vertex < 3; vertex++) {
        outputIndices[indexOffset++] = index
          ? index.getX(triangleIndex * 3 + vertex)
          : triangleIndex * 3 + vertex;
      }
      continue;
    }

    const vertices = triangleAt(triangleIndex);
    const denominator =
      (vertices[1].z - vertices[2].z) * (vertices[0].x - vertices[2].x) +
      (vertices[2].x - vertices[1].x) * (vertices[0].z - vertices[2].z);
    const remaining = clippedPolygons.get(triangleIndex);
    remaining.forEach(part => {
      for (let vertex = 1; vertex < part.length - 1; vertex++) {
        const triangle = [part[0], part[vertex], part[vertex + 1]];
        if (projectedPolygonArea(triangle) <= 1e-10) continue;
        triangle.forEach(point => {
          outputIndices[indexOffset++] = appendInterpolatedVertex(vertices, denominator, point);
        });
      }
    });
  }

  if (indexOffset !== outputIndices.length || nextVertexIndex !== baseVertexCount + addedVertexCount) {
    throw new Error('No se pudo reconstruir la malla de talud recortada.');
  }

  const clippedGeometry = new THREE.BufferGeometry();
  clippedGeometry.setAttribute('position', new THREE.Float32BufferAttribute(outputPositions, 3));
  clippedGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(outputUvs, 2));
  clippedGeometry.setAttribute('normal', new THREE.Float32BufferAttribute(outputNormals, 3));
  clippedGeometry.setIndex(new THREE.BufferAttribute(outputIndices, 1));
  clippedGeometry.computeBoundingBox();
  clippedGeometry.computeBoundingSphere();
  geometry.dispose();
  mesh.geometry = clippedGeometry;
  mesh.userData.roadOverlapTrianglesRemoved = clippedPolygons.size;
  mesh.userData.roadOverlapTrimApplied = true;
}

export function trimSurfaceMeshToRoad(mesh, alignment, origin, corridorComponents = [], sharedRoadFootprint = null) {
  const currentGeometry = mesh.geometry;
  const previousTotalIndexCount = mesh.userData.totalIndexCount;
  const showFarAreas = previousTotalIndexCount &&
    currentGeometry.drawRange.count >= previousTotalIndexCount;
  const originalGeometry = mesh.userData.untrimmedGeometry || currentGeometry;
  const roadFootprint = sharedRoadFootprint || roadFootprintIndex(alignment, origin, 4, 0.15);
  const cutSlopeFootprint = terrainCutSlopeFootprintIndex(corridorComponents);
  if (currentGeometry !== originalGeometry) currentGeometry.dispose();
  mesh.geometry = originalGeometry;
  mesh.userData.roadOverlapTrianglesRemoved = 0;
  mesh.userData.terrainCutSlopeTrianglesRemoved = 0;
  mesh.userData.cutSlopeTrimApplied = cutSlopeFootprint.triangles.length > 0;
  if (!roadFootprint.triangles.length && !cutSlopeFootprint.triangles.length) {
    delete mesh.userData.untrimmedGeometry;
    return 0;
  }

  const position = originalGeometry.attributes.position;
  const color = originalGeometry.attributes.color;
  const uv = originalGeometry.attributes.uv;
  const normal = originalGeometry.attributes.normal;
  const index = originalGeometry.index;
  const triangleCount = index ? index.count / 3 : position.count / 3;
  const sourceIndexCount = index ? index.count : triangleCount * 3;
  const sourceMainIndexCount = mesh.userData.mainIndexCount ?? sourceIndexCount;
  const outputPositions = [];
  const outputColors = color ? [] : null;
  const outputUvs = uv ? [] : null;
  const outputNormals = normal ? [] : null;
  let mainIndexCount = 0;
  let clippedTriangleCount = 0;
  let removedByRoadCount = 0;
  let removedByCutSlopeCount = 0;
  const footprints = [
    { footprint: roadFootprint, count: () => { removedByRoadCount++; } },
    { footprint: cutSlopeFootprint, count: () => { removedByCutSlopeCount++; } }
  ];
  const areaOf = polygons => polygons.reduce((sum, polygon) => sum + projectedPolygonArea(polygon), 0);

  for (let triangleIndex = 0; triangleIndex < triangleCount; triangleIndex++) {
    const vertexIndices = [0, 1, 2].map(vertex =>
      index ? index.getX(triangleIndex * 3 + vertex) : triangleIndex * 3 + vertex
    );
    const sourceVertices = vertexIndices.map(vertex => ({
      x: position.getX(vertex),
      y: position.getY(vertex),
      z: position.getZ(vertex),
      color: color ? Array.from({ length: color.itemSize }, (_, component) => color.getComponent(vertex, component)) : null,
      uv: uv ? Array.from({ length: uv.itemSize }, (_, component) => uv.getComponent(vertex, component)) : null,
      normal: normal ? Array.from({ length: normal.itemSize }, (_, component) => normal.getComponent(vertex, component)) : null
    }));
    const polygon = sourceVertices.map(({ x, z }) => ({ x, z }));
    const originalArea = projectedPolygonArea(polygon);
    if (originalArea <= 1e-10) continue;

    const bounds = {
      minX: Math.min(...polygon.map(point => point.x)),
      maxX: Math.max(...polygon.map(point => point.x)),
      minZ: Math.min(...polygon.map(point => point.z)),
      maxZ: Math.max(...polygon.map(point => point.z))
    };
    let remaining = [polygon];
    footprints.forEach(({ footprint, count }) => {
      if (!remaining.length || !footprint.triangles.length) return;
      const candidates = Array.from(new Set(footprint.candidates(
        bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ
      )));
      let changed = false;
      candidates.forEach(candidateIndex => {
        const clippingTriangle = footprint.triangles[candidateIndex];
        if (clippingTriangle.maxX < bounds.minX - 1e-8 || clippingTriangle.minX > bounds.maxX + 1e-8 ||
          clippingTriangle.maxZ < bounds.minZ - 1e-8 || clippingTriangle.minZ > bounds.maxZ + 1e-8) return;
        const previousArea = areaOf(remaining);
        remaining = remaining.flatMap(part => subtractProjectedTriangle(part, clippingTriangle.points));
        if (areaOf(remaining) < previousArea - Math.max(1e-8, originalArea * 1e-8)) changed = true;
      });
      if (changed) count();
    });

    const remainingArea = areaOf(remaining);
    if (remainingArea < originalArea - Math.max(1e-8, originalArea * 1e-6)) clippedTriangleCount++;
    const denominator =
      (sourceVertices[1].z - sourceVertices[2].z) * (sourceVertices[0].x - sourceVertices[2].x) +
      (sourceVertices[2].x - sourceVertices[1].x) * (sourceVertices[0].z - sourceVertices[2].z);
    if (Math.abs(denominator) <= 1e-12) continue;
    const appendVertex = point => {
      const w0 = (
        (sourceVertices[1].z - sourceVertices[2].z) * (point.x - sourceVertices[2].x) +
        (sourceVertices[2].x - sourceVertices[1].x) * (point.z - sourceVertices[2].z)
      ) / denominator;
      const w1 = (
        (sourceVertices[2].z - sourceVertices[0].z) * (point.x - sourceVertices[2].x) +
        (sourceVertices[0].x - sourceVertices[2].x) * (point.z - sourceVertices[2].z)
      ) / denominator;
      const weights = [w0, w1, 1 - w0 - w1];
      const interpolate = key => sourceVertices.reduce(
        (value, vertex, vertexIndex) => value + vertex[key] * weights[vertexIndex], 0
      );
      outputPositions.push(point.x, interpolate('y'), point.z);
      if (outputColors) {
        for (let component = 0; component < sourceVertices[0].color.length; component++) {
          outputColors.push(sourceVertices.reduce(
            (value, vertex, vertexIndex) => value + vertex.color[component] * weights[vertexIndex], 0
          ));
        }
      }
      if (outputUvs) {
        for (let component = 0; component < sourceVertices[0].uv.length; component++) {
          outputUvs.push(sourceVertices.reduce(
            (value, vertex, vertexIndex) => value + vertex.uv[component] * weights[vertexIndex], 0
          ));
        }
      }
      if (outputNormals) {
        const interpolated = sourceVertices[0].normal.map((_, component) => sourceVertices.reduce(
          (value, vertex, vertexIndex) => value + vertex.normal[component] * weights[vertexIndex], 0
        ));
        const length = Math.hypot(...interpolated);
        outputNormals.push(...(length > 1e-8 ? interpolated.map(value => value / length) : interpolated));
      }
    };
    remaining.forEach(part => {
      for (let vertex = 1; vertex < part.length - 1; vertex++) {
        const triangle = [part[0], part[vertex], part[vertex + 1]];
        if (projectedPolygonArea(triangle) <= 1e-10) continue;
        triangle.forEach(appendVertex);
      }
    });
    if (triangleIndex * 3 + 3 <= sourceMainIndexCount) mainIndexCount = outputPositions.length / 3;
  }

  if (!clippedTriangleCount) {
    delete mesh.userData.untrimmedGeometry;
    return 0;
  }

  const clippedGeometry = new THREE.BufferGeometry();
  clippedGeometry.setAttribute('position', new THREE.Float32BufferAttribute(outputPositions, 3));
  if (outputColors) clippedGeometry.setAttribute('color', new THREE.Float32BufferAttribute(outputColors, color.itemSize));
  if (outputUvs) clippedGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(outputUvs, uv.itemSize));
  if (outputNormals) clippedGeometry.setAttribute('normal', new THREE.Float32BufferAttribute(outputNormals, normal.itemSize));
  else clippedGeometry.computeVertexNormals();
  clippedGeometry.computeBoundingBox();
  clippedGeometry.computeBoundingSphere();

  mesh.userData.untrimmedGeometry = originalGeometry;
  mesh.userData.roadOverlapTrianglesRemoved = removedByRoadCount;
  mesh.userData.terrainCutSlopeTrianglesRemoved = removedByCutSlopeCount;
  mesh.geometry = clippedGeometry;
  if (previousTotalIndexCount) {
    mesh.userData.mainIndexCount = mainIndexCount;
    mesh.userData.totalIndexCount = outputPositions.length / 3;
    mesh.geometry.setDrawRange(0, showFarAreas
      ? mesh.userData.totalIndexCount
      : mesh.userData.mainIndexCount);
  }
  return clippedTriangleCount;
}

function shoulderEdgeLineSegments(alignment, stationGroups, style, trackLabel, vertExag, origin) {
  const path = alignment.points || [];
  const positions = [];

  const uniqueVertices = group => {
    const pts = [];
    group.surfaces.forEach(surface => {
      surface.points.forEach(pt => {
        if (!pts.some(existing =>
          Math.hypot(existing.offset - pt.offset, existing.elevation - pt.elevation) <= 1e-4
        )) {
          pts.push({ offset: pt.offset, elevation: pt.elevation, relative: surface.relative });
        }
      });
    });
    pts.sort((a, b) => Math.abs(a.offset) - Math.abs(b.offset));
    return pts;
  };

  const toWorld = (station, pt) => {
    const { position, right } = alignmentFrameAt(path, station, origin);
    const baseElev = pt.relative ? profileElevationAt(alignment, station) : 0;
    return new THREE.Vector3(
      position.x + right.x * pt.offset,
      (pt.elevation + baseElev - origin.elevation) * vertExag + 0.01 * vertExag,
      position.y + right.y * pt.offset
    );
  };

  for (let i = 0; i < stationGroups.length - 1; i++) {
    const groupA = stationGroups[i];
    const groupB = stationGroups[i + 1];
    const vertsA = uniqueVertices(groupA);
    const vertsB = uniqueVertices(groupB);
    const pairCount = vertsA.length === vertsB.length ? vertsA.length : 0;
    for (let k = 0; k < pairCount; k++) {
      const a = toWorld(groupA.station, vertsA[k]);
      const b = toWorld(groupB.station, vertsB[k]);
      positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }
  }

  if (!positions.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const material = new THREE.LineBasicMaterial({
    color: style.color,
    transparent: true,
    opacity: 0.85
  });
  const lines = new THREE.LineSegments(geometry, material);
  lines.name = `${style.label} (${trackLabel}) - ${alignment.name || 'Corredor'}`;
  lines.userData.source = 'LandXML Corridor Component';
  lines.userData.componentKey = style.key;
  return lines;
}

function createProjectedTerrainSampler(mesh, cellSize = 20) {
  const geometry = mesh?.userData?.untrimmedGeometry || mesh?.geometry;
  const position = geometry?.attributes?.position;
  if (!position) return null;
  const index = geometry.index;
  const triangleCount = index ? index.count / 3 : position.count / 3;
  const cells = new Map();
  const largeTriangles = [];
  const triangleVertices = triangleIndex => index
    ? [index.getX(triangleIndex * 3), index.getX(triangleIndex * 3 + 1), index.getX(triangleIndex * 3 + 2)]
    : [triangleIndex * 3, triangleIndex * 3 + 1, triangleIndex * 3 + 2];

  for (let triangleIndex = 0; triangleIndex < triangleCount; triangleIndex++) {
    const [a, b, c] = triangleVertices(triangleIndex);
    const xs = [position.getX(a), position.getX(b), position.getX(c)];
    const zs = [position.getZ(a), position.getZ(b), position.getZ(c)];
    const minX = Math.floor(Math.min(...xs) / cellSize);
    const maxX = Math.floor(Math.max(...xs) / cellSize);
    const minZ = Math.floor(Math.min(...zs) / cellSize);
    const maxZ = Math.floor(Math.max(...zs) / cellSize);
    if ((maxX - minX + 1) * (maxZ - minZ + 1) > 512) {
      largeTriangles.push(triangleIndex);
      continue;
    }
    for (let x = minX; x <= maxX; x++) {
      for (let z = minZ; z <= maxZ; z++) {
        const key = `${x},${z}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(triangleIndex);
      }
    }
  }

  return (x, z) => {
    const candidates = cells.get(`${Math.floor(x / cellSize)},${Math.floor(z / cellSize)}`) || [];
    let highest = -Infinity;
    const test = triangleIndex => {
      const [a, b, c] = triangleVertices(triangleIndex);
      const ax = position.getX(a), az = position.getZ(a);
      const bx = position.getX(b), bz = position.getZ(b);
      const cx = position.getX(c), cz = position.getZ(c);
      const denominator = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(denominator) <= 1e-10) return;
      const wa = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / denominator;
      const wb = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / denominator;
      const wc = 1 - wa - wb;
      if (wa < -1e-7 || wb < -1e-7 || wc < -1e-7) return;
      highest = Math.max(highest,
        wa * position.getY(a) + wb * position.getY(b) + wc * position.getY(c));
    };
    candidates.forEach(test);
    largeTriangles.forEach(test);
    return Number.isFinite(highest) ? highest : null;
  };
}

export function corridorSlopeStyleKey(name) {
  const normalized = String(name || '')
    .replace(/^(?:link|point|shape)\s*:\s*/i, '')
    .replace(/^capa:\s*/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (/^(?:tc|cut\s+slope|slope\s+cut|excavation\s+slope)$/.test(normalized) ||
      /(?:^|\b)(?:talud|t)(?:\s+de)?\s+corte(?:\b|$)/i.test(normalized) ||
      /\bcorte(?:\s+(?:talud|externo|exterior))?\b/i.test(normalized) ||
      /\bground[\s_-]*removed\b/i.test(normalized) ||
      /\bcut\b/i.test(normalized)) {
    return 'cut-slope';
  }
  if (!/\b(?:muro|wall)\b/i.test(normalized) && (
    /^(?:tr|fill\s+slope|slope\s+fill|embankment\s+slope)$/.test(normalized) ||
    /(?:^|\b)(?:talud|t)(?:\s+de)?\s+relleno(?:\b|$)/i.test(normalized) ||
    /\brelleno(?:\s+(?:talud|externo|exterior))?\b/i.test(normalized) ||
    /\bground[\s_-]*fill\b/i.test(normalized) ||
    /\bfill\b/i.test(normalized)
  )) {
    return 'fill-slope';
  }
  return null;
}

export function corridorComponentMaterialKey(name) {
  const normalized = String(name || '')
    .replace(/^(?:link|point|shape)\s*:\s*/i, '')
    .replace(/^capa:\s*/i, '')
    .replace(/[_\-./]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (!normalized) return null;
  const has = pattern => pattern.test(normalized);

  if (has(/\b(?:agua|water|rio|river|arroyo|quebrada|stream|flujo)\b/)) return 'water';
  if (has(/\b(?:ciclopeo|cyclopean)\b/)) return 'cyclopean-concrete';
  if (has(/\b(?:estribo|zapata|pilote|abutment|footing|cabeza de puente)\b/)) return 'cyclopean-concrete';
  if (has(/\b(?:suelo[\s-]*cemento|soil[\s-]*cement)\b/)) return 'soil-cement';
  if (has(/\b(?:suelo[\s-]*estabilizado|stabilized[\s-]*soil|estabilizado)\b/)) return 'stabilized-soil';
  if (has(/\b(?:material[\s-]*propio|mat[\s-]*propio|own[\s-]*material)\b/)) return 'own-material';
  if (has(/\b(?:material[\s-]*(?:de[\s-]*)?prestamo|mat[\s-]*prestamo|borrow[\s-]*material)\b/)) return 'borrow-material';
  if (has(/\b(?:terraplen|embankment)\b/)) return 'embankment';
  if (has(/\b(?:material de corte|desmonte|cut[\s-]*material)\b/)) return 'cut-material';
  if (has(/\b(?:relleno|prestamo|talud|corte|desmonte|fill|hinge|daylight|tc|tr)\b/)) return 'earth';
  if (has(/\b(?:vereda|acera|anden|sidewalk)\b/) &&
      !has(/\b(?:base|subbase|berma|banqueta|capa\d*|top\d*|muro|talud)\b/)) return 'sidewalk-concrete';
  if (has(/\bsardinel\b/)) return 'concrete';
  if (has(/\bsolado\b/)) return 'solado';
  if (has(/\bdatum\b/)) return 'subgrade';
  if (has(/\bsub[\s-]*base\b/)) return 'subbase';
  if (has(/\b(?:base|road base)\b/)) return 'base';
  if (has(/\b(?:subrasante|subgrade|sub grade)\b/)) return 'subgrade';
  if (has(/\b(?:asfalto|asphalt|bitumen|mezcla asfaltica|rodadura|capa\d*|top\d*|hombro)\b/)) return 'asphalt';
  if (has(/\b(?:pavimento rigido|rigid pavement|pcc)\b/)) return 'rigid-pavement';
  if (has(/\b(?:pavimento semirrigido|semi[\s-]*rigid|concrete pavement)\b/)) return 'concrete-pavement';
  if (has(/\b(?:concreto|concrete|hormigon|cemento|cement|loseta|bloque)\b/)) return 'concrete';
  if (has(/\bafirmado\b/)) return 'afirmado';
  if (has(/\b(?:jardin|garden|areas verdes)\b/)) return 'grass';
  if (has(/\b(?:berma|banqueta|banca)\b/)) return 'grass';
  if (has(/\b(?:gavion|gabion)\b/)) return 'gabion-cage';
  if (has(/\b(?:mamposteria|muro de piedra|stone wall)\b/)) return 'masonry';
  if (has(/\b(?:enrocado|riprap|escollera|rockfill|escollin)\b/)) return 'riprap';
  if (has(/\b(?:muro|wall|contencion|baranda|corona|coping|talon)\b/)) return 'concrete';
  if (has(/\b(?:alcantarilla|tubo|tuberia|pipe|culvert|cuneta|gutter|ditch)\b/)) return 'concrete';
  if (has(/\b(?:piedra chancada|crushed[\s-]*stone|ripio)\b/)) return 'crushed-stone';
  if (has(/\b(?:grava|gravel|aggregate|agregado|granular)\b/)) return 'aggregate';
  if (has(/\barena|sand\b/)) return 'sand';
  if (has(/\bpiedra|stone\b/)) return 'stone';
  return null;
}

function terrainTieInComponents(alignment, sections, terrainMesh, vertExag, origin, sampleTerrain) {
  if (!terrainMesh || terrainMesh.userData?.placeholder || !sampleTerrain) return [];

  const ratios = { 'cut-slope': [], 'fill-slope': [] };
  sections.forEach(section => (section.surfaces || []).forEach(surface => {
    const kind = corridorSlopeStyleKey(surface.name);
    if (!kind || surface.points.length < 2) return;
    const first = surface.points[0];
    const last = surface.points[surface.points.length - 1];
    const vertical = Math.abs(last.elevation - first.elevation);
    const ratio = Math.abs(last.offset - first.offset) / vertical;
    if (vertical > 1e-4 && Number.isFinite(ratio) && ratio >= 0.05 && ratio <= 10) ratios[kind].push(ratio);
  }));
  const median = values => {
    if (!values.length) return null;
    values.sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)];
  };
  const slopeRatios = {
    'cut-slope': median(ratios['cut-slope']),
    'fill-slope': median(ratios['fill-slope'])
  };
  const fallbackRatio = slopeRatios['cut-slope'] ?? slopeRatios['fill-slope'] ?? 1.5;
  slopeRatios['cut-slope'] ??= fallbackRatio;
  slopeRatios['fill-slope'] ??= fallbackRatio;

  const path = alignment.points || [];
  const edgePattern = /^(?:top|cuneta|ditch|l[\s_-]*hombro|banqueta|bench)$/i;
  const stations = new Map();
  const recordFor = station => {
    const key = designStationKey(station);
    if (!stations.has(key)) stations.set(key, { station, sides: new Map() });
    return stations.get(key);
  };
  const putRecord = (record, side, value) => {
    const previous = record.sides.get(side);
    if (!previous || value.explicit ||
      (!previous.explicit && Math.abs(value.edge.offset) > Math.abs(previous.edge.offset))) {
      record.sides.set(side, value);
    }
  };

  sections.forEach(section => {
    if (!Number.isFinite(section.station)) return;
    const record = recordFor(section.station);
    (section.surfaces || []).forEach(surface => {
      const explicitKind = corridorSlopeStyleKey(surface.name);
      if (explicitKind && surface.points.length >= 2) {
        return;
      }
      if (!edgePattern.test(String(surface.name || '').trim()) || surface.points.length < 2) return;
      surface.points.forEach(point => {
        const side = point.offset < -1e-3 ? 'izquierdo' : point.offset > 1e-3 ? 'derecho' : null;
        if (!side) return;
        const previous = record.sides.get(side);
        if (previous?.explicit || (previous && Math.abs(point.offset) <= Math.abs(previous.edge.offset))) return;
        putRecord(record, side, { edge: point, relative: surface.relative, explicit: false });
      });
    });
  });

  const ordered = Array.from(stations.values()).sort((a, b) => a.station - b.station);
  const designStations = collectDesignStations(sections);
  const steps = designStations.slice(1)
    .map((station, index) => station - designStations[index])
    .filter(step => step > 0)
    .sort((a, b) => a - b);
  const typicalStep = steps.length ? steps[Math.floor(steps.length / 2)] : Infinity;
  const maxGap = Number.isFinite(typicalStep) ? Math.max(typicalStep * 4, 40) : Infinity;
  const results = new Map();

  const toWorld = (station, point, elevation) => {
    const { position, right } = alignmentFrameAt(path, station, origin);
    return new THREE.Vector3(
      position.x + right.x * point.offset,
      (elevation - origin.elevation) * vertExag + 0.01 * vertExag,
      position.y + right.y * point.offset
    );
  };
  const makeTie = (station, side, edge, relative) => {
    const frame = alignmentFrameAt(path, station, origin);
    const baseElevation = relative ? profileElevationAt(alignment, station) : 0;
    const edgeElevation = edge.elevation + baseElevation;
    const direction = side === 'izquierdo' ? -1 : 1;
    const terrainAt = distance => {
      const offset = edge.offset + direction * distance;
      const height = sampleTerrain(
        frame.position.x + frame.right.x * offset,
        frame.position.y + frame.right.y * offset
      );
      return height === null
        ? null
        : height / Math.max(Math.abs(vertExag), 1e-6) + origin.elevation;
    };
    let startDistance = 0;
    let groundAtEdge = terrainAt(startDistance);
    while (groundAtEdge === null && startDistance < 20) {
      startDistance++;
      groundAtEdge = terrainAt(startDistance);
    }
    if (groundAtEdge === null) return null;
    const difference = groundAtEdge - edgeElevation;
    if (Math.abs(difference) < 0.03) return null;
    const kind = difference > 0 ? 'cut-slope' : 'fill-slope';
    const ratio = slopeRatios[kind];
    if (!ratio) return null;
    const directionY = difference > 0 ? 1 : -1;
    let previousDistance = startDistance;
    let previousSlope = edgeElevation + directionY * startDistance / ratio;
    let previousGap = groundAtEdge - previousSlope;
    let lastValidDistance = startDistance;
    let bestMatch = { distance: startDistance, gap: previousGap, ground: groundAtEdge };
    for (let distance = startDistance + 1; distance <= 300; distance++) {
      const ground = terrainAt(distance);
      if (ground === null) {
        if (distance - lastValidDistance > 20) return null;
        continue;
      }
      const slopeElevation = edgeElevation + directionY * distance / ratio;
      const gap = ground - slopeElevation;
      if (Math.abs(gap) < Math.abs(bestMatch.gap)) bestMatch = { distance, gap, ground };
      if (previousGap * gap <= 0) {
        const blend = Math.abs(previousGap - gap) > 1e-8
          ? previousGap / (previousGap - gap)
          : 0;
        const tieOffset = edge.offset + direction * THREE.MathUtils.lerp(previousDistance, distance, blend);
        const tieElevation = THREE.MathUtils.lerp(previousSlope, slopeElevation, blend);
        return {
          kind,
          edge: { offset: edge.offset, elevation: edgeElevation },
          tie: { offset: tieOffset, elevation: tieElevation },
          relative: false
        };
      }
      lastValidDistance = distance;
      previousDistance = distance;
      previousGap = gap;
      previousSlope = slopeElevation;
    }
    if (bestMatch.distance <= 5 && Math.abs(bestMatch.gap) <= 2) {
      return {
        kind,
        edge: { offset: edge.offset, elevation: edgeElevation },
        tie: {
          offset: edge.offset + direction * bestMatch.distance,
          elevation: bestMatch.ground
        },
        relative: false
      };
    }
    return null;
  };

  ['izquierdo', 'derecho'].forEach(side => {
    const records = [];
    ordered.forEach(record => {
      const source = record.sides.get(side);
      if (!source) return;
      let profile = source;
      if (!source.explicit) {
        profile = makeTie(record.station, side, source.edge, source.relative);
        if (!profile) return;
      }
      const base = profile.relative ? profileElevationAt(alignment, record.station) : 0;
      records.push({
        ...profile,
        station: record.station,
        edgeElevation: profile.edge.elevation + base,
        tieElevation: profile.tie.elevation + base
      });
    });

    for (let index = 1; index < records.length; index++) {
      const previous = records[index - 1];
      const current = records[index];
      const gap = current.station - previous.station;
      if (gap <= 0 || gap > maxGap || (previous.explicit && current.explicit)) continue;
      const a = toWorld(previous.station, previous.edge, previous.edgeElevation);
      const b = toWorld(previous.station, previous.tie, previous.tieElevation);
      const c = toWorld(current.station, current.edge, current.edgeElevation);
      const d = toWorld(current.station, current.tie, current.tieElevation);
      const previousTieDistance = Math.hypot(
        previous.tie.offset - previous.edge.offset,
        previous.tieElevation - previous.edgeElevation
      ) / 3;
      const currentTieDistance = Math.hypot(
        current.tie.offset - current.edge.offset,
        current.tieElevation - current.edgeElevation
      ) / 3;
      const addTriangle = (kind, vertices, uvs) => {
        if (!results.has(kind)) results.set(kind, { positions: [], uvs: [], indices: [], sectionCount: 0 });
        const data = results.get(kind);
        const base = data.positions.length / 3;
        vertices.forEach(vertex => data.positions.push(vertex.x, vertex.y, vertex.z));
        uvs.forEach(uv => data.uvs.push(uv[0], uv[1]));
        data.indices.push(base, base + 1, base + 2);
        data.sectionCount++;
      };
      if (previous.kind === current.kind) {
        if (!results.has(previous.kind)) {
          results.set(previous.kind, { positions: [], uvs: [], indices: [], sectionCount: 0 });
        }
        const data = results.get(previous.kind);
        const base = data.positions.length / 3;
        data.positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z);
        data.uvs.push(0, 0, previousTieDistance, 0, 0, gap / 3, currentTieDistance, gap / 3);
        data.indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
        data.sectionCount++;
      } else {
        addTriangle(previous.kind, [a, b, c], [[0, 0], [previousTieDistance, 0], [0, gap / 3]]);
        addTriangle(current.kind, [c, b, d], [[0, gap / 3], [previousTieDistance, 0], [currentTieDistance, gap / 3]]);
      }
    }
  });

  const styles = new Map(corridorComponentStyles
    .filter(style => style.key === 'cut-slope' || style.key === 'fill-slope')
    .map(style => [style.key, style]));
  const textures = { 'cut-slope': 'earth', 'fill-slope': 'earth' };
  return Array.from(results, ([kind, data]) => {
    const style = styles.get(kind);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(data.positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(data.uvs, 2));
    geometry.setIndex(data.indices);
    geometry.computeVertexNormals();
    const mesh = createComponentMesh(
      geometry, style, 'Amarre al terreno natural', alignment, null,
      componentSurfaceTexture(textures[kind]), false
    );
    mesh.userData.generatedFromTerrain = true;
    return { key: kind, label: style.label, color: style.color, sectionCount: data.sectionCount + 1, mesh };
  });
}

function codedComponentStyle(kind, name) {
  const palette = [0xf08a43, 0x54a6d8, 0x9b6bd3, 0xd7b83f, 0x3da892, 0xd35d78, 0x7d91a5, 0x91aa43];
  const code = name.trim().toLowerCase();
  let hash = 0;
  for (let index = 0; index < code.length; index++) {
    hash = (hash * 31 + code.charCodeAt(index)) >>> 0;
  }
  const labels = { link: 'Link', shape: 'Shape', point: 'Point' };
  const materialKey = corridorComponentMaterialKey(name);
  const preset = materialKey
    ? corridorMaterialPresets.find(item => item.key === materialKey)
    : null;
  const paletteColor = palette[hash % palette.length];
  return {
    key: `${kind}:${code}`,
    label: `${labels[kind]}: ${name}`,
    materialKey: materialKey || null,
    color: preset ? preset.color : paletteColor,
    roughness: preset ? (preset.roughness ?? 0.9) : 0.9,
    infraworksColor: preset
      ? `#${preset.color.toString(16).padStart(6, '0')}`
      : `#${paletteColor.toString(16).padStart(6, '0')}`
  };
}

function codedSurfaceGroups(entries) {
  const groups = [];
  entries.forEach(entry => {
    let group = groups[groups.length - 1];
    if (!group || Math.abs(group.station - entry.station) > 1e-6) {
      group = { station: entry.station, surfaces: [] };
      groups.push(group);
    }
    if (!group.surfaces.some(surface => sameSurfaceProfile(surface, entry.surface))) {
      group.surfaces.push(entry.surface);
    }
  });
  const averageAbsOffset = surface =>
    surface.points.reduce((sum, point) => sum + Math.abs(point.offset), 0) / surface.points.length;
  const codeSignature = surface => (surface.points || [])
    .flatMap(point => point.codes || (point.code ? [point.code] : []))
    .map(code => String(code))
    .filter((code, index, codes) => codes.indexOf(code) === index)
    .sort()
    .join('|');
  const maxElevation = surface => Math.max(
    ...surface.points.map(point => point.elevation)
  );
  groups.forEach(group => group.surfaces.sort((a, b) => {
    const elevationDifference = maxElevation(b) - maxElevation(a);
    if (Math.abs(elevationDifference) > 1e-5) return elevationDifference;
    const codeDifference = codeSignature(a).localeCompare(codeSignature(b));
    if (codeDifference) return codeDifference;
    return averageAbsOffset(a) - averageAbsOffset(b);
  }));
  return groups;
}

function alignCodedSurfaceGroupsContinuously(groups) {
  for (let groupIndex = 1; groupIndex < groups.length; groupIndex++) {
    const previous = groups[groupIndex - 1];
    const current = groups[groupIndex];
    if (!previous.surfaces.length || !current.surfaces.length) continue;
    const surfaceSignatureDistance = (left, right) => {
      const leftCodes = new Set((left.points || []).flatMap(point =>
        point.codes || (point.code ? [point.code] : [])
      ).map(code => String(code)));
      const rightCodes = new Set((right.points || []).flatMap(point =>
        point.codes || (point.code ? [point.code] : [])
      ).map(code => String(code)));
      let codeDistance = leftCodes.size && rightCodes.size
        ? (Array.from(leftCodes).some(code => rightCodes.has(code)) ? 0 : 1000)
        : 0;
      const leftOffsets = left.points.map(point => point.offset);
      const leftElevations = left.points.map(point => point.elevation);
      const rightOffsets = right.points.map(point => point.offset);
      const rightElevations = right.points.map(point => point.elevation);
      const descriptor = offsets => ({
        min: Math.min(...offsets),
        max: Math.max(...offsets)
      });
      const leftOffsetRange = descriptor(leftOffsets);
      const rightOffsetRange = descriptor(rightOffsets);
      const leftElevationRange = descriptor(leftElevations);
      const rightElevationRange = descriptor(rightElevations);
      return codeDistance +
        Math.abs(leftOffsetRange.min - rightOffsetRange.min) +
        Math.abs(leftOffsetRange.max - rightOffsetRange.max) +
        Math.abs(leftElevationRange.min - rightElevationRange.min) +
        Math.abs(leftElevationRange.max - rightElevationRange.max);
    };
    const remaining = current.surfaces.slice();
    const ordered = [];
    previous.surfaces.forEach(previousSurface => {
      if (!remaining.length) return;
      let bestIndex = 0;
      let bestDistance = Infinity;
      remaining.forEach((candidate, candidateIndex) => {
        const distance = surfaceSignatureDistance(previousSurface, candidate);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestIndex = candidateIndex;
        }
      });
      ordered.push(remaining.splice(bestIndex, 1)[0]);
    });
    current.surfaces = ordered.concat(remaining.sort((left, right) =>
      Math.max(...right.points.map(point => point.elevation)) -
      Math.max(...left.points.map(point => point.elevation))
    ));
  }
  return groups;
}

function mirroredProfileDistance(left, right) {
  const descriptor = surface => {
    const offsets = surface.points.map(point => Math.abs(point.offset));
    const elevations = surface.points.map(point => point.elevation);
    return {
      innerOffset: Math.min(...offsets),
      outerOffset: Math.max(...offsets),
      minElevation: Math.min(...elevations),
      maxElevation: Math.max(...elevations),
      pointCount: surface.points.length
    };
  };
  const a = descriptor(left);
  const b = descriptor(right);
  return Math.abs(a.minElevation - b.minElevation) +
    Math.abs(a.maxElevation - b.maxElevation) +
    Math.abs(a.innerOffset - b.innerOffset) +
    Math.abs(a.outerOffset - b.outerOffset) +
    Math.abs(a.pointCount - b.pointCount);
}

function alignLeftProfileGroupsToRight(leftGroups, rightGroups) {
  const rightGroupsByStation = new Map(rightGroups.map(group => [group.station, group]));
  leftGroups.forEach(leftGroup => {
    const rightGroup = rightGroupsByStation.get(leftGroup.station);
    if (!rightGroup || leftGroup.surfaces.length < 2 || !rightGroup.surfaces.length) return;

    const remaining = leftGroup.surfaces.slice();
    const ordered = [];
    rightGroup.surfaces.forEach(rightSurface => {
      let bestIndex = -1;
      let bestDistance = Infinity;
      remaining.forEach((leftSurface, index) => {
        const distance = mirroredProfileDistance(leftSurface, rightSurface);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestIndex = index;
        }
      });
      if (bestIndex !== -1) ordered.push(remaining.splice(bestIndex, 1)[0]);
    });
    leftGroup.surfaces = ordered.concat(remaining);
  });
}

function codedTrackRuns(
  groups,
  slot,
  designStations,
  maxGap,
  interpolateGaps = false,
  maxInterpolationGap = maxGap,
  allowProfileCountChanges = false
) {
  let present = groups
    .filter(group => group.surfaces[slot])
    .map(group => ({
      station: group.station,
      surface: group.surfaces[slot],
      surfaceCount: group.surfaces.length
    }));

  const hasMissingIntermediateStation = createMissingStationChecker(
    designStations,
    present.map(group => group.station)
  );
  const runs = [];
  let current = [];
  const flush = () => {
    if (current.length) runs.push(current);
    current = [];
  };
  present.forEach(group => {
    const previous = current[current.length - 1];
    if (previous) {
      const gap = group.station - previous.station;
      const hasMissingStation = hasMissingIntermediateStation(previous.station, group.station);
      if (gap > maxGap) {
        flush();
      } else if (hasMissingStation) {
        flush();
      }
    }
    current.push({
      station: group.station,
      surface: group.surface || group.surfaces?.[slot],
      surfaceCount: group.surfaceCount ?? group.surfaces?.length ?? 1
    });
  });
  flush();
  return runs;
}

function codedSlopeKind(surface, station, alignment, sampleTerrain, vertExag, origin) {
  const namedKind = corridorSlopeStyleKey(surface.name);
  if (namedKind) return namedKind;
  const codes = new Set(surface.points.flatMap(point => [
    ...(point.codes || []),
    ...(point.code ? [point.code] : [])
  ]).map(code => String(code).trim().toLowerCase()));
  const codeSlopeKind = Array.from(codes, corridorSlopeStyleKey).find(Boolean);
  if (codeSlopeKind) return codeSlopeKind;
  const hasCode = (point, code) =>
    (point.codes?.length ? point.codes : point.code ? [point.code] : [])
      .some(value => String(value).trim().toLowerCase() === code);
  let hinge = surface.points.find(point => hasCode(point, 'hinge'));
  let daylight = surface.points.find(point => hasCode(point, 'daylight'));
  if (!hinge && !daylight) return null;
  if ((!hinge || !daylight) && surface.points.length === 2) {
    const markedPoint = hinge || daylight;
    const otherPoint = surface.points.find(point => point !== markedPoint);
    hinge = hinge || otherPoint;
    daylight = daylight || otherPoint;
  }
  if (!hinge || !daylight) return null;
  if (sampleTerrain && Number.isFinite(station)) {
    const { position, right } = alignmentFrameAt(alignment.points || [], station, origin);
    const terrainHeight = sampleTerrain(
      position.x + right.x * hinge.offset,
      position.y + right.y * hinge.offset
    );
    if (terrainHeight !== null) {
      const baseElevation = surface.relative ? profileElevationAt(alignment, station) : 0;
      const designElevation = hinge.elevation + baseElevation;
      const groundElevation = terrainHeight / Math.max(Math.abs(vertExag), 1e-6) + origin.elevation;
      const difference = groundElevation - designElevation;
      if (difference > 0.03) return 'cut-slope';
      if (difference < -0.03) return 'fill-slope';
    }
  }
  const outwardDistance = Math.abs(daylight.offset) - Math.abs(hinge.offset);
  if (outwardDistance > 1e-3) {
    const elevationChange = daylight.elevation - hinge.elevation;
    if (elevationChange < -0.03) return 'fill-slope';
    if (elevationChange > 0.03) return 'cut-slope';
  }
  return 'cut-slope';
}

function codedLinkLineMesh(alignment, stationGroups, style, vertExag, origin, designStations, maxGap) {
  const path = alignment.points || [];
  const positions = [];
  const toWorld = (station, point, surface) => {
    const { position, right } = alignmentFrameAt(path, station, origin);
    const baseElevation = surface.relative ? profileElevationAt(alignment, station) : 0;
    return new THREE.Vector3(
      position.x + right.x * point.offset,
      (point.elevation + baseElevation - origin.elevation) * vertExag + 0.025 * vertExag,
      position.y + right.y * point.offset
    );
  };
  const addSegment = (stationA, pointA, surfaceA, stationB, pointB, surfaceB) => {
    const a = toWorld(stationA, pointA, surfaceA);
    const b = toWorld(stationB, pointB, surfaceB);
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
  };

  stationGroups.forEach(group => group.surfaces.forEach(surface => {
    for (let pointIndex = 1; pointIndex < surface.points.length; pointIndex++) {
      addSegment(
        group.station, surface.points[pointIndex - 1], surface,
        group.station, surface.points[pointIndex], surface
      );
    }
  }));
  const hasMissingIntermediateStation = createMissingStationChecker(
    designStations,
    stationGroups.map(group => group.station)
  );
  for (let groupIndex = 1; groupIndex < stationGroups.length; groupIndex++) {
    const previous = stationGroups[groupIndex - 1];
    const current = stationGroups[groupIndex];
    if (previous.surfaces.length !== current.surfaces.length ||
      current.station - previous.station > maxGap ||
      hasMissingIntermediateStation(previous.station, current.station)) continue;
    const slotCount = Math.min(previous.surfaces.length, current.surfaces.length);
    for (let slot = 0; slot < slotCount; slot++) {
      const surfaceA = previous.surfaces[slot];
      const surfaceB = current.surfaces[slot];
      if (surfaceA.points.length !== surfaceB.points.length) continue;
      for (let pointIndex = 0; pointIndex < surfaceA.points.length; pointIndex++) {
        const pointA = surfaceA.points[pointIndex];
        const pointACodes = new Set(
          (pointA.codes || (pointA.code ? [pointA.code] : []))
            .map(code => String(code).trim())
            .filter(Boolean)
        );
        let matchingPointIndex = pointIndex;
        let bestMatchScore = Infinity;
        surfaceB.points.forEach((pointB, candidateIndex) => {
          const pointBCodes = (pointB.codes || (pointB.code ? [pointB.code] : []))
            .map(code => String(code).trim())
            .filter(Boolean);
          const codeMatches = pointBCodes.filter(code => pointACodes.has(code)).length;
          const distance = Math.hypot(
            pointA.offset - pointB.offset,
            pointA.elevation - pointB.elevation
          );
          const score = pointACodes.size && pointBCodes.length
            ? (codeMatches > 0 ? -codeMatches * 1000 : 1000000) + distance
            : distance;
          if (score < bestMatchScore) {
            bestMatchScore = score;
            matchingPointIndex = candidateIndex;
          }
        });
        addSegment(
          previous.station, pointA, surfaceA,
          current.station, surfaceB.points[matchingPointIndex], surfaceB
        );
      }
    }
  }
  if (!positions.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const mesh = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
    color: style.color,
    transparent: true,
    opacity: 0.58,
    depthWrite: false
  }));
  mesh.name = `${style.label} - ${alignment.name || 'Corredor'}`;
  mesh.userData.source = 'LandXML Corridor Link';
  mesh.userData.componentKey = style.key;
  mesh.userData.codeType = 'Link';
  return mesh;
}

function codedCorridorComponents(
  alignment,
  sections,
  activeStyles,
  vertExag,
  origin,
  asphaltMap,
  interpolateSlopeGaps,
  maxInterpolationGap,
  sampleTerrain,
  renderedStyleSurfaces,
  options = {}
) {
  const path = alignment.points || [];
  if (path.length < 2) return [];
  const designStations = collectDesignStations(sections);
  const steps = designStations.slice(1)
    .map((station, index) => station - designStations[index])
    .filter(step => step > 0)
    .sort((a, b) => a - b);
  const typicalStep = steps.length ? steps[Math.floor(steps.length / 2)] : Infinity;
  const maxGap = Number.isFinite(typicalStep) ? Math.max(typicalStep * 4, 40) : Infinity;
  const pointTracks = new Map();
  const surfaceTracks = new Map();
  const matchesStyle = createComponentStyleMatcher();
  const addPointCode = (code, stationKey, section, point, surface) => {
    const name = code.trim();
    if (!name) return;
    const key = name.toLowerCase();
    if (!pointTracks.has(key)) pointTracks.set(key, { name, points: new Map() });
    const track = pointTracks.get(key);
    const pointKey =
      `${stationKey}:${Math.round(point.offset * 1e4)}:${Math.round(point.elevation * 1e4)}`;
    if (!track.points.has(pointKey)) {
      track.points.set(pointKey, { station: section.station, point, relative: surface.relative });
    }
  };

  for (const section of sections) {
    const stationKey = designStationKey(section.station);
    for (const surface of section.surfaces || []) {
      if (options.includePoints !== false) {
        for (const point of surface.points) {
          if (point.codes) {
            for (const code of point.codes) addPointCode(code, stationKey, section, point, surface);
          } else if (point.code) {
            addPointCode(point.code, stationKey, section, point, surface);
          }
        }
      }

      if (surface.points.length < 2) continue;
      let name = String(surface.trackName || surface.name || '').trim();
      const pointCodes = name ? null : new Set();
      if (pointCodes) {
        for (const point of surface.points) {
          (point.codes || []).forEach(code => pointCodes.add(code));
        }
      }
      if (pointCodes) {
        name = Array.from(pointCodes).join(' / ');
      }
      if (!name) continue;
      const matchingStyle = activeStyles.find(style => matchesStyle(style, surface));
      const waterShapeProfile = matchingStyle?.key === 'water'
        ? closedProfile(surface)
        : null;
      if (matchingStyle && !waterShapeProfile && renderedStyleSurfaces.has(surface)) continue;
      const kind = waterShapeProfile || closedProfile(surface) ? 'shape' : 'link';
      if (kind === 'shape' && options.includeShapes === false) continue;
      if (kind === 'link' && options.includeLinks === false) continue;
      const side = componentSide(surface);
      const key = `${kind}\u0000${name.toLowerCase()}\u0000${side}`;
      if (!surfaceTracks.has(key)) {
        surfaceTracks.set(key, { kind, name, side, entries: [] });
      }
      surfaceTracks.get(key).entries.push({ station: section.station, surface });
    }
  }

  const codedGroupsByTrack = new Map();
  const pairedShapeGroups = new Map();
  surfaceTracks.forEach(track => {
    track.entries.sort((a, b) => a.station - b.station);
    const groups = codedSurfaceGroups(track.entries);
    alignCodedSurfaceGroupsContinuously(groups);
    codedGroupsByTrack.set(track, groups);
    if (track.kind !== 'shape') return;

    const pairKey = `${track.kind}\u0000${track.name.toLowerCase()}`;
    if (!pairedShapeGroups.has(pairKey)) pairedShapeGroups.set(pairKey, {});
    pairedShapeGroups.get(pairKey)[track.side] = groups;
  });
  pairedShapeGroups.forEach(pair => {
    if (pair.izquierdo && pair.derecho) {
      alignLeftProfileGroupsToRight(pair.izquierdo, pair.derecho);
    }
  });

  const components = [];
  pointTracks.forEach(track => {
    const style = codedComponentStyle('point', track.name);
    const positions = [];
    track.points.forEach(location => {
      const { position, right } = alignmentFrameAt(path, location.station, origin);
      const baseElevation = location.relative ? profileElevationAt(alignment, location.station) : 0;
      positions.push(
        position.x + right.x * location.point.offset,
        (location.point.elevation + baseElevation - origin.elevation) * vertExag + 0.05 * vertExag,
        position.y + right.y * location.point.offset
      );
    });
    if (!positions.length) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    const mesh = new THREE.Points(geometry, new THREE.PointsMaterial({
      color: style.color,
      size: 0.14,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.72,
      depthWrite: false
    }));
    mesh.name = `${style.label} - ${alignment.name || 'Corredor'}`;
    mesh.userData.source = 'LandXML Corridor Point';
    mesh.userData.componentKey = style.key;
    mesh.userData.codeType = 'Point';
    components.push({
      key: style.key,
      label: style.label,
      color: style.color,
      materialKey: style.materialKey || null,
      sectionCount: track.points.size,
      mesh
    });
  });

  surfaceTracks.forEach(track => {
    const groups = codedGroupsByTrack.get(track);
    const style = codedComponentStyle(track.kind, track.name);
    if (track.kind === 'link') {
      const linkSlopeStyles = new Set(activeStyles
        .filter(componentStyle => ['cut-slope', 'fill-slope'].includes(componentStyle.key))
        .map(componentStyle => componentStyle.key));
      const linkFillEntries = track.entries.filter(entry =>
        options.includeSlopeFills === false ||
        !linkSlopeStyles.has(codedSlopeKind(
          entry.surface, entry.station, alignment, sampleTerrain, vertExag, origin
        ))
      );
      const linkGroups = codedSurfaceGroups(linkFillEntries);
      alignCodedSurfaceGroupsContinuously(linkGroups);
      const linkSlotCount = linkGroups.length
        ? Math.max(...linkGroups.map(group => group.surfaces.length))
        : 0;
      let hasLinkFill = false;
      for (let slot = 0; slot < linkSlotCount; slot++) {
        codedTrackRuns(linkGroups, slot, designStations, maxGap).forEach(run => {
          if (run.length < 2) return;
          const mesh = loftComponentRun(
            alignment, run, style, track.name, vertExag, origin, asphaltMap
          );
          if (!mesh) return;
          mesh.position.y += 0.015 * vertExag;
          mesh.name = `${style.label} - ${alignment.name || 'Corredor'}`;
          mesh.userData.source = 'LandXML Corridor Link Fill';
          mesh.userData.componentKey = style.key;
          mesh.userData.codeType = 'Link';
          mesh.userData.generatedFromLink = true;
          components.push({
            key: style.key,
            label: style.label,
            color: style.color,
            materialKey: style.materialKey || null,
            sectionCount: run.length,
            mesh
          });
          hasLinkFill = true;
        });
      }
      if (options.includeSlopeFills !== false) {
        const slopeStyles = new Map(activeStyles
          .filter(componentStyle => ['cut-slope', 'fill-slope'].includes(componentStyle.key))
          .map(componentStyle => [componentStyle.key, componentStyle]));
        ['cut-slope', 'fill-slope'].forEach(slopeKind => {
          const slopeStyle = slopeStyles.get(slopeKind);
          const slopeEntries = slopeStyle
            ? track.entries.filter(entry => codedSlopeKind(
              entry.surface, entry.station, alignment, sampleTerrain, vertExag, origin
            ) === slopeKind)
            : [];
          if (!slopeEntries.length) return;
          const slopeGroups = codedSurfaceGroups(slopeEntries);
          const slotCount = Math.max(...slopeGroups.map(group => group.surfaces.length));
          const fillLabel = slopeKind === 'fill-slope'
            ? 'Link: Talud de Relleno'
            : 'Link: Talud de Corte';
          const fillKey = `${style.key}:${slopeKind}-fill`;
          for (let slot = 0; slot < slotCount; slot++) {
            codedTrackRuns(
              slopeGroups,
              slot,
              designStations,
              maxGap,
              interpolateSlopeGaps,
              maxInterpolationGap
            ).forEach(run => {
              if (run.length < 2) return;
              const mesh = loftComponentRun(
                alignment, run, slopeStyle, track.name, vertExag, origin, asphaltMap
              );
              if (!mesh) return;
              mesh.position.y += 0.025 * vertExag;
              mesh.name = `${fillLabel} - ${alignment.name || 'Corredor'}`;
              mesh.userData.source = 'LandXML Corridor Link Fill';
              mesh.userData.componentKey = fillKey;
              mesh.userData.codeType = 'Link';
              mesh.userData.generatedFromLink = true;
              mesh.userData.slopeStyleKey = slopeKind;
              applyCorridorMaterialPreset(mesh, 'earth');
              components.push({
                key: fillKey,
                label: fillLabel,
                color: slopeStyle.color,
                materialKey: 'earth',
                sectionCount: run.length,
                mesh
              });
            });
          }
        });
      }
      const mesh = codedLinkLineMesh(
        alignment, groups, style, vertExag, origin, designStations, maxGap
      );
      if (mesh) {
        mesh.userData.visualCompanion = hasLinkFill;
        components.push({
          key: style.key,
          label: style.label,
          color: style.color,
          materialKey: style.materialKey || null,
          sectionCount: groups.length,
          mesh
        });
      }
      return;
    }

    const slotCount = Math.max(...groups.map(group => group.surfaces.length));
    for (let slot = 0; slot < slotCount; slot++) {
      codedTrackRuns(
        groups,
        slot,
        designStations,
        maxGap,
        interpolateSlopeGaps,
        maxGap,
        track.kind === 'shape'
      ).forEach(run => {
        if (run.length < 2) return;
        const mesh = loftComponentRun(
          alignment, run, style, `${track.name} (${componentSide(run[0].surface)})`,
          vertExag, origin, asphaltMap
        );
        if (!mesh) return;
        mesh.position.y += 0.025 * vertExag;
        mesh.userData.source = 'LandXML Corridor Shape';
        mesh.userData.codeType = 'Shape';
        components.push({
          key: style.key,
          label: style.label,
          color: style.color,
          materialKey: style.materialKey || null,
          sectionCount: run.length,
          mesh
        });
      });
    }
  });
  return components;
}

export function crossSectionComponentMeshes(
  alignment,
  vertExag = 1,
  origin = alignmentModelOrigin(alignment),
  asphaltMap = null,
  interpolateSlopeGaps = false,
  terrainMesh = null,
  codedComponentOptions = null
) {
  const allSections = (alignment.crossSections || []).slice().sort((a, b) => a.station - b.station);
  const path = alignment.points || [];
  if (allSections.length < 2 || path.length < 2) return [];

  const explicitWaterSides = new Set(allSections.flatMap(section =>
    section.surfaces
      .filter(surface => waterSurfacePattern.test(surface.name))
      .map(componentSide)
  ));
  const sectionsWithGutterWater = allSections.map(section => {
    const waterProfiles = section.surfaces.flatMap(surface => {
      const profiles = waterProfilesFromGutter(surface);
      return profiles.filter(profile => !explicitWaterSides.has(componentSide(profile)));
    });
    return waterProfiles.length
      ? { ...section, surfaces: [...section.surfaces, ...waterProfiles] }
      : section;
  });

  const stationSteps = allSections.slice(1)
    .map((section, index) => section.station - allSections[index].station)
    .filter(step => step > 0)
    .sort((a, b) => a - b);
  const typicalStep = stationSteps.length
    ? stationSteps[Math.floor(stationSteps.length / 2)]
    : Infinity;
  const maxGap = Number.isFinite(typicalStep) ? Math.max(typicalStep * 4, 40) : Infinity;
  const maxSlopeInterpolationGap = Math.min(maxGap, 40);
  const terrainSource = String(terrainMesh?.userData?.source || '').toLowerCase();
  const isCorridorSurface = /corredor|corridor/i.test(terrainMesh?.name || '') ||
    terrainSource.includes('corridor');
  const sampleTerrain = terrainMesh && !terrainMesh.userData?.placeholder &&
    !isCorridorSurface
    ? createProjectedTerrainSampler(terrainMesh)
    : null;

  const designStations = collectDesignStations(allSections);

  const components = [];
  const renderedStyleSurfaces = new WeakSet();
  const sourceSurfaceBySplitProfile = new WeakMap();
  const matchesStyle = createComponentStyleMatcher();

  // Filtrar estilos según el tipo de trabajo activo
  const workTypeConfig = workTypeStyles[activeWorkType] || workTypeStyles.highway;
  const activeStyles = corridorComponentStyles.filter(style => 
    workTypeConfig.include.includes(style.key)
  );

  activeStyles.forEach(style => {
    const tracks = new Map();
    const addSurface = (section, surface) => {
      if (surface.points.length < 2) return;
      const hasPointCodes = surface.points.some(point =>
        (point.codes || []).length > 0 || Boolean(point.code)
      );
      if (hasPointCodes &&
        (style.key === 'cut-slope' || style.key === 'fill-slope') &&
        codedSlopeKind(
          surface, section.station, alignment, sampleTerrain, vertExag, origin
        ) === style.key) return;
      const side = componentSide(surface);
      const trackKey = `${componentTrackName(surface)}\u0000${side}`;
      if (!tracks.has(trackKey)) tracks.set(trackKey, { side, sections: [] });
      tracks.get(trackKey).sections.push({ station: section.station, surface });
    };
    const splitProfiles = style.key === 'fill-slope' || style.key === 'ground-fill';
    sectionsWithGutterWater.forEach(section => {
      section.surfaces.forEach(surface => {
        if (surface.points.length < 2 || !matchesStyle(style, surface)) return;
        if (splitProfiles) {
          forEachSplitClosedSectionProfile(surface, candidate => {
            if (candidate !== surface) sourceSurfaceBySplitProfile.set(candidate, surface);
            addSurface(section, candidate);
          });
        } else {
          addSurface(section, surface);
        }
      });
    });

    tracks.forEach(({ side, sections }) => {
      sections.sort((a, b) => a.station - b.station);
      const stationGroups = [];
      sections.forEach(section => {
        if (style.key === 'shoulder-edge') {
          const pts = section.surface.points;
          const span = Math.hypot(
            pts[pts.length - 1].offset - pts[0].offset,
            pts[pts.length - 1].elevation - pts[0].elevation
          );
          if (span <= 1e-5) return;
        }
        let group = stationGroups[stationGroups.length - 1];
        if (!group || Math.abs(section.station - group.station) > 1e-6) {
          group = { station: section.station, surfaces: [] };
          stationGroups.push(group);
        }
        if (!group.surfaces.some(existing => sameSurfaceProfile(existing, section.surface))) {
          group.surfaces.push(section.surface);
        }
      });

      stationGroups.forEach(group => {
        if (group.surfaces.length > 1) {
          const averageAbsOffset = surface => {
            let sum = 0;
            surface.points.forEach(point => { sum += Math.abs(point.offset); });
            return sum / surface.points.length;
          };
          const maxElevation = surface => Math.max(
            ...surface.points.map(point => point.elevation)
          );
          const codeSignature = surface => (surface.points || [])
            .flatMap(point => point.codes || (point.code ? [point.code] : []))
            .map(code => String(code))
            .filter((code, index, codes) => codes.indexOf(code) === index)
            .sort()
            .join('|');
          group.surfaces.sort((a, b) => {
            const elevationDifference =
              maxElevation(b) - maxElevation(a);
            if (Math.abs(elevationDifference) > 1e-5) {
              return elevationDifference;
            }
            const codeDifference =
              codeSignature(a).localeCompare(codeSignature(b));
            if (codeDifference) return codeDifference;
            return averageAbsOffset(a) - averageAbsOffset(b);
          });
        }
      });

      for (let stationIndex = 1; stationIndex < stationGroups.length; stationIndex++) {
        const previous = stationGroups[stationIndex - 1];
        const current = stationGroups[stationIndex];
        if (!previous.surfaces.length || !current.surfaces.length) continue;
        const profileDistance = (left, right) => {
          const leftPoints = left.points || [];
          const rightPoints = right.points || [];
          if (!leftPoints.length || !rightPoints.length) return Infinity;
          const leftMin = Math.min(...leftPoints.map(point => point.offset));
          const leftMax = Math.max(...leftPoints.map(point => point.offset));
          const leftMinElevation = Math.min(...leftPoints.map(point => point.elevation));
          const leftMaxElevation = Math.max(...leftPoints.map(point => point.elevation));
          const rightMin = Math.min(...rightPoints.map(point => point.offset));
          const rightMax = Math.max(...rightPoints.map(point => point.offset));
          const rightMinElevation = Math.min(...rightPoints.map(point => point.elevation));
          const rightMaxElevation = Math.max(...rightPoints.map(point => point.elevation));
          return (
            Math.abs(leftMin - rightMin) +
            Math.abs(leftMax - rightMax) +
            Math.abs(leftMinElevation - rightMinElevation) +
            Math.abs(leftMaxElevation - rightMaxElevation)
          );
        };
        const remaining = current.surfaces.slice();
        const ordered = [];
        for (const previousSurface of previous.surfaces) {
          if (!remaining.length) break;
          let bestIndex = 0;
          let bestDistance = Infinity;
          remaining.forEach((candidate, index) => {
            const distance = profileDistance(previousSurface, candidate);
            if (distance < bestDistance) {
              bestDistance = distance;
              bestIndex = index;
            }
          });
          ordered.push(remaining.splice(bestIndex, 1)[0]);
        }
        current.surfaces = ordered.concat(
          remaining.sort((a, b) =>
            Math.max(...b.points.map(point => point.elevation)) -
            Math.max(...a.points.map(point => point.elevation))
          )
        );
      }
      const allowsVariableProfileCount = stationGroups.every(group =>
        group.surfaces.every(surface => closedProfile(surface))
      );

      const hasMissingIntermediateStation = createMissingStationChecker(
        designStations,
        stationGroups.map(group => group.station)
      );
      const interpolateStyleGaps = ['cut-slope', 'fill-slope'].includes(style.key) &&
        interpolateSlopeGaps;

      const contiguousRuns = [];
      let currentRun = [];
      const flushContiguous = () => {
        if (currentRun.length >= 2) contiguousRuns.push(currentRun);
        currentRun = [];
      };

      stationGroups.forEach(group => {
        const previous = currentRun[currentRun.length - 1];
        if (previous) {
          const gap = group.station - previous.station;
          const hasMissingStation = hasMissingIntermediateStation(previous.station, group.station);
          if ((!allowsVariableProfileCount &&
            previous.surfaces.length !== group.surfaces.length) ||
            gap > maxGap || (hasMissingStation && (
            !interpolateStyleGaps || gap > maxSlopeInterpolationGap
          ))) {
            flushContiguous();
          }
        }
        currentRun.push(group);
      });
      flushContiguous();

      contiguousRuns.forEach(runGroups => {
        if (style.key === 'shoulder-edge') {
          const lines = shoulderEdgeLineSegments(alignment, runGroups, style, side, vertExag, origin);
          if (lines) {
            runGroups.forEach(group => group.surfaces.forEach(surface => {
              renderedStyleSurfaces.add(sourceSurfaceBySplitProfile.get(surface) || surface);
            }));
            components.push({
              key: style.key,
              label: style.label,
              color: style.color,
              sectionCount: runGroups.length,
              mesh: lines
            });
          }
          return;
        }

        const maxSlots = Math.max(...runGroups.map(group => group.surfaces.length));
        for (let slot = 0; slot < maxSlots; slot++) {
          let slotRun = [];
          const flushSlotRun = () => {
            if (slotRun.length >= 2) {
              const mesh = style.key === 'water'
                ? loftWaterRun(alignment, slotRun, style, side, vertExag, origin)
                : loftComponentRun(alignment, slotRun, style, side, vertExag, origin, asphaltMap);
              if (mesh) {
                slotRun.forEach(section => {
                  renderedStyleSurfaces.add(
                    sourceSurfaceBySplitProfile.get(section.surface) || section.surface
                  );
                });
                components.push({
                  key: style.key,
                  label: style.label,
                  color: style.color,
                  sectionCount: slotRun.length,
                  mesh
                });
              }
            }
            slotRun = [];
          };
          runGroups.forEach(group => {
            const surface = group.surfaces[slot];
            if (!surface) {
              flushSlotRun();
              return;
            }
            slotRun.push({ station: group.station, surface });
          });
          flushSlotRun();
        }
      });
    });
  });

  if (codedComponentOptions !== false) {
    codedCorridorComponents(
      alignment,
      sectionsWithGutterWater,
      activeStyles,
      vertExag,
      origin,
      asphaltMap,
      interpolateSlopeGaps,
      maxSlopeInterpolationGap,
      sampleTerrain,
      renderedStyleSurfaces,
      codedComponentOptions || {}
    ).forEach(component => components.push(component));
  }

  if (sampleTerrain) {
    terrainTieInComponents(
      alignment,
      allSections,
      terrainMesh,
      vertExag,
      origin,
      sampleTerrain
    ).forEach(component => components.push(component));
  }

  if (components.some(component => component.key === 'asphalt')) {
    const footprint = roadFootprintIndex(alignment, origin, 4, 0.15);
    if (footprint.triangles.length) {
      components
        .filter(component => {
          const slopeKey = component.mesh.userData.slopeStyleKey || component.key;
          return slopeKey === 'cut-slope' || slopeKey === 'fill-slope';
        })
        .forEach(component => trimSlopeMeshToRoad(component.mesh, footprint));
    }
  }
  return components;
}

function topElevationAt(points, offset) {
  const sorted = points.slice().sort((a, b) => a.offset - b.offset);
  const groups = [];
  sorted.forEach(point => {
    let group = groups[groups.length - 1];
    if (!group || Math.abs(group.offset - point.offset) > 1e-4) {
      groups.push({ offset: point.offset, elevation: point.elevation });
    } else {
      group.elevation = Math.max(group.elevation, point.elevation);
    }
  });
  if (!groups.length || offset < groups[0].offset - 1e-4 || offset > groups[groups.length - 1].offset + 1e-4) {
    return null;
  }
  let next = groups.findIndex(point => point.offset >= offset);
  if (next < 0) next = groups.length - 1;
  const a = groups[Math.max(0, next - 1)];
  const b = groups[next];
  const span = b.offset - a.offset;
  const t = span > 0 ? THREE.MathUtils.clamp((offset - a.offset) / span, 0, 1) : 0;
  return THREE.MathUtils.lerp(a.elevation, b.elevation, t);
}

function crossSectionPointCodes(point) {
  return point.codes || (point.code ? [point.code] : []);
}

export function roadMarkingPointCodes(alignment) {
  const codes = new Map();
  (alignment?.crossSections || []).forEach(section => {
    (section.surfaces || []).forEach(surface => {
      (surface.points || []).forEach(point => {
        crossSectionPointCodes(point).forEach(value => {
          const code = String(value).trim();
          const key = code.toLowerCase();
          if (code && !codes.has(key)) codes.set(key, code);
        });
      });
    });
  });
  return Array.from(codes.values()).sort((a, b) =>
    a.localeCompare(b, 'es', { sensitivity: 'base' })
  );
}

function codedRoadMarkingPointAtSection(alignment, section, code) {
  const normalizedCode = code.trim().toLowerCase();
  const profileElevation = profileElevationAt(alignment, section.station);
  const points = new Map();
  (section.surfaces || []).forEach(surface => {
    (surface.points || []).forEach(point => {
      if (!crossSectionPointCodes(point).some(value =>
        String(value).trim().toLowerCase() === normalizedCode
      )) return;
      const elevation = point.elevation + (surface.relative ? profileElevation : 0);
      const key = `${Math.round(point.offset * 1e4)}:${Math.round(elevation * 1e4)}`;
      const previous = points.get(key);
      if (!previous || surface.points.length > previous.surface.points.length) {
        points.set(key, { point, surface, elevation });
      }
    });
  });
  return points.size === 1 ? points.values().next().value : null;
}

const ROAD_SURFACE_STRICT_PATTERN = /asfalto|asphalt|pavimento|concreto.?pavimento/i;
const ROAD_SURFACE_BROAD_PATTERN = /asfalto|asphalt|pavimento|concreto.?pavimento|corredor.?general|^top$/i;

function topEnvelopeGroups(points) {
  if (!points.length) return [];
  points.sort((a, b) => a.offset - b.offset);
  const groups = [];
  points.forEach(point => {
    const last = groups[groups.length - 1];
    if (!last || Math.abs(last.offset - point.offset) > 1e-4) {
      groups.push({ offset: point.offset, elevation: point.elevation });
    } else {
      last.elevation = Math.max(last.elevation, point.elevation);
    }
  });
  return groups;
}

const roadSurfaceSamplerCache = new WeakMap();

function roadSurfaceSamplerSections(alignment) {
  const profile = designProfile(alignment);
  const cached = roadSurfaceSamplerCache.get(alignment);
  if (cached && cached.profile === profile) return cached.sections;
  const sections = (alignment?.crossSections || [])
    .filter(section => Number.isFinite(section.station))
    .sort((a, b) => a.station - b.station)
    .map(section => {
      const profileElevation = sampleProfileAtStation(profile, section.station) ?? 0;
      const strictPoints = [];
      const broadPoints = [];
      (section.surfaces || []).forEach(surface => {
        const isStrict = ROAD_SURFACE_STRICT_PATTERN.test(surface.name);
        if (!isStrict && !ROAD_SURFACE_BROAD_PATTERN.test(surface.name)) return;
        const elevationOffset = surface.relative ? profileElevation : 0;
        (surface.points || []).forEach(point => {
          if (isStrict) {
            strictPoints.push({ offset: point.offset, elevation: point.elevation + elevationOffset });
          }
          broadPoints.push({ offset: point.offset, elevation: point.elevation + elevationOffset });
        });
      });
      return {
        station: section.station,
        strictGroups: topEnvelopeGroups(strictPoints),
        broadGroups: topEnvelopeGroups(broadPoints)
      };
    });
  roadSurfaceSamplerCache.set(alignment, { profile, sections });
  return sections;
}

export function roadSurfaceElevationAt(alignment, station, offset, surfaceTier = 'broad', clampOffsetToRange = false) {
  const sections = roadSurfaceSamplerSections(alignment);
  if (!sections.length) return null;
  const groupsKey = surfaceTier === 'strict' ? 'strictGroups' : 'broadGroups';

  const elevationAtSection = section => {
    const groups = section[groupsKey];
    if (!groups.length) return null;
    let sampleOffset = offset;
    if (sampleOffset < groups[0].offset - 1e-4 ||
      sampleOffset > groups[groups.length - 1].offset + 1e-4) {
      if (!clampOffsetToRange) return null;
      sampleOffset = THREE.MathUtils.clamp(
        sampleOffset,
        groups[0].offset,
        groups[groups.length - 1].offset
      );
    }
    let next = groups.findIndex(point => point.offset >= sampleOffset);
    if (next < 0) next = groups.length - 1;
    const a = groups[Math.max(0, next - 1)];
    const b = groups[next];
    const span = b.offset - a.offset;
    const t = span > 0 ? THREE.MathUtils.clamp((sampleOffset - a.offset) / span, 0, 1) : 0;
    return THREE.MathUtils.lerp(a.elevation, b.elevation, t);
  };

  if (station <= sections[0].station) return elevationAtSection(sections[0]);
  if (station >= sections[sections.length - 1].station) return elevationAtSection(sections[sections.length - 1]);

  let low = 0;
  let high = sections.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (sections[middle].station < station) low = middle + 1;
    else high = middle;
  }
  let next = low;
  if (next < 1) next = 1;
  const before = sections[next - 1];
  const after = sections[next];
  const span = after.station - before.station;
  const t = span > 0 ? THREE.MathUtils.clamp((station - before.station) / span, 0, 1) : 0;
  const elevationBefore = elevationAtSection(before);
  const elevationAfter = elevationAtSection(after);
  if (elevationBefore !== null && elevationAfter !== null) {
    return THREE.MathUtils.lerp(elevationBefore, elevationAfter, t);
  }
  return elevationBefore ?? elevationAfter;
}

export function crossSectionRoadMarkings(alignment, vertExag = 1, origin = alignmentModelOrigin(alignment), markingOptions = {}) {
  const sections = (alignment.crossSections || []).slice().sort((a, b) => a.station - b.station);
  const path = alignment.points || [];
  if (sections.length < 2 || path.length < 2) return null;

  const spec = resolveRoadMarkingSpec(markingOptions);
  const parsedHeight = Number(markingOptions.heightAboveProfile);
  const heightAboveProfile = Number.isFinite(parsedHeight)
    ? THREE.MathUtils.clamp(parsedHeight, -1, 5)
    : 0.025;
  const stationSteps = sections.slice(1)
    .map((section, index) => section.station - sections[index].station)
    .filter(step => step > 0)
    .sort((a, b) => a - b);
  const typicalStep = stationSteps.length
    ? stationSteps[Math.floor(stationSteps.length / 2)]
    : Infinity;
  const maxGap = Number.isFinite(typicalStep) ? Math.max(typicalStep * 4, 40) : Infinity;
  const selectedPointCode = typeof markingOptions.markingPointCode === 'string'
    ? markingOptions.markingPointCode.trim()
    : '';
  if (markingOptions.markingSourceMode === 'point-code') {
    const availableCodes = new Map(roadMarkingPointCodes(alignment)
      .map(code => [code.toLowerCase(), code]));
    const configurations = Array.isArray(markingOptions.markingPointLines)
      ? markingOptions.markingPointLines
      : selectedPointCode
        ? [{
          id: 1,
          code: selectedPointCode,
          side: 'center',
          color: markingOptions.markingPointColor,
          style: markingOptions.markingPointColor === 'white'
            ? 'white-continuous'
            : 'single-continuous'
        }]
        : [];
    if (!configurations.length) return null;

    const group = new THREE.Group();
    group.name = 'Marcas de vía por código de punto';
    group.userData.source = 'LandXML Road Markings';
    group.userData.markingSourceMode = 'point-code';
    group.userData.markingPointLines = [];
    configurations.forEach((configuration, index) => {
      if (!configuration || typeof configuration.code !== 'string') return;
      const requestedCode = configuration.code.trim();
      const code = availableCodes.get(requestedCode.toLowerCase());
      if (!code) return;

      const side = ['left', 'center', 'right'].includes(configuration.side)
        ? configuration.side
        : 'center';
      const legacyColor = String(configuration.color || markingOptions.markingPointColor || '')
        .trim()
        .toLowerCase();
      const supportedStyles = [
        'double-continuous',
        'single-continuous',
        'dashed-yellow',
        'mixed-left',
        'mixed-right',
        'white-continuous',
        'dashed-white'
      ];
      const style = supportedStyles.includes(configuration.style)
        ? configuration.style
        : legacyColor === 'white' || legacyColor === '#f4f5f0'
          ? 'white-continuous'
          : 'single-continuous';
      const styleSpec = resolveRoadMarkingSpec({
        ...markingOptions,
        centerType: style === 'white-continuous' ? 'single-continuous' : style
      });
      const styleLines = style === 'white-continuous'
        ? [{
          offset: 0,
          width: styleSpec.edgeWidth,
          color: MARKING_COLORS.white,
          dashPattern: null
        }]
        : styleSpec.centerLines;
      if (!styleLines.length) return;
      const createSamples = (lineOffset, lineWidth) => sections.map(section => {
        const codedPoint = codedRoadMarkingPointAtSection(alignment, section, code);
        if (!codedPoint) return null;
        const frame = alignmentFrameAt(path, section.station, origin);
        const surfacePoints = codedPoint.surface.points.map(point => ({
          offset: point.offset,
          elevation: point.elevation +
            (codedPoint.surface.relative ? profileElevationAt(alignment, section.station) : 0)
        }));
        const elevationAt = offset =>
          topElevationAt(surfacePoints, offset) ?? codedPoint.elevation;
        const toWorld = offset => {
          const elevation = elevationAt(offset);
          return new THREE.Vector3(
            frame.position.x + frame.right.x * offset,
            (elevation - origin.elevation) * vertExag + heightAboveProfile * vertExag,
            frame.position.y + frame.right.y * offset
          );
        };
        const centerOffset = codedPoint.point.offset + lineOffset;
        return {
          distance: section.station,
          left: toWorld(centerOffset - lineWidth / 2),
          right: toWorld(centerOffset + lineWidth / 2)
        };
      });
      const id = Number.isSafeInteger(configuration.id) && configuration.id > 0
        ? configuration.id
        : index + 1;
      const lineId = `point-code-${id}`;
      const lineGroup = new THREE.Group();
      lineGroup.name = `Marca ${side} por código ${code}`;
      lineGroup.userData.roadMarkingId = lineId;
      lineGroup.userData.roadStudTargetLineId = lineId;
      lineGroup.userData.markingPointCode = code;
      lineGroup.userData.markingPointSide = side;
      lineGroup.userData.markingPointStyle = style;
      lineGroup.roadMarkingPath = roadMarkingPathFromSamples(
        createSamples(0, styleLines[0].width)
      );
      styleLines.forEach((styleLine, lineIndex) => {
        const ribbonGroup = new THREE.Group();
        ribbonGroup.name = `Trazo ${lineIndex + 1} (${style})`;
        addMarkingRibbons(
          ribbonGroup,
          createSamples(styleLine.offset, styleLine.width),
          maxGap,
          styleLine.color,
          styleLine.dashPattern
        );
        if (ribbonGroup.children.length) lineGroup.add(ribbonGroup);
      });
      if (!lineGroup.children.length) return;
      group.userData.markingPointLines.push({
        id,
        code,
        side,
        style
      });
      group.add(lineGroup);
    });
    return group.children.length ? group : null;
  }
  const centerSamples = spec.centerLines.map(() => []);
  const edgeLeft = [];
  const edgeRight = [];
  const edgeOffsetsLeft = [];
  const edgeOffsetsRight = [];

  sections.forEach(section => {
    const asphaltSurfaces = section.surfaces.filter(surface => /asfalto|asphalt/i.test(surface.name));
    if (!asphaltSurfaces.length) {
      centerSamples.forEach(list => list.push(null));
      edgeLeft.push(null);
      edgeRight.push(null);
      return;
    }

    const profileElevation = profileElevationAt(alignment, section.station);
    const points = asphaltSurfaces.flatMap(surface => surface.points.map(point => ({
      offset: point.offset,
      elevation: point.elevation + (surface.relative ? profileElevation : 0)
    })));
    const offsets = points.map(point => point.offset);
    const minOffset = Math.min(...offsets);
    const maxOffset = Math.max(...offsets);
    const { position, right } = alignmentFrameAt(path, section.station, origin);
    const toWorld = (offset, elevation) => new THREE.Vector3(
      position.x + right.x * offset,
      (elevation - origin.elevation) * vertExag + heightAboveProfile * vertExag,
      position.y + right.y * offset
    );

    const elevationAt = offset => {
      const value = topElevationAt(points, offset);
      return value === null ? profileElevation : value;
    };
    const sample = (offset, width) => {
      const inner = offset - width / 2;
      const outer = offset + width / 2;
      return {
        distance: section.station,
        left: toWorld(inner, elevationAt(inner)),
        right: toWorld(outer, elevationAt(outer))
      };
    };

    spec.centerLines.forEach((line, index) => {
      const id = `center-${index}`;
      const override = Number(markingOptions.roadMarkingOffsets?.[id]);
      const offset = Number.isFinite(override)
        ? override
        : line.offset - spec.horizontalOffsetCenter;
      centerSamples[index].push(sample(offset, line.width));
    });
    // Líneas blancas continuas en los bordes del asfalto
    const leftOffset = minOffset + DEFAULT_EDGE_INSET - spec.horizontalOffsetLeft;
    const rightOffset = maxOffset - DEFAULT_EDGE_INSET - spec.horizontalOffsetRight;
    edgeOffsetsLeft.push(leftOffset);
    edgeOffsetsRight.push(rightOffset);
    const leftOverride = Number(markingOptions.roadMarkingOffsets?.['edge-left']);
    const rightOverride = Number(markingOptions.roadMarkingOffsets?.['edge-right']);
    edgeLeft.push(minOffset < -0.5
      ? sample(Number.isFinite(leftOverride) ? leftOverride : leftOffset, spec.edgeWidth)
      : null);
    edgeRight.push(maxOffset > 0.5
      ? sample(Number.isFinite(rightOverride) ? rightOverride : rightOffset, spec.edgeWidth)
      : null);
  });

  const group = new THREE.Group();
  group.name = 'Marcas de vía (LandXML)';
  group.userData.source = 'LandXML Road Markings';
  const addLineGroup = (id, label, offset, samples, color, dashPattern = null) => {
    const lineGroup = new THREE.Group();
    lineGroup.name = label;
    lineGroup.userData.roadMarkingId = id;
    lineGroup.userData.roadMarkingOffset = offset;
    lineGroup.roadMarkingPath = roadMarkingPathFromSamples(samples);
    addMarkingRibbons(lineGroup, samples, maxGap, color, dashPattern);
    if (lineGroup.children.length) group.add(lineGroup);
  };
  spec.centerLines.forEach((line, index) => {
    const id = `center-${index}`;
    const override = Number(markingOptions.roadMarkingOffsets?.[id]);
    const offset = Number.isFinite(override)
      ? override
      : line.offset - spec.horizontalOffsetCenter;
    addLineGroup(id, `Marca central ${index + 1}`, offset, centerSamples[index], line.color, line.dashPattern);
  });
  const averageOffset = offsets => offsets.length
    ? offsets.reduce((sum, offset) => sum + offset, 0) / offsets.length
    : 0;
  const leftOverride = Number(markingOptions.roadMarkingOffsets?.['edge-left']);
  const rightOverride = Number(markingOptions.roadMarkingOffsets?.['edge-right']);
  addLineGroup(
    'edge-left',
    'Marca de borde izquierda',
    Number.isFinite(leftOverride) ? leftOverride : averageOffset(edgeOffsetsLeft),
    edgeLeft,
    spec.edgeColor
  );
  addLineGroup(
    'edge-right',
    'Marca de borde derecha',
    Number.isFinite(rightOverride) ? rightOverride : averageOffset(edgeOffsetsRight),
    edgeRight,
    spec.edgeColor
  );
  return group.children.length ? group : null;
}

export function crossSectionSurfaceToMesh(alignment, namePattern, vertExag = 1, origin = alignmentModelOrigin(alignment)) {
  const designSections = (alignment.crossSections || [])
    .filter(section => Number.isFinite(section.station))
    .slice()
    .sort((a, b) => a.station - b.station);
  if (designSections.length < 2) return null;

  const stationSteps = designSections.slice(1)
    .map((section, index) => section.station - designSections[index].station)
    .filter(step => step > 0)
    .sort((a, b) => a - b);
  const typicalStep = stationSteps.length
    ? stationSteps[Math.floor(stationSteps.length / 2)]
    : Infinity;
  const maxGap = Number.isFinite(typicalStep) ? Math.max(typicalStep * 4, 40) : Infinity;
  const sections = designSections.map(section => {
    const candidates = [];
    (section.surfaces || []).forEach(surface => {
      if (typeof surface.name !== 'string' || !Array.isArray(surface.points) ||
        !namePattern.test(surface.name) ||
        surface.points.length < 2 ||
        candidates.some(existing => sameSurfaceProfile(existing, surface))) return;
      candidates.push(surface);
    });
    return {
      station: section.station,
      surface: candidates.length === 1 ? candidates[0] : null
    };
  });
  const designStations = designSections.map(section => section.station);
  const presentStations = sections.filter(section => section.surface)
    .map(section => section.station);
  const hasMissingIntermediateStation = createMissingStationChecker(
    designStations,
    presentStations
  );
  const runs = [];
  let currentRun = [];
  const flushRun = () => {
    if (currentRun.length >= 2) runs.push(currentRun);
    currentRun = [];
  };
  sections.forEach(section => {
    if (!section.surface) {
      flushRun();
      return;
    }
    const previous = currentRun[currentRun.length - 1];
    if (previous) {
      const gap = section.station - previous.station;
      if (gap <= 0 || gap > maxGap ||
        hasMissingIntermediateStation(previous.station, section.station)) {
        flushRun();
      }
    }
    currentRun.push(section);
  });
  flushRun();
  if (!runs.length) return null;

  const path = alignment.points || [];
  if (path.length < 2) return null;
  const columnCount = 64;
  const positions = [];
  const indices = [];
  const colors = [];
  let minElevation = Infinity;
  let maxElevation = -Infinity;
  runs.forEach(run => run.forEach(section => section.surface.points.forEach(point => {
    minElevation = Math.min(minElevation, point.elevation);
    maxElevation = Math.max(maxElevation, point.elevation);
  })));
  const range = Math.max(maxElevation - minElevation, 1);
  const low = new THREE.Color(0x687a4b);
  const middle = new THREE.Color(0x9ca86a);
  const high = new THREE.Color(0xb7aa8a);

  runs.forEach(run => {
    const runStart = positions.length / 3;
    run.forEach((section, row) => {
      const profile = section.surface.points.slice().sort((a, b) => a.offset - b.offset);
      const minOffset = profile[0].offset;
      const maxOffset = profile[profile.length - 1].offset;
      const { position, right } = alignmentFrameAt(path, section.station, origin);

      for (let column = 0; column < columnCount; column++) {
        const offset = THREE.MathUtils.lerp(minOffset, maxOffset, column / (columnCount - 1));
        let next = profile.findIndex(point => point.offset >= offset);
        if (next < 0) next = profile.length - 1;
        const p1 = profile[Math.max(0, next - 1)];
        const p2 = profile[next];
        const span = p2.offset - p1.offset;
        const t = span > 0 ? (offset - p1.offset) / span : 0;
        const elevation = THREE.MathUtils.lerp(p1.elevation, p2.elevation, t)
          + (section.surface.relative ? profileElevationAt(alignment, section.station) : 0);
        positions.push(
          position.x + right.x * offset,
          (elevation - origin.elevation) * vertExag,
          position.y + right.y * offset
        );
        const elevationT = THREE.MathUtils.clamp((elevation - minElevation) / range, 0, 1);
        const color = elevationT < 0.6
          ? low.clone().lerp(middle, elevationT / 0.6)
          : middle.clone().lerp(high, (elevationT - 0.6) / 0.4);
        colors.push(color.r, color.g, color.b, 1);
      }

      if (row > 0) {
        const previous = runStart + (row - 1) * columnCount;
        const current = runStart + row * columnCount;
        for (let column = 0; column < columnCount - 1; column++) {
          const a = previous + column;
          const b = current + column;
          indices.push(a, b, a + 1, a + 1, b, b + 1);
        }
      }
    });
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const isNatural = /terreno natural|natural ground|existing ground/i.test(namePattern.source);
  const material = new THREE.MeshStandardMaterial({
    color: isNatural ? 0xffffff : 0x777777,
    vertexColors: isNatural,
    roughness: isNatural ? 0.92 : 0.82,
    side: THREE.DoubleSide
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = runs[0][0].surface.name;
  mesh.userData.source = 'LandXML CrossSectSurf';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}