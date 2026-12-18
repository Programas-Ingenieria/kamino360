import * as THREE from 'three';

const TILE_SIZE = 256;
const MAX_TILES = 64;
const MIN_ZOOM = 10;
const MAX_MERCATOR_LATITUDE = 85.05112878;
const EARTH_RADIUS = 6378137;
const FLATTENING = 1 / 298.257223563;
const SCALE = 0.9996;
const ECCENTRICITY_SQUARED = FLATTENING * (2 - FLATTENING);
const SECOND_ECCENTRICITY_SQUARED = ECCENTRICITY_SQUARED / (1 - ECCENTRICITY_SQUARED);

function utmToLonLat(easting, northing, zone, hemisphere) {
  const e1 = (1 - Math.sqrt(1 - ECCENTRICITY_SQUARED)) /
    (1 + Math.sqrt(1 - ECCENTRICITY_SQUARED));
  const x = easting - 500000;
  const y = hemisphere === 'S' ? northing - 10000000 : northing;
  const meridionalArc = y / SCALE;
  const mu = meridionalArc / (EARTH_RADIUS * (
    1 - ECCENTRICITY_SQUARED / 4 -
    3 * ECCENTRICITY_SQUARED ** 2 / 64 -
    5 * ECCENTRICITY_SQUARED ** 3 / 256
  ));
  const j1 = 3 * e1 / 2 - 27 * e1 ** 3 / 32;
  const j2 = 21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32;
  const j3 = 151 * e1 ** 3 / 96;
  const j4 = 1097 * e1 ** 4 / 512;
  const footprintLatitude = mu +
    j1 * Math.sin(2 * mu) +
    j2 * Math.sin(4 * mu) +
    j3 * Math.sin(6 * mu) +
    j4 * Math.sin(8 * mu);
  const sinLatitude = Math.sin(footprintLatitude);
  const cosLatitude = Math.cos(footprintLatitude);
  const tangentLatitude = Math.tan(footprintLatitude);
  const n1 = EARTH_RADIUS / Math.sqrt(1 - ECCENTRICITY_SQUARED * sinLatitude ** 2);
  const t1 = tangentLatitude ** 2;
  const c1 = SECOND_ECCENTRICITY_SQUARED * cosLatitude ** 2;
  const r1 = EARTH_RADIUS * (1 - ECCENTRICITY_SQUARED) /
    (1 - ECCENTRICITY_SQUARED * sinLatitude ** 2) ** 1.5;
  const d = x / (n1 * SCALE);
  const latitude = footprintLatitude - (n1 * tangentLatitude / r1) * (
    d ** 2 / 2 -
    (5 + 3 * t1 + 10 * c1 - 4 * c1 ** 2 - 9 * SECOND_ECCENTRICITY_SQUARED) * d ** 4 / 24 +
    (61 + 90 * t1 + 298 * c1 + 45 * t1 ** 2 -
      252 * SECOND_ECCENTRICITY_SQUARED - 3 * c1 ** 2) * d ** 6 / 720
  );
  const centralMeridian = ((zone - 1) * 6 - 180 + 3) * Math.PI / 180;
  const longitude = centralMeridian + (
    d -
    (1 + 2 * t1 + c1) * d ** 3 / 6 +
    (5 - 2 * c1 + 28 * t1 - 3 * c1 ** 2 +
      8 * SECOND_ECCENTRICITY_SQUARED + 24 * t1 ** 2) * d ** 5 / 120
  ) / cosLatitude;
  const result = {
    longitude: longitude * 180 / Math.PI,
    latitude: latitude * 180 / Math.PI
  };
  if (!Number.isFinite(result.longitude) || !Number.isFinite(result.latitude) ||
      result.latitude < -80.5 || result.latitude > 84.5) {
    throw new Error('Las coordenadas no corresponden a una ubicación UTM válida; revisa zona y hemisferio.');
  }
  return result;
}

function sourceToLonLat(x, y, coordinateSystem) {
  if (coordinateSystem.mode === 'geographic') {
    if (x < -180 || x > 180 || y < -90 || y > 90) {
      throw new Error('Las coordenadas geográficas deben estar en orden longitud/latitud y dentro de sus rangos.');
    }
    return { longitude: x, latitude: y };
  }

  const easting = coordinateSystem.xIsNorthing ? y : x;
  const northing = coordinateSystem.xIsNorthing ? x : y;
  if (easting < 100000 || easting > 900000 || northing < 0 || northing > 10000000) {
    throw new Error('Las coordenadas no parecen UTM; revisa el sistema, la zona y el orden Este/Norte del archivo.');
  }
  return utmToLonLat(easting, northing, coordinateSystem.zone, coordinateSystem.hemisphere);
}

function sceneToLonLat(localEasting, localSouthing, origin, coordinateSystem) {
  const easting = localEasting + origin.x;
  const northing = origin.y - localSouthing;
  return coordinateSystem.xIsNorthing
    ? sourceToLonLat(northing, easting, coordinateSystem)
    : sourceToLonLat(easting, northing, coordinateSystem);
}

function toWorldPixel(longitude, latitude, zoom) {
  const boundedLatitude = THREE.MathUtils.clamp(
    latitude,
    -MAX_MERCATOR_LATITUDE,
    MAX_MERCATOR_LATITUDE
  );
  const worldSize = TILE_SIZE * (2 ** zoom);
  const latitudeRadians = boundedLatitude * Math.PI / 180;
  const maxPixel = worldSize - 1e-7;
  return {
    x: THREE.MathUtils.clamp((longitude + 180) / 360 * worldSize, 0, maxPixel),
    y: THREE.MathUtils.clamp((1 - Math.asinh(Math.tan(latitudeRadians)) / Math.PI) / 2 * worldSize, 0, maxPixel)
  };
}

function getTerrainPixelBounds(mesh, coordinateSystem, zoom, useMainBox) {
  const origin = mesh.userData.coordinateOrigin;
  if (!origin || !Number.isFinite(origin.x) || !Number.isFinite(origin.y)) {
    throw new Error('La superficie no conserva su origen de coordenadas; vuelve a cargar un TIN LandXML.');
  }
  const geometry = mesh.geometry;
  const positions = geometry.getAttribute('position');
  if (!positions?.count) throw new Error('La superficie no contiene puntos para proyectar.');
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const bounds = useMainBox ? mesh.userData.mainBox || geometry.boundingBox : geometry.boundingBox;
  if (!bounds || bounds.isEmpty()) throw new Error('No se pudo determinar la extensión de la superficie.');

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const samplesPerSide = 8;
  for (let row = 0; row <= samplesPerSide; row++) {
    const localZ = bounds.min.z + (bounds.max.z - bounds.min.z) * row / samplesPerSide;
    for (let column = 0; column <= samplesPerSide; column++) {
      const localX = bounds.min.x + (bounds.max.x - bounds.min.x) * column / samplesPerSide;
      const projected = sceneToLonLat(localX, localZ, origin, coordinateSystem);
      const pixel = toWorldPixel(projected.longitude, projected.latitude, zoom);
      minX = Math.min(minX, pixel.x);
      minY = Math.min(minY, pixel.y);
      maxX = Math.max(maxX, pixel.x);
      maxY = Math.max(maxY, pixel.y);
    }
  }
  return { minX, minY, maxX, maxY };
}

function createTilePlan(pixelBounds, zoom) {
  const worldTileCount = 2 ** zoom;
  const minTileX = THREE.MathUtils.clamp(Math.floor(pixelBounds.minX / TILE_SIZE), 0, worldTileCount - 1);
  const maxTileX = THREE.MathUtils.clamp(Math.floor(pixelBounds.maxX / TILE_SIZE), 0, worldTileCount - 1);
  const minTileY = Math.max(0, Math.floor(pixelBounds.minY / TILE_SIZE));
  const maxTileY = Math.min((2 ** zoom) - 1, Math.floor(pixelBounds.maxY / TILE_SIZE));
  return {
    zoom,
    minTileX,
    minTileY,
    columns: maxTileX - minTileX + 1,
    rows: maxTileY - minTileY + 1
  };
}

function loadTile(zoom, x, y) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve({ image, x, y });
    image.onerror = () => reject(new Error(
      `No se pudo descargar la tesela satelital ${zoom}/${y}/${x}; revisa la conexión a Internet.`
    ));
    image.src = `https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${zoom}/${y}/${x}`;
  });
}

export async function createWorldImagery(mesh, coordinateSystem, requestedZoom, showFarAreas = false) {
  if (mesh.userData.source !== 'LandXML TIN') {
    throw new Error('Carga una superficie TIN de LandXML para colocar el mapa satelital.');
  }
  let tilePlan;
  let pixelBounds;
  for (let zoom = requestedZoom; zoom >= MIN_ZOOM; zoom--) {
    pixelBounds = getTerrainPixelBounds(mesh, coordinateSystem, zoom, !showFarAreas);
    tilePlan = createTilePlan(pixelBounds, zoom);
    if (tilePlan.columns > 0 && tilePlan.rows > 0 &&
        tilePlan.columns <= 16 && tilePlan.rows <= 16 &&
        tilePlan.columns * tilePlan.rows <= MAX_TILES) break;
    tilePlan = null;
  }
  if (!tilePlan || !pixelBounds) {
    throw new Error('La superficie es demasiado extensa para descargarla de una sola vez; reduce el zoom.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = tilePlan.columns * TILE_SIZE;
  canvas.height = tilePlan.rows * TILE_SIZE;
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('El navegador no pudo crear la imagen del mapa.');

  const tiles = [];
  for (let y = tilePlan.minTileY; y < tilePlan.minTileY + tilePlan.rows; y++) {
    for (let x = tilePlan.minTileX; x < tilePlan.minTileX + tilePlan.columns; x++) {
      tiles.push(loadTile(tilePlan.zoom, x, y));
    }
  }
  const loadedTiles = await Promise.all(tiles);
  loadedTiles.forEach(tile => {
    const canvasX = (tile.x - tilePlan.minTileX) * TILE_SIZE;
    const canvasY = (tile.y - tilePlan.minTileY) * TILE_SIZE;
    context.drawImage(tile.image, canvasX, canvasY, TILE_SIZE, TILE_SIZE);
  });

  const positions = mesh.geometry.getAttribute('position');
  const origin = mesh.userData.coordinateOrigin;
  const uvs = new Float32Array(positions.count * 2);
  const mapWidth = tilePlan.columns * TILE_SIZE;
  const mapHeight = tilePlan.rows * TILE_SIZE;
  const pixelOriginX = tilePlan.minTileX * TILE_SIZE;
  const pixelOriginY = tilePlan.minTileY * TILE_SIZE;
  for (let index = 0; index < positions.count; index++) {
    const projected = sceneToLonLat(
      positions.getX(index),
      positions.getZ(index),
      origin,
      coordinateSystem
    );
    const pixel = toWorldPixel(projected.longitude, projected.latitude, tilePlan.zoom);
    uvs[index * 2] = (pixel.x - pixelOriginX) / mapWidth;
    uvs[index * 2 + 1] = 1 - (pixel.y - pixelOriginY) / mapHeight;
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  return { texture, uvs, zoom: tilePlan.zoom };
}
