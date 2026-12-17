import * as THREE from 'three';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { clone as cloneWithSkeletons } from 'three/addons/utils/SkeletonUtils.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import {
  parseLandXML, surfaceToMesh, alignmentToPoints, profileToPoints,
  alignmentModelOrigin, crossSectionSurfaceToMesh, crossSectionComponentMeshes, crossSectionRoadMarkings,
  surfaceModelOrigin, profileElevationAt, roadSurfaceElevationAt, roadFootprintIndex, trimSurfaceMeshToRoad, corridorComponentStyles,
  corridorSlopeStyleKey,
  corridorMaterialPresets, applyCorridorMaterialPreset, resetCorridorComponentMaterial,
  resampleCrossSectionsAtInterval
} from './landxml.js?v=20261216-5';
import {
  addMarkingRibbons, buildManualRoadMarkingShapes, DEFAULT_EDGE_INSET, MARKING_COLORS,
  markingRibbonMaterial, roadMarkingFrameAtStation,
  MANUAL_ROAD_MARKING_TYPES, manualRoadMarkingFootprint,
  pedestrianCrossingDepthForStripeCount, resolveRoadMarkingSpec,
  SPEED_LIMIT_RING_SEGMENTS
} from './markings.js?v=20261216-33';
import { parseDXF, dxfToSurfaces, dxfToAlignments } from './dxf.js';
import { loadAlignmentCSV, loadGLTFFile, loadGLTFUrl } from './loaders.js?v=20261214-2';
import {
  attachMeshComponentsToWheelPivots,
  applyWheelRoll,
  splitIrizarWheelMeshes,
  splitVehicleWheelMeshes,
  splitVehicleWheelMeshesBySpatialCenters
} from './vehicle-wheels.js?v=20261214-26';
import {
  advanceTrackBeltAnimation,
  getTrackSupportContacts,
  prepareTrackBeltAnimation
} from './vehicle-tracks.js?v=20261214-3';
import {
  getTrafficCameraAdjustment,
  getFollowedVehicleState,
  inferWheelAxleDirection,
  signedCurvatureFromPoints,
  speedWithDesignAndCurveLimit
} from './traffic-geometry.js?v=20261212-04';
import {
  guardrailLateralOffset,
  roadSideSign
} from './roadside-placement.js?v=20261214-2';
import { DriveController } from './drive.js?v=20261216-2';
import { RouteSectionView } from './route-section-view.js?v=20261208-19';
import { LongitudinalProfileView } from './longitudinal-profile.js?v=20261208-26';
import { createWorldImagery } from './satellite.js?v=20261203-1';
import {
  exportProjectDocument, getRecentProject, importProjectDocument,
  listRecentProjects, projectFilesToMap, saveRecentProject
} from './project-files.js?v=20261216-3';

const $ = id => document.getElementById(id);

function moveToolControlsToWorkspace() {
  const source = $('panelContent');
  const directChild = anchorId => {
    let node = $(anchorId);
    if (!node) throw new Error(`No se encontró el control de herramientas "${anchorId}".`);
    while (node.parentElement !== source) {
      node = node.parentElement;
      if (!node) throw new Error(`El control "${anchorId}" no pertenece al panel de herramientas.`);
    }
    return node;
  };
  const moveRange = (startId, endId, targetId) => {
    let node = directChild(startId);
    const end = endId ? directChild(endId) : null;
    const target = $(targetId);
    if (!target) throw new Error(`No se encontró el destino de herramientas "${targetId}".`);
    if (end && !(node.compareDocumentPosition(end) & Node.DOCUMENT_POSITION_FOLLOWING)) {
      throw new Error(`El orden de controles "${startId}" y "${endId}" no es válido.`);
    }
    while (node && node !== end) {
      const next = node.nextSibling;
      target.appendChild(node);
      node = next;
    }
    if (end && node !== end) throw new Error(`No se pudo organizar el grupo "${startId}".`);
  };
  [
    ['trafficDetails', 'vegetationDetails', 'toolTrafficCard'],
    ['vegetationDetails', 'guardrailDetails', 'toolVegetationCard'],
    ['guardrailDetails', 'roadsideAssetDetails', 'toolGuardrailCard'],
    ['roadsideAssetDetails', 'toolShowAlignmentControl', 'toolRoadsideCard'],
    ['toolShowAlignmentControl', 'satelliteImageryDetails', 'toolVisibilityCard'],
    ['satelliteImageryDetails', 'toolWorkTypeControl', 'toolSatelliteCard'],
    ['toolWorkTypeControl', 'toolRoadMarkingsControl', 'toolRoadStyleCard'],
    ['toolRoadMarkingsControl', 'toolComponentsControl', 'toolMarkingsCard'],
    ['toolComponentsControl', 'toolOrbitControl', 'toolRouteComponentsCard'],
    ['toolOrbitControl', 'toolNavigationHeading', 'toolRenderCard'],
    ['toolNavigationHeading', 'toolCameraPathHeading', 'toolNavigationCard'],
    ['toolCameraPathHeading', 'selectionHeading', 'toolCameraPathCard'],
    ['toolProfileDivider', 'toolMaterialHeading', 'toolProfileCard'],
    ['toolMaterialHeading', null, 'toolMaterialCard']
  ].forEach(([startId, endId, targetId]) => moveRange(startId, endId, targetId));
}
moveToolControlsToWorkspace();

// ---------- Config ----------
const CONFIG = {
  terrainSize: 300,
  terrainSegments: 120,
  treeCount: 200,
  houseCount: 8,
  poleCount: 30,
  carCount: 10,
  eyeHeight: 1.6,
  moveSpeed: 40,
  damping: 10,
  vertExag: 1
};
let modelOrigin = null;
let activeAlignment = null;
let corridorBaselines = [];
let activeElementBaselineKey = null;
let savedActiveElementBaselineKey = null;
const corridorElementConfigurations = new Map();
const corridorFrequencyProposals = new Map();
const corridorReferenceProfileOverrides = new Map();
const corridorFrequencyRenderCache = new WeakMap();
let currentRoadwayName = '';
let importedCorridorProfiles = [];
const importedBaselineComponents = new Map();
const placedSceneModels = [];
const sceneModelTemplates = new Map();
let nextSceneModelId = 1;
const trafficRoadBoundsCache = new WeakMap();
const pathSamplingCache = new WeakMap();
let activeSurfaceData = null;
let activePath = [];
const importedAlignmentLines = [];
const importedFeatureLines = [];
const importedSolids = [];
const importedPipeNetworks = [];
let alignmentLabelRoot = null;
const alignmentStyleSettings = new Map();
const alignmentLabelSettings = new Map();
const DEFAULT_ALIGNMENT_STYLE = {
  color: '#00a9c7',
  lineType: 'solid',
  lineWidth: 2
};
const DEFAULT_ALIGNMENT_LABEL_STYLE = {
  interval: 20,
  offset: 0,
  color: '#111111',
  visible: true
};
const surveyPointGroups = [];
const surveyPointsRoot = new THREE.Group();
surveyPointsRoot.name = 'Puntos topográficos importados';
surveyPointsRoot.userData.toolspaceKey = 'survey-points:all';
let nextSurveyPointGroupId = 1;
let surveyPointEditorRenderedGroupKey = null;
let surveyPointEditorPage = 0;
let surveyPointEditorSearch = '';
const surveyPointEditorDrafts = new Map();
const SURVEY_POINT_EDITOR_PAGE_SIZE = 50;
const surveyPointStyleSettings = new Map();
const SURVEY_POINT_LABEL_LIMIT = 5000;
let surveyPointSelectionMesh = null;
const surveyPointMarkerTextures = new Map();
const DEFAULT_SURVEY_POINT_STYLE = {
  markerStyle: 'topographic',
  labelStyle: 'id-elevation-description',
  shrinkOnZoom: true,
  markerColor: '#b6a500',
  idColor: '#111111',
  elevationColor: '#168b20',
  descriptionColor: '#1834be'
};
function clearImportedAlignmentLines() {
  importedAlignmentLines.forEach(line => {
    scene.remove(line);
    line.geometry.dispose();
    line.material.dispose();
  });
  importedAlignmentLines.length = 0;
  clearAlignmentLabels();
}

function clearImportedLandXMLEntities() {
  const selectedEntity = [...importedFeatureLines, ...importedSolids, ...importedPipeNetworks]
    .some(object => object === selectedObject || object.getObjectById(selectedObject?.id) === selectedObject);
  if (selectedEntity) clearSelection();
  [importedFeatureLines, importedSolids, importedPipeNetworks].forEach(collection => {
    collection.forEach(object => {
      scene.remove(object);
      object.traverse?.(child => {
        child.geometry?.dispose();
        if (Array.isArray(child.material)) {
          child.material.forEach(material => material.dispose());
        } else {
          child.material?.dispose();
        }
      });
    });
    collection.length = 0;
  });
}

function normalizeAlignmentStyle(style = {}) {
  const color = typeof style.color === 'string' && /^#[0-9a-f]{6}$/i.test(style.color)
    ? style.color
    : DEFAULT_ALIGNMENT_STYLE.color;
  const lineType = ['solid', 'dashed', 'dotted'].includes(style.lineType)
    ? style.lineType
    : DEFAULT_ALIGNMENT_STYLE.lineType;
  const lineWidth = Number.isFinite(style.lineWidth)
    ? THREE.MathUtils.clamp(style.lineWidth, 1, 20)
    : DEFAULT_ALIGNMENT_STYLE.lineWidth;
  return { color, lineType, lineWidth };
}

function createAlignmentLineObject(points, style = DEFAULT_ALIGNMENT_STYLE) {
  const normalized = normalizeAlignmentStyle(style);
  const positions = [];
  points.forEach(point => positions.push(point.x, point.y, point.z));
  const geometry = new LineGeometry().setPositions(positions);
  const material = new LineMaterial({
    color: normalized.color,
    linewidth: normalized.lineWidth,
    transparent: true,
    opacity: 0.9,
    dashed: normalized.lineType !== 'solid',
    dashScale: 1,
    dashSize: normalized.lineType === 'dotted' ? 0.12 : 1,
    gapSize: normalized.lineType === 'dotted' ? 0.28 : 1,
    resolution: new THREE.Vector2(window.innerWidth, window.innerHeight)
  });
  const line = new Line2(geometry, material);
  line.computeLineDistances();
  return line;
}

function applyAlignmentLineStyle(line, style) {
  if (!line?.material) return;
  const normalized = normalizeAlignmentStyle(style);
  line.material.color.set(normalized.color);
  line.material.linewidth = normalized.lineWidth;
  line.material.dashed = normalized.lineType !== 'solid';
  line.material.dashSize = normalized.lineType === 'dotted' ? 0.12 : 1;
  line.material.gapSize = normalized.lineType === 'dotted' ? 0.28 : 1;
  line.material.resolution.set(window.innerWidth, window.innerHeight);
  line.material.needsUpdate = true;
  line.computeLineDistances();
}

function alignmentStyleForKey(key) {
  return normalizeAlignmentStyle(
    alignmentStyleSettings.get(key) || alignmentStyleSettings.get('alignment:all')
  );
}

function applyAlignmentStyleToActive() {
  const key = getAlignmentToolspaceKey(activeAlignment);
  const style = alignmentStyleForKey(key);
  drive.setLineStyle(style);
  if (alignmentLabelRoot) {
    alignmentLabelRoot.userData.alignmentStyle = style;
  }
}

function addImportedAlignmentLine(points, name) {
  if (!Array.isArray(points) || points.length < 2) return;
  const style = alignmentStyleForKey('alignment:all');
  const line = createAlignmentLineObject(points, style);
  line.name = `Alineamiento - ${name}`;
  line.userData.source = 'Imported Alignment';
  line.userData.properties = entityProperties({
    Nombre: name,
    'Puntos de geometría': points.length,
    'Progresiva inicial': points[0]?.station,
    'Progresiva final': points.at(-1)?.station
  });
  line.visible = $('chkShowAlign')?.checked ?? true;
  scene.add(line);
  importedAlignmentLines.push(line);
}

let currentProfile = null;
let activeWorkType = 'highway';
let currentProjectId = null;
let currentProjectName = '';
let currentProjectFiles = {};
let activeCorridorPropertiesEntry = null;
function projectFiles(value) {
  if (value instanceof Blob) return [value];
  if (value && typeof value[Symbol.iterator] === 'function') {
    return Array.from(value).filter(file => file instanceof Blob);
  }
  return [];
}

function projectFileMapToList(fileMap) {
  return Object.entries(fileMap || {}).flatMap(([key, value]) =>
    projectFiles(value).map(file => ({ key, file }))
  );
}

function mergeProjectFileMaps(current, incoming, replace = false) {
  const merged = {};
  Object.keys({ ...(replace ? {} : current), ...incoming }).forEach(key => {
    const files = [
      ...(replace ? [] : projectFiles(current?.[key])),
      ...projectFiles(incoming[key])
    ];
    if (files.length) merged[key] = files;
  });
  return merged;
}

let selectedToolspaceKey = null;
const toolspaceStyleOverrides = new Map();
const toolspaceLockedEntries = new Map();
const toolspaceProfileKeys = new WeakMap();
let activeSurfacePropertiesEntry = null;
const naturalTerrainMaterialKeys = new Set([
  'grass-ground', 'moon-flat', 'moon-dusted', 'rocks-ground', 'rocky-terrain',
  'earth', 'black-earth', 'red-earth', 'natural-soil', 'farm-soil', 'grass',
  'grass-short', 'grass-dense', 'grass-dry', 'leafy-grass', 'sparse-grass',
  'withered-grass', 'aggregate', 'sand', 'afirmado', 'subgrade', 'rock',
  'cliff-rock', 'gray-rocks'
]);
const naturalTerrainMaterialStyles = new Map(
  corridorMaterialPresets
    .filter(preset => naturalTerrainMaterialKeys.has(preset.key))
    .map(preset => [`material:${preset.key}`, preset])
);

function useModelOrigin(candidate) {
  if (!modelOrigin && candidate) {
    modelOrigin = {
      x: Number.isFinite(candidate.x) ? candidate.x : 0,
      y: Number.isFinite(candidate.y) ? candidate.y : 0,
      elevation: Number.isFinite(candidate.elevation) ? candidate.elevation : 0,
      // Civil 3D UTM LandXML commonly writes northing before easting.
      xIsNorthing: Math.abs(candidate.x) > 1000000 && Math.abs(candidate.y) < 1000000
    };
    const originInfo = $('coordinateOrigin');
    if (originInfo) {
      const easting = modelOrigin.xIsNorthing ? modelOrigin.y : modelOrigin.x;
      const northing = modelOrigin.xIsNorthing ? modelOrigin.x : modelOrigin.y;
      originInfo.textContent = `Origen de render (E/N/Z reales): ${easting.toFixed(3)}, ${northing.toFixed(3)}, ${modelOrigin.elevation.toFixed(3)}`;
    }
  }
  return modelOrigin;
}

function selectDesignProfile(profiles = [], alignment = null) {
  const pattern = /(?:^|[-_\s])(rs|rasante|design|proyecto)(?:[-_\s]|$)/i;
  return profiles.find(profile => pattern.test(profile.name))
    || alignment?.profiles?.find(profile => /(?:^|[-_\s])(rs|rasante|design|proyecto)(?:[-_\s]|$)/i.test(profile.name))
    || profiles[0]
    || null;
}

function originForData(data) {
  if (modelOrigin) return modelOrigin;
  const alignment = data.alignments?.[0];
  if (alignment) return useModelOrigin(alignmentModelOrigin(alignment));
  const surface = data.surfaces?.[0];
  if (surface?.points?.length) return useModelOrigin(surfaceModelOrigin(surface));
  const featurePoint = data.featureLines?.[0]?.points?.[0];
  const solidPoint = data.solids?.[0]?.points?.[0];
  const pipePoint = data.pipeNetworks?.[0]?.pipes?.[0]?.start;
  const structure = data.pipeNetworks?.[0]?.structures?.[0];
  const candidate = featurePoint || solidPoint || pipePoint || structure;
  if (candidate) {
    return useModelOrigin({
      x: candidate.x,
      y: candidate.y,
      elevation: candidate.z
    });
  }
  return null;
}

function inferAlignmentRegions(alignment) {
  const sections = (alignment.crossSections || [])
    .filter(section => Number.isFinite(section.station))
    .slice()
    .sort((a, b) => a.station - b.station);
  if (!sections.length) return [];
  const surfaceNames = new Set();
  const pointCodes = new Set();
  const stations = [];
  sections.forEach(section => {
    if (!stations.length || Math.abs(section.station - stations[stations.length - 1]) > 1e-6) {
      stations.push(section.station);
    }
    (section.surfaces || []).forEach(surface => {
      const name = String(surface.name || '').trim();
      if (name) surfaceNames.add(name);
      (surface.points || []).forEach(point => {
        const codes = point.codes || (point.code ? [point.code] : []);
        codes.forEach(code => {
          if (!code) return;
          pointCodes.add(String(code).trim());
        });
      });
    });
  });
  return [{
    startStation: stations[0],
    endStation: stations[stations.length - 1],
    sectionCount: stations.length,
    surfaceNames: Array.from(surfaceNames),
    pointCodes: Array.from(pointCodes),
    stations,
    label: 'Tramo completo (regiones no exportadas)'
  }];
}

function corridorBaselineKey(alignment, sourceName, index) {
  const stationStart = Number.isFinite(alignment.stationStart) ? alignment.stationStart : 0;
  const length = Number.isFinite(alignment.length) ? alignment.length : 0;
  return [
    'landxml',
    toolspaceToken(sourceName || 'fuente'),
    index,
    toolspaceToken(alignment.name || 'baseline'),
    stationStart.toFixed(3),
    length.toFixed(3)
  ].join(':');
}

function corridorDisplayAlignment(alignment) {
  const baseline = corridorBaselines.find(record => record.alignment === alignment);
  const frequency = baseline && corridorFrequencyProposals.get(baseline.key);
  if (!Number.isFinite(frequency)) return alignment;
  const cached = corridorFrequencyRenderCache.get(alignment);
  const crossSections = cached?.frequency === frequency
    ? cached.crossSections
    : resampleCrossSectionsAtInterval(
      alignment.crossSections,
      frequency,
      10000
    );
  if (cached?.frequency !== frequency) {
    corridorFrequencyRenderCache.set(alignment, { frequency, crossSections });
  }
  return {
    ...alignment,
    crossSections,
    corridorDisplayFrequency: frequency
  };
}

function setImportedCorridorData(
  data,
  origin,
  sourceName = 'LandXML'
) {
  const baselines = (data.alignments || [])
    .filter(alignment => alignment.points?.length > 1)
    .map((alignment, index) => {
      const key = corridorBaselineKey(alignment, sourceName, index);
      const selectedProfileName = corridorReferenceProfileOverrides.get(key);
      const selectedProfile = alignment.profiles?.find(profile =>
        profile.name === selectedProfileName
      );
      if (selectedProfile) alignment.corridorReferenceProfile = selectedProfile;
      else if (selectedProfileName) corridorReferenceProfileOverrides.delete(key);
      return {
        key,
        alignment,
        origin,
        path: alignmentToPoints(alignment, CONFIG.vertExag, origin),
        regions: inferAlignmentRegions(alignment)
      };
    });
  corridorBaselines.push(...baselines);
  if (!currentRoadwayName) {
    currentRoadwayName = data.roadways?.find(roadway => roadway.name)?.name || '';
  }
  importedCorridorProfiles.push(...(data.profiles || []));
}

function copyElementConfigs(configs) {
  return Array.isArray(configs)
    ? configs
      .filter(config => config && typeof config === 'object' && !Array.isArray(config))
      .map(config => ({
        ...config,
        colorOverrides: config.colorOverrides && typeof config.colorOverrides === 'object'
          ? { ...config.colorOverrides }
          : config.colorOverrides,
        laneOffsets: config.laneOffsets && typeof config.laneOffsets === 'object'
          ? { ...config.laneOffsets }
          : config.laneOffsets,
        heightOffsets: config.heightOffsets && typeof config.heightOffsets === 'object'
          ? { ...config.heightOffsets }
          : config.heightOffsets
      }))
    : [];
}

function saveActiveElementConfiguration() {
  const key = activeElementBaselineKey;
  if (!key) return;
  corridorElementConfigurations.set(key, {
    trafficConfigs: copyElementConfigs(trafficConfigs),
    guardrailConfigs: copyElementConfigs(guardrailConfigs),
    roadsideAssetConfigs: copyElementConfigs(roadsideAssetConfigs),
    treeSpecies: roadsideTreeSpecies
  });
}

function loadElementConfiguration(record) {
  const configuration = corridorElementConfigurations.get(record.key);
  trafficConfigs = copyElementConfigs(configuration?.trafficConfigs);
  guardrailConfigs = copyElementConfigs(configuration?.guardrailConfigs);
  roadsideAssetConfigs = copyElementConfigs(configuration?.roadsideAssetConfigs);
  roadsideTreeSpecies = typeof configuration?.treeSpecies === 'string'
    ? configuration.treeSpecies
    : null;
}

function selectCorridorBaseline(record, { announce = true, force = false } = {}) {
  if (!record?.alignment || !record.key ||
      !corridorBaselines.some(candidate => candidate.key === record.key)) return false;
  selectedToolspaceKey = getAlignmentToolspaceKey(record.alignment);
  if (announce) {
    activateRibbonTab($('ribbonTabCreate'));
    setToolSidebarOpen(true);
  }
  if (!force && activeElementBaselineKey === record.key &&
      activeAlignment === record.alignment) {
    renderToolspace();
    return true;
  }

  saveActiveElementConfiguration();
  clearRoadsideTrees();
  const origin = modelOrigin || record.origin || alignmentModelOrigin(record.alignment);
  activeAlignment = record.alignment;
  activePath = alignmentToPoints(record.alignment, CONFIG.vertExag, origin);
  activeElementBaselineKey = record.key;
  loadElementConfiguration(record);
  trafficBuildDiagnostic = '';
  if (selectedObject?.userData?.roadsideAssetId !== undefined) clearSelection();
  drive.setPoints(activePath);
  if (drive.line && !scene.children.includes(drive.line)) scene.add(drive.line);
  updateTrafficSpeedControls();
  ['vehicleStation', 'roadsideAssetStation', 'guardrailStart', 'guardrailEnd'].forEach(id => {
    const input = $(id);
    if (input) delete input.dataset.userSet;
  });
  renderActiveBaselineSelector();
  renderTrafficConfigList();
  renderGuardrailConfigList();
  renderRoadsideAssetConfigList();
  createTraffic(activePath).catch(error => {
    trafficBuildDiagnostic = `No se pudo crear el vehículo: ${error.message || error}`;
    renderTrafficConfigList();
    setStatus(trafficBuildDiagnostic);
  });
  rebuildGuardrails(activePath);
  rebuildRoadsideAssets(activePath);
  if (roadsideTreeSpecies) {
    addRoadsideTrees(activePath, roadsideTreeSpecies).catch(error => {
      setStatus(`No se pudieron cargar los árboles realistas: ${error.message}`);
    });
  }
  renderToolspace();
  if (announce) {
    setStatus(`"${record.alignment.name || 'Alineamiento'}" seleccionado para configurar sus elementos viales.`);
  }
  return true;
}

function applyCurrentProfile(points) {
  if (!currentProfile?.points?.length || points.length < 2) return points;
  const origin = modelOrigin || useModelOrigin({ x: 0, y: 0, elevation: 0 });
  let station = 0;
  return points.map((point, index) => {
    if (Number.isFinite(point.station)) {
      station = point.station;
    } else if (index > 0) {
      const previous = points[index - 1];
      station += Math.hypot(point.x - previous.x, point.z - previous.z);
    }
    const result = point.clone();
    result.y = (profileElevationAt({ externalProfile: currentProfile }, station) - origin.elevation) * CONFIG.vertExag;
    result.station = station;
    return result;
  });
}

function realModelCenter(localCenter) {
  const origin = modelOrigin || { x: 0, y: 0, elevation: 0 };
  const fileX = localCenter.x + origin.x;
  const fileY = localCenter.z + origin.y;
  return {
    easting: origin.xIsNorthing ? fileY : fileX,
    northing: origin.xIsNorthing ? fileX : fileY,
    elevation: localCenter.y / CONFIG.vertExag + origin.elevation
  };
}

function formatStationValue(station) {
  const magnitude = Math.abs(station);
  const kilometers = Math.floor(magnitude / 1000);
  const meters = (magnitude - kilometers * 1000).toFixed(2).padStart(6, '0');
  return `${station < 0 ? '-' : ''}${kilometers}+${meters}`;
}

function formatStation(station) {
  return `Km ${formatStationValue(station)}`;
}

function formatKilometerMarker(station) {
  const magnitude = Math.abs(station);
  const kilometers = Math.floor(magnitude / 1000);
  const meters = Math.floor(magnitude - kilometers * 1000).toString().padStart(3, '0');
  return `${station < 0 ? '-' : ''}${kilometers}+${meters}`;
}

// ---------- Escena ----------
const scene = new THREE.Scene();
window.scene = scene;
const defaultViewportBackground = {
  clear: 0x87ceeb,
  fog: 0xc9e2f5,
  skyTop: 0x4b8ac6,
  skyBottom: 0xd5e1e6
};
scene.background = new THREE.Color(defaultViewportBackground.clear);
scene.fog = new THREE.Fog(defaultViewportBackground.clear, 80, 400);

const cameraFov = 75;
const perspectiveCamera = new THREE.PerspectiveCamera(cameraFov, window.innerWidth / window.innerHeight, 0.03, 5000);
const parallelCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.03, 5000);
let camera = perspectiveCamera;
let projectionMode = 'perspective';
camera.position.set(0, CONFIG.eyeHeight, 0);
const MAX_RENDER_PIXEL_RATIO = 1.5;
const MAX_RENDER_FPS = 60;
const ROADWAY_TREE_LOD_DISTANCE = 120;
const ROADWAY_TREE_VIEW_DISTANCE = 250;

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  logarithmicDepthBuffer: true,
  powerPreference: 'high-performance'
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_RENDER_PIXEL_RATIO));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.sortObjects = true;
document.body.appendChild(renderer.domElement);
renderer.domElement.tabIndex = 0;
renderer.domElement.setAttribute('aria-label', 'Vista 3D: previsualiza elementos al pasar el cursor y selecciónalos con clic.');

// ---------- Luces y cielo ----------
const hemiLight = new THREE.HemisphereLight(0xa6c9e8, 0x53634a, 0.7);
scene.add(hemiLight);

const dirLight = new THREE.DirectionalLight(0xfff3e0, 1.5);
dirLight.position.set(80, 120, 60);
dirLight.castShadow = true;
dirLight.shadow.mapSize.width = 2048;
dirLight.shadow.mapSize.height = 2048;
dirLight.shadow.camera.near = 1;
dirLight.shadow.camera.far = 500;
dirLight.shadow.camera.left = -100;
dirLight.shadow.camera.right = 100;
dirLight.shadow.camera.top = 100;
dirLight.shadow.camera.bottom = -100;
dirLight.shadow.bias = -0.0004;
dirLight.shadow.normalBias = 0.06;
scene.add(dirLight);
scene.add(dirLight.target);

// Sky dome con gradiente
const skyGeo = new THREE.SphereGeometry(800, 32, 32);
const skyMat = new THREE.ShaderMaterial({
  uniforms: {
    topColor: { value: new THREE.Color(defaultViewportBackground.skyTop) },
    bottomColor: { value: new THREE.Color(defaultViewportBackground.skyBottom) },
    offset: { value: 20 },
    exponent: { value: 0.6 }
  },
  vertexShader: 'varying vec3 vWorldPosition; void main(){ vec4 wp=modelMatrix*vec4(position,1.0); vWorldPosition=wp.xyz; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
  fragmentShader: 'uniform vec3 topColor; uniform vec3 bottomColor; uniform float offset; uniform float exponent; varying vec3 vWorldPosition; void main(){ float h=normalize(vWorldPosition+offset).y; gl_FragColor=vec4(mix(bottomColor,topColor,max(pow(max(h,0.0),exponent),0.0)),1.0); }',
  side: THREE.BackSide
});
const sky = new THREE.Mesh(skyGeo, skyMat);
scene.add(sky);

// Entorno IBL a partir del mismo degradado del cielo (reflejos suaves en asfalto y concreto)
const pmrem = new THREE.PMREMGenerator(renderer);
const envScene = new THREE.Scene();
const envSky = new THREE.Mesh(skyGeo.clone(), skyMat.clone());
envSky.material.side = THREE.BackSide;
envScene.add(envSky);
scene.environment = pmrem.fromScene(envScene, 0.04, 0.1, 2000).texture;
pmrem.dispose();
envSky.geometry.dispose();
envSky.material.dispose();

scene.fog = new THREE.FogExp2(defaultViewportBackground.fog, 0.00006);

// ---------- Texturas procedurales ----------
function makeCanvasTexture(drawFn, size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d');
  drawFn(ctx, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function asphaltTexture() {
  return makeCanvasTexture((ctx, s) => {
    let seed = 113;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    ctx.fillStyle = '#3a3c3d';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 10000; i++) {
      const x = random() * s, y = random() * s;
      const g = 48 + random() * 50;
      ctx.fillStyle = `rgb(${g},${g},${g})`;
      ctx.fillRect(x, y, 1, 1);
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.4)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 8; i++) {
      ctx.beginPath();
      ctx.moveTo(random()*s, random()*s);
      ctx.lineTo(random()*s, random()*s);
      ctx.stroke();
    }
  }, 512);
}

function grassTexture() {
  return makeCanvasTexture((ctx, s) => {
    let seed = 211;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    ctx.fillStyle = '#3a7d44';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 3000; i++) {
      const x = random()*s, y = random()*s;
      const g = 40 + random()*60;
      ctx.fillStyle = `rgb(${20+random()*30}, ${g+20}, ${20+random()*20})`;
      ctx.fillRect(x, y, 1, 3);
    }
  });
}

const asphaltTex = asphaltTexture();
asphaltTex.repeat.set(1, 1);
const grassTex = grassTexture();
grassTex.repeat.set(20, 20);

// ---------- Terreno ----------
let terrainMesh = null;
let terrainGrid = null;
const retainedTerrainMeshes = new Set();
const retainedTerrainGrids = new Set();
const terrainSamplers = new WeakMap();
const surfaceMaterialStyleBaselines = new WeakMap();
const surfaceMeshQualityBaselines = new WeakMap();
let activeSurfaceStyle = 'realistic';
let surfaceDetailLevel = 'auto';
let surfaceContourInterval = 1;
const surfaceContourIntervals = new Map();
let isDriveViewRendering = false;
let hasImportedSurface = false;
let satelliteOverlay = null;
let satelliteRequestId = 0;

function getImportedSurfaceMeshes() {
  return Array.from(new Set([terrainMesh, ...retainedTerrainMeshes].filter(mesh =>
    mesh?.userData?.source === 'LandXML TIN'
  )));
}

function getImportedCorridorSurface() {
  return [terrainMesh, ...retainedTerrainMeshes].find(mesh =>
    mesh?.userData?.source === 'LandXML TIN' &&
    (/corredor|corridor/i.test(mesh.name || '') ||
      (corridorBaselines.length > 0 && /^top$/i.test(mesh.name || '')))
  ) || null;
}

function getSurfaceMaterials(mesh) {
  const materials = Array.isArray(mesh.material) ? [...mesh.material] : [mesh.material];
  if (mesh === terrainMesh && satelliteOverlay?.mesh === mesh) {
    materials.push(satelliteOverlay.originalMaterial);
  }
  return Array.from(new Set(materials.filter(Boolean)));
}

function disposeSurfaceContourOverlay(mesh) {
  const overlay = mesh.userData?.contourOverlay;
  if (!overlay) return;
  overlay.children.forEach(child => {
    child.geometry?.dispose();
    child.material?.map?.dispose();
    child.material?.dispose();
  });
  overlay.clear();
  overlay.removeFromParent();
  delete mesh.userData.contourOverlay;
}

function createSurfaceContourLabelTexture(text) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 96;
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.font = '700 42px Segoe UI, sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = '#202526';
  context.fillText(text, canvas.width / 2, canvas.height / 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function createSurfaceContourOverlay(mesh, interval) {
  disposeSurfaceContourOverlay(mesh);
  const position = mesh.geometry?.attributes?.position;
  const index = mesh.geometry?.index;
  if (!position || !index || interval <= 0) return null;
  const verticalExaggeration = Number.parseFloat($('vertExag')?.value) || 1;
  const localInterval = interval * verticalExaggeration;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < position.count; i += 1) {
    minY = Math.min(minY, position.getY(i));
    maxY = Math.max(maxY, position.getY(i));
  }
  if (!Number.isFinite(minY) || !Number.isFinite(maxY) ||
      maxY - minY < localInterval * 0.25) {
    return null;
  }
  const segments = [];
  const labels = new Map();
  const firstLevel = Math.ceil(minY / localInterval) * localInterval;
  const addIntersection = (level, a, b) => {
    const da = a.y - level;
    const db = b.y - level;
    if (da * db > 0) return null;
    const span = b.y - a.y;
    const t = Math.abs(span) > 1e-9 ? THREE.MathUtils.clamp((level - a.y) / span, 0, 1) : 0;
    return new THREE.Vector3(
      THREE.MathUtils.lerp(a.x, b.x, t),
      level,
      THREE.MathUtils.lerp(a.z, b.z, t)
    );
  };
  for (let level = firstLevel;
    level <= maxY + localInterval * 0.001;
    level += localInterval) {
    const levelSegments = [];
    for (let face = 0; face < index.count; face += 3) {
      const a = new THREE.Vector3().fromBufferAttribute(position, index.getX(face));
      const b = new THREE.Vector3().fromBufferAttribute(position, index.getX(face + 1));
      const c = new THREE.Vector3().fromBufferAttribute(position, index.getX(face + 2));
      const intersections = [];
      [a, b, c].forEach((start, edgeIndex) => {
        const end = [a, b, c][(edgeIndex + 1) % 3];
        const point = addIntersection(level, start, end);
        if (point && !intersections.some(existing => existing.distanceToSquared(point) < 1e-8)) {
          intersections.push(point);
        }
      });
      if (intersections.length >= 2) {
        levelSegments.push(intersections[0], intersections[1]);
      }
    }
    if (!levelSegments.length) continue;
    segments.push(...levelSegments);
    const first = levelSegments[0];
    const second = levelSegments[1];
    labels.set(level, first.clone().add(second).multiplyScalar(0.5));
  }
  if (!segments.length) return null;
  const geometry = new THREE.BufferGeometry().setFromPoints(segments);
  const material = new THREE.LineBasicMaterial({
    color: 0x59676a,
    transparent: true,
    opacity: 0.72,
    depthTest: false
  });
  const overlay = new THREE.Group();
  overlay.name = `Curvas de nivel - ${mesh.name}`;
  overlay.userData.contourOverlay = true;
  overlay.renderOrder = 8;
  const lines = new THREE.LineSegments(geometry, material);
  lines.renderOrder = 8;
  overlay.add(lines);
  labels.forEach((position, level) => {
    const elevationOrigin = Number.isFinite(mesh.userData?.coordinateElevation)
      ? mesh.userData.coordinateElevation
      : modelOrigin?.elevation || 0;
    const texture = createSurfaceContourLabelTexture(
      (elevationOrigin + level / verticalExaggeration).toFixed(2)
    );
    const label = new THREE.Sprite(new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      depthTest: false
    }));
    label.position.copy(position);
    label.position.y += 0.15;
    label.scale.set(2.1, 0.8, 1);
    label.center.set(0.5, 0.5);
    label.renderOrder = 9;
    overlay.add(label);
  });
  overlay.visible = true;
  mesh.add(overlay);
  mesh.userData.contourOverlay = overlay;
  return overlay;
}

function applySurfaceRenderingSettings() {
  const meshes = [terrainMesh, ...retainedTerrainMeshes].filter((mesh, index, list) =>
    mesh && list.indexOf(mesh) === index &&
    (mesh.userData?.source === 'LandXML TIN' ||
      mesh.userData?.source === 'Survey Points TIN')
  );
  const triangleCount = meshes.reduce((total, mesh) =>
    total + Math.floor((mesh.geometry.index?.count ??
      mesh.geometry.attributes.position?.count ?? 0) / 3), 0);
  const configuredDetail = surfaceDetailLevel === 'auto'
    ? triangleCount >= 200000 ? 'fluid' : triangleCount >= 60000 ? 'balanced' : 'high'
    : surfaceDetailLevel;
  const effectiveDetail = isDriveViewRendering ? 'fluid' : configuredDetail;
  const pixelRatioCap = effectiveDetail === 'high' ? 2
    : effectiveDetail === 'balanced' ? 1.5
      : 1;
  renderer.setPixelRatio(Math.max(
    0.75,
    Math.min(window.devicePixelRatio || 1, pixelRatioCap, MAX_RENDER_PIXEL_RATIO)
  ));
  const bumpScaleFactor = effectiveDetail === 'high' ? 1
    : effectiveDetail === 'balanced' ? 0.5
      : 0;
  const viewportWireframe = ['2D Wireframe', 'Hidden', 'Wireframe'].includes(activeVisualStyle);

  meshes.forEach(mesh => {
    const entryStyle = toolspaceStyleOverrides.get(getSurfaceToolspaceKey(mesh));
    const materialStyle = entryStyle?.startsWith('material:')
      ? entryStyle.slice('material:'.length)
      : null;
    const previousMaterialStyle = mesh.userData.toolspaceSurfacePreset;
    if (materialStyle && previousMaterialStyle !== materialStyle) {
      applyCorridorMaterialPreset(mesh, materialStyle);
      mesh.userData.toolspaceSurfacePreset = materialStyle;
    } else if (!materialStyle && previousMaterialStyle) {
      applyCorridorMaterialPreset(mesh, 'original');
      delete mesh.userData.toolspaceSurfacePreset;
    }
    const hasEntryStyle = ['realistic', 'elevation', 'triangles', 'contours'].includes(entryStyle);
    const hasSurfaceOverride = entryStyle !== undefined;
    const surfaceStyle = hasEntryStyle
      ? entryStyle
      : materialStyle
        ? 'realistic'
        : activeSurfaceStyle;
    const wireframeEnabled = surfaceStyle === 'triangles' ||
      (!hasSurfaceOverride && $('chkWireframe')?.checked) || viewportWireframe;
    const contourEnabled = surfaceStyle === 'contours';
    const contourKey = getSurfaceToolspaceKey(mesh);
    const contourInterval = surfaceContourIntervals.get(contourKey) || surfaceContourInterval;
    if (contourEnabled) {
      if (!mesh.userData.contourOverlay) {
        createSurfaceContourOverlay(mesh, contourInterval);
      }
      if (mesh.userData.contourOverlay) mesh.userData.contourOverlay.visible = true;
    } else if (mesh.userData.contourOverlay) {
      mesh.userData.contourOverlay.visible = false;
    }
    if (!surfaceMeshQualityBaselines.has(mesh)) {
      surfaceMeshQualityBaselines.set(mesh, {
        castShadow: mesh.castShadow,
        receiveShadow: mesh.receiveShadow
      });
    }
    const meshBaseline = surfaceMeshQualityBaselines.get(mesh);
    mesh.castShadow = effectiveDetail === 'high' ? meshBaseline.castShadow : false;
    mesh.receiveShadow = effectiveDetail === 'fluid' ? false : meshBaseline.receiveShadow;

    getSurfaceMaterials(mesh).forEach(material => {
      if (!surfaceMaterialStyleBaselines.has(material)) {
        surfaceMaterialStyleBaselines.set(material, {
          map: material.map,
          bumpMap: material.bumpMap,
          bumpScale: material.bumpScale,
          vertexColors: material.vertexColors,
          wireframe: material.wireframe,
          opacity: material.opacity,
          transparent: material.transparent,
          color: material.color?.clone() || null
        });
      }
      const baseline = surfaceMaterialStyleBaselines.get(material);
      const elevationStyle = surfaceStyle === 'elevation';
      material.map = elevationStyle ? null : baseline.map;
      material.bumpMap = elevationStyle || effectiveDetail === 'fluid' ? null : baseline.bumpMap;
      material.bumpScale = elevationStyle ? 0 : baseline.bumpScale * bumpScaleFactor;
      material.vertexColors = elevationStyle || baseline.vertexColors;
      material.wireframe = baseline.wireframe || wireframeEnabled;
      material.transparent = contourEnabled ? true : baseline.transparent;
      material.opacity = contourEnabled ? 0.12 : baseline.opacity;
      if (baseline.color) {
        material.color.copy(baseline.color);
        if (elevationStyle) material.color.set(0xffffff);
      }
      material.needsUpdate = true;
    });
  });

  return effectiveDetail;
}

function setSurfaceDisplayStyle(style, updateStatus = true) {
  const supportedStyles = ['realistic', 'elevation', 'triangles', 'contours'];
  if (!supportedStyles.includes(style)) throw new Error(`Estilo de superficie no válido: ${style}`);
  activeSurfaceStyle = style;
  $('surfaceDisplayStyle').value = style;
  $('chkWireframe').checked = style === 'triangles';
  $('hudWireframe')?.setAttribute('aria-pressed', String(style === 'triangles'));
  applySurfaceRenderingSettings();
  setViewportVisualStyle(activeVisualStyle);
  if (updateStatus) {
    const labels = {
      realistic: 'Realista',
      elevation: 'Colores por elevación',
      triangles: 'Malla / Wireframe',
      contours: 'Curvas de nivel'
    };
    setStatus(`Estilo de superficie: ${labels[style]}.`);
  }
}

function setSurfaceDetailLevel(level, updateStatus = true) {
  const supportedLevels = ['auto', 'high', 'balanced', 'fluid'];
  if (!supportedLevels.includes(level)) throw new Error(`Nivel de detalle no válido: ${level}`);
  surfaceDetailLevel = level;
  $('surfaceDetailLevel').value = level;
  const effectiveDetail = applySurfaceRenderingSettings();
  if (updateStatus) {
    const labels = { high: 'Alto', balanced: 'Equilibrado', fluid: 'Fluido' };
    const detailLabel = level === 'auto'
      ? `Automático (${labels[effectiveDetail]})`
      : labels[level];
    setStatus(`Detalle gráfico de superficie: ${detailLabel}.`);
  }
}

function restoreSatelliteOverlay() {
  if (!satelliteOverlay) return;
  const { mesh, originalMaterial, originalUv, overlayMaterial, texture } = satelliteOverlay;
  if (mesh.material === overlayMaterial) mesh.material = originalMaterial;
  if (originalUv) mesh.geometry.setAttribute('uv', originalUv);
  else mesh.geometry.deleteAttribute('uv');
  overlayMaterial.dispose();
  texture.dispose();
  satelliteOverlay = null;
  const attribution = $('satelliteAttribution');
  if (attribution) attribution.hidden = true;
  applySurfaceRenderingSettings();
}

function satelliteCoordinateSystem() {
  const mode = $('satelliteCoordinateSystem').value;
  if (mode === 'geographic') return { mode };

  const zone = Number($('satelliteUtmZone').value);
  const hemisphere = $('satelliteUtmHemisphere').value;
  if (!Number.isInteger(zone) || zone < 1 || zone > 60 || !['N', 'S'].includes(hemisphere)) {
    throw new Error('Selecciona una zona UTM entre 1 y 60 y el hemisferio N o S.');
  }
  if (!modelOrigin) {
    throw new Error('Carga primero un archivo con coordenadas de superficie.');
  }
  return { mode: 'utm', zone, hemisphere, xIsNorthing: modelOrigin.xIsNorthing };
}

async function refreshSatelliteOverlay() {
  const requestId = ++satelliteRequestId;
  const mesh = terrainMesh;
  if (!mesh) {
    setStatus('Carga una superficie TIN de LandXML antes de aplicar el mapa satelital.');
    return;
  }

  try {
    const coordinateSystem = satelliteCoordinateSystem();
    const zoom = Number($('satelliteZoom').value);
    const result = await createWorldImagery(
      mesh,
      coordinateSystem,
      zoom,
      $('chkFarAreas')?.checked ?? false
    );
    if (requestId !== satelliteRequestId || terrainMesh !== mesh || !$('chkSatelliteImagery').checked) {
      result.texture.dispose();
      return;
    }

    const previous = satelliteOverlay?.mesh === mesh ? satelliteOverlay : null;
    if (satelliteOverlay && !previous) restoreSatelliteOverlay();
    const originalMaterial = previous?.originalMaterial ?? mesh.material;
    const originalUv = previous?.originalUv ?? mesh.geometry.getAttribute('uv')?.clone() ?? null;
    const overlayMaterial = originalMaterial.clone();
    overlayMaterial.map = result.texture;
    overlayMaterial.bumpMap = null;
    overlayMaterial.bumpScale = 0;
    overlayMaterial.color.set(0xffffff);
    overlayMaterial.vertexColors = false;
    overlayMaterial.wireframe = $('chkWireframe')?.checked ?? originalMaterial.wireframe;
    overlayMaterial.needsUpdate = true;

    if (previous) restoreSatelliteOverlay();
    mesh.geometry.setAttribute('uv', new THREE.BufferAttribute(result.uvs, 2));
    mesh.material = overlayMaterial;
    satelliteOverlay = {
      mesh,
      originalMaterial,
      originalUv,
      overlayMaterial,
      texture: result.texture
    };
    applySurfaceRenderingSettings();
    $('satelliteAttribution').hidden = false;
    const zoomNote = result.zoom < zoom ? `; zoom reducido a ${result.zoom} para cubrir el terreno` : '';
    setStatus(`Imagen satelital aplicada en WGS84 ${coordinateSystem.mode === 'utm'
      ? `UTM ${coordinateSystem.zone}${coordinateSystem.hemisphere}`
      : 'geográfico'}${zoomNote}. Si no la ves, pulsa "Enfocar superficie TIN".`);
  } catch (error) {
    if (requestId === satelliteRequestId) {
      setStatus(`No se pudo aplicar la imagen satelital: ${error.message}`);
    }
  }
}

function disableSatelliteOverlay() {
  satelliteRequestId++;
  restoreSatelliteOverlay();
}

function createProceduralTerrain() {
  const geo = new THREE.PlaneGeometry(CONFIG.terrainSize, CONFIG.terrainSize, CONFIG.terrainSegments, CONFIG.terrainSegments);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = Math.sin(x * 0.04) * 3 + Math.cos(z * 0.06) * 2.5 + Math.sin((x + z) * 0.03) * 1.5;
    pos.setY(i, y);
  }
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ map: grassTex, roughness: 0.85 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.userData.placeholder = true;
  mesh.receiveShadow = true;
  return mesh;
}

let getTerrainHeight = function() {
  return 0;
};

function parseLandXMLAsync(textOrFile) {
  return new Promise((resolve, reject) => {
    let worker;
    try {
      worker = new Worker(new URL('./landxml-worker.js?v=20261216-13', import.meta.url), { type: 'module' });
    } catch (error) {
      reject(error);
      return;
    }
    worker.onmessage = event => {
      worker.terminate();
      if (event.data.ok) resolve(event.data.data);
      else reject(new Error(event.data.error));
    };
    worker.onerror = event => {
      worker.terminate();
      reject(new Error(event.message || 'Error procesando LandXML.'));
    };
    let timeoutId = setTimeout(() => {
      worker.terminate();
      reject(new Error('El archivo tardó demasiado en procesarse. Verifica que sea LandXML válido o divide el archivo.'));
    }, 120000);
    const finish = handler => event => {
      clearTimeout(timeoutId);
      handler(event);
    };
    worker.onmessage = finish(worker.onmessage);
    worker.onerror = finish(worker.onerror);
    worker.postMessage(typeof textOrFile === 'string' ? { text: textOrFile } : { file: textOrFile });
  });
}

function surveyWorkerRequest(message) {
  return new Promise((resolve, reject) => {
    let worker;
    try {
      worker = new Worker(new URL('./tin-worker.js?v=20261216-2', import.meta.url), { type: 'module' });
    } catch (error) {
      reject(error);
      return;
    }
    const timeoutId = setTimeout(() => {
      worker.terminate();
      reject(new Error('El procesamiento de puntos tardó demasiado. Divide el archivo y vuelve a intentarlo.'));
    }, 120000);
    worker.onmessage = event => {
      clearTimeout(timeoutId);
      worker.terminate();
      if (event.data.ok) resolve(event.data.result);
      else reject(new Error(event.data.error));
    };
    worker.onerror = event => {
      clearTimeout(timeoutId);
      worker.terminate();
      reject(new Error(event.message || 'Error procesando los puntos topográficos.'));
    };
    worker.postMessage(message);
  });
}

function parseSurveyPointFileAsync(file, format) {
  return surveyWorkerRequest({ action: 'parse', file, format });
}

function pointGroupCoordinates(parsedPoints) {
  let easting = 0;
  let northing = 0;
  let elevation = 0;
  parsedPoints.forEach(point => {
    easting += point.easting;
    northing += point.northing;
    elevation += point.elevation;
  });
  const count = parsedPoints.length;
  const swapAxes = Boolean(modelOrigin?.xIsNorthing);
  const origin = useModelOrigin({
    x: swapAxes ? northing / count : easting / count,
    y: swapAxes ? easting / count : northing / count,
    elevation: elevation / count
  });
  return {
    origin,
    points: parsedPoints.map(point => ({
      id: point.id,
      x: swapAxes ? point.northing : point.easting,
      y: swapAxes ? point.easting : point.northing,
      z: point.elevation,
      description: point.description
    }))
  };
}

function syncSurveyPointControls() {
  const button = $('ribbonCreateTinFromPoints');
  if (button) button.disabled = surveyPointGroups.length === 0;
}

function createSurveyPointMarkerTexture(style) {
  if (surveyPointMarkerTextures.has(style)) {
    return surveyPointMarkerTextures.get(style);
  }
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#ffffff';
  context.strokeStyle = '#ffffff';
  context.lineWidth = 10;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  const cx = 64;
  const cy = 64;
  context.beginPath();
  if (style === 'topographic') {
    context.arc(cx, cy, 43, 0, Math.PI * 2);
    context.moveTo(64, 8);
    context.lineTo(64, 120);
    context.moveTo(8, 64);
    context.lineTo(120, 64);
  } else if (style === 'circle') {
    context.arc(cx, cy, 43, 0, Math.PI * 2);
  } else if (style === 'cross') {
    context.moveTo(64, 10);
    context.lineTo(64, 118);
    context.moveTo(10, 64);
    context.lineTo(118, 64);
  } else if (style === 'square') {
    context.rect(23, 23, 82, 82);
  } else if (style === 'triangle') {
    context.moveTo(64, 14);
    context.lineTo(117, 105);
    context.lineTo(11, 105);
    context.closePath();
  } else if (style === 'diamond') {
    context.moveTo(64, 12);
    context.lineTo(116, 64);
    context.lineTo(64, 116);
    context.lineTo(12, 64);
    context.closePath();
  }
  if (style === 'circle' || style === 'square' || style === 'triangle' ||
      style === 'diamond') {
    context.stroke();
  } else {
    context.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  surveyPointMarkerTextures.set(style, texture);
  return texture;
}

function normalizeSurveyPointStyle(style = {}) {
  const markerStyles = new Set([
    'topographic', 'circle', 'cross', 'square', 'triangle', 'diamond', 'none'
  ]);
  const labelStyles = new Set([
    'id-elevation-description', 'id-elevation', 'id', 'elevation',
    'description', 'none'
  ]);
  const color = (value, fallback) =>
    typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
  return {
    markerStyle: markerStyles.has(style.markerStyle)
      ? style.markerStyle
      : DEFAULT_SURVEY_POINT_STYLE.markerStyle,
    labelStyle: labelStyles.has(style.labelStyle)
      ? style.labelStyle
      : DEFAULT_SURVEY_POINT_STYLE.labelStyle,
    shrinkOnZoom: style.shrinkOnZoom !== false,
    markerColor: color(style.markerColor, DEFAULT_SURVEY_POINT_STYLE.markerColor),
    idColor: color(style.idColor, DEFAULT_SURVEY_POINT_STYLE.idColor),
    elevationColor: color(style.elevationColor, DEFAULT_SURVEY_POINT_STYLE.elevationColor),
    descriptionColor: color(style.descriptionColor, DEFAULT_SURVEY_POINT_STYLE.descriptionColor)
  };
}

function surveyPointLabelText(point, labelStyle) {
  const id = String(point.id ?? '');
  const elevation = Number.isFinite(point.z) ? String(point.z) : '';
  const description = String(point.description ?? '');
  if (labelStyle === 'id') return id;
  if (labelStyle === 'elevation') return elevation;
  if (labelStyle === 'description') return description;
  if (labelStyle === 'id-elevation') return [id, elevation].filter(Boolean).join('\n');
  if (labelStyle === 'id-elevation-description') {
    return [id, elevation, description].filter(Boolean).join('\n');
  }
  return '';
}

function createSurveyPointLabelTexture(point, style) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 192;
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.font = '700 34px Segoe UI, sans-serif';
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  const lines = [];
  if (style.labelStyle === 'id-elevation-description') {
    lines.push(
      { text: String(point.id ?? ''), color: style.idColor },
      { text: Number.isFinite(point.z) ? String(point.z) : '', color: style.elevationColor },
      { text: String(point.description ?? ''), color: style.descriptionColor }
    );
  } else if (style.labelStyle === 'id-elevation') {
    lines.push(
      { text: String(point.id ?? ''), color: style.idColor },
      { text: Number.isFinite(point.z) ? String(point.z) : '', color: style.elevationColor }
    );
  } else if (style.labelStyle === 'id') {
    lines.push({ text: String(point.id ?? ''), color: style.idColor });
  } else if (style.labelStyle === 'elevation') {
    lines.push({ text: Number.isFinite(point.z) ? String(point.z) : '', color: style.elevationColor });
  } else if (style.labelStyle === 'description') {
    lines.push({ text: String(point.description ?? ''), color: style.descriptionColor });
  }
  const visibleLines = lines.filter(line => line.text);
  const lineHeight = 56;
  const startY = (canvas.height - visibleLines.length * lineHeight) / 2 + lineHeight / 2;
  visibleLines.forEach((line, index) => {
    context.fillStyle = line.color;
    context.fillText(line.text, 10, startY + index * lineHeight);
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function disposeSurveyPointLabels(group) {
  group.labelRoot?.children.forEach(label => {
    label.material?.map?.dispose();
    label.material?.dispose();
  });
  group.labelRoot?.clear();
  group.labelRoot?.removeFromParent();
}

function rebuildSurveyPointLabels(group) {
  disposeSurveyPointLabels(group);
  const style = normalizeSurveyPointStyle(group.style);
  if (style.labelStyle === 'none') return;
  const labelRoot = new THREE.Group();
  labelRoot.name = `Etiquetas - ${group.name}`;
  labelRoot.userData.toolspaceKey = group.key;
  const labelCount = Math.min(group.points.length, SURVEY_POINT_LABEL_LIMIT);
  const exaggeration = Number.parseFloat($('vertExag')?.value) || 1;
  for (let index = 0; index < labelCount; index += 1) {
    const point = group.points[index];
    const texture = createSurveyPointLabelTexture(point, style);
    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      depthTest: false
    });
    const label = new THREE.Sprite(material);
    label.position.set(
      point.x - group.origin.x,
      (point.z - group.origin.elevation) * exaggeration + 0.35,
      point.y - group.origin.y
    );
    label.scale.set(2.8, 1.05, 1);
    label.center.set(0, 0.5);
    label.renderOrder = 10;
    label.userData.surveyPointGroupKey = group.key;
    label.userData.surveyPointIndex = index;
    labelRoot.add(label);
  }
  labelRoot.visible = !isToolspaceEntryHidden(group.key);
  surveyPointsRoot.add(labelRoot);
  group.labelRoot = labelRoot;
  if (group.points.length > SURVEY_POINT_LABEL_LIMIT) {
    setStatus(`Se muestran etiquetas para los primeros ${SURVEY_POINT_LABEL_LIMIT} puntos de "${group.name}".`);
  }
}

function applySurveyPointStyle(group, style) {
  const normalized = normalizeSurveyPointStyle(style);
  group.style = normalized;
  surveyPointStyleSettings.set(group.key, normalized);
  const markerTexture = normalized.markerStyle === 'none'
    ? null
    : createSurveyPointMarkerTexture(normalized.markerStyle);
  group.object.material.map = markerTexture;
  group.object.material.color.set(normalized.markerColor);
  group.object.material.transparent = normalized.markerStyle !== 'none';
  group.object.material.alphaTest = markerTexture ? 0.15 : 0;
  group.object.material.opacity = normalized.markerStyle === 'none' ? 0 : 1;
  group.object.material.sizeAttenuation = false;
  group.object.material.size = 5;
  group.object.material.depthWrite = false;
  group.object.material.needsUpdate = true;
  rebuildSurveyPointLabels(group);
}

function updateSurveyPointZoomScale() {
  const distance = camera.position.distanceTo(orbitControls.target);
  surveyPointGroups.forEach(group => {
    const style = normalizeSurveyPointStyle(group.style);
    const shrinkFactor = style.shrinkOnZoom
      ? THREE.MathUtils.clamp(distance / 100, 0.25, 1)
      : 1;
    group.object.material.size = 5 * shrinkFactor;
    group.object.material.needsUpdate = true;
  });
  importedFeatureLines.forEach(line => {
    line.visible = !isToolspaceEntryHidden(line.userData.toolspaceKey);
  });
  importedSolids.forEach(mesh => {
    mesh.visible = !isToolspaceEntryHidden(mesh.userData.toolspaceKey);
  });
  importedPipeNetworks.forEach(network => {
    network.visible = !isToolspaceEntryHidden(network.userData.toolspaceKey);
  });
}

function ensureSurveyPointSelectionMesh() {
  if (surveyPointSelectionMesh) return surveyPointSelectionMesh;
  const geometry = new THREE.SphereGeometry(0.28, 8, 6);
  const material = new THREE.MeshBasicMaterial({
    color: 0x00ffff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    depthTest: false
  });
  surveyPointSelectionMesh = new THREE.Mesh(geometry, material);
  surveyPointSelectionMesh.name = 'Punto topográfico seleccionado';
  surveyPointSelectionMesh.userData.surveyPointSelection = true;
  surveyPointSelectionMesh.visible = false;
  surveyPointSelectionMesh.renderOrder = 20;
  scene.add(surveyPointSelectionMesh);
  return surveyPointSelectionMesh;
}

function getSurveyPointSelectionTarget(index, groupKey) {
  const group = surveyPointGroups.find(item => item.key === groupKey);
  if (!group || !Number.isInteger(index) || !group.points[index]) return null;
  const point = group.points[index];
  const mesh = ensureSurveyPointSelectionMesh();
  const exaggeration = Number.parseFloat($('vertExag')?.value) || 1;
  mesh.position.set(
    point.x - group.origin.x,
    (point.z - group.origin.elevation) * exaggeration,
    point.y - group.origin.y
  );
  mesh.name = `Punto ${point.id} · ${group.name}`;
  mesh.userData.surveyPointGroupKey = group.key;
  mesh.userData.surveyPointIndex = index;
  mesh.userData.toolspaceOwnerKey = group.key;
  mesh.userData.surveyPointId = point.id;
  mesh.userData.surveyPointElevation = point.z;
  mesh.userData.surveyPointDescription = point.description;
  mesh.visible = group.object.visible && !isToolspaceEntryHidden(group.key);
  return mesh;
}

function addSurveyPointGroup(parsed, file) {
  const { origin, points } = pointGroupCoordinates(parsed.points);
  if (!origin) throw new Error('No se pudo determinar el origen de coordenadas.');
  const positions = new Float32Array(points.length * 3);
  points.forEach((point, index) => {
    positions[index * 3] = point.x - origin.x;
    positions[index * 3 + 1] = (point.z - origin.elevation) *
      (Number.parseFloat($('vertExag')?.value) || 1);
    positions[index * 3 + 2] = point.y - origin.y;
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.computeBoundingSphere();
  const colors = [0x42d6cf, 0xffc857, 0x82c96b, 0xe58bca, 0x91a9ff];
  const groupId = nextSurveyPointGroupId++;
  const name = file.name.replace(/\.[^.]+$/, '');
  const object = new THREE.Points(
    geometry,
    new THREE.PointsMaterial({
      color: colors[(groupId - 1) % colors.length],
      size: 5,
      sizeAttenuation: true,
      depthWrite: false
    })
  );
  object.name = `Puntos - ${name}`;
  object.userData.source = 'Survey Points';
  object.userData.toolspaceKey = `point-group:${groupId}:${toolspaceToken(name)}`;
  surveyPointsRoot.add(object);
  if (!surveyPointsRoot.parent) scene.add(surveyPointsRoot);
  surveyPointsRoot.visible = !isToolspaceEntryHidden('survey-points:all');
  object.visible = !isToolspaceEntryHidden(object.userData.toolspaceKey);
  const group = {
    id: groupId,
    key: object.userData.toolspaceKey,
    name,
    fileName: file.name,
    file,
    origin,
    points,
    object,
    labelRoot: null,
    style: null,
    skippedRows: parsed.skippedRows,
    issues: parsed.issues
  };
  surveyPointGroups.push(group);
  applySurveyPointStyle(group, surveyPointStyleSettings.get(group.key) ||
    DEFAULT_SURVEY_POINT_STYLE);
  syncSurveyPointControls();
  renderToolspace();
  return group;
}

function clearSurveyPointGroups() {
  if (selectedObject === surveyPointsRoot ||
      selectedObject?.userData?.surveyPointSelection ||
      surveyPointGroups.some(group => group.object === selectedObject)) clearSelection();
  surveyPointGroups.forEach(group => {
    toolspaceStyleOverrides.delete(group.key);
    toolspaceLockedEntries.delete(group.key);
    disposeSurveyPointLabels(group);
    group.object.geometry.dispose();
    group.object.material.dispose();
  });
  surveyPointGroups.length = 0;
  surveyPointsRoot.clear();
  surveyPointStyleSettings.clear();
  if (surveyPointSelectionMesh) {
    scene.remove(surveyPointSelectionMesh);
    surveyPointSelectionMesh.geometry.dispose();
    surveyPointSelectionMesh.material.dispose();
    surveyPointSelectionMesh = null;
  }
  scene.remove(surveyPointsRoot);
  toolspaceStyleOverrides.delete('survey-points:all');
  toolspaceLockedEntries.delete('survey-points:all');
  if (selectedToolspaceKey === 'survey-points:all' ||
      selectedToolspaceKey?.startsWith('point-group:')) selectedToolspaceKey = null;
  nextSurveyPointGroupId = 1;
  syncSurveyPointControls();
}

function quoteSurveyCsvField(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function surveyPointGroupRows(group, includeGroup = false) {
  const swapAxes = Boolean(modelOrigin?.xIsNorthing);
  return group.points.map(point => {
    const values = [
      point.id,
      swapAxes ? point.y : point.x,
      swapAxes ? point.x : point.y,
      point.z,
      point.description
    ];
    if (includeGroup) values.unshift(group.name);
    return values.map(quoteSurveyCsvField).join(',');
  });
}

function exportSurveyPointGroups(groups = surveyPointGroups) {
  const selectedGroups = Array.from(groups || []);
  if (!selectedGroups.length) {
    setStatus('No hay puntos topográficos para exportar.');
    return;
  }
  const includeGroup = selectedGroups.length > 1;
  const header = includeGroup
    ? ['Grupo', 'Punto', 'Este', 'Norte', 'Cota', 'Descripción']
    : ['Punto', 'Este', 'Norte', 'Cota', 'Descripción'];
  const rows = selectedGroups.flatMap(group => surveyPointGroupRows(group, includeGroup));
  const contents = `\uFEFF${header.map(quoteSurveyCsvField).join(',')}\r\n${rows.join('\r\n')}`;
  const baseName = selectedGroups.length === 1
    ? selectedGroups[0].name
    : 'Puntos_topográficos';
  const filename = `${baseName.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_') || 'Puntos'}.csv`;
  downloadBlob(new Blob([contents], { type: 'text/csv;charset=utf-8' }), filename);
  const count = selectedGroups.reduce((total, group) => total + group.points.length, 0);
  setStatus(`Se exportaron ${count} puntos en "${filename}".`);
}

function importSurveyPointsFromToolspace() {
  const input = $('filePoints');
  if (!input) {
    setStatus('No se encontró el selector de archivos de puntos.');
    return;
  }
  input.click();
}

function getSurveyPointEditorGroup() {
  const key = $('surveyPointEditorGroup')?.value;
  return surveyPointGroups.find(group => group.key === key) || null;
}

function getSurveyPointEditorDraftMap(group) {
  if (!surveyPointEditorDrafts.has(group.key)) {
    surveyPointEditorDrafts.set(group.key, new Map());
  }
  return surveyPointEditorDrafts.get(group.key);
}

function getSurveyPointEditorValues(group, index) {
  const point = group.points[index];
  const swapAxes = Boolean(modelOrigin?.xIsNorthing);
  const existing = {
    id: String(point.id ?? ''),
    easting: String(swapAxes ? point.y : point.x),
    northing: String(swapAxes ? point.x : point.y),
    elevation: String(point.z),
    description: String(point.description ?? '')
  };
  return {
    ...existing,
    ...getSurveyPointEditorDraftMap(group).get(index)
  };
}

function getSurveyPointEditorOriginalValues(group, index) {
  const point = group.points[index];
  const swapAxes = Boolean(modelOrigin?.xIsNorthing);
  return {
    id: String(point.id ?? ''),
    easting: String(swapAxes ? point.y : point.x),
    northing: String(swapAxes ? point.x : point.y),
    elevation: String(point.z),
    description: String(point.description ?? '')
  };
}

function storeSurveyPointEditorPage() {
  const group = surveyPointGroups.find(item =>
    item.key === surveyPointEditorRenderedGroupKey
  );
  const tbody = $('surveyPointEditorRows');
  if (!group || !tbody) return;
  const drafts = getSurveyPointEditorDraftMap(group);
  tbody.querySelectorAll('input[data-point-index][data-point-field]').forEach(input => {
    const index = Number(input.dataset.pointIndex);
    const field = input.dataset.pointField;
    if (!Number.isInteger(index) || !group.points[index] ||
        !['id', 'easting', 'northing', 'elevation', 'description'].includes(field)) return;
    const original = getSurveyPointEditorOriginalValues(group, index);
    const draft = drafts.get(index) || { ...original };
    draft[field] = input.value;
    const changed = Object.keys(original).some(key => draft[key] !== original[key]);
    if (changed) drafts.set(index, draft);
    else drafts.delete(index);
  });
}

function renderSurveyPointEditorPage(storePage = true) {
  if (storePage) storeSurveyPointEditorPage();
  const group = getSurveyPointEditorGroup();
  const tbody = $('surveyPointEditorRows');
  if (!group || !tbody) return;
  const query = surveyPointEditorSearch.trim().toLocaleLowerCase();
  const matches = [];
  group.points.forEach((point, index) => {
    const values = getSurveyPointEditorValues(group, index);
    if (!query ||
        `${values.id} ${values.description}`.toLocaleLowerCase().includes(query)) {
      matches.push({ index, values });
    }
  });
  const pageCount = Math.max(1, Math.ceil(matches.length / SURVEY_POINT_EDITOR_PAGE_SIZE));
  surveyPointEditorPage = Math.max(0, Math.min(surveyPointEditorPage, pageCount - 1));
  const start = surveyPointEditorPage * SURVEY_POINT_EDITOR_PAGE_SIZE;
  const visible = matches.slice(start, start + SURVEY_POINT_EDITOR_PAGE_SIZE);
  const fieldLabels = {
    id: 'Punto',
    easting: 'Este',
    northing: 'Norte',
    elevation: 'Cota',
    description: 'Descripción'
  };
  tbody.replaceChildren();
  visible.forEach(({ index, values }) => {
    const row = document.createElement('tr');
    ['id', 'easting', 'northing', 'elevation', 'description'].forEach(field => {
      const cell = document.createElement('td');
      const input = document.createElement('input');
      input.type = 'text';
      input.value = values[field];
      input.dataset.pointIndex = String(index);
      input.dataset.pointField = field;
      input.setAttribute('aria-label', `${fieldLabels[field]} del punto ${values.id || index + 1}`);
      if (field === 'easting' || field === 'northing' || field === 'elevation') {
        input.inputMode = 'decimal';
      }
      cell.append(input);
      row.append(cell);
    });
    tbody.append(row);
  });
  $('surveyPointEditorSummary').textContent =
    `${group.name} · ${group.points.length} puntos. Los cambios se aplican al guardar.`;
  $('surveyPointEditorPageInfo').textContent = matches.length
    ? `Puntos ${start + 1}–${start + visible.length} de ${matches.length}`
    : 'No hay puntos que coincidan con la búsqueda.';
  $('surveyPointEditorPrevious').disabled = surveyPointEditorPage === 0;
  $('surveyPointEditorNext').disabled = surveyPointEditorPage >= pageCount - 1;
  $('surveyPointEditorStatus').textContent =
    'Las coordenadas deben ser números finitos; puedes usar punto o coma decimal.';
  surveyPointEditorRenderedGroupKey = group.key;
}

function openSurveyPointEditor(initialGroup = null) {
  if (!surveyPointGroups.length) {
    setStatus('Importa puntos topográficos antes de abrir el editor.');
    return;
  }
  const dialog = $('surveyPointEditorDialog');
  const selector = $('surveyPointEditorGroup');
  selector.replaceChildren();
  surveyPointGroups.forEach(group => {
    const option = document.createElement('option');
    option.value = group.key;
    option.textContent = `${group.name} · ${group.points.length} puntos`;
    selector.append(option);
  });
  selector.value = initialGroup?.key || surveyPointGroups[0].key;
  surveyPointEditorPage = 0;
  surveyPointEditorSearch = '';
  surveyPointEditorDrafts.clear();
  $('surveyPointEditorSearch').value = '';
  $('surveyPointEditorRows').replaceChildren();
  surveyPointEditorRenderedGroupKey = null;
  $('surveyPointEditorStatus').textContent = '';
  renderSurveyPointEditorPage(false);
  if (!dialog.open) dialog.showModal();
}

function getSurveyPointStyleDialogSource() {
  const scope = $('surveyPointStyleScope')?.value;
  if (!scope || scope === 'all') return null;
  return surveyPointGroups.find(group => group.key === scope) || null;
}

function syncSurveyPointStyleDialog() {
  const group = getSurveyPointStyleDialogSource();
  const style = normalizeSurveyPointStyle(group?.style || DEFAULT_SURVEY_POINT_STYLE);
  $('surveyPointMarkerStyle').value = style.markerStyle;
  $('surveyPointLabelStyle').value = style.labelStyle;
  $('surveyPointShrinkOnZoom').checked = style.shrinkOnZoom;
  $('surveyPointMarkerColor').value = style.markerColor;
  $('surveyPointIdColor').value = style.idColor;
  $('surveyPointElevationColor').value = style.elevationColor;
  $('surveyPointDescriptionColor').value = style.descriptionColor;
}

function openSurveyPointStyleDialog(initialGroup = null, allGroups = false) {
  if (!surveyPointGroups.length) {
    setStatus('Importa puntos topográficos antes de configurar sus estilos.');
    return;
  }
  const selector = $('surveyPointStyleScope');
  selector.replaceChildren();
  const allOption = document.createElement('option');
  allOption.value = 'all';
  allOption.textContent = `Todos los grupos · ${surveyPointGroups.length}`;
  selector.append(allOption);
  surveyPointGroups.forEach(group => {
    const option = document.createElement('option');
    option.value = group.key;
    option.textContent = `${group.name} · ${group.points.length} puntos`;
    selector.append(option);
  });
  selector.value = allGroups ? 'all' : initialGroup?.key || surveyPointGroups[0].key;
  syncSurveyPointStyleDialog();
  $('surveyPointStyleDialog').showModal();
}

function applySurveyPointStyleDialog() {
  const style = normalizeSurveyPointStyle({
    markerStyle: $('surveyPointMarkerStyle').value,
    labelStyle: $('surveyPointLabelStyle').value,
    shrinkOnZoom: $('surveyPointShrinkOnZoom').checked,
    markerColor: $('surveyPointMarkerColor').value,
    idColor: $('surveyPointIdColor').value,
    elevationColor: $('surveyPointElevationColor').value,
    descriptionColor: $('surveyPointDescriptionColor').value
  });
  const scope = $('surveyPointStyleScope').value;
  const selectedGroups = scope === 'all'
    ? surveyPointGroups
    : surveyPointGroups.filter(group => group.key === scope);
  selectedGroups.forEach(group => applySurveyPointStyle(group, style));
  renderToolspace();
  $('surveyPointStyleDialog').close();
  setStatus(`Estilos aplicados a ${selectedGroups.length} grupo${selectedGroups.length === 1 ? '' : 's'} de puntos.`);
}

function openAlignmentStyleDialog(initialKey = null) {
  const selector = $('alignmentStyleScope');
  selector.replaceChildren();
  const allOption = document.createElement('option');
  allOption.value = 'alignment:all';
  allOption.textContent = 'Todos los alineamientos';
  selector.append(allOption);
  const activeKey = getAlignmentToolspaceKey(activeAlignment);
  if (activeKey) {
    const activeOption = document.createElement('option');
    activeOption.value = activeKey;
    activeOption.textContent = activeAlignment?.name || 'Alineamiento activo';
    selector.append(activeOption);
  }
  selector.value = initialKey || activeKey || 'alignment:all';
  const style = alignmentStyleForKey(selector.value);
  $('alignmentStyleColor').value = style.color;
  $('alignmentStyleLineType').value = style.lineType;
  $('alignmentStyleWidth').value = String(style.lineWidth);
  const labelStyle = alignmentLabelStyleForKey(selector.value);
  $('alignmentLabelInterval').value = String(labelStyle.interval);
  $('alignmentLabelOffset').value = String(labelStyle.offset);
  $('alignmentLabelColor').value = labelStyle.color;
  $('alignmentLabelsVisible').checked = labelStyle.visible;
  $('alignmentStyleDialog').showModal();
}

function applyAlignmentStyleDialog() {
  const width = Number($('alignmentStyleWidth').value);
  if (!Number.isFinite(width) || width < 1 || width > 20) {
    setStatus('El grosor del alineamiento debe estar entre 1 y 20 px.');
    return;
  }
  const style = normalizeAlignmentStyle({
    color: $('alignmentStyleColor').value,
    lineType: $('alignmentStyleLineType').value,
    lineWidth: width
  });
  const scope = $('alignmentStyleScope').value;
  alignmentStyleSettings.set(scope, style);
  const labelInterval = Number($('alignmentLabelInterval').value);
  const labelOffset = Number($('alignmentLabelOffset').value);
  if (!Number.isFinite(labelInterval) || labelInterval < 1 || labelInterval > 1000 ||
      !Number.isFinite(labelOffset) || labelOffset < 0 || labelOffset > 1000) {
    setStatus('El intervalo debe estar entre 1 y 1000 m y el desfase entre 0 y 1000 m.');
    return;
  }
  alignmentLabelSettings.set(scope, normalizeAlignmentLabelStyle({
    interval: labelInterval,
    offset: labelOffset,
    color: $('alignmentLabelColor').value,
    visible: $('alignmentLabelsVisible').checked
  }));
  if (scope === 'alignment:all') {
    drive.setLineStyle(style);
    importedAlignmentLines.forEach(line => applyAlignmentLineStyle(line, style));
  } else if (scope === getAlignmentToolspaceKey(activeAlignment)) {
    applyAlignmentStyleToActive();
  }
  renderToolspace();
  if (activeAlignment && activePath.length > 1) {
    rebuildAlignmentLabels(activePath);
  }
  $('alignmentStyleDialog').close();
  setStatus(`Estilo aplicado al alineamiento${scope === 'alignment:all' ? 's' : ''}.`);
}

function updateSurveyPointCloud(group) {
  const origin = group.origin;
  const exaggeration = Number.parseFloat($('vertExag')?.value) || 1;
  const positions = new Float32Array(group.points.length * 3);
  group.points.forEach((point, index) => {
    positions[index * 3] = point.x - origin.x;
    positions[index * 3 + 1] = (point.z - origin.elevation) * exaggeration;
    positions[index * 3 + 2] = point.y - origin.y;
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.computeBoundingSphere();
  group.object.geometry.dispose();
  group.object.geometry = geometry;
  group.object.updateMatrixWorld(true);
  rebuildSurveyPointLabels(group);
}

function persistSurveyPointGroup(group) {
  const contents = `Punto,Este,Norte,Cota,Descripcion\r\n${group.points.map(point => {
    const swapAxes = Boolean(modelOrigin?.xIsNorthing);
    return [
      point.id,
      swapAxes ? point.y : point.x,
      swapAxes ? point.x : point.y,
      point.z,
      point.description
    ].map(quoteSurveyCsvField).join(',');
  }).join('\r\n')}`;
  const updatedFile = new File([contents], group.fileName, { type: 'text/csv;charset=utf-8' });
  const files = projectFiles(currentProjectFiles.filePoints);
  const fileIndex = files.findIndex(file => file === group.file);
  if (fileIndex >= 0) files[fileIndex] = updatedFile;
  else files.push(updatedFile);
  currentProjectFiles = { ...currentProjectFiles, filePoints: files };
  group.file = updatedFile;
}

async function rebuildSurveyTinMeshesForGroups(editedGroups) {
  const editedKeys = new Set(editedGroups.map(group => group.key));
  const existingMeshes = [terrainMesh, ...retainedTerrainMeshes]
    .filter((mesh, index, meshes) =>
      mesh && meshes.indexOf(mesh) === index &&
      mesh.userData?.source === 'Survey Points TIN' &&
      mesh.userData.surveyPointGroupKeys?.some(key => editedKeys.has(key))
    );
  if (!existingMeshes.length) return 0;

  const replacements = [];
  try {
    for (const oldMesh of existingMeshes) {
      const keys = oldMesh.userData.surveyPointGroupKeys;
      const groups = surveyPointGroups.filter(group => keys.includes(group.key));
      const points = groups.flatMap(group => group.points);
      const result = await surveyWorkerRequest({
        action: 'triangulate',
        points: points.map(({ id, x, y, z, description }) =>
          ({ id, x, y, z, description })
        )
      });
      const replacement = surfaceToMesh({
        name: oldMesh.name,
        points: result.points,
        faces: result.faces
      }, Number.parseFloat($('vertExag')?.value) || 1, modelOrigin, { terrainTexture: true });
      const key = getSurfaceToolspaceKey(oldMesh);
      replacement.name = oldMesh.name;
      replacement.userData.source = 'Survey Points TIN';
      replacement.userData.surveyPointGroupKeys = keys.slice();
      replacement.userData.toolspaceKey = key;
      ['materialPreset', 'materialColorOverride', 'materialDescription'].forEach(property => {
        if (oldMesh.userData[property] !== undefined) {
          replacement.userData[property] = oldMesh.userData[property];
        }
      });
      replacements.push({ oldMesh, replacement, key });
    }
  } catch (error) {
    replacements.forEach(({ replacement }) => {
      replacement.geometry?.dispose();
      if (Array.isArray(replacement.material)) replacement.material.forEach(material => material.dispose());
      else replacement.material?.dispose();
    });
    throw error;
  }

  let selectedReplacement = null;
  replacements.forEach(({ oldMesh, replacement, key }) => {
    const wasActive = oldMesh === terrainMesh;
    const wasSelected = selectedObject === oldMesh;
    const oldGrid = oldMesh.userData.toolspaceGrid || (wasActive ? terrainGrid : null);
    if (wasSelected) clearSelection();
    if (wasActive) {
      setTerrain(replacement, createSurfaceSampler(replacement));
      retainedTerrainMeshes.delete(oldMesh);
      terrainSamplers.delete(oldMesh);
    } else {
      retainedTerrainMeshes.delete(oldMesh);
      terrainSamplers.delete(oldMesh);
      scene.remove(oldMesh);
      addRetainedTerrainMesh(replacement);
    }
    if (oldGrid) {
      scene.remove(oldGrid);
      oldGrid.geometry?.dispose();
      if (Array.isArray(oldGrid.material)) oldGrid.material.forEach(material => material.dispose());
      else oldGrid.material?.dispose();
      retainedTerrainGrids.delete(oldGrid);
      if (terrainGrid === oldGrid) terrainGrid = null;
    }
    scene.remove(oldMesh);
    oldMesh.geometry?.dispose();
    if (Array.isArray(oldMesh.material)) oldMesh.material.forEach(material => material.dispose());
    else oldMesh.material?.dispose();
    if (toolspaceLockedEntries.has(key)) toolspaceLockedEntries.set(key, replacement);
    if (wasSelected) selectedReplacement = replacement;
  });
  if (selectedReplacement) selectObject(selectedReplacement);
  applySurfaceRenderingSettings();
  applyToolspaceVisibilityOverrides();
  renderToolspace();
  return replacements.length;
}

async function saveSurveyPointEditorChanges() {
  storeSurveyPointEditorPage();
  const editedGroups = [];
  const pendingChanges = [];
  const failures = [];
  const swapAxes = Boolean(modelOrigin?.xIsNorthing);
  for (const group of surveyPointGroups) {
    const drafts = surveyPointEditorDrafts.get(group.key);
    if (!drafts?.size) continue;
    const changes = [];
    for (const [index, draft] of drafts) {
      const parseCoordinate = value => {
        const normalized = String(value).trim().replace(',', '.');
        const result = Number(normalized);
        return normalized && Number.isFinite(result) ? result : null;
      };
      const easting = parseCoordinate(draft.easting);
      const northing = parseCoordinate(draft.northing);
      const elevation = parseCoordinate(draft.elevation);
      if (easting === null || northing === null || elevation === null) {
        failures.push(`Punto ${draft.id || index + 1}: Este, Norte y Cota deben ser números finitos.`);
        break;
      }
      changes.push({
        index,
        point: {
          ...group.points[index],
          id: draft.id.trim() || group.points[index].id,
          x: swapAxes ? northing : easting,
          y: swapAxes ? easting : northing,
          z: elevation,
          description: draft.description
        }
      });
    }
    if (failures.length) break;
    if (changes.length) {
      pendingChanges.push({ group, changes });
      editedGroups.push(group);
    }
  }
  if (failures.length) {
    $('surveyPointEditorStatus').textContent = failures[0];
    return;
  }
  if (!editedGroups.length) {
    $('surveyPointEditorDialog').close();
    setStatus('No hay cambios en los puntos para guardar.');
    return;
  }

  pendingChanges.forEach(({ group, changes }) => {
    changes.forEach(({ index, point }) => { group.points[index] = point; });
  });
  editedGroups.forEach(group => {
    updateSurveyPointCloud(group);
    persistSurveyPointGroup(group);
  });
  const affectedTinMeshes = [terrainMesh, ...retainedTerrainMeshes]
    .filter(mesh => mesh?.userData?.source === 'Survey Points TIN' &&
      mesh.userData.surveyPointGroupKeys?.some(key =>
        editedGroups.some(group => group.key === key)
      ));
  let updatedTinCount = 0;
  try {
    updatedTinCount = await rebuildSurveyTinMeshesForGroups(editedGroups);
  } catch (error) {
    affectedTinMeshes.forEach(mesh => { mesh.userData.pointsOutOfDate = true; });
    renderToolspace();
    $('surveyPointEditorStatus').textContent =
      `Los puntos se guardaron, pero no se pudo actualizar el TIN: ${error.message}`;
    setStatus(`Puntos actualizados. Una superficie TIN quedó desactualizada: ${error.message}`);
    return;
  }
  surveyPointEditorDrafts.clear();
  renderToolspace();
  $('surveyPointEditorDialog').close();
  setStatus(`Se actualizaron puntos en ${editedGroups.length} grupo${editedGroups.length === 1 ? '' : 's'}${updatedTinCount ? ` y ${updatedTinCount} superficie${updatedTinCount === 1 ? '' : 's'} TIN` : ''}. Guarda el proyecto para conservar los cambios.`);
}

async function createSurveyTinFromPointGroups(groups = surveyPointGroups) {
  const selectedGroups = Array.from(groups || []);
  const points = selectedGroups.flatMap(group => group.points);
  if (points.length < 3) {
    setStatus('Importa al menos 3 puntos con posiciones XY distintas para crear un TIN.');
    return;
  }
  const button = $('ribbonCreateTinFromPoints');
  if (button) button.disabled = true;
  try {
    setStatus(`Triangulando ${points.length} puntos topográficos...`);
    await new Promise(resolve => setTimeout(resolve, 0));
    const result = await surveyWorkerRequest({
      action: 'triangulate',
      points: points.map(({ id, x, y, z, description }) => ({ id, x, y, z, description }))
    });
    const sourceNames = selectedGroups.map(group => group.name).join(', ');
    const name = selectedGroups.length === 1
      ? `TIN - ${selectedGroups[0].name}`
      : `TIN - Puntos importados (${selectedGroups.length} grupos)`;
    const surface = {
      name,
      points: result.points,
      faces: result.faces
    };
    const mesh = surfaceToMesh(
      surface,
      Number.parseFloat($('vertExag')?.value) || 1,
      modelOrigin,
      { terrainTexture: true }
    );
    mesh.userData.source = 'Survey Points TIN';
    mesh.userData.surveyPointGroupKeys = selectedGroups.map(group => group.key);
    if (terrainMesh && !terrainMesh.userData?.placeholder) {
      addRetainedTerrainMesh(mesh);
    } else {
      setTerrain(mesh, createSurfaceSampler(mesh));
    }
    showBBox(mesh);
    fitCameraToBox(visibleSceneBounds());
    renderToolspace();
    const duplicateNote = result.duplicates
      ? `; ${result.duplicates} posiciones XY repetidas omitidas`
      : '';
    setStatus(`Superficie "${name}" creada con ${result.points.length} puntos y ${result.faces.length} triángulos${duplicateNote}. Fuente: ${sourceNames}.`);
  } catch (error) {
    setStatus(`No se pudo crear la superficie TIN: ${error.message}`);
  } finally {
    syncSurveyPointControls();
  }
}

function showDiag(data) {
  const el = $('diagInfo');
  if (!el) return;
  let html = '';
  
  // Detect specific line types from LandXML
  const lineTypes = {
    corte: 0,
    relleno: 0,
    banquetas: 0,
    agua: 0
  };
  
  if (data.polylines) {
    data.polylines.forEach(pl => {
      const layerLower = (pl.layer || '').toLowerCase();
      // Detect cut lines
      if (/corte|cut|excavation|terremoto/i.test(layerLower)) lineTypes.corte++;
      // Detect fill lines  
      if (/relleno|fill|embankment|terraplen/i.test(layerLower)) lineTypes.relleno++;
      // Detect sidewalk/banqueta lines
      if (/banqueta|sidewalk|berm|andén/i.test(layerLower)) lineTypes.banquetas++;
      // Detect water flow lines
      if (/agua|water|flujo|flow|cuneta|ditch|río|river/i.test(layerLower)) lineTypes.agua++;
    });
  }
  
  if (data.surfaces) {
    html += '<b>Superficies:</b><br>';
    Object.entries(data.surfaces).forEach(([layer, faces]) => {
      html += `&nbsp;&nbsp;${layer}: ${faces.length} caras<br>`;
    });
  }
  if (data.polylines) {
    html += '<b>Polilíneas:</b><br>';
    const byLayer = {};
    data.polylines.forEach(pl => { byLayer[pl.layer] = (byLayer[pl.layer]||0)+1; });
    Object.entries(byLayer).forEach(([l, n]) => { html += `&nbsp;&nbsp;${l}: ${n}<br>`; });
    
    // Show specific line type counts
    html += `<br><b>Líneas Detectadas:</b><br>`;
    html += `&nbsp;&nbsp;<span style="color: #b77d54">Corte:</span> ${lineTypes.corte} líneas<br>`;
    html += `&nbsp;&nbsp;<span style="color: #879a68">Relleno:</span> ${lineTypes.relleno} líneas<br>`;
    html += `&nbsp;&nbsp;<span style="color: #4f9b9b">Banquetas:</span> ${lineTypes.banquetas} líneas<br>`;
    html += `&nbsp;&nbsp;<span style="color: #168c9b">Agua / Flujo:</span> ${lineTypes.agua} líneas<br>`;
  }
  if (data.lines) {
    html += `<b>Líneas:</b> ${data.lines.length}<br>`;
  }
  if (data.points) {
    html += `<b>Puntos:</b> ${data.points.length}<br>`;
  }
  el.innerHTML = html;
  
  // Store surface data globally for later use
  activeSurfaceData = data;
  
  // Update InfraWorks-style materials summary
  updateMaterialsSummary(data);
  // Update cross-section info (will be updated when station is selected)
  updateCrossSectionInfo();
}
function showBBox(mesh) {
  const box = mesh.userData?.mainBox
    ? mesh.userData.mainBox.clone()
    : new THREE.Box3().setFromObject(mesh);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  updateLightingForBox(box);
  const real = realModelCenter(center);
  const islands = mesh.userData?.islandCount || 0;
  const islandNote = islands
    ? ` | ${islands} área(s) separada(s) a ${(mesh.userData.islandDistance / 1000).toFixed(1)} km`
    : '';
  const info = `Dimensiones reales: ${size.x.toFixed(1)} x ${(size.y / CONFIG.vertExag).toFixed(1)} x ${size.z.toFixed(1)} m | Coordenadas (E, N, Z): ${real.easting.toFixed(3)}, ${real.northing.toFixed(3)}, ${real.elevation.toFixed(3)}${islandNote}`;
  const el = $('bboxInfo');
  if (el) el.textContent = info;
}

function surfaceLoadSummary(surface, mesh) {
  const filtered = mesh.userData.filteredTriangles || 0;
  const filterNote = filtered ? `; ${filtered} triángulos largos filtrados` : '';
  return `Superficie "${surface.name}" (${surface.points.length} pts${filterNote})`;
}

function isGradingSurfaceName(name) {
  const value = String(name || '');
  return /(?:explanaci[oó]n|plataforma|grading|grade|terrapl[eé]n|subrasante|relleno|desmonte|finished\s*ground|existing\s*ground)/i
    .test(value) || /(?:^|[\s_-])(?:eg|fg|tn)(?:$|[\s_-])/i.test(value);
}

function isGradingSurface(surface) {
  if (surface?.isGradingSurface) return true;
  return isGradingSurfaceName([
    surface?.name,
    surface?.description,
    surface?.type,
    surface?.layer,
    surface?.state
  ].filter(Boolean).join(' '));
}

function createSurfaceSampler(mesh) {
  const raycaster = new THREE.Raycaster();
  const sampleMesh = new THREE.Mesh(mesh.geometry, mesh.material);
  const sampleNullable = (x, z) => {
    raycaster.set(new THREE.Vector3(x, 10000, z), new THREE.Vector3(0, -1, 0));
    const hits = raycaster.intersectObject(sampleMesh);
    if (hits.length > 0) return hits[0].point.y;
    return null;
  };
  const sample = (x, z) => sampleNullable(x, z) ?? 0;
  sample.sampleNullable = sampleNullable;
  return sample;
}
function applyFarAreaVisibility(show) {
  const meshes = [terrainMesh, ...retainedTerrainMeshes];
  try {
    if (corridorMesh) meshes.push(corridorMesh);
    if (corridorGapUnderlay) meshes.push(corridorGapUnderlay);
    corridorComponents.forEach(component => {
      if (component?.mesh) meshes.push(component.mesh);
    });
  } catch (error) {
    // El estado del corredor aún no existe durante el arranque.
  }
  meshes.forEach(mesh => {
    if (!mesh?.geometry) return;
    const total = mesh.userData?.totalIndexCount;
    const main = mesh.userData?.mainIndexCount;
    if (!total || !main) return;
    mesh.geometry.setDrawRange(0, show ? total : main);
  });
}

function setTerrain(mesh, heightFn, imported = true) {
  if (terrainMesh && terrainMesh !== mesh) {
    if (!terrainSamplers.has(terrainMesh) && typeof getTerrainHeight.sampleNullable === 'function') {
      terrainSamplers.set(terrainMesh, getTerrainHeight);
    }
    terrainMesh.userData.toolspaceImported = hasImportedSurface;
    retainedTerrainMeshes.add(terrainMesh);
  }
  if (terrainGrid) {
    if (terrainMesh) terrainMesh.userData.toolspaceGrid = terrainGrid;
    terrainGrid.visible = false;
    retainedTerrainGrids.add(terrainGrid);
  }
  satelliteRequestId++;
  if (satelliteOverlay && satelliteOverlay.mesh !== mesh) restoreSatelliteOverlay();
  terrainMesh = mesh;
  hasImportedSurface = imported;
  terrainMesh.userData.toolspaceImported = imported;
  scene.add(terrainMesh);
  getSurfaceToolspaceKey(mesh);
  const box = mesh.userData?.mainBox
    ? mesh.userData.mainBox.clone()
    : new THREE.Box3().setFromObject(mesh);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  updateLightingForBox(box);
  const gridSize = Math.max(size.x, size.z) * 1.12;
  terrainGrid = new THREE.GridHelper(
    gridSize,
    Math.max(10, Math.min(40, Math.round(gridSize / 5))),
    0x91a85d,
    0x64785a
  );
  terrainGrid.position.set(center.x, box.min.y - Math.max(size.y * 0.04, 1), center.z);
  terrainGrid.material.transparent = true;
  terrainGrid.material.opacity = 0.32;
  terrainGrid.material.depthWrite = false;
  terrainGrid.visible = !mesh.userData.source && !/corredor|corridor/i.test(mesh.name || '');
  terrainMesh.userData.toolspaceGrid = terrainGrid;
  scene.add(terrainGrid);
  applyFarAreaVisibility($('chkFarAreas')?.checked ?? false);
  if (heightFn) {
    terrainSamplers.set(mesh, heightFn);
    getTerrainHeight = heightFn;
  }
  updateSkyForBox(box);
  if ($('chkSatelliteImagery')?.checked) refreshSatelliteOverlay();
  applySurfaceRenderingSettings();
  renderToolspace();
}

function addRetainedTerrainMesh(mesh) {
  mesh.userData.toolspaceImported = true;
  retainedTerrainMeshes.add(mesh);
  terrainSamplers.set(mesh, createSurfaceSampler(mesh));
  scene.add(mesh);
  getSurfaceToolspaceKey(mesh);
  mesh.material.needsUpdate = true;
}

function loadLandXMLSurfaces(surfaces, origin, preserveActiveSurface = false) {
  const loaded = [];
  const orderedSurfaces = (surfaces || []).slice();
  if (!preserveActiveSurface || !terrainMesh) {
    orderedSurfaces.sort((a, b) =>
      Number(/corredor|corridor/i.test(a.name || '')) -
      Number(/corredor|corridor/i.test(b.name || ''))
    );
  }
  let hasPrimarySurface = Boolean(preserveActiveSurface && terrainMesh);
  orderedSurfaces.forEach(surface => {
    const mesh = surfaceToMesh(surface, CONFIG.vertExag, origin, {
      terrainTexture: !/corredor|corridor|^top$/i.test(surface.name)
    });
    mesh.userData.isGradingSurface = isGradingSurface(surface);
    if (hasPrimarySurface) {
      addRetainedTerrainMesh(mesh);
    } else {
      setTerrain(mesh, createSurfaceSampler(mesh));
      hasPrimarySurface = true;
      showBBox(mesh);
    }
    loaded.push({ surface, mesh });
  });
  if (loaded.length) {
    applySurfaceRenderingSettings();
    renderToolspace();
  }
  return loaded;
}

function landXMLPointToScene(point, origin) {
  return new THREE.Vector3(
    point.x - origin.x,
    (point.z - origin.elevation) * CONFIG.vertExag,
    point.y - origin.y
  );
}

function entityProperties(properties) {
  return Object.fromEntries(
    Object.entries(properties).filter(([, value]) =>
      value !== undefined && value !== null && value !== ''
    )
  );
}

function loadLandXMLFeatureLines(featureLines, origin) {
  const loaded = [];
  (featureLines || []).forEach((feature, index) => {
    const points = feature.points.map(point => landXMLPointToScene(point, origin));
    if (points.length < 2) return;
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    const material = new THREE.LineBasicMaterial({
      color: 0x00a9c7,
      transparent: true,
      opacity: 0.95
    });
    const line = new THREE.Line(geometry, material);
    line.name = feature.name || `Feature Line ${index + 1}`;
    line.userData.source = 'LandXML Feature Line';
    line.userData.toolspaceKey = `feature-line:${index + 1}:${toolspaceToken(line.name)}`;
    line.userData.properties = entityProperties({
      Nombre: feature.name,
      Descripcion: feature.description,
      Tipo: feature.type,
      Capa: feature.layer,
      'Numero de vertices': points.length
    });
    scene.add(line);
    importedFeatureLines.push(line);
    loaded.push(line);
  });
  return loaded;
}

function loadLandXMLSolids(solids, origin) {
  const loaded = [];
  (solids || []).forEach((solid, index) => {
    const mesh = surfaceToMesh(
      {
        name: solid.name,
        points: solid.points,
        faces: solid.faces,
        hasHiddenFaces: true
      },
      CONFIG.vertExag,
      origin,
      { terrainTexture: false }
    );
    mesh.userData.source = 'LandXML Solid';
    mesh.userData.toolspaceKey = `solid:${index + 1}:${toolspaceToken(solid.name)}`;
    mesh.userData.properties = entityProperties({
      Nombre: solid.name,
      Descripcion: solid.description,
      Tipo: solid.type,
      Capa: solid.layer,
      'Numero de puntos': solid.points.length,
      'Numero de caras': solid.faces.length
    });
    scene.add(mesh);
    importedSolids.push(mesh);
    loaded.push(mesh);
  });
  return loaded;
}

function loadLandXMLPipeNetworks(pipeNetworks, origin) {
  const loaded = [];
  (pipeNetworks || []).forEach((network, networkIndex) => {
    const root = new THREE.Group();
    root.name = network.name || `Pipe Network ${networkIndex + 1}`;
    root.userData.source = 'LandXML Pipe Network';
    root.userData.toolspaceKey =
      `pipe-network:${networkIndex + 1}:${toolspaceToken(root.name)}`;
    root.userData.properties = entityProperties({
      Nombre: network.name,
      Descripcion: network.description,
      Tipo: network.type,
      'Numero de tuberias': network.pipes.length,
      'Numero de estructuras': network.structures.length
    });
    network.pipes.forEach((pipe, pipeIndex) => {
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([
          landXMLPointToScene(pipe.start, origin),
          landXMLPointToScene(pipe.end, origin)
        ]),
        new THREE.LineBasicMaterial({
          color: 0x2aaee9,
          transparent: true,
          opacity: 0.95
        })
      );
      line.name = pipe.name || `Pipe ${pipeIndex + 1}`;
      line.userData.source = 'LandXML Pipe';
      line.userData.toolspaceOwnerKey = root.userData.toolspaceKey;
      line.userData.properties = entityProperties({
        Nombre: pipe.name,
        Tipo: pipe.type,
        Tamano: pipe.size,
        Material: pipe.material,
        Pendiente: pipe.slope,
        Longitud: pipe.length,
        'Invert aguas arriba': pipe.upstreamInvert,
        'Invert aguas abajo': pipe.downstreamInvert
      });
      root.add(line);
    });
    network.structures.forEach((structure, structureIndex) => {
      const position = landXMLPointToScene(structure, origin);
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.45, 12, 8),
        new THREE.MeshStandardMaterial({
          color: 0x84c5e8,
          roughness: 0.72,
          metalness: 0.12
        })
      );
      mesh.name = structure.name || `Structure ${structureIndex + 1}`;
      mesh.position.copy(position);
      mesh.userData.source = 'LandXML Structure';
      mesh.userData.toolspaceOwnerKey = root.userData.toolspaceKey;
      mesh.userData.properties = entityProperties({
        Nombre: structure.name,
        Tipo: structure.type,
        'Cota corona': structure.rimElevation,
        'Cota de sumidero': structure.sumpElevation,
        'Cota invert': structure.invertElevation,
        'Este': structure.x,
        'Norte': structure.y,
        'Cota': structure.z
      });
      root.add(mesh);
    });
    scene.add(root);
    importedPipeNetworks.push(root);
    loaded.push(root);
  });
  return loaded;
}

function loadLandXMLEntities(data, origin) {
  const featureLines = loadLandXMLFeatureLines(data.featureLines, origin);
  const solids = loadLandXMLSolids(data.solids, origin);
  const pipeNetworks = loadLandXMLPipeNetworks(data.pipeNetworks, origin);
  return { featureLines, solids, pipeNetworks };
}

function clearTerrain() {
  satelliteRequestId++;
  restoreSatelliteOverlay();
  disposeCorridorGapUnderlay();
  const meshes = new Set([...retainedTerrainMeshes, terrainMesh].filter(Boolean));
  meshes.forEach(mesh => {
    if (mesh.userData.untrimmedGeometry &&
      mesh.userData.untrimmedGeometry !== mesh.geometry) {
      mesh.userData.untrimmedGeometry.dispose();
    }
    scene.remove(mesh);
    mesh.geometry.dispose();
    mesh.material.dispose();
  });
  retainedTerrainMeshes.clear();
  terrainMesh = null;
  const grids = new Set([...retainedTerrainGrids, terrainGrid].filter(Boolean));
  grids.forEach(grid => {
    scene.remove(grid);
    grid.geometry.dispose();
    grid.material.dispose();
  });
  retainedTerrainGrids.clear();
  terrainGrid = null;
  hasImportedSurface = false;
  getTerrainHeight = () => 0;
  applySurfaceRenderingSettings();
  renderToolspace();
}

// Escena inicial vacía hasta que el usuario cargue sus archivos.

// ---------- Helpers ----------
function createBox(w, h, d, color) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.7 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

// ---------- Objetos base ----------
function populateScene() {
  // Escenario limpio: los objetos se cargan desde archivos reales (glTF/LandXML)
}
populateScene();

// ---------- Vegetacion y trafico ----------
let roadsideTrees = [];
let roadsideTreeSpecies = null;
let roadsideTreeBuildId = 0;
const roadsideTreeLods = new WeakMap();
let trafficVehicles = [];
let trafficCameraMode = 'none';
let trafficCameraTargetId = '';
let trafficConfigs = [];
let vehiclePlacementDrafts = [];
let trafficBuildDiagnostic = '';
let trafficPaused = true;
const vehicleMonitorToken = new URLSearchParams(window.location.search).get('vehicleMonitor');
const vehicleMonitorMode = Boolean(vehicleMonitorToken && 'BroadcastChannel' in window);
const vehicleMonitorChannel = vehicleMonitorMode
  ? new BroadcastChannel(`kamino360-vehicle-monitor:${vehicleMonitorToken}`)
  : null;
const vehicleMonitorChannels = new Map();
let vehicleMonitorLastBroadcast = 0;
let vehicleMonitorSceneReady = false;
if (vehicleMonitorMode) document.body.classList.add('vehicle-monitor-mode');
const treeModelPromises = new Map();
let carModelPromise = null;
let gt500ModelPromise = null;
let truckWheelModelPromise = null;
let trafficBuildId = 0;
const trafficVehicleModelPromises = new Map();
let pickupRearFastenerGeometry = null;
let pickupRearFastenerMaterial = null;
let pickupRearFastenerWasherGeometry = null;
let pickupRearFastenerWasherMaterial = null;
const pickupWheelTextureCanvases = new WeakMap();
const carPaintOriginalMaterials = new WeakMap();
const vehiclePaintMaterials = new WeakMap();
let guardrailConfigs = [];
let guardrailGroups = [];
let roadsideAssetConfigs = [];
let roadsideAssetGroups = [];
let nextRoadsideAssetId = 1;

// Physical vehicle envelopes in meters; widths include mirrors where modeled.
const trafficVehicleSpecs = {
  car: { label: 'Automóvil de pasajeros (modelo genérico)', color: 0x9a0018, minimumSpacing: 4.5, dimensions: { width: 2.02, height: 1.5, length: 4.35 } },
  gt500: { label: 'Ford Mustang Shelby GT500', color: 0x17243a, minimumSpacing: 6.5, dimensions: { width: 2.1, height: 1.38, length: 4.83 } },
  pickup: { label: 'Nissan Frontier King Cab 2016 (pickup de cabina extendida)', color: 0x214f80, minimumSpacing: 6.5, dimensions: { width: 2.1, height: 1.78, length: 5.23 } },
  toyotaHilux: { label: 'Toyota Hilux', color: 0xb5b7b2, minimumSpacing: 6.5, dimensions: { width: 2.08, height: 1.82, length: 5.33 } },
  frontier2016: { label: 'Nissan Frontier King Cab 2016', color: 0x214f80, minimumSpacing: 6.5, dimensions: { width: 2.1, height: 1.78, length: 5.23 } },
  audiA7: { label: 'Audi A7 55 TFSI', color: 0xb8bdc2, minimumSpacing: 5.8, dimensions: { width: 2.14, height: 1.42, length: 4.97 } },
  baicBJ40: { label: 'BAIC BJ40', color: 0xf2f1e9, minimumSpacing: 6, dimensions: { width: 2.12, height: 1.86, length: 4.63 } },
  rangeRover2018: { label: 'Range Rover Sport 2018', color: 0x69757d, minimumSpacing: 6.5, dimensions: { width: 2.22, height: 1.8, length: 4.88 } },
  toyotaPrado: { label: 'Toyota Land Cruiser Prado', color: 0xaaa18e, minimumSpacing: 6.5, dimensions: { width: 2.12, height: 1.85, length: 4.84 } },
  fordRanger2024: { label: 'Ford Ranger 2024', color: 0x777e84, minimumSpacing: 6.5, dimensions: { width: 2.05, height: 1.9, length: 5.4 } },
  ambulanceChevrolet: { label: 'Ambulancia Chevrolet (modelo no especificado)', color: 0xf5f2e9, minimumSpacing: 7, dimensions: { width: 2.2, height: 2.7, length: 5.8 } },
  gmcSierra2500: { label: 'GMC Sierra 2500', color: 0x69757d, minimumSpacing: 7.5, dimensions: { width: 2.15, height: 2.05, length: 6.1 } },
  irizarI6: { label: 'Autobús interurbano Irizar i6', color: 0xf5f2e9, minimumSpacing: 13.2, dimensions: { width: 3, height: 3.75, length: 12.2 } },
  scaniaTouringBus: { label: 'Autobús interurbano Scania Touring', color: 0xf5f2e9, minimumSpacing: 13.5, dimensions: { width: 2.55, height: 3.75, length: 13.7 } },
  minibus: { label: 'Minibús de pasajeros (modelo genérico)', color: 0xe7bd38, minimumSpacing: 7.5, dimensions: { width: 2.71, height: 2.76, length: 7.4 } },
  bus: { label: 'Autobús de pasajeros (modelo genérico)', color: 0xffc20a, minimumSpacing: 13.2, dimensions: { width: 3.31, height: 3.83, length: 12.77 } },
  krazDumpTruck: { label: 'Camión volquete KrAZ', color: 0x3f714c, minimumSpacing: 12, dimensions: { width: 3, height: 3.4, length: 9.5 } },
  truck: { label: 'Camión de carga (modelo genérico)', color: 0x3f9257, minimumSpacing: 11, dimensions: { width: 3.2, height: 3.4, length: 10.31 } },
  van: { label: 'Vehículo tipo furgón (modelo genérico)', color: 0xd87928, minimumSpacing: 5.5, dimensions: { width: 2.5, height: 2.8, length: 5.42 } },
  lincolnMkx: { label: 'Lincoln MKX 2016', color: 0x59636a, minimumSpacing: 6, dimensions: { width: 2, height: 1.75, length: 4.82 } },
  caterpillar140H: { label: 'Motoniveladora Caterpillar 140H', color: 0xd5a62e, minimumSpacing: 14, dimensions: { width: 2.5, height: 3.3, length: 11.5 } },
  gmcK2500: { label: 'GMC K-2500', color: 0x8c4c30, minimumSpacing: 6.8, dimensions: { width: 2.05, height: 1.95, length: 5.5 } },
  gmcTyphoon: { label: 'GMC Typhoon 1992', color: 0x283341, minimumSpacing: 5.8, dimensions: { width: 1.95, height: 1.63, length: 4.58 } },
  krazMixer: { label: 'Camión hormigonera KrAZ-250', color: 0x52775d, minimumSpacing: 12, dimensions: { width: 2.8, height: 3.5, length: 9.5 } },
  krazWaterTanker: { label: 'Camión cisterna de agua KrAZ-250', color: 0x456b7a, minimumSpacing: 12.5, dimensions: { width: 2.8, height: 3.5, length: 10.2 } },
  naftalTruck: { label: 'Camión cisterna Naftal', color: 0xd1a33a, minimumSpacing: 14, dimensions: { width: 2.55, height: 3.6, length: 12 } },
  scaniaP310: { label: 'Camión Scania P310', color: 0x3c6170, minimumSpacing: 11.5, dimensions: { width: 2.5, height: 3.2, length: 8.7 } },
  tatra815: { label: 'Camión volquete Tatra 815', color: 0xa39b73, minimumSpacing: 12, dimensions: { width: 2.5, height: 3.4, length: 9.3 } },
  volkswagenCrafter: { label: 'Volkswagen Crafter', color: 0xd5d6d3, minimumSpacing: 7.5, dimensions: { width: 2.4, height: 2.6, length: 6.5 } },
  fordF150Raptor: { label: 'Ford F-150 Raptor R 2024', color: 0x62686c, minimumSpacing: 7.5, dimensions: { width: 2.2, height: 2, length: 5.9 } },
  bmwM3Touring: { label: 'BMW M3 CS Touring 2025', color: 0x38556b, minimumSpacing: 6, dimensions: { width: 1.95, height: 1.47, length: 4.8 } },
  fordTruck1917: { label: 'Camión Ford 1917', color: 0x75684c, minimumSpacing: 6.5, dimensions: { width: 1.9, height: 2.4, length: 4.3 } },
  wheelLoader: { label: 'Cargador frontal sobre neumáticos', color: 0xd5a62e, minimumSpacing: 11, dimensions: { width: 3, height: 3.8, length: 7.8 } },
  volvoFH12: { label: 'Tractocamión Volvo FH12', color: 0x5c6870, minimumSpacing: 15, dimensions: { width: 2.6, height: 3.8, length: 13.5 } },
  jcb3cx: { label: 'Retroexcavadora JCB 3CX', color: 0xd5a62e, minimumSpacing: 9, dimensions: { width: 2.4, height: 3.1, length: 6.3 } },
  thaiTukTuk: { label: 'Motocarro de tres ruedas (tipo tuk-tuk)', color: 0xd7b34b, minimumSpacing: 4, dimensions: { width: 1.4, height: 1.95, length: 3.05 } },
};
const trafficModelAssets = {
  fordRanger2024: {
    file: 'vehicles/ford-ranger-2024.glb',
    rotationY: Math.PI,
    wheelMatcher: /^(?:Wheel|Tire)_(?:Front|Rear)_(?:Left|Right)$/i,
    nonShadowCastingMaterialNames: [
      'Bright Bulb',
      'Medium Bulb',
      'Light_White_E50.0_',
      'Medium Bulb.001'
    ]
  },
  ambulanceChevrolet: {
    file: 'vehicles/chevrolet-ambulance.glb',
    wheelMatcher: /^wheel_(?:lb|lf|rb|rf)$/i,
    wheelCount: 4,
    wheelDetectionStrict: true,
    wheelPivotAtParentOrigin: true,
    wheelCenterOnAxleAxis: true,
    wheelRadius: 0.38695,
    wheelAxleWidth: 0.245
  },
  gmcSierra2500: {
    file: 'vehicles/gmc-sierra-2500.glb',
    rotationY: Math.PI,
    hiddenMaterialNames: ['Material.004']
  },
  krazDumpTruck: {
    file: 'vehicles/kraz-dump-truck.glb',
    rotationY: Math.PI,
    wheelMatcher: /^(?:left|right)_(?:front|middle|rear)_(?:rim|tire)/i
  },
  scaniaTouringBus: {
    file: 'vehicles/scania-touring-bus.glb',
    rotationY: Math.PI,
    wheelSplit: {
      anchor: ['Object_40', 'Object_316'],
      meshes: ['Object_40', 'Object_316'],
      wheelCount: 6
    }
  },
  pickup: {
    file: 'nissan-frontier-king-cab-2016.glb',
    wheelMatcher: /^tyre\d+$/i,
    wheelComponentMatcher: /^(?:body45|body57|body58|polySurface3403)$/i
  },
  toyotaHilux: {
    file: 'toyota-hilux.glb',
    rotationY: Math.PI,
    wheelSplit: {
      anchor: 'Wheels',
      meshes: ['Wheels'],
      wheelCount: 4
    },
    transparentMaterialNames: ['Glass']
  },
  frontier2016: {
    file: 'nissan-frontier-king-cab-2016.glb',
    wheelMatcher: /^tyre\d+$/i,
    wheelComponentMatcher: /^(?:body45|body57|body58|polySurface3403)$/i
  },
  audiA7: {
    file: 'audi-a7-55-tfsi.glb',
    rotationY: Math.PI,
    wheelMatcher: /^audi-wheel\.(?:Ft|Bk)\.[LR]\.(?:tyre|rim)$/i
  },
  baicBJ40: {
    file: 'baic-bj40.glb',
    wheelSpatialSplit: {
      meshes: ['tyre', 'black_wheel', 'black_1_0_1'],
      wheelCenters: [
        { x: -0.817, y: 0.424, z: -1.456 },
        { x: 0.824, y: 0.424, z: -1.456 },
        { x: -0.817, y: 0.424, z: 1.095 },
        { x: 0.824, y: 0.424, z: 1.095 }
      ],
      stationaryCenters: [
        { x: 0.11, y: 1.132, z: 2.12 }
      ]
    }
  },
  rangeRover2018: {
    file: 'range-rover-sport-2018.glb',
    rotationY: Math.PI / 2,
    wheelMatcher: /^(?:FL|FR|BL|BR)[ _]Wheel$/i,
    wheelCount: 4,
    wheelDetectionStrict: true
  },
  toyotaPrado: {
    file: 'toyota-prado.glb',
    rotationY: -Math.PI / 2
  },
  irizarI6: {
    file: 'irizar-i6-optimized.glb',
    rotationY: Math.PI,
    transparentMaterialNames: ['KACA', 'KACA LAMPU', 'kaca dasbor']
  },
  lincolnMkx: {
    sourcePath: '../Modelo Vehiculos/2016_lincoln_mkx.glb',
    rotationY: Math.PI,
    paintMaterialNames: ['CarPaint'],
    wheelSplit: {
      anchor: 'MKXlod14_tire_0',
      meshes: ['MKXlod14_tire_0', 'MKXlod4_rim_0'],
      wheelCount: 4
    }
  },
  caterpillar140H: {
    sourcePath: '../Modelo Vehiculos/caterpillar_140h_motor_grader.glb',
    wheelSplit: {
      anchor: 'cat_140_tire_0',
      meshes: ['cat_140_tire_0'],
      wheelCount: 6
    }
  },
  gmcK2500: {
    sourcePath: '../Modelo Vehiculos/gmc_k-2500.glb',
    wheelMatcher: /^wheel(?:BL|BR|FL|FR)_(?:details|tyre)_/i,
    paintMaterialNames: ['exterior.010']
  },
  gmcTyphoon: {
    sourcePath: '../Modelo Vehiculos/gmc_typhoon_1992.glb',
    rotationY: Math.PI,
    wheelMatcher: /^(?:rim|tyre)_(?:LF|RF|LR|RR)_\d+_/i,
    wheelDetectionStrict: true,
    wheelContactCount: 4,
    paintMaterialNames: ['SF_carpaint', 'SF_carpaint.1', 'SF_carpaint.2', 'SF_carpaint_secondary']
  },
  krazMixer: {
    sourcePath: '../Modelo Vehiculos/kraz_250_mixer.glb',
    rotationY: Math.PI,
    wheelMatcher: /^(?:left|right)_(?:front|middle|rear)_(?:rim|tire)/i
  },
  krazWaterTanker: {
    sourcePath: '../Modelo Vehiculos/kraz_250_water_tanker.glb',
    rotationY: Math.PI,
    wheelMatcher: /^(?:left|right)_(?:front|middle|rear)_(?:rim|tire)/i
  },
  naftalTruck: {
    sourcePath: '../Modelo Vehiculos/naftal_truck_algeria.glb',
    rotationY: -Math.PI / 2,
    wheelMatcher: /^Object_(?:18|19|20|22|23|24|26|27|28|30|31|32|89|90|91|93|94|95|97|98|99|101|102|103)$/,
    wheelAxleDirections: {
      Object_18: [-1, 0, 0],
      Object_22: [-1, 0, 0],
      Object_26: [1, 0, 0],
      Object_30: [1, 0, 0],
      Object_89: [-0.767, 0, -0.642],
      Object_93: [-0.986, 0, -0.165],
      Object_97: [0.767, 0, 0.642],
      Object_101: [0.986, 0, 0.165]
    }
  },
  scaniaP310: {
    sourcePath: '../Modelo Vehiculos/scania_p310_crew_cab_chassis_truck.glb',
    rotationY: Math.PI,
    paintMaterialNames: ['carpaint'],
    wheelSpatialSplit: {
      meshes: [
        'Object_23',
        'Object_71',
        'Object_72',
        'Object_73',
        'Object_74',
        'Object_75',
        'Object_76',
        'Object_77',
        'Object_78',
        'Object_79',
        'Object_80',
        'Object_81',
        'Object_82',
        'Object_83',
        'Object_84',
        'Object_85',
        'Object_86',
        'Object_87',
        'Object_88',
        'Object_89',
        'Object_90',
        'Object_91',
        'Object_92',
        'Object_93',
        'Object_94',
        'Object_95',
        'Object_96',
        'Object_97',
        'Object_98'
      ],
      wheelCenters: [
        { x: -104.7, y: 53.36, z: 240.51 },
        { x: 104.5, y: 53.36, z: 240.51 },
        { x: -108.5, y: 52.26, z: -209.52 },
        { x: -73.7, y: 52.26, z: -209.52 },
        { x: 73.7, y: 52.26, z: -209.52 },
        { x: 108.3, y: 52.26, z: -209.52 }
      ],
      maxWheelDistance: 80,
      wheelAxleDirection: [1, 0, 0]
    },
    wheelDetectionStrict: true,
    wheelContactCount: 6
  },
  tatra815: {
    sourcePath: '../Modelo Vehiculos/tatra_815_dump_truck.glb',
    rotationY: Math.PI,
    wheelSplit: {
      anchor: 'Object_19',
      meshes: ['Object_19', 'Object_20'],
      wheelCount: 6
    }
  },
  volkswagenCrafter: {
    sourcePath: '../Modelo Vehiculos/volkswagen_crafter.glb',
    rotationY: Math.PI,
    wheelSplit: {
      anchor: [
        'wheel_1_back_179',
        'wheel_2_back_180',
        'wheel_front_tyre_tyreShape_185'
      ],
      meshes: [
        'wheel_1_back_179',
        'wheel_2_back_180',
        'wheel_front_bracketBrake_181',
        'wheel_front_brakeDisk_182',
        'wheel_front_plasticBlack_matteShape_183',
        'wheel_front_rimShape_184',
        'wheel_front_tyre_tyreShape_185',
        'wheelLogo1_back_plasticBlack_matteShape_186',
        'wheelLogo2_back_plasticBlack_matteShape_187',
        'wheelLogo_front_plasticBlack_matteShape_188'
      ],
      wheelCount: 6,
      wheelCenters: [
        { x: -0.675, y: 0.26, z: -1.3 },
        { x: 0.675, y: 0.26, z: -1.3 },
        { x: -0.505, y: 0.26, z: -1.3 },
        { x: 0.505, y: 0.26, z: -1.3 },
        { x: -0.675, y: 0.26, z: 2.05 },
        { x: 0.675, y: 0.26, z: 2.05 }
      ]
    },
    paintMaterialNames: ['Car_Paint']
  },
  fordF150Raptor: {
    sourcePath: '../Modelo Vehiculos/2024-ford-f-150-raptor-r/source/2024_ford_f-150_raptor_r.glb',
    rotationY: Math.PI,
    wheelMatcher: /^Raptor:?Ani_(?:Wheel_(?:FL|BR|BL)82|Disc_Scale_FR7)_(?:tire|hub|Rim_T|Breaks)_0$/i,
    wheelDetectionStrict: true,
    wheelContactCount: 4
  },
  bmwM3Touring: {
    sourcePath: '../Modelo Vehiculos/2025-bmw-m3-cs-touring/source/2025 BMW M3 CS Touring.glb',
    rotationX: 0,
    rotationY: Math.PI,
    wheelMatcher: /^Wheel(?: Front [LR]| Rear [LR]|1A_(?:LF|LR|RF|RR))$/i,
    wheelDetectionStrict: true,
    paintMaterialNames: ['Paint']
  },
  fordTruck1917: {
    sourcePath: '../Modelo Vehiculos/old-truck-1917/source/Ford truck 1917 SF.glb',
    rotationY: Math.PI,
    wheelSplit: {
      anchor: 'Cylinder061_1',
      meshes: ['Cylinder061_1', 'Cylinder061'],
      wheelCount: 4
    },
    paintMaterialNames: ['Body_1', 'Body_2', 'Body_3']
  },
  wheelLoader: {
    sourcePath: '../Modelo Vehiculos/wheel_loader.glb',
    rotationY: Math.PI,
    paintMaterialNames: ['base'],
    wheelSpatialSplit: {
      meshes: [
        'wheel_low_wheels_0',
        'wheel_cilinder_low_wheels_0',
        'wheel_cilinder_inside_low_wheels_0'
      ],
      wheelCenters: [
        { x: -0.395, y: 1.082, z: 7.948 },
        { x: 2.528, y: 1.082, z: 7.948 },
        { x: -0.395, y: 1.082, z: 3.646 },
        { x: 2.528, y: 1.082, z: 3.646 }
      ],
      // Tread pieces reach 1.39 units from the axle and must stay on the wheel.
      maxWheelDistance: 1.45,
      wheelAxleDirection: [1, 0, 0]
    }
  },
  volvoFH12: {
    sourcePath: '../Modelo Vehiculos/volvo-fh12-_intercooler.glb',
    rotationY: Math.PI,
    steeringLookaheadDistance: 10,
    steeringResponse: 4,
    wheelSplit: {
      anchor: [
        'Object_10', 'Object_18', 'Object_26', 'Object_37', 'Object_48', 'Object_59',
        'Object_390', 'Object_417', 'Object_444', 'Object_471', 'Object_498', 'Object_525'
      ],
      meshMatcher: /^Object_(?:10|13|18|21|26|29|32|37|40|43|48|51|54|59|62|65|345|371|374|377|383|385|387|390|393|398|401|404|410|412|414|417|420|425|428|431|437|439|441|444|447|452|455|458|464|466|468|471|474|479|482|485|491|493|495|498|501|506|509|512|518|520|522|525|528)$/,
      wheelCount: 12,
      wheelCenters: [
        { x: 2.9577, y: 1.8541, z: 5.2011 },
        { x: -3.3518, y: 1.8607, z: 5.3902 },
        { x: 3.1815, y: 1.8285, z: -6.5018 },
        { x: 2.152, y: 1.8285, z: -6.5018 },
        { x: -3.335, y: 1.8219, z: -6.2229 },
        { x: -4.1682, y: 1.8285, z: -6.2997 },
        { x: -3.8794, y: 1.7467, z: -28.8973 },
        { x: -3.8794, y: 1.7467, z: -32.8821 },
        { x: -3.8794, y: 1.7905, z: -37.0301 },
        { x: 3.0435, y: 1.7467, z: -28.8974 },
        { x: 3.0289, y: 1.7467, z: -32.8821 },
        { x: 3.0138, y: 1.7905, z: -37.03 }
      ]
    },
    wheelRadialTolerance: 0.01,
    paintMaterialNames: ['truck_paint_cab__fh.001', 'Material.002']
  },
  jcb3cx: {
    sourcePath: '../Modelo Vehiculos/jcb_backhoe_loader_3cx_tractor.glb',
    rotationY: Math.PI,
    forceOpaqueMaterials: true,
    wheelSpatialSplit: {
      meshes: [
        'persp1_lambert1_0',
        'persp1_lambert1_0_1',
        'persp1_lambert1_0_2'
      ],
      wheelCenters: [
        { x: -162.1, y: 84.2, z: 213.1 },
        { x: 162.1, y: 84.2, z: 213.1 },
        { x: -152.9, y: 115.6, z: -130.7 },
        { x: 152.9, y: 115.6, z: -130.7 }
      ],
      maxWheelDistance: 35
    }
  },
  thaiTukTuk: {
    sourcePath: '../Modelo Vehiculos/thai_tuk-tuk_-_3d_model_pbr_real-time.glb',
    rotationY: -Math.PI / 2,
    independentWheelMotion: false,
    wheelSplit: {
      anchor: ['Object_171', 'Object_173'],
      meshes: [
        'Object_171',
        'Object_173',
        'Object_146',
        'Object_147',
        'Object_149',
        'Object_150',
        'Object_151',
        'Object_176'
      ],
      wheelCount: 3
    },
    wheelContactCount: 3,
    paintMaterialNames: ['metallic_yellow_paint']
  },
};

const guardrailSteelMaterial = new THREE.MeshStandardMaterial({
  color: 0x77858e,
  roughness: 0.38,
  metalness: 0.72,
  side: THREE.DoubleSide
});
const guardrailPostGeometry = new THREE.BoxGeometry(0.12, 0.9, 0.16);
const guardrailReflectorGeometry = new THREE.BoxGeometry(0.04, 0.13, 0.08);
const guardrailReflectorMaterial = new THREE.MeshStandardMaterial({
  color: 0xffc64a,
  emissive: 0x8c4c08,
  emissiveIntensity: 0.45,
  roughness: 0.4
});
const MIN_ROADSIDE_SIGN_SCALE = 0.5;
const MAX_ROADSIDE_SIGN_SCALE = 3;
const MAX_DYNAMIC_INFORMATION_BOARD_SCALE = 1.35;

function markTrafficWheelMesh(mesh) {
  mesh.userData.trafficWheelContact = true;
  return mesh;
}

function createCoachVehicle(color, compact = false) {
  const group = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.22,
    metalness: 0.24,
    clearcoat: 1,
    clearcoatRoughness: 0.1
  });
  const trim = new THREE.MeshStandardMaterial({ color: 0x111519, roughness: 0.42, metalness: 0.12 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xb9c0c5, roughness: 0.3, metalness: 0.72 });
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x26343b,
    roughness: 0.16,
    metalness: 0.04,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
    clearcoat: 0.9,
    clearcoatRoughness: 0.08,
    side: THREE.DoubleSide
  });
  const tireMaterial = new THREE.MeshStandardMaterial({ color: 0x101112, roughness: 0.88 });
  const rimMaterial = new THREE.MeshStandardMaterial({ color: 0xb7bdc2, roughness: 0.32, metalness: 0.72 });
  const seatMaterial = new THREE.MeshStandardMaterial({ color: 0xb87528, roughness: 0.82 });
  const ledMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xddeeff,
    emissiveIntensity: 1.4,
    roughness: 0.18
  });
  const tailLightMaterial = new THREE.MeshStandardMaterial({
    color: 0xd9342b,
    emissive: 0x4c0804,
    roughness: 0.32
  });
  const addBox = (w, h, d, material, x, y, z) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const addRounded = (w, h, d, material, x, y, z, radius = 0.05) => {
    const mesh = new THREE.Mesh(
      new RoundedBoxGeometry(w, h, d, 3, Math.min(radius, Math.min(w, h, d) * 0.2)),
      material
    );
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const addWheel = (x, z) => {
    const tire = markTrafficWheelMesh(
      new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.32, 32), tireMaterial)
    );
    tire.rotation.z = Math.PI / 2;
    tire.position.set(x, 0.48, z);
    tire.castShadow = true;
    group.add(tire);
    const hub = markTrafficWheelMesh(
      new THREE.Mesh(new THREE.CylinderGeometry(0.255, 0.255, 0.34, 24), rimMaterial)
    );
    hub.rotation.z = Math.PI / 2;
    hub.position.set(x, 0.48, z);
    group.add(hub);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.205, 0.018, 8, 24), chrome);
    for (const side of [-1, 1]) {
      ring.rotation.y = side * Math.PI / 2;
      ring.position.set(x + side * 0.18, 0.48, z);
      group.add(markTrafficWheelMesh(ring.clone()));
    }
    const arch = new THREE.Mesh(new THREE.TorusGeometry(0.53, 0.045, 8, 28, Math.PI), paint);
    arch.rotation.y = Math.sign(x) * Math.PI / 2;
    arch.position.set(x + Math.sign(x) * 0.015, 0.48, z);
    group.add(arch);
  };

  addRounded(2.5, 1.78, 12.35, paint, 0, 1.34, 0, 0.12);
  addRounded(2.42, 0.36, 12.05, paint, 0, 3.48, 0, 0.12);
  addBox(2.38, 0.12, 11.9, trim, 0, 3.34, 0);
  addRounded(2.48, 0.18, 12.1, paint, 0, 0.53, 0, 0.07);
  addBox(2.22, 0.2, 11.75, trim, 0, 0.4, 0);
  addBox(2.12, 0.09, 11.55, chrome, 0, 1.02, 0);

  // Two-level panoramic windshield and an unbranded grille.
  addRounded(2.36, 1.62, 0.07, trim, 0, 2.62, -6.22, 0.09);
  addRounded(2.1, 0.5, 0.045, glass, 0, 3.1, -6.27, 0.06);
  addRounded(2.1, 0.9, 0.045, glass, 0, 2.33, -6.27, 0.06);
  addRounded(2.16, 0.11, 0.07, paint, 0, 2.82, -6.31, 0.04);
  for (const side of [-1, 1]) {
    const wiper = addBox(1.05, 0.035, 0.035, trim, side * 0.43, 2.08, -6.32);
    wiper.rotation.z = side * 0.16;
  }
  addRounded(1.52, 0.36, 0.08, chrome, 0, 1.48, -6.25, 0.06);
  addRounded(1.38, 0.27, 0.1, trim, 0, 1.48, -6.31, 0.05);
  for (let slot = -2; slot <= 2; slot++) {
    addBox(0.18, 0.045, 0.035, chrome, slot * 0.25, 1.48, -6.37);
  }
  addRounded(2.46, 0.24, 0.18, trim, 0, 0.64, -6.23, 0.05);
  for (const side of [-1, 1]) {
    addRounded(0.42, 0.19, 0.08, ledMaterial, side * 0.88, 1.68, -6.26, 0.05);
    for (let led = 0; led < 3; led++) {
      addBox(0.075, 0.055, 0.035, ledMaterial, side * (0.72 + led * 0.13), 1.68, -6.32);
    }
    addRounded(0.14, 0.13, 0.07, tailLightMaterial, side * 1.12, 1.0, -6.26, 0.025);

    const accentShape = new THREE.Shape();
    accentShape.moveTo(-6.18, 1.26);
    accentShape.lineTo(-4.62, 1.3);
    accentShape.quadraticCurveTo(-4.35, 1.42, -4.34, 1.78);
    accentShape.lineTo(-4.34, 3.28);
    accentShape.lineTo(-5.72, 3.34);
    accentShape.quadraticCurveTo(-6.12, 3.23, -6.18, 2.85);
    accentShape.closePath();
    const accentGeometry = new THREE.ShapeGeometry(accentShape, 12);
    const vertices = accentGeometry.attributes.position;
    for (let vertex = 0; vertex < vertices.count; vertex++) {
      vertices.setXYZ(vertex, side * 1.258, vertices.getY(vertex), vertices.getX(vertex));
    }
    accentGeometry.computeVertexNormals();
    const accent = new THREE.Mesh(accentGeometry, new THREE.MeshStandardMaterial({
      color: 0x111519,
      roughness: 0.3,
      side: THREE.DoubleSide
    }));
    accent.castShadow = true;
    group.add(accent);
    const accentCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 1.28, 1.3, -4.62),
      new THREE.Vector3(side * 1.28, 1.43, -4.38),
      new THREE.Vector3(side * 1.28, 1.8, -4.26),
      new THREE.Vector3(side * 1.28, 2.12, -4.02),
      new THREE.Vector3(side * 1.28, 2.4, -3.72)
    ]);
    group.add(new THREE.Mesh(new THREE.TubeGeometry(accentCurve, 24, 0.025, 6, false), chrome));

    addBox(0.055, 0.055, 10.8, trim, side * 1.265, 3.28, 0.65);
    addBox(0.055, 0.065, 10.8, trim, side * 1.265, 2.24, 0.65);
    for (let windowIndex = 0; windowIndex < 11; windowIndex++) {
      const z = -4.12 + windowIndex * 0.94;
      addRounded(0.045, 0.91, 0.78, glass, side * 1.285, 2.76, z, 0.035);
      addBox(0.07, 0.98, 0.055, trim, side * 1.29, 2.76, z - 0.44);
    }
    addBox(0.07, 0.98, 0.055, trim, side * 1.29, 2.76, 5.72);
    addRounded(0.12, 1.43, 0.5, paint, side * 1.24, 2.94, 5.925, 0.045);

    // Tall glazed passenger door and the long-side luggage panels.
    addBox(0.055, 2.54, 1.0, trim, side * 1.274, 2.25, -5.1);
    addRounded(0.06, 1.3, 0.78, glass, side * 1.295, 2.81, -5.1, 0.035);
    addRounded(0.06, 0.58, 0.78, glass, side * 1.295, 1.62, -5.1, 0.03);
    addBox(0.07, 0.055, 0.82, chrome, side * 1.32, 2.13, -5.1);
    addBox(0.07, 0.055, 0.12, chrome, side * 1.32, 1.2, -4.77);
    addBox(0.055, 0.1, 0.72, paint, side * 1.42, 3.06, -5.42);
    addRounded(0.13, 0.48, 0.34, paint, side * 1.57, 3.15, -5.48, 0.06);
    addBox(0.025, 0.32, 0.135, glass, side * 1.642, 3.15, -5.48);

    for (const centerZ of [-1.3, 0.2, 1.65, 2.85]) {
      const bayWidth = centerZ > 2.5 ? 0.9 : 1.25;
      const x = side * 1.265;
      addBox(0.035, 0.72, 0.025, trim, x, 1.32, centerZ - bayWidth / 2);
      addBox(0.035, 0.72, 0.025, trim, x, 1.32, centerZ + bayWidth / 2);
      addBox(0.035, 0.025, bayWidth, trim, x, 1.68, centerZ);
      addBox(0.035, 0.025, bayWidth, trim, x, 0.96, centerZ);
      addBox(0.04, 0.12, 0.09, trim, side * 1.29, 1.38, centerZ + bayWidth * 0.34);
    }

    addRounded(0.055, 0.52, 0.82, trim, side * 1.285, 1.4, 5.35, 0.025);
    for (let vent = 0; vent < 5; vent++) {
      addBox(0.035, 0.035, 0.68, chrome, side * 1.32, 1.21 + vent * 0.085, 5.35);
    }
    for (const z of [-4.3, -0.2, 2.1, 5.8]) {
      addRounded(0.055, 0.11, 0.2, ledMaterial, side * 1.275, 1.84, z, 0.025);
    }
  }

  for (let row = 0; row < 8; row++) {
    const z = -3.35 + row * 0.98;
    for (const x of [-0.48, 0.48]) {
      addRounded(0.42, 0.15, 0.48, seatMaterial, x, 1.58, z, 0.045);
      addRounded(0.42, 0.5, 0.16, seatMaterial, x, 2.02, z + 0.16, 0.05);
      addRounded(0.34, 0.23, 0.17, seatMaterial, x, 2.38, z + 0.16, 0.06);
    }
  }

  for (const z of (compact ? [-2.45, 3.75] : [-2.45, 3.75, 4.95])) {
    addWheel(-1.25, z);
    addWheel(1.25, z);
  }
  addRounded(2.12, 0.86, 0.055, glass, 0, 2.72, 6.22, 0.06);
  addRounded(2.4, 0.54, 0.2, paint, 0, 3.4, 6.1, 0.06);
  for (const side of [-1, 1]) {
    addRounded(0.2, 1.14, 0.16, paint, side * 1.15, 2.73, 6.17, 0.035);
  }
  addRounded(2.38, 0.15, 0.07, paint, 0, 3.26, 6.22, 0.04);
  addRounded(2.38, 0.12, 0.07, paint, 0, 2.2, 6.22, 0.035);
  addRounded(2.46, 0.23, 0.18, trim, 0, 0.65, 6.22, 0.05);
  for (const side of [-1, 1]) {
    addRounded(0.22, 0.62, 0.08, tailLightMaterial, side * 0.98, 1.37, 6.24, 0.035);
    addBox(0.18, 0.12, 0.08, ledMaterial, side * 0.98, 1.03, 6.24);
  }
  for (let marker = -2; marker <= 2; marker++) {
    addBox(0.12, 0.035, 0.04, tailLightMaterial, marker * 0.4, 3.38, 6.23);
  }
  addRounded(1.9, 0.2, 2.55, trim, 0, 3.72, 0.75, 0.07);
  addRounded(1.5, 0.12, 1.55, paint, 0, 3.83, 0.75, 0.05);
  for (let vent = 0; vent < 6; vent++) {
    addBox(0.92, 0.035, 0.06, chrome, 0, 3.81, 0.05 + vent * 0.24);
  }
  if (compact) group.scale.set(0.82, 0.72, 0.58);
  vehiclePaintMaterials.set(group, paint);
  return group;
}

function createLargeVehicle(type, color, wheelModel = null) {
  const group = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.24,
    metalness: 0.32,
    clearcoat: 1,
    clearcoatRoughness: 0.12
  });
  const trim = new THREE.MeshStandardMaterial({ color: 0x171a1d, roughness: 0.72 });
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x365568,
    roughness: 0.12,
    metalness: 0.04,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    clearcoat: 0.8,
    clearcoatRoughness: 0.08
  });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x101112, roughness: 0.9 });
  const rim = new THREE.MeshStandardMaterial({ color: 0xb7bdc2, roughness: 0.32, metalness: 0.72 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xc3c8cc, roughness: 0.3, metalness: 0.7 });
  const tailLight = new THREE.MeshStandardMaterial({
    color: 0xd9342b,
    emissive: 0x4c0804,
    roughness: 0.32
  });
  const frontLight = new THREE.MeshStandardMaterial({
    color: 0xf3e7ad,
    emissive: 0x655313,
    roughness: 0.35
  });
  const cargoMaterial = type === 'truck'
    ? new THREE.MeshPhysicalMaterial({
      color: 0xb8c0c5,
      roughness: 0.48,
      metalness: 0.42,
      clearcoat: 0.28
    })
    : paint;
  const addBox = (w, h, d, material, x, y, z) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const addRoundedBox = (w, h, d, material, x, y, z, radius) => {
    const mesh = new THREE.Mesh(
      new RoundedBoxGeometry(w, h, d, 3, Math.min(radius, Math.min(w, h, d) * 0.2)),
      material
    );
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const wheelArchGeometry = new THREE.TorusGeometry(0.5, 0.055, 8, 24, Math.PI);
  const wheelSidewallGeometry = new THREE.TorusGeometry(0.34, 0.085, 8, 24);
  const rimRingGeometry = new THREE.TorusGeometry(0.205, 0.018, 8, 24);
  const addWheel = (x, z) => {
    if (wheelModel && type === 'truck') {
      const wheel = wheelModel.clone(true);
      wheel.position.set(x, 0, z);
      wheel.traverse(object => {
        if (object.isMesh) markTrafficWheelMesh(object);
      });
      group.add(wheel);
    } else {
      const tire = markTrafficWheelMesh(
        new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.32, 32), rubber)
      );
      tire.rotation.z = Math.PI / 2;
      tire.position.set(x, 0.48, z);
      tire.castShadow = true;
      group.add(tire);
      const hub = markTrafficWheelMesh(
        new THREE.Mesh(new THREE.CylinderGeometry(0.255, 0.255, 0.34, 24), rim)
      );
      hub.rotation.z = Math.PI / 2;
      hub.position.set(x, 0.48, z);
      group.add(hub);
      for (const side of [-1, 1]) {
        const sidewall = markTrafficWheelMesh(new THREE.Mesh(wheelSidewallGeometry, rubber));
        sidewall.rotation.y = side * Math.PI / 2;
        sidewall.position.set(x + side * 0.16, 0.48, z);
        group.add(sidewall);

        const rimRing = markTrafficWheelMesh(new THREE.Mesh(rimRingGeometry, chrome));
        rimRing.rotation.y = side * Math.PI / 2;
        rimRing.position.set(x + side * 0.18, 0.48, z);
        group.add(rimRing);
      }
    }

    const arch = new THREE.Mesh(wheelArchGeometry, paint);
    arch.rotation.y = Math.sign(x) * Math.PI / 2;
    arch.position.set(x + Math.sign(x) * 0.015, 0.48, z);
    arch.castShadow = true;
    group.add(arch);
  };

  if (type === 'van') {
    addRoundedBox(2.18, 2.3, 5.25, paint, 0, 1.65, 0, 0.1);
    addBox(2.05, 0.16, 5.1, trim, 0, 0.48, 0);
    addBox(1.9, 0.32, 0.82, paint, 0, 0.82, -2.35);
    addBox(1.9, 1.06, 0.05, glass, 0, 2.12, -2.64);
    for (const side of [-1, 1]) {
      addBox(0.55, 0.025, 0.035, trim, side * 0.34, 1.6, -2.68);
    }
    addBox(2.2, 0.18, 0.18, trim, 0, 0.53, -2.62);
    addBox(2.2, 0.16, 0.16, trim, 0, 0.53, 2.62);
    for (const side of [-1, 1]) {
      addBox(0.06, 0.9, 0.82, glass, side * 1.105, 2.08, -1.42);
      for (let windowIndex = 0; windowIndex < 3; windowIndex++) {
        addBox(0.06, 0.9, 0.82, glass, side * 1.105, 2.08, -0.38 + windowIndex * 1.04);
      }
      addBox(0.08, 0.12, 0.42, trim, side * 1.17, 1.05, -0.78);
      addBox(0.16, 0.13, 0.08, trim, side * 1.17, 2.28, -2.2);
      addBox(0.035, 0.08, 4.65, chrome, side * 1.08, 0.72, 0);
    }
    for (const side of [-1, 1]) {
      addBox(0.2, 0.36, 0.08, tailLight, side * 0.82, 0.96, 2.66);
      addBox(0.22, 0.18, 0.08, frontLight, side * 0.7, 0.96, -2.66);
    }
    for (const z of [-1.72, 1.72]) {
      addWheel(-1.12, z);
      addWheel(1.12, z);
    }
  } else {
    addRoundedBox(2.5, 2.8, 7.3, cargoMaterial, 0, 2.0, 1.45, 0.12);
    addRoundedBox(2.35, 2.15, 2.65, paint, 0, 1.72, -3.75, 0.09);
    addBox(2.02, 1.1, 0.06, glass, 0, 2.25, -5.08);
    for (const side of [-1, 1]) {
      addBox(0.58, 0.025, 0.035, trim, side * 0.38, 1.7, -5.12);
    }
    addBox(2.44, 0.22, 7.1, trim, 0, 0.69, 1.45);
    addBox(2.42, 0.2, 0.18, trim, 0, 0.63, -5.03);
    addBox(0.76, 0.38, 0.07, trim, 0, 1.05, -5.12);
    for (let slat = 0; slat < 5; slat++) {
      addBox(0.65, 0.025, 0.025, chrome, 0, 0.91 + slat * 0.06, -5.16);
    }
    for (const side of [-1, 1]) {
      addBox(0.38, 0.22, 0.05, chrome, side * 0.94, 1.08, -5.13);
      addBox(0.2, 0.13, 0.06, trim, side * 1.5, 2.86, -3.5);
      addBox(0.13, 0.36, 0.12, trim, side * 1.4, 2.58, -3.72);
      addBox(0.035, 0.06, 6.6, chrome, side * 1.255, 1.12, 1.55);
      for (let hinge = 0; hinge < 4; hinge++) {
        addBox(0.035, 0.09, 0.035, trim, side * 1.255, 1.05 + hinge * 0.56, 4.65);
      }
    }
    for (const side of [-1, 1]) {
      addBox(0.05, 0.95, 2.9, glass, side * 1.26, 2.05, -3.75);
      addBox(0.04, 0.025, 3.0, chrome, side * 1.265, 1.52, -3.75);
    }
    for (const side of [-1, 1]) {
      addBox(0.12, 0.16, 6.45, trim, side * 1.27, 0.72, 1.45);
      addBox(0.06, 0.1, 6.5, chrome, side * 1.29, 3.34, 1.45);
      for (let rib = 0; rib < 6; rib++) {
        addBox(0.055, 2.2, 0.08, chrome, side * 1.27, 2.0, -1.35 + rib * 1.12);
      }
    }
    addBox(2.46, 0.12, 0.12, trim, 0, 0.72, 5.12);
    addBox(2.46, 0.12, 0.12, chrome, 0, 3.34, 5.12);
    for (const side of [-1, 1]) {
      addBox(0.2, 0.42, 0.08, tailLight, side * 0.96, 1.0, 5.15);
      addBox(0.22, 0.16, 0.08, frontLight, side * 0.66, 0.96, -5.15);
    }
    for (const z of [-4.3, 1.0, 3.0]) {
      addWheel(-1.28, z);
      addWheel(1.28, z);
    }
  }
  vehiclePaintMaterials.set(group, paint);
  return group;
}

function createPickupVehicle(color, type, wheelModel = null) {
  const profiles = {
    pickup: {
      width: 2.05, length: 5.2, track: 1.02, wheelbase: 3.1, wheelRadius: 0.45,
      cabWidth: 1.82, cabHeight: 1.15, cabLength: 2.25, bedWidth: 1.7, bedLength: 1.65
    }
  };
  const profile = profiles[type];
  if (!profile) throw new Error(`No existe el perfil de camioneta "${type}".`);

  const group = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.3,
    metalness: 0.2,
    clearcoat: 0.65
  });
  const trim = new THREE.MeshStandardMaterial({ color: 0x202428, roughness: 0.62, metalness: 0.22 });
  const underbody = new THREE.MeshStandardMaterial({ color: 0x292d30, roughness: 0.76, metalness: 0.18 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xb9c0c5, roughness: 0.28, metalness: 0.78 });
  const bedLiner = new THREE.MeshStandardMaterial({ color: 0x34383b, roughness: 0.9 });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x365568,
    roughness: 0.14,
    metalness: 0.08,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x101112, roughness: 0.88 });
  const rim = new THREE.MeshStandardMaterial({ color: 0xb9c0c5, roughness: 0.3, metalness: 0.72 });
  const headlightLens = new THREE.MeshPhysicalMaterial({
    color: 0xf4e7bd,
    emissive: 0x594a1d,
    emissiveIntensity: 0.55,
    roughness: 0.2,
    clearcoat: 1
  });
  const tailLight = new THREE.MeshStandardMaterial({ color: 0xc8322c, emissive: 0x4c0804, roughness: 0.28 });
  const addBox = (width, height, length, material, x, y, z) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, length), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const addRounded = (width, height, length, material, x, y, z, radius = 0.06) => {
    const mesh = new THREE.Mesh(
      new RoundedBoxGeometry(width, height, length, 3, Math.min(radius, width / 4, height / 4, length / 4)),
      material
    );
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };

  const frontZ = -profile.length / 2;
  const cabCenterZ = -0.68;
  const bedCenterZ = profile.length * 0.27;
  const bedRearZ = bedCenterZ + profile.bedLength / 2;
  addRounded(profile.width, 0.44, profile.length - 0.3, paint, 0, 0.62, 0, 0.08);
  addRounded(profile.width * 0.94, 0.32, 1.45, paint, 0, 0.9, frontZ + 0.78, 0.08);
  addRounded(profile.cabWidth, profile.cabHeight, profile.cabLength, paint, 0, 1.56, cabCenterZ, 0.1);
  addRounded(profile.cabWidth * 0.9, 0.11, profile.cabLength * 0.86, trim, 0, 1.56 + profile.cabHeight / 2 + 0.04, cabCenterZ, 0.05);
  addRounded(profile.width * 0.78, 0.1, 0.26, paint, 0, 0.81, frontZ + 0.24, 0.035);
  addBox(profile.width * 0.72, 0.08, profile.length * 0.72, underbody, 0, 0.39, 0.12);
  for (const side of [-1, 1]) {
    addBox(0.08, 0.12, profile.length * 0.52, underbody, side * 0.73, 0.33, 0.2);
  }

  const windshield = new THREE.Mesh(new THREE.PlaneGeometry(profile.cabWidth * 0.82, 0.68), glass);
  windshield.position.set(0, 1.78, cabCenterZ - profile.cabLength / 2 - 0.01);
  windshield.rotation.x = -0.24;
  windshield.castShadow = false;
  group.add(windshield);
  const rearWindow = new THREE.Mesh(new THREE.PlaneGeometry(profile.cabWidth * 0.7, 0.48), glass);
  rearWindow.position.set(0, 1.79, cabCenterZ + profile.cabLength / 2 + 0.012);
  rearWindow.rotation.y = Math.PI;
  rearWindow.castShadow = false;
  group.add(rearWindow);
  for (const side of [-1, 1]) {
    const sideWindow = new THREE.Mesh(new THREE.PlaneGeometry(profile.cabLength * 0.68, 0.64), glass);
    sideWindow.position.set(side * (profile.cabWidth / 2 + 0.012), 1.78, cabCenterZ);
    sideWindow.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    sideWindow.castShadow = false;
    group.add(sideWindow);
    addRounded(0.14, 0.12, 0.22, trim, side * profile.width * 0.53, 1.58, frontZ + 1.45, 0.035);
    addBox(0.035, 0.58, 0.035, trim, side * (profile.cabWidth / 2 + 0.018), 1.77, cabCenterZ + 0.52);
    addRounded(0.05, 0.045, 0.17, chrome, side * (profile.cabWidth / 2 + 0.035), 1.5, cabCenterZ - 0.18, 0.012);
    addRounded(0.12, 0.11, 1.72, trim, side * 0.98, 0.52, -0.22, 0.035);

    const mirrorStem = addBox(0.035, 0.18, 0.12, trim, side * 0.99, 1.92, cabCenterZ - 0.84);
    mirrorStem.rotation.z = side * 0.15;
    addRounded(0.16, 0.22, 0.12, trim, side * 1.03, 2.0, cabCenterZ - 0.9, 0.035);
  }

  addRounded(profile.bedWidth, 0.14, profile.bedLength, trim, 0, 0.88, bedCenterZ, 0.04);
  addBox(profile.bedWidth - 0.12, 0.045, profile.bedLength - 0.18, bedLiner, 0, 0.98, bedCenterZ);
  for (const side of [-1, 1]) {
    addRounded(0.12, 0.62, profile.bedLength, paint, side * profile.bedWidth / 2, 1.16, bedCenterZ, 0.035);
    addRounded(0.13, 0.055, profile.bedLength, trim, side * profile.bedWidth / 2, 1.49, bedCenterZ, 0.018);
    for (const z of [bedCenterZ - profile.bedLength * 0.38, bedCenterZ + profile.bedLength * 0.38]) {
      addRounded(0.035, 0.06, 0.09, chrome, side * (profile.bedWidth / 2 - 0.08), 1.46, z, 0.012);
    }
  }
  addRounded(profile.bedWidth, 0.62, 0.12, paint, 0, 1.16, bedCenterZ + profile.bedLength / 2, 0.035);
  addBox(profile.width * 0.94, 0.18, 0.16, trim, 0, 0.48, frontZ - 0.02);
  addBox(profile.width * 0.94, 0.18, 0.16, trim, 0, 0.48, profile.length / 2 - 0.12);
  addRounded(0.92, 0.34, 0.055, trim, 0, 1.04, frontZ - 0.045, 0.035);
  for (let slat = 0; slat < 4; slat++) {
    addBox(0.72, 0.025, 0.025, chrome, 0, 0.92 + slat * 0.075, frontZ - 0.08);
  }
  addRounded(0.78, 0.16, 0.05, chrome, 0, 0.67, frontZ - 0.05, 0.025);
  addRounded(0.5, 0.11, 0.04, trim, 0, 0.48, frontZ - 0.105, 0.02);
  addRounded(0.5, 0.11, 0.04, trim, 0, 0.48, bedRearZ + 0.08, 0.02);
  for (const side of [-1, 1]) {
    const headlight = addRounded(0.38, 0.22, 0.055, headlightLens, side * profile.width * 0.36, 1.0, frontZ - 0.065, 0.04);
    headlight.castShadow = false;
    addRounded(0.18, 0.38, 0.08, tailLight, side * profile.bedWidth * 0.42, 1.08, bedRearZ + 0.045, 0.025);
    addRounded(0.12, 0.07, 0.045, headlightLens, side * profile.width * 0.41, 0.68, frontZ - 0.07, 0.02);
    addRounded(0.16, 0.08, 0.05, tailLight, side * profile.bedWidth * 0.42, 0.78, bedRearZ + 0.045, 0.02);
  }

  const wheelTreads = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.34, 0.035, 0.075),
    rubber,
    72
  );
  const wheelSpokes = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.022, 0.2, 0.035),
    chrome,
    64
  );
  const rimLips = new THREE.InstancedMesh(
    new THREE.TorusGeometry(profile.wheelRadius * 0.43, 0.018, 6, 24),
    chrome,
    8
  );
  const hubCaps = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.075, 0.075, 0.035, 16),
    chrome,
    8
  );
  const wheelArches = new THREE.InstancedMesh(
    new THREE.TorusGeometry(profile.wheelRadius + 0.08, 0.055, 8, 24, Math.PI),
    paint,
    8
  );
  wheelTreads.castShadow = false;
  wheelTreads.receiveShadow = false;
  wheelSpokes.castShadow = false;
  wheelSpokes.receiveShadow = false;
  rimLips.castShadow = false;
  hubCaps.castShadow = false;
  wheelArches.castShadow = true;
  let treadIndex = 0;
  let spokeIndex = 0;
  let rimIndex = 0;
  let capIndex = 0;
  let archIndex = 0;
  const wheelDetailTransform = new THREE.Object3D();
  const setDetailTransform = (mesh, index, x, y, z, rotationX = 0, rotationY = 0, rotationZ = 0) => {
    wheelDetailTransform.position.set(x, y, z);
    wheelDetailTransform.rotation.set(rotationX, rotationY, rotationZ);
    wheelDetailTransform.updateMatrix();
    mesh.setMatrixAt(index, wheelDetailTransform.matrix);
  };

  for (const x of [-profile.track, profile.track]) {
    for (const z of [-profile.wheelbase / 2, profile.wheelbase / 2]) {
      if (wheelModel) {
        const wheel = wheelModel.clone(true);
        wheel.position.set(x, 0, z);
        group.add(wheel);
      } else {
        const tire = markTrafficWheelMesh(new THREE.Mesh(
          new THREE.CylinderGeometry(profile.wheelRadius, profile.wheelRadius, 0.32, 24),
          rubber
        ));
        tire.rotation.z = Math.PI / 2;
        tire.position.set(x, profile.wheelRadius, z);
        tire.castShadow = true;
        group.add(tire);
        for (let tread = 0; tread < 18; tread++) {
          const angle = tread * Math.PI / 9;
          setDetailTransform(
            wheelTreads,
            treadIndex++,
            x,
            profile.wheelRadius + Math.cos(angle) * profile.wheelRadius * 0.98,
            z + Math.sin(angle) * profile.wheelRadius * 0.98,
            angle
          );
        }
        const hub = markTrafficWheelMesh(new THREE.Mesh(
          new THREE.CylinderGeometry(profile.wheelRadius * 0.52, profile.wheelRadius * 0.52, 0.34, 16),
          rim
        ));
        hub.rotation.z = Math.PI / 2;
        hub.position.copy(tire.position);
        group.add(hub);
        for (const side of [-1, 1]) {
          const faceX = x + side * 0.18;
          setDetailTransform(rimLips, rimIndex++, faceX, profile.wheelRadius, z, 0, Math.PI / 2);
          setDetailTransform(hubCaps, capIndex++, faceX + side * 0.012, profile.wheelRadius, z, 0, 0, Math.PI / 2);
          for (let spoke = 0; spoke < 8; spoke++) {
            const angle = spoke * Math.PI / 4;
            setDetailTransform(
              wheelSpokes,
              spokeIndex++,
              faceX + side * 0.008,
              profile.wheelRadius + Math.sin(angle) * profile.wheelRadius * 0.24,
              z + Math.cos(angle) * profile.wheelRadius * 0.24,
              angle
            );
          }
        }
      }
      for (const side of [-1, 1]) {
        setDetailTransform(wheelArches, archIndex++, side * (profile.track + 0.045), profile.wheelRadius, z, 0, Math.PI / 2);
      }
    }
  }
  for (const detailMesh of (wheelModel ? [wheelArches] : [wheelTreads, wheelSpokes, rimLips, hubCaps, wheelArches])) {
    detailMesh.instanceMatrix.needsUpdate = true;
    group.add(detailMesh);
  }
  for (const z of [bedCenterZ - profile.bedLength * 0.38, bedCenterZ + profile.bedLength * 0.38]) {
    for (const side of [-1, 1]) {
      addRounded(0.035, 0.07, 0.08, chrome, side * (profile.bedWidth / 2 - 0.12), 1.03, z, 0.012);
    }
  }
  vehiclePaintMaterials.set(group, paint);
  return group;
}

function createVehicle(color, type = 'car', wheelModels = {}) {
  if (type === 'bus') return createCoachVehicle(color);
  if (type === 'minibus') return createCoachVehicle(color, true);
  if (type === 'van' || type === 'truck') {
    return createLargeVehicle(type, color, type === 'truck' ? wheelModels.truck : null);
  }
  if (type === 'pickup') return createPickupVehicle(color, type, wheelModels.pickup);
  const group = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.24,
    metalness: 0.32,
    clearcoat: 1,
    clearcoatRoughness: 0.12
  });
  const trim = new THREE.MeshStandardMaterial({ color: 0x14181d, roughness: 0.42, metalness: 0.18 });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x35566a,
    roughness: 0.12,
    metalness: 0.12,
    transparent: true,
    opacity: 0.92
  });

  const body = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.58, 4.12), paint);
  body.position.y = 0.58;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  const hood = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.12, 1.15), paint);
  hood.position.set(0, 0.92, -1.42);
  hood.rotation.x = -0.05;
  hood.castShadow = true;
  group.add(hood);

  const cabinShape = new THREE.BoxGeometry(1.58, 0.68, 2.18);
  const cabin = new THREE.Mesh(cabinShape, paint);
  cabin.position.set(0, 1.16, 0.18);
  cabin.castShadow = true;
  group.add(cabin);

  const windshield = new THREE.Mesh(new THREE.PlaneGeometry(1.42, 0.58), glass);
  windshield.position.set(0, 1.21, -0.91);
  windshield.rotation.x = -0.28;
  group.add(windshield);

  const rearGlass = new THREE.Mesh(new THREE.PlaneGeometry(1.38, 0.48), glass);
  rearGlass.position.set(0, 1.18, 1.28);
  rearGlass.rotation.x = 0.30;
  rearGlass.rotation.y = Math.PI;
  group.add(rearGlass);

  const cabinTrim = new THREE.MeshStandardMaterial({ color: 0x24282b, roughness: 0.86 });
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.42, 0.42), cabinTrim);
  for (const x of [-0.48, 0.48]) {
    const frontSeat = seat.clone();
    frontSeat.position.set(x, 0.98, 0.22);
    group.add(frontSeat);
    const backrest = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.48, 0.12), cabinTrim);
    backrest.position.set(x, 1.22, 0.4);
    group.add(backrest);
  }
  const dashboard = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.16, 0.32), cabinTrim);
  dashboard.position.set(0, 0.94, -0.82);
  group.add(dashboard);

  for (const side of [-1, 1]) {
    const sideWindow = new THREE.Mesh(new THREE.PlaneGeometry(0.82, 0.42), glass);
    sideWindow.position.set(side * 0.796, 1.22, 0.18);
    sideWindow.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
    group.add(sideWindow);

    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 0.28), trim);
    mirror.position.set(side * 1.02, 1.22, -0.72);
    mirror.castShadow = true;
    group.add(mirror);
  }

  const bumperFront = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.16, 0.16), trim);
  bumperFront.position.set(0, 0.36, -2.12);
  group.add(bumperFront);
  const bumperRear = bumperFront.clone();
  bumperRear.position.z = 2.12;
  group.add(bumperRear);
  const grilleMat = new THREE.MeshStandardMaterial({ color: 0x20272c, roughness: 0.42, metalness: 0.18 });
  const frontGrille = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.2, 0.045), grilleMat);
  frontGrille.position.set(0, 0.63, -2.14);
  group.add(frontGrille);
  const grilleChrome = new THREE.MeshStandardMaterial({ color: 0x9ca6ad, roughness: 0.35, metalness: 0.65 });
  for (let slat = 0; slat < 4; slat++) {
    const line = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.018, 0.02), grilleChrome);
    line.position.set(0, 0.57 + slat * 0.045, -2.17);
    group.add(line);
  }
  const plateMat = new THREE.MeshStandardMaterial({ color: 0xe7e6dc, roughness: 0.7 });
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.025), plateMat);
  plate.position.set(0, 0.38, -2.22);
  group.add(plate);

  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xeef7ff,
    emissive: 0xddeeff,
    emissiveIntensity: 1.8,
    roughness: 0.15
  });
  const tailLightMat = new THREE.MeshStandardMaterial({
    color: 0xff342e,
    emissive: 0xff0000,
    emissiveIntensity: 1.4,
    roughness: 0.2
  });
  for (const side of [-1, 1]) {
    const headlight = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 0.05), headlightMat);
    headlight.position.set(side * 0.58, 0.72, -2.075);
    group.add(headlight);
    const tailLight = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.16, 0.05), tailLightMat);
    tailLight.position.set(side * 0.58, 0.72, 2.075);
    group.add(tailLight);
  }

  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.82, metalness: 0.12 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xc4c9ce, roughness: 0.28, metalness: 0.82 });
  for (const x of [-0.95, 0.95]) {
    for (const z of [-1.25, 1.25]) {
      const wheel = markTrafficWheelMesh(
        new THREE.Mesh(new THREE.CylinderGeometry(0.39, 0.39, 0.24, 20), wheelMat)
      );
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(x, 0.39, z);
      wheel.castShadow = true;
      group.add(wheel);
      const rim = markTrafficWheelMesh(
        new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.252, 12), rimMat)
      );
      rim.rotation.z = Math.PI / 2;
      rim.position.set(x, 0.39, z);
      rim.castShadow = true;
      group.add(rim);
    }
  }
  group.scale.set(1.08, 1.08, 1.08);
  vehiclePaintMaterials.set(group, paint);
  return group;
}

function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function getObjectBounds(object, useExactMeshBounds = false) {
  object.updateMatrixWorld(true);
  let hasSkinnedMesh = false;
  object.traverse(child => {
    if (!child.isSkinnedMesh) return;
    child.skeleton.update();
    hasSkinnedMesh = true;
  });
  if (useExactMeshBounds) {
    const bounds = new THREE.Box3();
    const vertex = new THREE.Vector3();
    object.traverse(child => {
      if (!child.isMesh || !child.geometry.attributes.position) return;
      const geometry = child.geometry;
      const indices = geometry.index;
      const start = indices ? geometry.drawRange.start : 0;
      const availableCount = indices?.count ?? geometry.attributes.position.count;
      const end = Number.isFinite(geometry.drawRange.count)
        ? Math.min(availableCount, start + geometry.drawRange.count)
        : availableCount;
      for (let index = start; index < end; index++) {
        child.getVertexPosition(indices ? indices.getX(index) : index, vertex);
        bounds.expandByPoint(vertex.applyMatrix4(child.matrixWorld));
      }
    });
    return bounds;
  }
  return new THREE.Box3().setFromObject(object, hasSkinnedMesh);
}

function alignVehicleWheelAxles(model, axleLayout) {
  const wheelPivots = [];
  model.traverse(object => {
    if (object.userData.trafficWheelPivot) wheelPivots.push(object);
  });
  const alignedPivots = new Set();
  axleLayout.forEach(({ sourceZ, targetZ, tolerance = 0.9, wheelCount = 2 }) => {
    if (![sourceZ, targetZ, tolerance, wheelCount].every(Number.isFinite) ||
      tolerance <= 0 || !Number.isInteger(wheelCount) || wheelCount < 1) {
      throw new Error('La configuración de ejes del vehículo no es válida.');
    }
    const axleWheels = wheelPivots.filter(pivot =>
      !alignedPivots.has(pivot) && Math.abs(pivot.position.z - sourceZ) <= tolerance
    );
    if (axleWheels.length !== wheelCount) {
      throw new Error(
        `Se esperaban ${wheelCount} ruedas para el eje ubicado en Z=${sourceZ}.`
      );
    }
    axleWheels.forEach(pivot => {
      pivot.position.z = targetZ;
      alignedPivots.add(pivot);
    });
  });
  if (alignedPivots.size !== wheelPivots.length) {
    throw new Error('No se pudieron alinear todos los ejes configurados del vehículo.');
  }
  model.updateMatrixWorld(true);
}

function cloneVehicleTemplate(template) {
  let hasSkinnedMesh = false;
  template.traverse(object => {
    if (object.isSkinnedMesh) hasSkinnedMesh = true;
  });
  return hasSkinnedMesh ? cloneWithSkeletons(template) : template.clone(true);
}

function normalizeModel(
  model,
  targetHeight,
  rotationY = 0,
  rotationX = 0,
  useExactMeshBounds = false
) {
  if (rotationX || rotationY) {
    const yaw = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      rotationY
    );
    const tilt = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(1, 0, 0),
      rotationX
    );
    model.quaternion.copy(yaw.multiply(tilt));
  }
  const root = new THREE.Group();
  root.add(model);
  root.updateMatrixWorld(true);
  const bounds = getObjectBounds(root, useExactMeshBounds);
  const size = bounds.getSize(new THREE.Vector3());
  if (!Number.isFinite(size.y) || size.y <= 0) {
    throw new Error('El modelo no tiene una altura válida.');
  }
  const center = bounds.getCenter(new THREE.Vector3());
  model.position.set(-center.x, -bounds.min.y, -center.z);
  root.scale.setScalar(targetHeight / size.y);
  if (useExactMeshBounds) root.userData.useExactMeshBounds = true;
  root.updateMatrixWorld(true);
  return root;
}

const sceneModelCategories = {
  people: 'Personas',
  animals: 'Animales',
  plants: 'Vegetación',
  vehicles: 'Vehículos',
  machinery: 'Maquinaria',
  roadside: 'Mobiliario y seguridad vial',
  custom: 'Modelos importados'
};
const vegetationTreeSpecies = [
  { id: 'huaranhuay', label: 'Huaranhuay', filename: 'huaranhuay.glb', height: 10, sampleInterval: 72 },
  { id: 'queuna', label: 'Queuña', filename: 'queuna.glb', height: 10, sampleInterval: 90 },
  {
    id: 'low-poly',
    label: 'Árbol frondoso (bajo poligonaje)',
    filename: 'tree_low_poly_lowpoly.glb',
    height: 6,
    sampleInterval: 18
  }
];
const vegetationTreeSpeciesById = new Map(
  vegetationTreeSpecies.map(species => [species.id, species])
);
const sceneModelCatalog = [
  { id: 'pedestrian-casual', label: 'Persona · ropa casual', category: 'people', path: '../Modelo Vehiculos/boy-in-a-blue-graphic-tee/source/Boy in a Blue Graphic Tee - Rodrigo.glb', height: 1.72 },
  { id: 'pedestrian-walking', label: 'Persona · caminando', category: 'people', path: '../Modelo Vehiculos/beach_walking_girl.glb', height: 1.72 },
  { id: 'casual-confidence', label: 'Persona · casual confidence', category: 'people', path: '../Modelo Vehiculos/casual_confidence.glb', height: 1.72 },
  { id: 'confident-professional', label: 'Persona · profesional', category: 'people', path: '../Modelo Vehiculos/confident_professional.glb', height: 1.72 },
  { id: 'confident-stride', label: 'Persona · caminata segura', category: 'people', path: '../Modelo Vehiculos/confident_stride.glb', height: 1.72 },
  { id: 'denim-stride', label: 'Persona · ropa de mezclilla', category: 'people', path: '../Modelo Vehiculos/denim_stride.glb', height: 1.72 },
  { id: 'professional-poise', label: 'Persona · postura profesional', category: 'people', path: '../Modelo Vehiculos/professional_poise.glb', height: 1.72 },
  { id: 'stretching-person', label: 'Persona · estiramiento', category: 'people', path: '../Modelo Vehiculos/stretching.glb', height: 1.72 },
  { id: 'summer-confidence', label: 'Persona · ropa de verano', category: 'people', path: '../Modelo Vehiculos/summer_confidence.glb', height: 1.72 },
  { id: 'casual-confidence-a', label: 'Persona · casual confidence (A)', category: 'people', path: '../Modelo Vehiculos/casual-confidence/source/Casual Confidence (97).glb', height: 1.72 },
  { id: 'casual-confidence-b', label: 'Persona · casual confidence (B)', category: 'people', path: '../Modelo Vehiculos/casual-confidence (1)/source/Casual Confidence (71).glb', height: 1.72 },
  { id: 'pink-top-person', label: 'Persona · blusa rosa', category: 'people', path: '../Modelo Vehiculos/confident-in-pink-top/source/Confident in Pink Top.glb', height: 1.72 },
  { id: 'corporate-person', label: 'Persona · traje gris', category: 'people', path: '../Modelo Vehiculos/corporate-portrait-in-a-gray-suit/source/Corporate Portrait in a Gray Suit.glb', height: 1.72 },
  { id: 'crisscross-person', label: 'Persona · brazos cruzados', category: 'people', path: '../Modelo Vehiculos/crisscross-confidence/source/Crisscross Confidence.glb', height: 1.72 },
  { id: 'pink-tie-person', label: 'Persona · camisa corta y jeans', category: 'people', path: '../Modelo Vehiculos/pink-tie-front-crop-top-with-blue-jeans/source/Pink Tie-Front Crop Top with Blue Jeans.glb', height: 1.72 },
  { id: 'casual-portrait-person', label: 'Persona · retrato casual', category: 'people', path: '../Modelo Vehiculos/source/Casual Confidence Portrait (6).glb', height: 1.72 },
  { id: 'dog-pitbull', label: 'Perro', category: 'animals', path: '../Modelo Vehiculos/pitbull/source/pitbull.glb', height: 0.8 },
  { id: 'camel', label: 'Camello', category: 'animals', path: '../Modelo Vehiculos/low-poly-golden--desert-camel-3d-model-free/source/4f644cbc-366a-4258-9c35-35dbe52d5d33.glb', height: 2.1 },
  { id: 'spotted-deer', label: 'Ciervo moteado', category: 'animals', path: '../Modelo Vehiculos/chital-deer-animal-3d-model-free/source/Meshy_AI_Spotted_Fawn_1020023618_texture.glb', height: 1.4 },
  { id: 'barbary-lion', label: 'León de Berbería', category: 'animals', path: '../Modelo Vehiculos/barbary-lion/source/Barbary_Lion_textured_v3.glb', height: 1.2 },
  { id: 'passenger-pigeon', label: 'Paloma', category: 'animals', path: '../Modelo Vehiculos/passenger_pigeon_-_female.glb', height: 0.35 },
  { id: 'schomburgk-deer', label: 'Ciervo de Schomburgk', category: 'animals', path: '../Modelo Vehiculos/schomburgks_deer.glb', height: 1.4 },
  { id: 'walking-kitten', label: 'Gatito caminando', category: 'animals', path: '../Modelo Vehiculos/gato/source/kitten_walk.glb', height: 0.35 },
  ...vegetationTreeSpecies.map(species => ({
    id: `tree-${species.id}`,
    label: species.label,
    category: 'plants',
    treeSpeciesId: species.id
  })),
  { id: 'bench', label: 'Banca', category: 'roadside', path: '../Bancas/banca.glb', height: 1.2 },
  { id: 'park-bench', label: 'Banca de parque', category: 'roadside', path: '../Bancas/banca_de_parque.glb', height: 1.2 },
  { id: 'tree-bench', label: 'Banca circular con árbol', category: 'roadside', path: '../Bancas/banca_arbol.glb', height: 3.5 },
  { id: 'traffic-cone', label: 'Cono de tránsito', category: 'roadside', path: '../Modelo Vehiculos/traffic_cone__cono_de_transito.glb', height: 0.75 },
  { id: 'traffic-signal-pack', label: 'Paquete de semáforos', category: 'roadside', path: '../Modelo Vehiculos/new_2026_dialight_120vac_traffic_signals_pack.glb', height: 3.2 },
  { id: 'light-pole-1', label: 'Poste de luz · modelo 1', category: 'roadside', path: '../Postes/poste_de_luz_1.glb', height: 8 },
  { id: 'light-pole-lamppost', label: 'Poste de luz · lamppost', category: 'roadside', path: '../Postes/lamppost_-_poste_de_luz.glb', height: 8 },
  { id: 'wheel-loader', label: 'Cargador frontal con ruedas', category: 'machinery', path: '../Modelo Vehiculos/wheel_loader.glb', height: 3.8 },
  { id: 'volvo-fh12-truck', label: 'Tractocamión Volvo FH12 (estático)', category: 'machinery', path: '../Modelo Vehiculos/volvo-fh12-_intercooler.glb', height: 3.8 },
  { id: 'jcb-3cx-backhoe', label: 'Retroexcavadora JCB 3CX', category: 'machinery', path: '../Modelo Vehiculos/jcb_backhoe_loader_3cx_tractor.glb', height: 3.1 },
  { id: 'thai-tuk-tuk', label: 'Tuk-tuk · estilo tailandés (estático)', category: 'vehicles', path: '../Modelo Vehiculos/thai_tuk-tuk_-_3d_model_pbr_real-time.glb', height: 2.2 },
];

function populateSceneModelCatalog() {
  const select = $('sceneModelCatalog');
  if (!select) return;
  const groups = new Map();
  sceneModelCatalog.forEach(asset => {
    let group = groups.get(asset.category);
    if (!group) {
      group = document.createElement('optgroup');
      group.label = sceneModelCategories[asset.category];
      groups.set(asset.category, group);
      select.append(group);
    }
    const option = document.createElement('option');
    option.value = asset.id;
    option.textContent = asset.label;
    group.append(option);
  });
}

function populateVegetationTreeSpecies() {
  const select = $('roadsideTreeSpecies');
  if (!select) return;
  vegetationTreeSpecies.forEach(species => {
    const option = document.createElement('option');
    option.value = species.id;
    option.textContent = species.label;
    select.append(option);
  });
  select.value = 'low-poly';
}

async function getSceneModelTemplate(asset) {
  if (sceneModelTemplates.has(asset.id)) return sceneModelTemplates.get(asset.id);
  const template = asset.treeSpeciesId
    ? (await getTreeModel(asset.treeSpeciesId)).clone(true)
    : normalizeModel(
      await loadGLTFUrl(new URL(asset.path, import.meta.url).href),
      asset.height * CONFIG.vertExag
    );
  sceneModelTemplates.set(asset.id, template);
  return template;
}

function sceneModelPlacement(station, offset, side) {
  if (activePath.length < 2) {
    const target = orbitControls.target.clone();
    const groundHeight = terrainMesh?.userData.source
      ? getTerrainHeight.sampleNullable?.(target.x, target.z)
      : terrainMesh
        ? getTerrainHeight(target.x, target.z)
        : null;
    if (Number.isFinite(groundHeight)) target.y = groundHeight;
    return { position: target, heading: 0 };
  }
  const progress = pathProgressAtStation(activePath, station);
  if (!progress) {
    const startStation = Number.isFinite(activePath[0].station) ? activePath[0].station : 0;
    const endStation = Number.isFinite(activePath.at(-1).station)
      ? activePath.at(-1).station
      : activePath.slice(1).reduce(
        (total, point, index) => total + point.distanceTo(activePath[index]),
        0
      );
    throw new Error(`La progresiva debe estar entre ${startStation.toFixed(2)} y ${endStation.toFixed(2)} m.`);
  }
  const distance = progress.progress * progress.totalDistance;
  let traversed = 0;
  let position = null;
  let tangent = null;
  for (let index = 1; index < activePath.length; index++) {
    const start = activePath[index - 1];
    const end = activePath[index];
    const segmentLength = start.distanceTo(end);
    if (traversed + segmentLength < distance && index < activePath.length - 1) {
      traversed += segmentLength;
      continue;
    }
    const fraction = segmentLength > 0
      ? THREE.MathUtils.clamp((distance - traversed) / segmentLength, 0, 1)
      : 0;
    position = new THREE.Vector3().lerpVectors(start, end, fraction);
    tangent = new THREE.Vector3(end.x - start.x, 0, end.z - start.z).normalize();
    break;
  }
  if (!position || !tangent?.lengthSq()) {
    throw new Error('No se pudo determinar la ubicación sobre el alineamiento.');
  }
  const sideSign = side === 'right' ? -1 : side === 'left' ? 1 : 0;
  const normal = new THREE.Vector3(-tangent.z, 0, tangent.x);
  position.addScaledVector(normal, offset * sideSign);
  const groundHeight = terrainMesh?.userData.source
    ? getTerrainHeight.sampleNullable?.(position.x, position.z)
    : terrainMesh
      ? getTerrainHeight(position.x, position.z)
      : null;
  if (Number.isFinite(groundHeight)) position.y = groundHeight;
  return {
    position,
    heading: Math.atan2(-tangent.x, -tangent.z)
  };
}

async function addSceneModel(asset) {
  if (!asset) throw new Error('Selecciona un elemento de la biblioteca.');
  const station = Number.parseFloat($('sceneModelStation').value);
  const offset = Number.parseFloat($('sceneModelOffset').value);
  const verticalOffset = Number.parseFloat($('sceneModelVerticalOffset').value);
  if (!Number.isFinite(station) || !Number.isFinite(offset) || offset < 0 ||
      !Number.isFinite(verticalOffset) || verticalOffset < -100 || verticalOffset > 100) {
    throw new Error('Revisa la progresiva, la separación lateral y la elevación.');
  }
  const template = await getSceneModelTemplate(asset);
  const model = template.clone(true);
  const placement = sceneModelPlacement(station, offset, $('sceneModelSide').value);
  model.name = asset.label;
  model.position.copy(placement.position);
  model.position.y += verticalOffset;
  model.rotation.y = placement.heading;
  model.userData.sceneModelId = asset.id;
  model.userData.sceneModelCategory = asset.category;
  model.userData.toolspaceKey = `scene-model:${nextSceneModelId++}`;
  model.traverse(object => {
    if (object.isMesh) {
      object.castShadow = true;
      object.receiveShadow = true;
    }
  });
  scene.add(model);
  registerPlacedSceneModel(asset, model);
  const locationDescription = activePath.length > 1
    ? `en PK ${station.toFixed(2)} m, lado ${$('sceneModelSide').selectedOptions[0].textContent.toLowerCase()}`
    : 'en el centro de la vista';
  setStatus(`"${asset.label}" agregado ${locationDescription}.`);
  return model;
}

function registerPlacedSceneModel(asset, model) {
  placedSceneModels.push({ asset, object: model, key: model.userData.toolspaceKey });
  renderToolspace();
}

function fitVehicleToDimensions(group, dimensions) {
  const targetDimensions = [dimensions.width, dimensions.height, dimensions.length];
  if (!targetDimensions.every(value => Number.isFinite(value) && value > 0)) {
    throw new Error('Las dimensiones físicas del vehículo no son válidas.');
  }

  group.updateMatrixWorld(true);
  const bounds = getObjectBounds(group, group.userData.useExactMeshBounds === true);
  const size = bounds.getSize(new THREE.Vector3());
  if (![size.x, size.y, size.z].every(value => Number.isFinite(value) && value > 0)) {
    throw new Error('El modelo del vehículo no tiene dimensiones válidas.');
  }

  const center = bounds.getCenter(new THREE.Vector3());
  const centerInGroup = group.worldToLocal(center.clone());
  const minimumInGroup = group.worldToLocal(
    new THREE.Vector3(center.x, bounds.min.y, center.z)
  );
  const fitScale = new THREE.Vector3(
    dimensions.width / size.x,
    dimensions.height / size.y,
    dimensions.length / size.z
  );
  const visualRoot = new THREE.Group();
  visualRoot.name = 'vehicleVisualRoot';
  group.add(visualRoot);
  for (const child of group.children.slice()) {
    if (child !== visualRoot) visualRoot.add(child);
  }
  visualRoot.scale.copy(group.scale).multiply(fitScale);
  visualRoot.position.set(
    -centerInGroup.x * visualRoot.scale.x,
    -minimumInGroup.y * visualRoot.scale.y,
    -centerInGroup.z * visualRoot.scale.z
  );
  group.scale.set(1, 1, 1);
  group.updateMatrixWorld(true);
}

function getVehicleWheelContacts(group, type, trafficWheels = []) {
  const asset = trafficModelAssets[type];
  if (asset?.trackAnimation) {
    return getTrackSupportContacts(group, asset.trackAnimation.meshes);
  }
  if (asset?.noWheelContacts) return [];
  const measuredContacts = trafficWheels
    .map(wheel => wheel.contact)
    .filter(contact => contact &&
      [contact.x, contact.y, contact.z, contact.radius].every(Number.isFinite));
  const minimumContactCount = asset?.wheelContactCount || asset?.wheelCount || 4;
  if (measuredContacts.length >= minimumContactCount) return measuredContacts;

  const layouts = {
    pickup: { x: 1.02, axles: [-1.55, 1.55], radius: 0.45 },
    van: { x: 1.12, axles: [-1.72, 1.72], radius: 0.48 },
    truck: { x: 1.28, axles: [-4.3, 1.0, 3.0], radius: 0.48 },
    minibus: { x: 1.25, axles: [-2.45, 3.75], radius: 0.48 },
    bus: { x: 1.25, axles: [-2.45, 3.75, 4.95], radius: 0.48 }
  };
  if (type === 'irizarI6') {
    const wheelPivots = [];
    group.updateMatrixWorld(true);
    group.traverse(object => {
      if (object.userData.trafficWheelPivot === true) wheelPivots.push(object);
    });
    if (wheelPivots.length === 4) {
      return wheelPivots.map(pivot => {
        const bounds = getObjectBounds(pivot);
        const size = bounds.getSize(new THREE.Vector3());
        const center = group.worldToLocal(pivot.getWorldPosition(new THREE.Vector3()));
        return {
          x: center.x,
          z: center.z,
          centerY: center.y,
          radius: Math.max(size.y, size.z) / 2
        };
      });
    }
  }
  if (
    type === 'car' ||
    type === 'gt500' ||
    Object.prototype.hasOwnProperty.call(trafficModelAssets, type)
  ) {
    group.updateMatrixWorld(true);
    if (type !== 'car') {
      const tireContacts = [];
      group.traverse(object => {
        if (!object.isMesh || object.userData.trafficWheelContact !== true) return;
        const bounds = getObjectBounds(object);
        const center = bounds.getCenter(new THREE.Vector3());
        const localCenter = group.worldToLocal(center.clone());
        const duplicate = tireContacts.find(contact =>
          Math.abs(contact.x - localCenter.x) < 0.12 &&
          Math.abs(contact.z - localCenter.z) < 0.12
        );
        if (duplicate) return;
        tireContacts.push({
          x: localCenter.x,
          z: localCenter.z,
          centerY: localCenter.y,
          radius: Math.max(0.01, center.y - bounds.min.y)
        });
      });
      if (tireContacts.length >= 4) return tireContacts;
    }
    const bounds = getObjectBounds(group);
    const size = bounds.getSize(new THREE.Vector3());
    const radius = Math.min(size.y * 0.2, 0.38);
    const axlePositions = [
      bounds.min.z + size.z * 0.28,
      bounds.max.z - size.z * 0.28
    ];
    return axlePositions.flatMap(z => [-1, 1].map(side => ({
      x: side * size.x * 0.34,
      z,
      centerY: radius,
      radius
    })));
  }
  const layout = layouts[type];
  if (!layout) return [];
  return layout.axles.flatMap(z => [-1, 1].map(side => ({
    x: side * layout.x,
    z,
    centerY: layout.radius,
    radius: layout.radius
  })));
}

function getTreeModel(type) {
  const species = vegetationTreeSpeciesById.get(type);
  if (!species) throw new Error(`El tipo de árbol "${type}" no está disponible.`);
  if (!treeModelPromises.has(type)) {
    const modelPromise = loadGLTFUrl(
      new URL(`../Vegetacion/${species.filename}`, import.meta.url).href
    )
      .then(model => normalizeModel(model, species.height * CONFIG.vertExag))
      .catch(error => {
        treeModelPromises.delete(type);
        throw new Error(`No se pudo cargar ${species.label}: ${error.message}`);
      });
    treeModelPromises.set(type, modelPromise);
  }
  return treeModelPromises.get(type);
}

function getCarModel() {
  if (!carModelPromise) {
    carModelPromise = loadGLTFUrl(new URL('../assets/models/red-car.glb', import.meta.url).href)
      .then(model => {
        splitVehicleWheelMeshesBySpatialCenters(model, {
          meshes: ['Obj_000005', 'Obj_000006', 'Obj_000007'],
          wheelCenters: [
            { x: 1954.7, y: 384.9, z: -678.9 },
            { x: 1954.7, y: 384.9, z: 803.4 },
            { x: 4555.2, y: 384.9, z: -675.6 },
            { x: 4555.2, y: 384.9, z: 800.2 }
          ],
          // The rim spokes reach about 300 mm from the axle; 150 left them stationary.
          maxWheelDistance: 350
        });
        const normalizedModel = normalizeModel(
          model,
          trafficVehicleSpecs.car.dimensions.height,
          -Math.PI / 2
        );
        normalizedModel.traverse(object => {
          if (object.userData.trafficWheelPivot === true) {
            object.userData.trafficWheelAxleDirection = [1, 0, 0];
          }
        });
        markVehicleWheelContacts(normalizedModel);
        return normalizedModel;
      })
      .catch(error => {
        carModelPromise = null;
        throw error;
      });
  }
  return carModelPromise;
}

function isVehicleWheelMeshName(name) {
  return !/(?:spare|extra|steering|fifthwheel)/i.test(name) &&
    (/(?:wheel|tyre|tire|llanta|rueda)/i.test(name) ||
      /(?:^|[^a-z])rim(?:$|[^a-z])/i.test(name));
}

function markVehicleWheelContacts(model, matcher) {
  let matchedByPattern = false;
  if (matcher) {
    model.traverse(object => {
      if (!object.name || !matcher.test(object.name)) return;
      matchedByPattern = true;
      object.traverse(child => {
        if (child.isMesh) child.userData.trafficWheelContact = true;
      });
    });
  }
  if (matchedByPattern) return;

  model.traverse(object => {
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    const hasWheelMaterial = materials.some(material =>
      !/steering/i.test(material?.name || '') &&
      /(?:^|[^a-z])(?:tire|tyre|wheel|wheels|llanta|rueda)(?:$|[^a-z])/i.test(material?.name || '')
    );
    if (object.isMesh && hasWheelMaterial) {
      object.userData.trafficWheelContact = true;
    }
    if (object.isMesh && isVehicleWheelMeshName(object.name)) {
      object.userData.trafficWheelContact = true;
    }
  });
}

function isVehicleTireMesh(object) {
  if (!object.isMesh || /(?:spare|extra)/i.test(object.name)) return false;
  const hasWheelName = /(?:wheel|tyre|tire|llanta|rueda)/i.test(object.name);
  if (/^(?:body|chassis|carbody)$/i.test(object.name) ||
    (/(?:brake|caliper|rotor)/i.test(object.name) && !hasWheelName)) {
    return false;
  }
  if (hasWheelName) return true;
  const materials = Array.isArray(object.material) ? object.material : [object.material];
  const searchableNames = [object.name, ...materials.map(material => material?.name || '')].join(' ');
  return /(?:tire|tyre|tread|neumatic|pneu)/i.test(searchableNames);
}

function collectTrafficWheelObjects(group, type) {
  const wheels = [];
  if (trafficModelAssets[type]?.wheelDetection === false) return wheels;
  const groupedWheelObjects = [];
  const candidates = [];
  const meshes = [];
  const wheelComponentCenterTolerance = 0.8;
  group.updateMatrixWorld(true);
  const preparedPivots = [];
  group.traverse(object => {
    if (object.userData.trafficWheelPivot === true) preparedPivots.push(object);
  });
  group.traverse(object => {
    if (!object.isMesh) return;
    meshes.push(object);
    if (object.userData.trafficWheelContact === true ||
      (!trafficModelAssets[type]?.wheelDetectionStrict && isVehicleTireMesh(object))) {
      object.userData.trafficWheelContact = true;
      candidates.push(object);
    }
  });
  const modelBounds = getObjectBounds(group);
  const modelSize = modelBounds.getSize(new THREE.Vector3());
  const modelCenter = modelBounds.getCenter(new THREE.Vector3());
  const uniqueWheelCenters = objects => {
    const centers = [];
    objects.forEach(object => {
      const center = getObjectBounds(object).getCenter(new THREE.Vector3());
      if (!centers.some(existing =>
        existing.distanceTo(center) < wheelComponentCenterTolerance
      )) centers.push(center);
    });
    return centers;
  };
  const inferred = trafficModelAssets[type]?.wheelDetectionStrict
    ? []
    : meshes.filter(object => {
    if (candidates.includes(object) || object.userData.trafficWheelStationary === true) return false;
    const bounds = getObjectBounds(object);
    if (bounds.isEmpty()) return false;
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    const dimensions = [size.x, size.y, size.z].sort((first, second) => first - second);
    const axleWidth = dimensions[0];
    const radialMin = dimensions[1];
    const radialMax = dimensions[2];
    const heightFraction = (center.y - modelBounds.min.y) / Math.max(modelSize.y, 0.001);
    const lateralFraction = Math.abs(center.x - modelCenter.x) / Math.max(modelSize.x, 0.001);
    return radialMin >= 0.35 &&
      radialMin <= Math.min(modelSize.y * 0.7, 1.8) &&
      radialMin / Math.max(radialMax, 0.001) >= 0.65 &&
      axleWidth <= radialMin * 0.9 &&
      heightFraction >= 0.12 &&
      heightFraction <= 0.58 &&
      lateralFraction >= 0.28;
  });
  const existingWheelCenters = uniqueWheelCenters(candidates);
  if (existingWheelCenters.length < 4) {
    const inferredCenters = uniqueWheelCenters([...candidates, ...inferred]);
    const spansBothSides = inferredCenters.some(center => center.x < modelCenter.x) &&
      inferredCenters.some(center => center.x > modelCenter.x);
    const longitudinalSpan = inferredCenters.length
      ? Math.max(...inferredCenters.map(center => center.z)) -
        Math.min(...inferredCenters.map(center => center.z))
      : 0;
    if (inferredCenters.length >= 4 &&
      spansBothSides &&
      longitudinalSpan >= modelSize.z * 0.18) {
      candidates.push(...inferred);
    }
  } else {
    inferred.forEach(object => {
      const center = getObjectBounds(object).getCenter(new THREE.Vector3());
      if (existingWheelCenters.some(existing =>
        existing.distanceTo(center) <= wheelComponentCenterTolerance
      )) {
        object.userData.trafficWheelContact = true;
        candidates.push(object);
      }
    });
  }
  const createWheelState = (sourceMeshes, localCenter, configuredAxleOverride = null) => {
    const wheelAxisAnchor = sourceMeshes.find(isVehicleTireMesh) ||
      sourceMeshes.map(object => {
        const size = getObjectBounds(object).getSize(new THREE.Vector3());
        const dimensions = [size.x, size.y, size.z].sort((a, b) => a - b);
        const radialScore = dimensions[1] >= 0.35 &&
          dimensions[1] / Math.max(dimensions[2], 0.001) >= 0.65 &&
          dimensions[0] <= dimensions[1] * 0.9
          ? dimensions[1] * dimensions[2]
          : 0;
        return { object, radialScore };
      }).sort((a, b) => b.radialScore - a.radialScore)[0]?.object || null;
    const steeringPivot = new THREE.Group();
    steeringPivot.name = `${sourceMeshes[0]?.name || 'wheel'}-steeringPivot`;
    steeringPivot.position.copy(localCenter);
    steeringPivot.rotation.order = 'YXZ';
    group.add(steeringPivot);
    const rollingPivot = new THREE.Group();
    rollingPivot.name = `${sourceMeshes[0]?.name || 'wheel'}-rollingPivot`;
    rollingPivot.rotation.order = 'XYZ';
    steeringPivot.add(rollingPivot);
    group.updateMatrixWorld(true);
    const groupInverse = group.matrixWorld.clone().invert();
    const sourceWheelBounds = new THREE.Box3();
    const sourceAxleBounds = new THREE.Box3();
    sourceMeshes.forEach(object => {
      object.updateWorldMatrix(true, false);
      if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
      if (!object.geometry.boundingBox) return;
      const localBounds = object.geometry.boundingBox.clone().applyMatrix4(
        groupInverse.clone().multiply(object.matrixWorld)
      );
      sourceWheelBounds.union(localBounds);
      if (object === wheelAxisAnchor) sourceAxleBounds.copy(localBounds);
    });
    const wheelCenter = sourceWheelBounds.getCenter(new THREE.Vector3());
    const centerOnAxleAxis = trafficModelAssets[type]?.wheelCenterOnAxleAxis === true;
    const pivotOffset = new THREE.Matrix4().makeTranslation(
      centerOnAxleAxis ? -wheelCenter.x : -localCenter.x,
      -localCenter.y,
      -localCenter.z
    );
    const configuredAxle = configuredAxleOverride ||
      trafficModelAssets[type]?.wheelAxleDirections?.[sourceMeshes[0]?.name];
    if (configuredAxle) {
      const axleDirection = new THREE.Vector3(...configuredAxle).normalize();
      if (axleDirection.x < 0) axleDirection.negate();
      const alignAxle = new THREE.Matrix4().makeRotationFromQuaternion(
        new THREE.Quaternion().setFromUnitVectors(
          axleDirection,
          new THREE.Vector3(1, 0, 0)
        )
      );
      pivotOffset.premultiply(alignAxle);
    } else {
      const axleDirection = inferWheelAxleDirection(
        (sourceAxleBounds.isEmpty() ? sourceWheelBounds : sourceAxleBounds)
          .getSize(new THREE.Vector3())
      );
      const rollingOrientation = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(1, 0, 0),
        axleDirection
      );
      pivotOffset.premultiply(new THREE.Matrix4().makeRotationFromQuaternion(
        rollingOrientation.clone().invert()
      ));
      rollingPivot.quaternion.copy(rollingOrientation);
    }
    const transforms = sourceMeshes.map(object => {
      if (object.isSkinnedMesh) object.skeleton.update();
      object.updateWorldMatrix(true, false);
      return {
        object,
        matrix: pivotOffset.clone().multiply(
          groupInverse.clone().multiply(object.matrixWorld)
        )
      };
    });
    transforms.forEach(({ object, matrix }) => {
      const geometry = object.geometry.clone();
      let wheelMesh = object;
      if (object.isSkinnedMesh) {
        const position = geometry.attributes.position;
        const skinnedPosition = new THREE.Vector3();
        for (let index = 0; index < position.count; index++) {
          object.getVertexPosition(index, skinnedPosition);
          skinnedPosition.applyMatrix4(matrix);
          position.setXYZ(index, skinnedPosition.x, skinnedPosition.y, skinnedPosition.z);
        }
        position.needsUpdate = true;
        geometry.deleteAttribute('skinIndex');
        geometry.deleteAttribute('skinWeight');
        geometry.deleteAttribute('tangent');
        geometry.computeVertexNormals();
        wheelMesh = new THREE.Mesh(geometry, object.material);
        wheelMesh.name = object.name;
        wheelMesh.userData = { ...object.userData };
        wheelMesh.castShadow = object.castShadow;
        wheelMesh.receiveShadow = object.receiveShadow;
        wheelMesh.frustumCulled = object.frustumCulled;
        wheelMesh.renderOrder = object.renderOrder;
      } else {
        geometry.applyMatrix4(matrix);
        object.geometry = geometry;
        object.position.set(0, 0, 0);
        object.quaternion.identity();
        object.scale.set(1, 1, 1);
        object.matrix.identity();
        object.matrixAutoUpdate = true;
      }
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      object.parent?.remove(object);
      rollingPivot.add(wheelMesh);
    });
    group.updateMatrixWorld(true);
    const getRollingBounds = () => {
      const bounds = new THREE.Box3();
      const rollingPivotInverse = rollingPivot.matrixWorld.clone().invert();
      rollingPivot.traverse(object => {
        if (!object.isMesh) return;
        if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
        if (!object.geometry.boundingBox) return;
        bounds.union(object.geometry.boundingBox.clone().applyMatrix4(
          rollingPivotInverse.clone().multiply(object.matrixWorld)
        ));
      });
      return bounds;
    };
    const wheelBounds = getRollingBounds();
    const wheelSize = wheelBounds.getSize(new THREE.Vector3());
    const targetWheelRadius = trafficModelAssets[type]?.wheelRadius;
    const hasTargetWheelRadius = Number.isFinite(targetWheelRadius) && targetWheelRadius > 0;
    if ((hasTargetWheelRadius ||
      wheelSize.x <= Math.min(wheelSize.y, wheelSize.z) * 0.85) &&
      wheelSize.y > 0.01 &&
      wheelSize.z > 0.01) {
      const targetDiameter = hasTargetWheelRadius
        ? targetWheelRadius * 2
        : (wheelSize.y + wheelSize.z) / 2;
      const radialCorrection = new THREE.Matrix4().makeScale(
        1,
        targetDiameter / wheelSize.y,
        targetDiameter / wheelSize.z
      );
      const radialTolerance = trafficModelAssets[type]?.wheelRadialTolerance ?? 0.12;
      if (hasTargetWheelRadius ||
        Math.abs(wheelSize.y - wheelSize.z) > targetDiameter * radialTolerance) {
        rollingPivot.children.forEach(child => {
          if (!child.isMesh) return;
          child.geometry = child.geometry.clone();
          child.geometry.applyMatrix4(radialCorrection);
        });
        group.updateMatrixWorld(true);
        wheelBounds.copy(getRollingBounds());
        wheelBounds.getSize(wheelSize);
      }
    }
    const targetAxleWidth = trafficModelAssets[type]?.wheelAxleWidth;
    if (Number.isFinite(targetAxleWidth) && targetAxleWidth > 0.01 && wheelSize.x > 0.01) {
      const axleCenter = (wheelBounds.min.x + wheelBounds.max.x) / 2;
      const axialCorrection = new THREE.Matrix4()
        .makeScale(targetAxleWidth / wheelSize.x, 1, 1)
        .multiply(new THREE.Matrix4().makeTranslation(-axleCenter, 0, 0));
      rollingPivot.children.forEach(child => {
        if (!child.isMesh) return;
        child.geometry = child.geometry.clone();
        child.geometry.applyMatrix4(axialCorrection);
      });
      group.updateMatrixWorld(true);
      wheelBounds.copy(getRollingBounds());
      wheelBounds.getSize(wheelSize);
    }
    const radius = Math.max(0.01, (wheelSize.y + wheelSize.z) / 4);
    return {
      object: rollingPivot,
      baseQuaternion: rollingPivot.quaternion.clone(),
      steeringPivot,
      basePosition: steeringPivot.position.clone(),
      suspensionOffset: 0,
      radius,
      contact: {
        x: localCenter.x,
        y: localCenter.y,
        centerY: localCenter.y,
        z: localCenter.z,
        radius
      }
    };
  };
  if (preparedPivots.length) {
    const preparedCenters = preparedPivots.map(pivot =>
      pivot.getWorldPosition(new THREE.Vector3())
    );
    const isInPreparedPivot = object => {
      let parent = object.parent;
      while (parent) {
        if (parent.userData.trafficWheelPivot === true) return true;
        parent = parent.parent;
      }
      return false;
    };
    const tireComponents = new Set([
      ...meshes.filter(isVehicleTireMesh),
      ...inferred
    ]);
    tireComponents.forEach(tire => {
      if (isInPreparedPivot(tire)) return;
      const center = getObjectBounds(tire).getCenter(new THREE.Vector3());
      let nearestIndex = 0;
      let nearestDistance = center.distanceTo(preparedCenters[0]);
      for (let index = 1; index < preparedCenters.length; index++) {
        const distance = center.distanceTo(preparedCenters[index]);
        if (distance < nearestDistance) {
          nearestIndex = index;
          nearestDistance = distance;
        }
      }
      if (nearestDistance > wheelComponentCenterTolerance) return;
      preparedPivots[nearestIndex].attach(tire);
      tire.userData.trafficWheelContact = true;
    });
    group.updateMatrixWorld(true);
  }
  if (type === 'gt500' && preparedPivots.length === 4) {
    const localCenters = preparedPivots.map(object =>
      group.worldToLocal(object.getWorldPosition(new THREE.Vector3()))
    );
    return preparedPivots.map((object, index) => {
      let tire = null;
      object.traverse(child => {
        if (type === 'gt500'
          ? child.isMesh && /_tire_0$/i.test(child.name)
          : child.userData.trafficWheelContact === true) {
          tire = child;
        }
      });
      if (!tire) {
        throw new Error(`No se encontró el neumático del pivote GT500 "${object.name}".`);
      }

      const localCenter = localCenters[index];
      const steeringPivot = new THREE.Group();
      steeringPivot.position.copy(localCenter);
      steeringPivot.rotation.order = 'YXZ';
      group.add(steeringPivot);
      const rollingPivot = new THREE.Group();
      rollingPivot.rotation.order = 'XYZ';
      steeringPivot.add(rollingPivot);
      group.updateMatrixWorld(true);
      rollingPivot.attach(object);
      object.userData.trafficWheelPivot = false;
      group.updateMatrixWorld(true);

      tire.geometry.computeBoundingBox();
      const tireBounds = tire.geometry.boundingBox;
      if (!tireBounds) {
        throw new Error(`No se pudo medir el neumático del pivote GT500 "${object.name}".`);
      }
      const tireSize = tireBounds.getSize(new THREE.Vector3());
      const tireScale = tire.getWorldScale(new THREE.Vector3());
      const radius = (
        tireSize.y * Math.abs(tireScale.y) +
        tireSize.z * Math.abs(tireScale.z)
      ) / 4;
      if (!Number.isFinite(radius) || radius <= 0.01) {
        throw new Error(`El neumático del pivote GT500 "${object.name}" tiene un radio inválido.`);
      }
      return {
        object: rollingPivot,
        baseQuaternion: rollingPivot.quaternion.clone(),
        steeringPivot,
        radius,
        contact: {
          x: localCenter.x,
          y: localCenter.y,
          centerY: localCenter.y,
          z: localCenter.z,
          radius
        },
        steerable: /WheelFt/.test(object.name)
      };
    });
  }
  if (preparedPivots.length) {
    const localCenters = preparedPivots.map(object =>
      group.worldToLocal(object.getWorldPosition(new THREE.Vector3()))
    );
    const axleValues = localCenters.map(center => center.z);
    const frontZ = Math.min(...axleValues);
    return preparedPivots.map((object, index) => {
      const sourceMeshes = [];
      object.traverse(child => {
        if (child.isMesh) sourceMeshes.push(child);
      });
      const localCenter = localCenters[index];
      const wheel = createWheelState(
        sourceMeshes,
        localCenter,
        object.userData.trafficWheelAxleDirection
      );
      object.parent?.remove(object);
      wheel.steerable = !trafficModelAssets[type]?.trackAnimation &&
        Math.abs(localCenter.z - frontZ) < 0.35;
      return wheel;
    });
  }
  for (const object of candidates) {
    const bounds = getObjectBounds(object);
    const center = bounds.getCenter(new THREE.Vector3());
    const duplicate = groupedWheelObjects.find(item =>
      item.worldCenter.distanceToSquared(center) <
      wheelComponentCenterTolerance ** 2
    );
    if (duplicate) {
      duplicate.objects.push(object);
      continue;
    }
    groupedWheelObjects.push({
      worldCenter: center.clone(),
      objects: [object],
    });
  }
  const wheelComponentMatcher = trafficModelAssets[type]?.wheelComponentMatcher;
  if (wheelComponentMatcher) {
    meshes.forEach(component => {
      if (!wheelComponentMatcher.test(component.name) ||
        groupedWheelObjects.some(wheel => wheel.objects.includes(component))) return;
      const center = getObjectBounds(component).getCenter(new THREE.Vector3());
      let nearestWheel = null;
      let nearestDistance = Infinity;
      groupedWheelObjects.forEach(wheel => {
        const distance = wheel.worldCenter.distanceTo(center);
        if (distance < nearestDistance) {
          nearestWheel = wheel;
          nearestDistance = distance;
        }
      });
      if (nearestWheel && nearestDistance <= wheelComponentCenterTolerance) {
        nearestWheel.objects.push(component);
      }
    });
  }
  for (const wheel of groupedWheelObjects) {
    const wheelAnchor = wheel.objects.find(isVehicleTireMesh) ||
      wheel.objects.map(object => {
        const size = getObjectBounds(object).getSize(new THREE.Vector3());
        const dimensions = [size.x, size.y, size.z].sort((a, b) => a - b);
        const radialScore = dimensions[1] >= 0.35 &&
          dimensions[1] / Math.max(dimensions[2], 0.001) >= 0.65 &&
          dimensions[0] <= dimensions[1] * 0.9
          ? dimensions[1] * dimensions[2]
          : 0;
        return { object, radialScore };
      }).sort((a, b) => b.radialScore - a.radialScore)[0]?.object || null;
    const wheelAsset = trafficModelAssets[type];
    let axleNode = wheelAnchor;
    while (axleNode && !wheelAsset?.wheelMatcher?.test(axleNode.name)) {
      axleNode = axleNode.parent;
    }
    if (wheelAsset?.wheelPivotAtParentOrigin && !axleNode) {
      throw new Error(`Missing axle node for wheel ${wheelAnchor?.name || ''}.`);
    }
    const center = wheelAsset?.wheelPivotAtParentOrigin
      ? axleNode.getWorldPosition(new THREE.Vector3())
      : wheelAnchor
        ? getObjectBounds(wheelAnchor).getCenter(new THREE.Vector3())
        : wheel.objects.reduce((sum, object) =>
          sum.add(getObjectBounds(object).getCenter(new THREE.Vector3())),
        new THREE.Vector3()).multiplyScalar(1 / wheel.objects.length);
    const localCenter = group.worldToLocal(center.clone());
    wheels.push(createWheelState(wheel.objects, localCenter));
  }
  if (wheels.length) {
    const frontZ = wheels.map(wheel => wheel.contact.z)
      .reduce((minimum, z) => Math.min(minimum, z), Infinity);
    const steeringTolerance = type === 'naftalTruck' ? 0.55 : 0.35;
    wheels.forEach(wheel => {
      wheel.steerable = Number.isFinite(frontZ) &&
        Math.abs(wheel.contact.z - frontZ) < steeringTolerance;
    });
  }
  return wheels;
}

function samplePickupWheelTexture(texture, uv) {
  const image = texture?.image;
  if (!image || !uv) return null;
  let surface = pickupWheelTextureCanvases.get(texture);
  if (surface === false) return null;
  if (!surface) {
    const width = image.width || image.naturalWidth || image.videoWidth;
    const height = image.height || image.naturalHeight || image.videoHeight;
    if (!width || !height) return null;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    try {
      context.drawImage(image, 0, 0, width, height);
    } catch (error) {
      if (error?.name !== 'SecurityError') throw error;
      pickupWheelTextureCanvases.set(texture, false);
      console.warn('No se pudo leer la textura del aro para igualar el color de las arandelas.');
      return null;
    }
    surface = { context, width, height };
    pickupWheelTextureCanvases.set(texture, surface);
  }
  const transformedUv = texture.transformUv(uv.clone());
  const x = THREE.MathUtils.clamp(Math.floor(transformedUv.x * surface.width), 0, surface.width - 1);
  const y = THREE.MathUtils.clamp(Math.floor(transformedUv.y * surface.height), 0, surface.height - 1);
  let pixel;
  try {
    pixel = surface.context.getImageData(x, y, 1, 1).data;
  } catch (error) {
    if (error?.name !== 'SecurityError') throw error;
    pickupWheelTextureCanvases.set(texture, false);
    console.warn('No se pudo leer la textura del aro para igualar el color de las arandelas.');
    return null;
  }
  return new THREE.Color().setRGB(
    pixel[0] / 255,
    pixel[1] / 255,
    pixel[2] / 255,
    THREE.SRGBColorSpace
  );
}

function findPickupRearRimColor(wheel, wheelMeshes, raycaster) {
  const side = Math.sign(wheel.contact.x) || 1;
  let rimColor = null;
  let strongestBlueContrast = 0.02;
  for (const radiusRatio of [0.35, 0.45, 0.55, 0.65]) {
    for (let index = 0; index < 12; index++) {
      const angle = index * Math.PI / 6;
      const y = Math.cos(angle) * wheel.radius * radiusRatio;
      const z = Math.sin(angle) * wheel.radius * radiusRatio;
      const rayOrigin = wheel.object.localToWorld(
        new THREE.Vector3(side * wheel.radius * 0.56, y, z)
      );
      const rayEnd = wheel.object.localToWorld(new THREE.Vector3(0, y, z));
      raycaster.set(rayOrigin, rayEnd.sub(rayOrigin).normalize());
      raycaster.far = wheel.radius * 0.6;
      for (const hit of raycaster.intersectObjects(wheelMeshes, false)) {
        const material = Array.isArray(hit.object.material)
          ? hit.object.material[hit.face?.materialIndex || 0]
          : hit.object.material;
        const color = (material?.map && hit.uv
          ? samplePickupWheelTexture(material.map, hit.uv)
          : null) || material?.color;
        if (!color) continue;
        const blueContrast = color.b - Math.max(color.r, color.g);
        if (blueContrast > strongestBlueContrast) {
          strongestBlueContrast = blueContrast;
          rimColor = color.clone();
        }
      }
    }
  }
  return rimColor;
}

function addPickupRearFastenerAccents(group, type) {
  if (type !== 'pickup' && type !== 'frontier2016') return;
  const rearWheels = (group.userData.trafficWheels || []).filter(wheel =>
    wheel.steerable === false && wheel.contact && wheel.object
  );
  if (!rearWheels.length) return;
  if (!pickupRearFastenerGeometry) {
    pickupRearFastenerGeometry = new THREE.CylinderGeometry(0.012, 0.012, 0.009, 6);
    pickupRearFastenerGeometry.rotateZ(Math.PI / 2);
    pickupRearFastenerMaterial = new THREE.MeshStandardMaterial({
      color: 0xb9c0c5,
      metalness: 0.68,
      roughness: 0.3
    });
  }
  if (!pickupRearFastenerWasherGeometry) {
    pickupRearFastenerWasherGeometry = new THREE.CylinderGeometry(0.018, 0.018, 0.002, 12);
    pickupRearFastenerWasherGeometry.rotateZ(Math.PI / 2);
    pickupRearFastenerWasherMaterial = new THREE.MeshStandardMaterial({
      color: 0x87939b,
      metalness: 0.6,
      roughness: 0.38
    });
  }
  group.updateMatrixWorld(true);
  const raycaster = new THREE.Raycaster();
  const instanceTransform = new THREE.Object3D();
  for (const wheel of rearWheels) {
    if (wheel.object.getObjectByName('rear-wheel-fasteners')) continue;
    const fasteners = new THREE.InstancedMesh(
      pickupRearFastenerGeometry,
      pickupRearFastenerMaterial,
      6
    );
    const washers = new THREE.InstancedMesh(
      pickupRearFastenerWasherGeometry,
      pickupRearFastenerWasherMaterial,
      6
    );
    fasteners.name = 'rear-wheel-fasteners';
    washers.name = 'rear-wheel-fastener-washers';
    fasteners.castShadow = true;
    fasteners.receiveShadow = true;
    washers.castShadow = true;
    washers.receiveShadow = true;
    const side = Math.sign(wheel.contact.x) || 1;
    const wheelMeshes = [];
    wheel.object.traverse(object => {
      if (object.isMesh) wheelMeshes.push(object);
    });
    const rimColor = findPickupRearRimColor(wheel, wheelMeshes, raycaster);
    if (!rimColor) {
      console.warn(`No se pudo muestrear el aro azul de ${wheel.object.name}; se usará un azul aproximado.`);
      pickupRearFastenerWasherMaterial.color.set(0x315e9d);
    } else {
      pickupRearFastenerWasherMaterial.color.copy(rimColor);
    }
    const boltCircleRadius = wheel.radius * 0.16;
    for (let index = 0; index < 6; index++) {
      const angle = index * Math.PI / 3;
      const y = Math.cos(angle) * boltCircleRadius;
      const z = Math.sin(angle) * boltCircleRadius;
      const rayOrigin = wheel.object.localToWorld(
        new THREE.Vector3(side * wheel.radius * 0.56, y, z)
      );
      const rayEnd = wheel.object.localToWorld(new THREE.Vector3(0, y, z));
      raycaster.set(rayOrigin, rayEnd.sub(rayOrigin).normalize());
      raycaster.far = wheel.radius * 0.6;
      const hit = raycaster.intersectObjects(wheelMeshes, false)[0];
      if (!hit) {
        throw new Error(`No se encontró la cara del cubo de la rueda ${wheel.object.name}.`);
      }
      const wheelFaceX = wheel.object.worldToLocal(hit.point.clone()).x;
      instanceTransform.position.set(
        wheelFaceX - side * 0.001,
        y,
        z
      );
      instanceTransform.rotation.set(0, 0, 0);
      instanceTransform.scale.set(1, 1, 1);
      instanceTransform.updateMatrix();
      washers.setMatrixAt(index, instanceTransform.matrix);
      instanceTransform.position.set(
        wheelFaceX + side * 0.00315,
        y,
        z
      );
      instanceTransform.rotation.set(0, 0, 0);
      instanceTransform.scale.set(1, 1, 1);
      instanceTransform.updateMatrix();
      fasteners.setMatrixAt(index, instanceTransform.matrix);
    }
    fasteners.instanceMatrix.needsUpdate = true;
    washers.instanceMatrix.needsUpdate = true;
    fasteners.computeBoundingSphere();
    washers.computeBoundingSphere();
    wheel.object.add(washers);
    wheel.object.add(fasteners);
  }
}

function forceOpaqueVehicleMaterials(model, transparentMaterialNames) {
  const transparentNames = new Set(transparentMaterialNames.map(name => name.toLowerCase()));
  model.traverse(object => {
    if (!object.isMesh) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    materials.forEach(material => {
      if (!material || transparentNames.has(material.name.toLowerCase())) return;
      material.transparent = false;
      material.opacity = 1;
      material.alphaTest = material.map ? 0.01 : 0;
      material.depthWrite = true;
      material.needsUpdate = true;
    });
  });
}

function configureTrackAnimation(group, config) {
  if (!config) return;
  const meshNames = new Set(config.meshes);
  const materialNames = new Set(config.materialNames.map(name => name.toLowerCase()));
  const foundMeshes = new Set();
  const animatedMaterials = new Map();
  const animatedTextures = new Set();
  const movingBelts = [];

  group.traverse(object => {
    if (!object.isMesh || !meshNames.has(object.name)) return;
    foundMeshes.add(object.name);
    const sourceMaterials = Array.isArray(object.material) ? object.material : [object.material];
    const materials = sourceMaterials.map(material => {
      if (!material || !materialNames.has(material.name.toLowerCase())) return material;
      if (!animatedMaterials.has(material)) {
        if (!material.map) {
          throw new Error(`La textura de oruga de "${object.name}" no está disponible.`);
        }
        const animatedMaterial = material.clone();
        animatedMaterial.map = material.map.clone();
        animatedMaterial.map.wrapS = THREE.RepeatWrapping;
        animatedMaterial.map.wrapT = THREE.RepeatWrapping;
        animatedMaterial.map.needsUpdate = true;
        animatedMaterial.needsUpdate = true;
        animatedMaterials.set(material, animatedMaterial);
        animatedTextures.add(animatedMaterial.map);
      }
      return animatedMaterials.get(material);
    });
    object.material = Array.isArray(object.material) ? materials : materials[0];
  });

  const missingMeshes = [...meshNames].filter(name => !foundMeshes.has(name));
  if (missingMeshes.length) {
    throw new Error(`No se encontraron las mallas de oruga: ${missingMeshes.join(', ')}.`);
  }
  if (!animatedTextures.size) {
    throw new Error('No se encontró la textura de las orugas para animar.');
  }

  if (config.beltPathMesh) {
    const pathMesh = group.getObjectByName(config.beltPathMesh);
    if (!pathMesh?.isMesh) {
      throw new Error(`No se encontró la malla guía de banda ${config.beltPathMesh}.`);
    }
    group.updateMatrixWorld(true);
    group.traverse(object => {
      if (!object.isMesh || !meshNames.has(object.name)) return;
      movingBelts.push(prepareTrackBeltAnimation(object, pathMesh, group, {
        direction: config.direction,
        maxComponentDistance: config.maxComponentDistance,
        minSideDistance: config.minSideDistance,
        maxComponentSpan: config.maxComponentSpan
      }));
    });
  }

  const axis = config.uvAxis === 'x' ? 'x' : 'y';
  group.userData.trackTextures = [...animatedTextures].map(texture => ({
    texture,
    axis,
    distancePerUv: config.uvUnitsPerLoop / config.loopLength,
    direction: config.direction
  }));
  group.userData.trackBelts = movingBelts;
}

function getTrafficVehicleModel(type) {
  if (!Object.prototype.hasOwnProperty.call(trafficModelAssets, type)) {
    throw new Error(`No hay un modelo 3D configurado para "${type}".`);
  }
  const asset = trafficModelAssets[type];
  const cacheKey = asset.sourcePath || asset.file;
  const cachedPromise = trafficVehicleModelPromises.get(cacheKey);
  if (cachedPromise) return cachedPromise;

  const modelUrl = asset.sourcePath
    ? new URL(asset.sourcePath, import.meta.url).href
    : new URL(`../assets/models/${asset.file}`, import.meta.url).href;
  const modelPromise = loadGLTFUrl(modelUrl)
    .then(model => {
      for (const name of asset.removeObjects || []) {
        const object = model.getObjectByName(name);
        if (object?.parent) object.parent.remove(object);
      }
      if (type === 'irizarI6') splitIrizarWheelMeshes(model);
      if (asset.wheelSpatialSplit) {
        const wheelPivots = splitVehicleWheelMeshesBySpatialCenters(
          model,
          asset.wheelSpatialSplit
        );
        Object.entries(asset.wheelAxleDirections || {}).forEach(([meshName, direction]) => {
          const wheelIndices = asset.wheelSpatialSplit.wheelCenterIndicesByMesh?.[meshName];
          if (!wheelIndices?.length) return;
          wheelIndices.forEach(index => {
            const pivot = wheelPivots[index];
            if (!pivot) {
              throw new Error(`No existe el pivote configurado para el eje de ${meshName}.`);
            }
            pivot.userData.trafficWheelAxleDirection = [...direction];
          });
        });
      }
      if (asset.wheelSplit) {
        const meshNames = asset.wheelSplit.meshMatcher
          ? []
          : asset.wheelSplit.meshes;
        if (asset.wheelSplit.meshMatcher) {
          model.traverse(object => {
            if (object.isMesh && asset.wheelSplit.meshMatcher.test(object.name)) {
              meshNames.push(object.name);
            }
          });
        }
        const wheelPivots = splitVehicleWheelMeshes(model, {
          ...asset.wheelSplit,
          meshes: meshNames
        });
        if (type === 'thaiTukTuk') {
          const rearDifferential = model.getObjectByName('Object_142');
          const attachedHubEnds = attachMeshComponentsToWheelPivots(
            model,
            rearDifferential,
            wheelPivots,
            component => Math.abs(component.center.x - 0.792) < 0.03 &&
              Math.abs(component.center.y - 0.277) < 0.03 &&
              Math.abs(Math.abs(component.center.z) - 0.556) < 0.03,
            'rear axle hub'
          );
          if (attachedHubEnds !== 2) {
            throw new Error(`Se esperaban dos extremos del eje trasero para unir a las ruedas; se detectaron ${attachedHubEnds}.`);
          }
        }
      }
      if (asset.wheelAxleLayout) alignVehicleWheelAxles(model, asset.wheelAxleLayout);
      if (asset.wheelMatcher) {
        markVehicleWheelContacts(model, asset.wheelMatcher);
        if (Number.isInteger(asset.wheelCount)) {
          const matchedWheelNodes = [];
          model.traverse(object => {
            if (!asset.wheelMatcher.test(object.name)) return;
            let containsMesh = false;
            object.traverse(child => {
              if (child.isMesh) containsMesh = true;
            });
            if (containsMesh) matchedWheelNodes.push(object.name);
          });
          if (matchedWheelNodes.length !== asset.wheelCount) {
            throw new Error(
              `Se esperaban ${asset.wheelCount} nodos de rueda y se detectaron ${matchedWheelNodes.length}: ${matchedWheelNodes.join(', ')}.`
            );
          }
        }
      }
      if (asset.forceOpaqueMaterials) {
        forceOpaqueVehicleMaterials(model, []);
      } else if (asset.transparentMaterialNames) {
        forceOpaqueVehicleMaterials(model, asset.transparentMaterialNames);
      }
      const normalizedModel = normalizeModel(
        model,
        trafficVehicleSpecs[type].dimensions.height,
        asset.rotationY || 0,
        asset.rotationX || 0,
        type === 'volvoFH12'
      );
      const nonShadowCastingMaterials = new Set(
        (asset.nonShadowCastingMaterialNames || []).map(name => name.toLowerCase())
      );
      const hiddenMaterialNames = new Set(
        (asset.hiddenMaterialNames || []).map(name => name.toLowerCase())
      );
      if (nonShadowCastingMaterials.size || hiddenMaterialNames.size) {
        normalizedModel.traverse(object => {
          if (!object.isMesh) return;
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          if (materials.some(material =>
            hiddenMaterialNames.has(material?.name?.toLowerCase())
          )) {
            object.visible = false;
          }
          if (!materials.some(material =>
            nonShadowCastingMaterials.has(material?.name?.toLowerCase())
          )) return;
          object.castShadow = false;
          object.receiveShadow = false;
        });
      }
      return normalizedModel;
    })
    .catch(error => {
      trafficVehicleModelPromises.delete(cacheKey);
      throw error;
    });
  trafficVehicleModelPromises.set(cacheKey, modelPromise);
  return modelPromise;
}

function getTruckWheelModel() {
  if (!truckWheelModelPromise) {
    truckWheelModelPromise = loadGLTFUrl(new URL('../assets/models/truck-wheel-zil131.glb', import.meta.url).href)
      .then(model => {
        for (const name of ['Zapasnoe', 'zashita']) {
          const part = model.getObjectByName(name);
          if (part?.parent) part.parent.remove(part);
        }
        return normalizeModel(model, 0.96);
      })
      .catch(error => {
        truckWheelModelPromise = null;
        throw error;
      });
  }
  return truckWheelModelPromise;
}

function prepareGT500WheelAssemblies(model) {
  const body = model.getObjectByName('GT500Body');
  if (!body) throw new Error('No se encontró la carrocería GT500.');
  const wheelAssemblyNames = [
    { name: 'GT500WheelFtL', axle: 'Ft', side: 'L' },
    { name: 'GT500WheelFtR', axle: 'Ft', side: 'R' },
    { name: 'GT500WheelBkL', axle: 'Bk', side: 'L' },
    { name: 'GT500WheelBkR', axle: 'Bk', side: 'R' }
  ];
  const wheelAssemblies = wheelAssemblyNames.map(({ name, axle, side }) => ({
    name,
    axle,
    side,
    assembly: model.getObjectByName(name),
    tire: model.getObjectByName(`${name}_tire_0`)
  }));
  const missingParts = wheelAssemblies.flatMap(({ assembly, tire }, index) => [
    ...(!assembly ? [wheelAssemblyNames[index].name] : []),
    ...(!tire?.isMesh ? [`${wheelAssemblyNames[index].name}_tire_0`] : [])
  ]);
  if (missingParts.length) {
    throw new Error(`No se encontraron las ruedas originales del GT500: ${missingParts.join(', ')}.`);
  }

  const frontHub = model.getObjectByName('GT500HubFt');
  const rearHub = model.getObjectByName('GT500HubRr');
  if (!frontHub || !rearHub) {
    const missingReferences = [
      ...(!frontHub ? ['GT500HubFt'] : []),
      ...(!rearHub ? ['GT500HubRr'] : [])
    ];
    throw new Error(`Faltan referencias para ubicar las ruedas del GT500: ${missingReferences.join(', ')}.`);
  }

  wheelAssemblies.forEach(({ assembly }) => model.attach(assembly));
  model.updateMatrixWorld(true);
  const rawFrontAxle = getObjectBounds(frontHub).getCenter(new THREE.Vector3());
  const rawRearAxle = getObjectBounds(rearHub).getCenter(new THREE.Vector3());
  const axisRotationX = Math.abs(rawFrontAxle.y - rawRearAxle.y) >
    Math.abs(rawFrontAxle.z - rawRearAxle.z)
    ? -Math.PI / 2
    : 0;
  model.rotation.x = axisRotationX;
  model.updateMatrixWorld(true);

  const bodyBounds = getObjectBounds(body);
  const bodyHalfWidth = bodyBounds.getSize(new THREE.Vector3()).x / 2;
  const axles = {
    Ft: getObjectBounds(frontHub).getCenter(new THREE.Vector3()),
    Bk: getObjectBounds(rearHub).getCenter(new THREE.Vector3())
  };
  const moveAssemblyTo = (assembly, target) => {
    model.updateMatrixWorld(true);
    const currentCenter = getObjectBounds(assembly).getCenter(new THREE.Vector3());
    model.attach(assembly);
    model.updateMatrixWorld(true);
    const currentCenterLocal = model.worldToLocal(currentCenter);
    const targetLocal = model.worldToLocal(target.clone());
    assembly.position.add(targetLocal.sub(currentCenterLocal));
    model.updateMatrixWorld(true);
  };

  wheelAssemblies.forEach(wheel => {
    const { name, axle, side, assembly, tire } = wheel;
    const axleCenter = axles[axle];
    const sideSign = side === 'L' ? 1 : -1;
    const tireWidth = getObjectBounds(tire).getSize(new THREE.Vector3()).x;
    const wheelCenter = new THREE.Vector3(
      sideSign * (bodyHalfWidth - tireWidth / 2),
      axleCenter.y,
      axleCenter.z
    );
    moveAssemblyTo(assembly, wheelCenter);

    const pivot = new THREE.Group();
    pivot.name = `${name}-trafficPivot`;
    pivot.position.copy(model.worldToLocal(wheelCenter.clone()));
    pivot.userData.trafficWheelPivot = true;
    model.add(pivot);
    pivot.attach(assembly);
    const tireSize = getObjectBounds(tire).getSize(new THREE.Vector3());
    const tireDiameter = (tireSize.y + tireSize.z) / 2;
    if (!Number.isFinite(tireDiameter) || tireDiameter <= 0.01) {
      throw new Error(`La rueda ${name} del GT500 no tiene un diámetro válido.`);
    }
    tire.userData.trafficWheelContact = true;
  });

  for (const wheel of wheelAssemblies) {
    const brakeAssembly = model.getObjectByName(
      `GT500WheelBrake${wheel.axle}${wheel.side}`
    );
    if (!brakeAssembly) continue;
    const wheelCenter = getObjectBounds(wheel.assembly).getCenter(new THREE.Vector3());
    const side = wheel.side === 'L' ? 1 : -1;
    const tireWidth = getObjectBounds(wheel.tire).getSize(new THREE.Vector3()).x;
    moveAssemblyTo(brakeAssembly, new THREE.Vector3(
      wheelCenter.x - side * tireWidth * 0.3,
      wheelCenter.y,
      wheelCenter.z
    ));
  }
  return axisRotationX;
}

function getGT500Model() {
  if (!gt500ModelPromise) {
    gt500ModelPromise = loadGLTFUrl(new URL('../assets/models/gt500.glb', import.meta.url).href)
      .then(model => {
        const floor = model.getObjectByName('Plane');
        if (floor?.isMesh) floor.parent?.remove(floor);
        const axisRotationX = prepareGT500WheelAssemblies(model);
        const bounds = getObjectBounds(model);
        const size = bounds.getSize(new THREE.Vector3());
        const targetHeight = size.y *
          trafficVehicleSpecs.gt500.dimensions.length / size.z;
        const normalized = normalizeModel(model, targetHeight, Math.PI, axisRotationX);
        const uniformScale = normalized.scale.x;
        // Keep wheel contacts and rolling radii in world-meter units.
        normalized.scale.setScalar(1);
        model.position.multiplyScalar(uniformScale);
        model.scale.multiplyScalar(uniformScale);
        normalized.updateMatrixWorld(true);
        return normalized;
      })
      .catch(error => {
        gt500ModelPromise = null;
        throw error;
      });
  }
  return gt500ModelPromise;
}

const pradoWheelPaintMeshCache = new WeakMap();

function getPradoWheelPaintZones(group) {
  const wheelZones = [];
  group.updateMatrixWorld(true);
  group.traverse(object => {
    if (!object.isMesh || !/^mesh_[3-6]$/.test(object.name)) return;
    const bounds = new THREE.Box3().setFromObject(object);
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    const dimensions = [size.x, size.y, size.z];
    const axes = ['x', 'y', 'z'];
    const normalIndex = dimensions.indexOf(Math.min(...dimensions));
    const radialDimensions = dimensions.filter((_, index) => index !== normalIndex);
    wheelZones.push({
      center,
      normalAxis: axes[normalIndex],
      halfThickness: dimensions[normalIndex] / 2 + 0.06,
      radius: Math.max(...radialDimensions) / 2 + 0.04
    });
  });
  return wheelZones;
}

function isPradoWheelPaintMesh(object, wheelZones) {
  const geometry = object.geometry;
  let geometryCache = pradoWheelPaintMeshCache.get(geometry);
  if (!geometryCache) {
    geometryCache = new Map();
    pradoWheelPaintMeshCache.set(geometry, geometryCache);
  }
  if (geometryCache.has(object.name)) return geometryCache.get(object.name);

  const position = geometry.getAttribute('position');
  const index = geometry.index;
  const elementCount = index ? index.count : position?.count || 0;
  const triangleCount = Math.floor(elementCount / 3);
  if (!position || triangleCount === 0 || wheelZones.length === 0) {
    geometryCache.set(object.name, false);
    return false;
  }

  const matrix = object.matrixWorld.elements;
  let wheelTriangleCount = 0;
  for (let offset = 0; offset + 2 < elementCount; offset += 3) {
    const vertexA = index ? index.getX(offset) : offset;
    const vertexB = index ? index.getX(offset + 1) : offset + 1;
    const vertexC = index ? index.getX(offset + 2) : offset + 2;
    const xA = position.getX(vertexA);
    const yA = position.getY(vertexA);
    const zA = position.getZ(vertexA);
    const xB = position.getX(vertexB);
    const yB = position.getY(vertexB);
    const zB = position.getZ(vertexB);
    const xC = position.getX(vertexC);
    const yC = position.getY(vertexC);
    const zC = position.getZ(vertexC);
    const centerX = (
      matrix[0] * (xA + xB + xC) +
      matrix[4] * (yA + yB + yC) +
      matrix[8] * (zA + zB + zC) +
      matrix[12] * 3
    ) / 3;
    const centerY = (
      matrix[1] * (xA + xB + xC) +
      matrix[5] * (yA + yB + yC) +
      matrix[9] * (zA + zB + zC) +
      matrix[13] * 3
    ) / 3;
    const centerZ = (
      matrix[2] * (xA + xB + xC) +
      matrix[6] * (yA + yB + yC) +
      matrix[10] * (zA + zB + zC) +
      matrix[14] * 3
    ) / 3;
    let liesInWheel = false;
    for (const zone of wheelZones) {
      let normalDistance;
      let radialDistanceSquared;
      if (zone.normalAxis === 'x') {
        normalDistance = Math.abs(centerX - zone.center.x);
        radialDistanceSquared = (centerY - zone.center.y) ** 2 + (centerZ - zone.center.z) ** 2;
      } else if (zone.normalAxis === 'y') {
        normalDistance = Math.abs(centerY - zone.center.y);
        radialDistanceSquared = (centerX - zone.center.x) ** 2 + (centerZ - zone.center.z) ** 2;
      } else {
        normalDistance = Math.abs(centerZ - zone.center.z);
        radialDistanceSquared = (centerX - zone.center.x) ** 2 + (centerY - zone.center.y) ** 2;
      }
      if (normalDistance <= zone.halfThickness && radialDistanceSquared <= zone.radius ** 2) {
        liesInWheel = true;
        break;
      }
    }
    if (liesInWheel) {
      wheelTriangleCount++;
    }
  }

  const isWheelMesh = wheelTriangleCount / triangleCount > 0.005;
  geometryCache.set(object.name, isWheelMesh);
  return isWheelMesh;
}

function applyCarPaintColor(group, color, paintMaterialNames = null) {
  const paintColor = new THREE.Color(color);
  const explicitPaintNames = paintMaterialNames
    ? new Set(paintMaterialNames.map(name => name.toLowerCase()))
    : null;
  const vehicleType = group.userData.trafficType;
  const pradoWheelZones = vehicleType === 'toyotaPrado'
    ? getPradoWheelPaintZones(group)
    : [];
  group.traverse(object => {
    if (!object.isMesh) return;
    const sourceMaterials = Array.isArray(object.material) ? object.material : [object.material];
    let paintState = carPaintOriginalMaterials.get(object);
    if (!paintState) {
      const bounds = new THREE.Box3().setFromObject(object);
      const geometrySize = bounds.getSize(new THREE.Vector3());
      const dimensions = [geometrySize.x, geometrySize.y, geometrySize.z].filter(Number.isFinite);
      const thickness = dimensions.length ? Math.min(...dimensions) : Infinity;
      const volume = geometrySize.x * geometrySize.y * geometrySize.z;
      const center = bounds.getCenter(new THREE.Vector3());
      const pradoNonPaintMesh = vehicleType === 'toyotaPrado' &&
        (/^(?:mesh_0|mesh_[3-6](?:_1)?|mesh_12|mesh_(?:25(?:_1)?|27|28|31|33))$/.test(object.name || '') ||
          isPradoWheelPaintMesh(object, pradoWheelZones));
      const pradoPaintMesh = vehicleType === 'toyotaPrado' &&
        volume >= 0.45 &&
        thickness >= 0.12 &&
        geometrySize.y >= 0.18 &&
        center.y >= 0.3 &&
        center.y <= 1.4 &&
        Math.max(geometrySize.x, geometrySize.z) >= 0.9 &&
        Math.min(geometrySize.x, geometrySize.z) >= 0.45;
      const paintMask = sourceMaterials.map(material => {
        if (explicitPaintNames) {
          const isGlassOrTrim = /(?:glass|window|windows|luna|windshield|mirror|tire|tyre|rim|rubber|plastic|chrome|trim|light|lamp|headlight|taillight|interior)/i.test(
            `${object.name || ''} ${material?.name || ''}`
          );
          const isTransparentMaterial = Boolean(material?.transparent || material?.opacity < 0.98);
          if (vehicleType === 'toyotaPrado') {
            if (isGlassOrTrim || isTransparentMaterial || pradoNonPaintMesh || !pradoPaintMesh) return false;
            return Boolean(material?.color);
          }
          return explicitPaintNames.has(material?.name?.toLowerCase());
        }
        const baseColor = material?.color;
        return Boolean(baseColor && baseColor.r > 0.2 &&
          baseColor.g < baseColor.r * 0.15 && baseColor.b < baseColor.r * 0.15);
      });
      if (!paintMask.some(Boolean)) return;
      paintState = { materials: sourceMaterials, paintMask };
      carPaintOriginalMaterials.set(object, paintState);
    }
    const recoloredMaterials = paintState.materials.map((material, index) => {
      if (!paintState.paintMask[index]) return material;
      const useRealisticFinish = vehicleType === 'toyotaPrado';
      let paintedMaterial;
      paintedMaterial = material.clone();
      paintedMaterial.name = material.name;
      paintedMaterial.color.copy(paintColor);
      if (useRealisticFinish) {
        paintedMaterial.metalness = 0.18;
        paintedMaterial.roughness = 0.36;
        if (paintedMaterial.isMeshPhysicalMaterial) {
          paintedMaterial.clearcoat = 0.55;
          paintedMaterial.clearcoatRoughness = 0.24;
        }
      }
      return paintedMaterial;
    });
    object.material = Array.isArray(object.material) ? recoloredMaterials : recoloredMaterials[0];
  });
}

function setTrafficVehicleColor(vehicle, color) {
  if (vehicle.userData.sharedModelAsset) {
    applyCarPaintColor(vehicle, color, vehicle.userData.paintMaterialNames);
  } else {
    const paint = vehiclePaintMaterials.get(vehicle);
    if (!paint) throw new Error(`No se encontró el material de pintura de "${vehicle.name}".`);
    paint.color.setHex(color);
  }
  vehicle.userData.trafficColor = color;
}

async function addRoadsideTrees(path, treeType) {
  if (!path || path.length < 2) return { added: 0, omittedWithoutGround: 0 };
  const buildId = ++roadsideTreeBuildId;
  const species = vegetationTreeSpeciesById.get(treeType);
  if (!species) throw new Error('Selecciona un tipo de árbol válido.');
  const treeTemplate = await getTreeModel(treeType);
  const lowPolySpecies = vegetationTreeSpeciesById.get('low-poly');
  const lowDetailTreeTemplate = treeType === 'low-poly'
    ? null
    : await getTreeModel('low-poly');
  if (buildId !== roadsideTreeBuildId) return { added: 0, omittedWithoutGround: 0 };
  clearRoadsideTreeObjects();
  let omittedWithoutGround = 0;

  const cumulative = [0];
  for (let index = 1; index < path.length; index++) {
    cumulative.push(cumulative[index - 1] + path[index].distanceTo(path[index - 1]));
  }
  const totalDistance = cumulative[cumulative.length - 1];
  const hasStations = path.every(point => Number.isFinite(point.station));
  const startStation = hasStations ? path[0].station : 0;
  const endStation = hasStations ? path[path.length - 1].station : totalDistance;
  if (totalDistance <= 0 || endStation - startStation <= 17) {
    return { added: 0, omittedWithoutGround };
  }
  const stationAt = index => hasStations ? path[index].station : cumulative[index];
  const roadHalfWidth = Number.parseFloat($('corrWidth')?.value || '12') / 2;
  const offsetFromAxis = Math.max(roadHalfWidth + 7.5, 10);
  let segmentIndex = 1;
  for (let station = startStation + 12;
    station < endStation - 5;
    station += species.sampleInterval) {
    while (segmentIndex < path.length - 1 && stationAt(segmentIndex) < station) {
      segmentIndex++;
    }
    const stationStart = stationAt(segmentIndex - 1);
    const stationEnd = stationAt(segmentIndex);
    const stationSpan = stationEnd - stationStart;
    const fraction = stationSpan > 0
      ? THREE.MathUtils.clamp((station - stationStart) / stationSpan, 0, 1)
      : 0;
    const distance = THREE.MathUtils.lerp(
      cumulative[segmentIndex - 1],
      cumulative[segmentIndex],
      fraction
    );
    const sample = getPathSample(path, distance / totalDistance, 4);
    if (!sample) continue;
    const point = sample.position;
    const tangent = sample.tangent.clone().setY(0).normalize();
    if (tangent.length() < 0.01) continue;
    const normal = new THREE.Vector3(-tangent.z, 0, tangent.x);
    for (const side of [-1, 1]) {
      const tree = new THREE.Group();
      if (lowDetailTreeTemplate && lowPolySpecies) {
        const lod = new THREE.LOD();
        lod.autoUpdate = false;
        lod.addLevel(treeTemplate.clone(true), 0);
        const lowDetailTree = lowDetailTreeTemplate.clone(true);
        lowDetailTree.scale.multiplyScalar(species.height / lowPolySpecies.height);
        lod.addLevel(lowDetailTree, ROADWAY_TREE_LOD_DISTANCE, 0.1);
        tree.add(lod);
        roadsideTreeLods.set(tree, lod);
      } else {
        tree.add(treeTemplate.clone(true));
      }
      tree.traverse(object => {
        if (object.isMesh) {
          object.castShadow = false;
          object.receiveShadow = !(drive.follow && !orbitControls.enabled);
        }
      });
      tree.userData.sharedModelAsset = true;
      tree.userData.vegetationType = treeType;
      tree.name = species.label;
      tree.scale.multiplyScalar(1.35);
      tree.position.copy(point).add(normal.clone().multiplyScalar(side * offsetFromAxis));
      let attempts = 0;
      while (isRoadSurfaceAt(tree.position.x, tree.position.z) && attempts < 8) {
        tree.position.add(normal.clone().multiplyScalar(side * 5));
        attempts++;
      }
      if (isRoadSurfaceAt(tree.position.x, tree.position.z)) {
        continue;
      }
      const naturalGroundY = getNaturalGroundHeight(tree.position.x, tree.position.z);
      const groundY = Number.isFinite(naturalGroundY) ? naturalGroundY : point.y;
      if (!Number.isFinite(groundY)) {
        omittedWithoutGround++;
        continue;
      }
      tree.position.y = groundY + 0.02;
      addRoadsideTreeToScene(tree);
      roadsideTrees.push(tree);
    }
  }
  return { added: roadsideTrees.length, omittedWithoutGround };
}

function updateRoadsideTreeLod(tree, enabled) {
  const lod = roadsideTreeLods.get(tree);
  if (!lod) return;
  lod.levels[1].distance = enabled ? ROADWAY_TREE_LOD_DISTANCE : Infinity;
  lod.update(camera);
}

function addRoadsideTreeToScene(tree) {
  tree.updateMatrixWorld(true);
  updateRoadsideTreeLod(tree, drive.follow && !orbitControls.enabled);
  scene.add(tree);
}

function clearRoadsideTrees() {
  roadsideTreeBuildId++;
  clearRoadsideTreeObjects();
}

function clearRoadsideTreeObjects() {
  roadsideTrees.forEach(tree => {
    scene.remove(tree);
  });
  roadsideTrees = [];
}

function restoreRoadsideTreeState(trees) {
  clearRoadsideTrees();
  roadsideTrees = trees.slice();
  roadsideTreeSpecies = roadsideTrees[0]?.userData?.vegetationType || null;
  roadsideTrees.forEach(addRoadsideTreeToScene);
}

function updateRoadsideTreeVisibility() {
  const shouldCullDistantTrees = drive.follow && !orbitControls.enabled;
  if (shouldCullDistantTrees) camera.updateMatrixWorld(true);
  if (isDriveViewRendering !== shouldCullDistantTrees) {
    isDriveViewRendering = shouldCullDistantTrees;
    applySurfaceRenderingSettings();
    roadsideTrees.forEach(tree => {
      tree.traverse(object => {
        if (object.isMesh) object.receiveShadow = !shouldCullDistantTrees;
      });
      updateRoadsideTreeLod(tree, shouldCullDistantTrees);
    });
  }
  const maxDistanceSquared = ROADWAY_TREE_VIEW_DISTANCE ** 2;
  const cameraPosition = camera.position;
  roadsideTrees.forEach(tree => {
    const visible = !shouldCullDistantTrees ||
      tree.position.distanceToSquared(cameraPosition) <= maxDistanceSquared;
    if (tree.visible !== visible) tree.visible = visible;
    if (shouldCullDistantTrees && visible) updateRoadsideTreeLod(tree, true);
  });
}

function pushRoadsideTreeHistory(label, before, after) {
  if (before.length === after.length && before.every((tree, index) => tree === after[index])) return;
  pushUndoAction({
    label,
    undo: () => restoreRoadsideTreeState(before),
    redo: () => restoreRoadsideTreeState(after)
  });
}

function isRoadSurfaceAt(x, z) {
  const raycaster = new THREE.Raycaster(
    new THREE.Vector3(x, 10000, z),
    new THREE.Vector3(0, -1, 0)
  );
  const targets = [];
  if (corridorMesh && corridorMesh !== terrainMesh) targets.push(corridorMesh);
  corridorComponents.forEach(component => {
    if (component.key === 'asphalt' && component.mesh) targets.push(component.mesh);
  });
  return targets.some(target => raycaster.intersectObject(target, true).length > 0);
}

function getNaturalGroundHeight(x, z) {
  if (!terrainMesh?.geometry || terrainMesh.userData.placeholder ||
      /corredor|corridor/i.test(terrainMesh.name || '')) {
    return null;
  }
  const raycaster = new THREE.Raycaster(
    new THREE.Vector3(x, 10000, z),
    new THREE.Vector3(0, -1, 0)
  );
  raycaster.far = 20000;
  const hits = raycaster.intersectObject(terrainMesh, true);
  if (!hits.length) return null;
  return hits
    .map(hit => hit.point.y)
    .filter(Number.isFinite)
    .sort((a, b) => b - a)[0] ?? null;
}

function getPathPositionAtDistance(path, pathData, distance) {
  const { cumulative, total } = pathData;
  const target = THREE.MathUtils.clamp(distance, 0, total);
  let low = 1;
  let high = cumulative.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (cumulative[middle] < target) low = middle + 1;
    else high = middle;
  }
  let index = low;
  while (index < path.length - 1 &&
    cumulative[index] - cumulative[index - 1] <= 1e-8) index++;
  if (cumulative[index] - cumulative[index - 1] <= 1e-8) {
    index = path.length - 1;
    while (index > 0 && cumulative[index] - cumulative[index - 1] <= 1e-8) index--;
  }
  const segmentStart = cumulative[index - 1];
  const segmentLength = cumulative[index] - segmentStart;
  const segmentT = segmentLength > 0
    ? THREE.MathUtils.clamp((target - segmentStart) / segmentLength, 0, 1)
    : 0;
  const start = path[index - 1];
  const end = path[index];
  return {
    position: start.clone().lerp(end, segmentT),
    tangent: segmentLength > 0
      ? end.clone().sub(start).normalize()
      : new THREE.Vector3(0, 0, -1),
    station: Number.isFinite(start.station) && Number.isFinite(end.station)
      ? THREE.MathUtils.lerp(start.station, end.station, segmentT)
      : null
  };
}

function getPathSample(path, progress, requestedProbeDistance) {
  if (!path || path.length < 2) return null;
  let pathData = pathSamplingCache.get(path);
  if (!pathData || pathData.length !== path.length) {
    const cumulative = [0];
    for (let i = 1; i < path.length; i++) {
      cumulative.push(cumulative[i - 1] + path[i].distanceTo(path[i - 1]));
    }
    pathData = { cumulative, total: cumulative[cumulative.length - 1], length: path.length };
    pathSamplingCache.set(path, pathData);
  }
  if (pathData.total <= 0) return null;
  const distance = THREE.MathUtils.clamp(progress, 0, 1) * pathData.total;
  const center = getPathPositionAtDistance(path, pathData, distance);
  const probeDistance = Number.isFinite(requestedProbeDistance) && requestedProbeDistance > 0
    ? requestedProbeDistance
    : THREE.MathUtils.clamp(pathData.total * 0.003, 2, 8);
  const before = getPathPositionAtDistance(path, pathData, distance - probeDistance);
  const after = getPathPositionAtDistance(path, pathData, distance + probeDistance);
  const tangent = after.position.clone().sub(before.position);
  if (tangent.lengthSq() > 1e-8) tangent.normalize();
  else tangent.copy(center.tangent);

  const curvature = signedCurvatureFromPoints(
    before.position,
    center.position,
    after.position
  );
  return {
    position: center.position,
    tangent,
    station: center.station,
    curvature: Number.isFinite(curvature) ? curvature : 0
  };
}

function getAlignmentDesignSpeedKmh() {
  const alignmentSpeed = activeAlignment?.designSpeeds?.[0]?.speed;
  if (Number.isFinite(alignmentSpeed) && alignmentSpeed >= 1) return alignmentSpeed;
  const fallbackSpeed = activeAlignment?.designSpeed;
  return Number.isFinite(fallbackSpeed) && fallbackSpeed >= 1 ? fallbackSpeed : 30;
}

function hasAlignmentDesignSpeed() {
  const alignmentSpeed = activeAlignment?.designSpeeds?.[0]?.speed;
  const fallbackSpeed = activeAlignment?.designSpeed;
  return (Number.isFinite(alignmentSpeed) && alignmentSpeed >= 1) ||
    (Number.isFinite(fallbackSpeed) && fallbackSpeed >= 1);
}

function trafficSpeedAtProgress(group, path, progress) {
  const designSpeed = group.userData.designSpeedMps;
  const sample = getPathSample(path, progress, group.userData.curvatureProbeDistance);
  return speedWithDesignAndCurveLimit(
    designSpeed,
    group.userData.speedLimitMps,
    sample?.curvature || 0,
    group.userData.maximumLateralAcceleration || 2
  );
}

function getTrafficRoadBoundsAtStation(station) {
  if (!activeAlignment || !Number.isFinite(station)) return null;
  let roadSections = trafficRoadBoundsCache.get(activeAlignment);
  if (!roadSections) {
    roadSections = (activeAlignment.crossSections || [])
      .map(section => {
        const asphaltSurfaces = (section.surfaces || []).filter(surface =>
          /asphalt|asfalto/i.test(surface.name || '') && surface.points?.length >= 2
        );
        if (!asphaltSurfaces.length || !Number.isFinite(section.station)) return null;
        const offsets = asphaltSurfaces.flatMap(surface => surface.points.map(point => point.offset));
        const min = Math.min(...offsets);
        const max = Math.max(...offsets);
        return Number.isFinite(min) && Number.isFinite(max) && max > min
          ? { station: section.station, min, max }
          : null;
      })
      .filter(Boolean)
      .sort((a, b) => a.station - b.station);
    trafficRoadBoundsCache.set(activeAlignment, roadSections);
  }
  if (!roadSections.length) return null;
  const nextIndex = roadSections.findIndex(section => section.station >= station);
  if (nextIndex < 0) return roadSections[roadSections.length - 1];
  if (nextIndex === 0) return roadSections[0];
  const before = roadSections[nextIndex - 1];
  const after = roadSections[nextIndex];
  const span = after.station - before.station;
  const t = span > 0 ? THREE.MathUtils.clamp((station - before.station) / span, 0, 1) : 0;
  return {
    min: THREE.MathUtils.lerp(before.min, after.min, t),
    max: THREE.MathUtils.lerp(before.max, after.max, t)
  };
}

function trafficRoadOffsetToNormalSign() {
  const origin = modelOrigin;
  const xIsNorthing = typeof origin?.xIsNorthing === 'boolean'
    ? origin.xIsNorthing
    : Math.abs(origin?.x || 0) > 1000000 && Math.abs(origin?.y || 0) < 1000000;
  return xIsNorthing ? 1 : -1;
}

function pathProgressAtStation(path, requestedStation) {
  if (!path || path.length < 2) return null;
  const cumulative = [0];
  for (let i = 1; i < path.length; i++) {
    cumulative.push(cumulative[i - 1] + path[i].distanceTo(path[i - 1]));
  }
  const totalDistance = cumulative[cumulative.length - 1];
  if (totalDistance <= 0) return null;
  const hasStations = path.every(point => Number.isFinite(point.station));
  const startStation = hasStations ? path[0].station : 0;
  const endStation = hasStations ? path[path.length - 1].station : totalDistance;
  if (requestedStation < startStation || requestedStation > endStation) return null;

  for (let i = 1; i < path.length; i++) {
    const stationA = hasStations ? path[i - 1].station : cumulative[i - 1];
    const stationB = hasStations ? path[i].station : cumulative[i];
    if (requestedStation > stationB) continue;
    const stationSpan = stationB - stationA;
    const fraction = stationSpan > 0
      ? THREE.MathUtils.clamp((requestedStation - stationA) / stationSpan, 0, 1)
      : 0;
    const distance = THREE.MathUtils.lerp(cumulative[i - 1], cumulative[i], fraction);
    return {
      progress: distance / totalDistance,
      startStation,
      endStation,
      totalDistance
    };
  }
  return null;
}

function renderTrafficConfigList() {
  const list = $('trafficConfigList');
  if (!list) return;
  list.replaceChildren();
  if (!trafficConfigs.length) {
    list.textContent = 'Sin vehículos. Agrega un grupo para iniciar el tráfico.';
    return;
  }
  trafficConfigs.forEach((config, index) => {
    const row = document.createElement('div');
    row.className = 'traffic-config-row';
    const description = document.createElement('span');
    const colorDescription = Object.keys(config.colorOverrides || {}).length
      ? 'colores personalizados por vehículo'
      : config.colorLabel;
    const directionDescription = config.placement === 'end' ? ' hacia el inicio' : '';
    const designSpeed = getAlignmentDesignSpeedKmh();
    const configuredSpeed = config.speedMode === 'custom' && Number.isFinite(config.speedKmh)
      ? Math.min(designSpeed, config.speedKmh)
      : designSpeed;
    const designSpeedDescription =
      `${hasAlignmentDesignSpeed() ? 'diseño' : 'base'} ${designSpeed.toFixed(0)} km/h`;
    const speedDescription = config.speedMode === 'custom'
      ? `límite ${configuredSpeed.toFixed(0)} km/h (${designSpeedDescription})`
      : designSpeedDescription;
    description.textContent = `${config.count} × ${config.typeLabel} desde ${config.station.toFixed(2)} m${directionDescription}; separación ${config.spacing.toFixed(1)} m; velocidad ${speedDescription}; color ${colorDescription}`;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Quitar';
    remove.addEventListener('click', () => {
      const before = trafficConfigs.map(item => ({ ...item }));
      trafficConfigs.splice(index, 1);
      renderTrafficConfigList();
      createTraffic(activePath);
      pushSnapshotUndo('quitar tráfico', before, trafficConfigs, snapshot => {
        trafficConfigs = snapshot;
        renderTrafficConfigList();
        createTraffic(activePath);
      });
    });
    row.append(description, remove);
    list.append(row);
  });
  if (trafficBuildDiagnostic) {
    const diagnostic = document.createElement('div');
    diagnostic.className = 'traffic-build-diagnostic';
    diagnostic.setAttribute('role', 'alert');
    diagnostic.textContent = trafficBuildDiagnostic;
    list.append(diagnostic);
  }
}

function updateTrafficSpeedControls() {
  const designSpeed = getAlignmentDesignSpeedKmh();
  const designSpeedOption = $('vehicleSpeedMode').querySelector('option[value="design"]');
  const speedInput = $('vehicleSpeed');
  const customMode = $('vehicleSpeedMode').value === 'custom';
  const maxSpeed = Math.min(180, Math.max(1, designSpeed));
  const defaultSpeed = Math.max(1, Math.floor(maxSpeed));
  designSpeedOption.textContent = hasAlignmentDesignSpeed()
    ? `Velocidad de diseño (${designSpeed.toFixed(0)} km/h)`
    : `Base predeterminada (${designSpeed.toFixed(0)} km/h)`;
  speedInput.max = String(maxSpeed);
  if (!speedInput.dataset.userSet || !Number.isFinite(Number(speedInput.value)) ||
    Number(speedInput.value) > maxSpeed) {
    speedInput.value = String(defaultSpeed);
  }
  $('vehicleSpeedRow').hidden = !customMode;
  $('vehicleSpeedHint').textContent = hasAlignmentDesignSpeed()
    ? customMode
      ? `El límite no puede superar ${maxSpeed.toFixed(0)} km/h ni la velocidad de diseño; en curvas puede reducirse.`
      : `Por defecto usa ${designSpeed.toFixed(0)} km/h de diseño; la velocidad baja automáticamente en curvas.`
    : customMode
      ? `Sin velocidad de diseño: base ${designSpeed.toFixed(0)} km/h; límite manual máximo ${maxSpeed.toFixed(0)} km/h, reducible en curvas.`
      : `Sin velocidad de diseño disponible; se usa una base de ${designSpeed.toFixed(0)} km/h.`;
}

function getPathStationRange(path) {
  if (!path || path.length < 2) return null;
  const hasStations = path.every(point => Number.isFinite(point.station));
  let totalDistance = 0;
  for (let index = 1; index < path.length; index++) {
    totalDistance += path[index].distanceTo(path[index - 1]);
  }
  if (totalDistance <= 0) return null;
  return {
    startStation: hasStations ? path[0].station : 0,
    endStation: hasStations ? path[path.length - 1].station : totalDistance
  };
}

function renderVehiclePlacementOffsetInputs() {
  const container = $('vehiclePlacementOffsetList');
  if (!container) return;

  Array.from(container.querySelectorAll('.vehicle-offset-entry')).forEach((entry, index) => {
    vehiclePlacementDrafts[index] = {
      height: entry.querySelector('[data-offset-axis="height"]').value,
      lane: entry.querySelector('[data-offset-axis="lane"]').value
    };
  });

  const count = Number.parseFloat($('vehicleCount').value);
  if (!Number.isInteger(count) || count < 1 || count > 30) return;
  for (let index = 0; index < count; index++) {
    if (!vehiclePlacementDrafts[index]) {
      vehiclePlacementDrafts[index] = { height: '0', lane: '0' };
    }
  }

  container.replaceChildren();
  for (let index = 0; index < count; index++) {
    const entry = document.createElement('div');
    entry.className = 'vehicle-offset-entry';
    const title = document.createElement('span');
    title.className = 'vehicle-offset-entry-title';
    title.textContent = `Vehículo ${index + 1}`;

    const row = document.createElement('div');
    row.className = 'vehicle-offset-row';
    [
      { axis: 'height', label: 'Ajuste vertical (m)', min: -20, max: 20 },
      { axis: 'lane', label: 'Desplazamiento lateral (m)', min: -50, max: 50 }
    ].forEach(({ axis, label: labelText, min, max }) => {
      const label = document.createElement('label');
      label.textContent = labelText;
      const input = document.createElement('input');
      input.type = 'number';
      input.min = String(min);
      input.max = String(max);
      input.step = '0.01';
      input.value = vehiclePlacementDrafts[index][axis];
      input.dataset.offsetAxis = axis;
      input.setAttribute('aria-label', `${labelText} del vehículo ${index + 1}`);
      label.append(input);
      row.append(label);
    });

    entry.append(title, row);
    container.append(entry);
  }
}

function addTrafficConfig() {
  const type = $('vehicleType').value;
  const placement = $('vehiclePlacement').value;
  const speedMode = $('vehicleSpeedMode').value;
  const speedKmh = Number.parseFloat($('vehicleSpeed').value);
  const designSpeedKmh = getAlignmentDesignSpeedKmh();
  const maxConfiguredSpeedKmh = Math.min(180, designSpeedKmh);
  const selectedColor = $('vehicleColor').value;
  const selectedColorLabel = $('vehicleColor').selectedOptions[0]?.textContent;
  const count = Number.parseFloat($('vehicleCount').value);
  const requestedStation = Number.parseFloat($('vehicleStation').value);
  const spacing = Number.parseFloat($('vehicleSpacing').value);
  const placementOffsets = Array.from(
    $('vehiclePlacementOffsetList').querySelectorAll('.vehicle-offset-entry')
  ).map(entry => ({
    height: Number.parseFloat(entry.querySelector('[data-offset-axis="height"]').value),
    lane: Number.parseFloat(entry.querySelector('[data-offset-axis="lane"]').value)
  }));
  const color = selectedColor === 'default' ? null : Number.parseInt(selectedColor.slice(1), 16);
  const spec = trafficVehicleSpecs[type];
  if (!['design', 'custom'].includes(speedMode)) {
    setStatus('Selecciona una velocidad de diseño o un límite personalizado válido.');
    return;
  }
  if (speedMode === 'custom' &&
    (!Number.isFinite(speedKmh) || speedKmh < 1 || speedKmh > maxConfiguredSpeedKmh)) {
    setStatus(`El límite manual debe estar entre 1 y ${maxConfiguredSpeedKmh.toFixed(0)} km/h.`);
    return;
  }
  if (!spec || !selectedColorLabel ||
    (selectedColor !== 'default' && !/^#[0-9a-f]{6}$/i.test(selectedColor)) ||
    !Number.isInteger(count) || count < 1 || count > 30 ||
    !['custom', 'start', 'end'].includes(placement) ||
    (placement === 'custom' && !Number.isFinite(requestedStation)) ||
    !Number.isFinite(spacing) || spacing < 1 || spacing > 500) {
    setStatus('Indica un tipo y color válidos, una progresiva, una separación entre 1 y 500 m y una cantidad entre 1 y 30.');
    return;
  }
  if (spacing < spec.minimumSpacing) {
    setStatus(`La separación centro a centro para ${spec.label.toLowerCase()} debe ser al menos ${spec.minimumSpacing.toFixed(1)} m.`);
    return;
  }
  if (placementOffsets.length !== count || placementOffsets.some(offset =>
    !Number.isFinite(offset.height) || offset.height < -20 || offset.height > 20 ||
    !Number.isFinite(offset.lane) || offset.lane < -50 || offset.lane > 50
  )) {
    setStatus('Define para cada vehículo una altura entre -20 y 20 m y un desplazamiento lateral entre -50 y 50 m.');
    return;
  }
  const stationRange = getPathStationRange(activePath);
  if (!stationRange) {
    setStatus('Carga un alineamiento válido antes de distribuir vehículos.');
    return;
  }
  const station = placement === 'start'
    ? stationRange.startStation
    : placement === 'end'
      ? stationRange.endStation
      : requestedStation;
  const lastStation = placement === 'end'
    ? station - (count - 1) * spacing
    : station + (count - 1) * spacing;
  if (placement === 'end' && lastStation < stationRange.startStation) {
    setStatus('No hay longitud suficiente en el alineamiento para ubicar todos los vehículos desde el final.');
    return;
  }
  const start = pathProgressAtStation(activePath, station);
  if (!start) {
    setStatus('La progresiva debe estar dentro del rango del alineamiento cargado.');
    return;
  }
  if (placement !== 'end' && lastStation > start.endStation) {
    setStatus(`No hay longitud suficiente después de la progresiva para ubicar ${count} vehículos.`);
    return;
  }
  const before = trafficConfigs.map(item => ({ ...item }));
  const heightOffsets = {};
  const laneOffsets = {};
  for (let index = 0; index < count; index++) {
    heightOffsets[index] = placementOffsets[index].height;
    laneOffsets[index] = placementOffsets[index].lane;
  }
  trafficConfigs.push({
    type,
    typeLabel: spec.label,
    placement,
    count,
    station,
    spacing,
    speedMode,
    speedKmh: speedMode === 'custom' ? speedKmh : null,
    color,
    colorLabel: selectedColorLabel,
    heightOffsets,
    laneOffsets
  });
  renderTrafficConfigList();
  createTraffic(activePath).catch(error => {
    trafficBuildDiagnostic = `No se pudo crear el vehículo: ${error.message || error}`;
    renderTrafficConfigList();
    setStatus(trafficBuildDiagnostic);
  });
  pushSnapshotUndo('agregar tráfico', before, trafficConfigs, snapshot => {
    trafficConfigs = snapshot;
    renderTrafficConfigList();
    createTraffic(activePath);
  });
}

async function createTraffic(path) {
  const buildId = ++trafficBuildId;
  if (!path || path.length < 2) {
    if (trafficVehicleSelectionFor(selectedObject)) clearSelection();
    trafficVehicles.forEach(({ group }) => scene.remove(group));
    trafficVehicles = [];
    trafficCameraInitialized = false;
    renderTrafficCameraTargets();
    if (trafficCameraMode !== 'none') setTrafficCameraMode('none', false);
    return;
  }

  const designSpeedKmh = getAlignmentDesignSpeedKmh();
  const nominalMetersPerSecond = designSpeedKmh / 3.6;
  let routeLength = 0;
  for (let i = 1; i < path.length; i++) routeLength += path[i].distanceTo(path[i - 1]);
  const stationInput = $('vehicleStation');
  if (stationInput && stationInput.dataset.userSet !== 'true') {
    stationInput.value = Number.isFinite(path[0].station) ? path[0].station.toFixed(2) : '0';
  }
  renderTrafficConfigList();
  const vehicleModelTypes = Object.keys(trafficModelAssets)
    .filter(type => trafficConfigs.some(config => config.type === type));
  const vehicleModelErrors = [];
  if (vehicleModelTypes.length) {
    setStatus(`Cargando modelos 3D de vehículos (0/${vehicleModelTypes.length})...`);
  }
  let carTemplate = null;
  if (trafficConfigs.some(config => config.type === 'car')) {
    try {
      carTemplate = await getCarModel();
    } catch (error) {
      vehicleModelErrors.push(`Auto realista: ${error.message}`);
    }
    if (buildId !== trafficBuildId) return;
  }
  let gt500Template = null;
  if (trafficConfigs.some(config => config.type === 'gt500')) {
    try {
      gt500Template = await getGT500Model();
    } catch (error) {
      vehicleModelErrors.push(`GT500: ${error.message}`);
    }
    if (buildId !== trafficBuildId) return;
  }
  const vehicleModelLoaders = new Map(
    Object.keys(trafficModelAssets).map(type => [type, () => getTrafficVehicleModel(type)])
  );
  const vehicleModelTemplates = new Map();
  let loadedModelCount = 0;
  for (const [type, loadModel] of vehicleModelLoaders) {
    if (!trafficConfigs.some(config => config.type === type)) continue;
    setStatus(
      `Cargando ${trafficVehicleSpecs[type].label} (${loadedModelCount + 1}/${vehicleModelTypes.length})...`
    );
    try {
      vehicleModelTemplates.set(type, await loadModel());
    } catch (error) {
      vehicleModelErrors.push(`${trafficVehicleSpecs[type].label}: ${error.message}`);
    }
    loadedModelCount++;
    if (buildId !== trafficBuildId) return;
  }
  let truckWheelTemplate = null;
  if (trafficConfigs.some(config => config.type === 'truck')) {
    try {
      truckWheelTemplate = await getTruckWheelModel();
    } catch (error) {
      vehicleModelErrors.push(`Ruedas del camión: ${error.message}`);
    }
    if (buildId !== trafficBuildId) return;
  }
  if (buildId !== trafficBuildId) return;
  if (trafficVehicleSelectionFor(selectedObject)) clearSelection();
  trafficVehicles.forEach(({ group }) => scene.remove(group));
  trafficVehicles = [];
  trafficCameraInitialized = false;
  const paintMaterialNamesByType = {
    pickup: ['body1'],
    toyotaHilux: ['Body'],
    frontier2016: ['body1'],
    audiA7: ['car_paint'],
    baicBJ40: ['Paint Gloss White #4'],
    rangeRover2018: ['Car Paint '],
    toyotaPrado: ['Default'],
    fordRanger2024: ['Car Paint'],
    ambulanceChevrolet: ['Material_11'],
    gmcSierra2500: ['Material.001'],
    krazDumpTruck: ['Material.007'],
    scaniaTouringBus: ['Main_Body_Colur_RAL9016']
  };
  Object.entries(trafficModelAssets).forEach(([type, asset]) => {
    if (asset.paintMaterialNames) paintMaterialNamesByType[type] = asset.paintMaterialNames;
  });
  trafficConfigs.forEach(config => {
    const spec = trafficVehicleSpecs[config.type];
    const start = pathProgressAtStation(path, config.station);
    if (!spec || !start) return;
    if (config.type === 'gt500' && !gt500Template) return;
    const configuredSpeedKmh = config.speedMode === 'custom' &&
      Number.isFinite(config.speedKmh)
      ? Math.min(designSpeedKmh, config.speedKmh)
      : designSpeedKmh;
    const configuredSpeedMps = configuredSpeedKmh / 3.6;
    const direction = config.placement === 'end' ? -1 : 1;
    for (let index = 0; index < config.count; index++) {
      const vehicleName = `${spec.label} ${index + 1}`;
      const configuredStation = config.station + direction * index * config.spacing;
      const progress = pathProgressAtStation(
        path,
        configuredStation
      );
      if (!progress) break;
      const vehicleColor = config.colorOverrides?.[index] ?? config.color ?? spec.color;
      const vehicleModelTemplate = vehicleModelTemplates.get(config.type);
      if (trafficModelAssets[config.type] && !vehicleModelTemplate) continue;
      const group = config.type === 'car'
        ? (carTemplate ? carTemplate.clone(true) : createVehicle(vehicleColor, 'car'))
        : config.type === 'gt500'
          ? gt500Template.clone(true)
          : vehicleModelTemplate
            ? cloneVehicleTemplate(vehicleModelTemplate)
            : createVehicle(vehicleColor, config.type, {
              truck: truckWheelTemplate
            });
      if (config.type !== 'gt500') {
        fitVehicleToDimensions(group, spec.dimensions);
      }
      group.updateMatrixWorld(true);
      group.name = vehicleName;
      group.userData.trafficVehicle = true;
      group.userData.trafficModelLabel = spec.label;
      group.userData.trafficType = config.type;
      group.userData.trafficColor = vehicleColor;
      group.userData.trafficConfigIndex = trafficConfigs.indexOf(config);
      group.userData.trafficVehicleIndex = index;
      group.userData.trafficCameraId = `${group.userData.trafficConfigIndex}:${index}`;
      group.userData.dimensions = { ...spec.dimensions };
      const steeringLookahead = trafficModelAssets[config.type]?.steeringLookaheadDistance;
      group.userData.curvatureProbeDistance =
        Number.isFinite(steeringLookahead) && steeringLookahead > 0
          ? steeringLookahead
          : THREE.MathUtils.clamp(routeLength * 0.003, 2, 8);
      group.userData.trafficWheels = collectTrafficWheelObjects(group, config.type);
      addPickupRearFastenerAccents(group, config.type);
      group.userData.wheelContacts = getVehicleWheelContacts(
        group,
        config.type,
        group.userData.trafficWheels
      );
      const minimumWheelContactCount = trafficModelAssets[config.type]?.wheelContactCount ||
        trafficModelAssets[config.type]?.wheelCount || 4;
      group.userData.measuredWheelContacts =
        group.userData.trafficWheels.filter(wheel => wheel.contact).length >=
        minimumWheelContactCount;
      group.userData.pathLength = routeLength;
      group.userData.roadHalfWidth = group.userData.dimensions.width / 2;
      if (
        config.type === 'car' ||
        config.type === 'gt500' ||
        paintMaterialNamesByType[config.type] ||
        trafficModelAssets[config.type]?.sourcePath
      ) {
        group.userData.sharedModelAsset = true;
        if (config.type === 'gt500') group.userData.paintMaterialNames = ['carpaint'];
        if (paintMaterialNamesByType[config.type]) {
          group.userData.paintMaterialNames = paintMaterialNamesByType[config.type];
        }
        if (Number.isInteger(vehicleColor)) {
          applyCarPaintColor(group, vehicleColor, group.userData.paintMaterialNames);
        }
      }
      configureTrackAnimation(group, trafficModelAssets[config.type]?.trackAnimation);
      const laneOffset = config.laneOffsets?.[index];
      const heightOffset = config.heightOffsets?.[index];
      group.userData.lane = Number.isFinite(laneOffset) ? laneOffset : 0;
      group.userData.heightOffset = Number.isFinite(heightOffset) ? heightOffset : 0;
      group.userData.progress = progress.progress;
      group.userData.configuredProgress = progress.progress;
      group.userData.direction = direction;
      group.userData.designSpeedMps = nominalMetersPerSecond;
      group.userData.speedLimitMps = configuredSpeedMps;
      group.userData.maximumLateralAcceleration =
        spec.dimensions.length >= 8 ? 1.5 : 2;
      group.userData.speed = routeLength > 0
        ? configuredSpeedMps / routeLength * direction
        : 0;
      group.userData.realSpeedKmh = configuredSpeedKmh;
      group.userData.loop = config.placement !== 'end';
      group.userData.configuredStation = configuredStation;
      scene.add(group);
      trafficVehicles.push({ group });
      const positioned = updateTrafficVehiclePosition(group);
      if (positioned && trafficVehicles.length === 1) {
        updateActiveVehicleInfo(group);
      }
    }
  });
  renderTrafficCameraTargets();
  const originInfo = $('coordinateOrigin');
  if (originInfo) {
    const base = originInfo.textContent.split(' | Velocidad de diseño:')[0];
    originInfo.textContent = `${base} | Velocidad de diseño: ${designSpeedKmh.toFixed(1)} km/h`;
  }
  if (!trafficVehicles.length && trafficCameraMode !== 'none') {
    setTrafficCameraMode('none', false);
  }
  setStatus(vehicleModelErrors.length
    ? `Tráfico actualizado con errores. No se cargaron: ${vehicleModelErrors.join('; ')}`
    : `Tráfico actualizado: ${trafficVehicles.length} vehículo(s).`);
  trafficBuildDiagnostic = vehicleModelErrors.length
    ? `Error al cargar: ${vehicleModelErrors.join('; ')}`
    : '';
  renderTrafficConfigList();
}

function getRoadSurfaceHeight(x, z, fallbackY) {
  const raycaster = new THREE.Raycaster(
    new THREE.Vector3(x, 10000, z),
    new THREE.Vector3(0, -1, 0)
  );
  const targets = [];
  if (corridorMesh) targets.push(corridorMesh);
  corridorComponents.forEach(component => {
    if (component.key === 'asphalt' && component.mesh) targets.push(component.mesh);
  });
  if (!targets.length) return fallbackY;

  let highestValid = -Infinity;
  targets.forEach(target => {
    if (!target.visible) return;
    const hits = raycaster.intersectObject(target, true);
    if (hits.length) highestValid = Math.max(highestValid, hits[0].point.y);
  });
  return Number.isFinite(highestValid) ? highestValid : fallbackY;
}

function updateTraffic(delta) {
  if (trafficPaused || !trafficVehicles.length || activePath.length < 2) return;
  trafficVehicles.forEach(({ group }) => {
    const previousProgress = group.userData.progress;
    const travelSpeed = trafficSpeedAtProgress(group, activePath, previousProgress);
    const signedTravelDistance = travelSpeed * delta * group.userData.direction;
    const nextProgress = group.userData.progress +
      signedTravelDistance / Math.max(group.userData.pathLength, 1e-6);
    group.userData.speed = group.userData.pathLength > 0
      ? travelSpeed / group.userData.pathLength * group.userData.direction
      : 0;
    group.userData.realSpeedKmh = travelSpeed * 3.6;
    if (group.userData.loop) {
      const loopLength = 1 - group.userData.configuredProgress;
      group.userData.progress = loopLength > 0
        ? group.userData.configuredProgress
          + ((nextProgress - group.userData.configuredProgress) % loopLength)
        : group.userData.configuredProgress;
    } else {
      group.userData.progress = THREE.MathUtils.clamp(nextProgress, 0, 1);
    }
    const travelDistance = group.userData.loop
      ? signedTravelDistance
      : (group.userData.progress - previousProgress) * group.userData.pathLength;
    for (const track of group.userData.trackTextures || []) {
      const currentOffset = track.texture.offset[track.axis];
      const nextOffset = currentOffset +
        travelDistance * track.distancePerUv * track.direction;
      track.texture.offset[track.axis] = ((nextOffset % 1) + 1) % 1;
    }
    for (const belt of group.userData.trackBelts || []) {
      advanceTrackBeltAnimation(belt, travelDistance);
    }
    for (const wheel of group.userData.trafficWheels || []) {
      if (!wheel.object || !Number.isFinite(wheel.radius) || wheel.radius <= 0.001) continue;
      wheel.rollAngle = (wheel.rollAngle || 0) + travelDistance / wheel.radius;
      applyWheelRoll(wheel, wheel.rollAngle % (Math.PI * 2));
    }
    updateTrafficVehiclePosition(group, delta);
  });
  const infoVehicle = trafficCameraMode !== 'none'
    ? getTrafficCameraVehicle()
    : trafficVehicles[0]?.group;
  if (infoVehicle) updateActiveVehicleInfo(infoVehicle);
}

function getTrafficCameraVehicle() {
  const targetId = $('vehicleCameraTarget')?.value || trafficCameraTargetId;
  return trafficVehicles.find(({ group }) =>
    group.userData.trafficCameraId === targetId
  )?.group || trafficVehicles[0]?.group || null;
}

function syncDriveProgressToFollowedVehicle() {
  if (trafficCameraMode === 'none') return;
  const group = getTrafficCameraVehicle();
  if (!group || !Number.isFinite(group.userData.progress)) return;
  const state = getFollowedVehicleState(
    group.userData.progress,
    group.userData.realSpeedKmh,
    group.userData.direction,
    group.userData.loop
  );
  drive.t = state.progress;
  group.userData.realSpeedKmh = state.speedKmh;
  if (state.reachedEnd) {
    group.userData.speed = 0;
    updateActiveVehicleInfo(group);
    if (drive.playing && !trafficPaused) {
      trafficPaused = true;
      drive.pause();
      finishCameraHistoryAction();
    }
  }
  updateFollowedVehicleSpeedDisplay();
}

function renderTrafficCameraTargets() {
  const targetSelect = $('vehicleCameraTarget');
  const modeSelect = $('vehicleCameraMode');
  if (!targetSelect || !modeSelect) return;
  const previousTargetId = trafficCameraTargetId || targetSelect.value;
  targetSelect.replaceChildren();

  if (!trafficVehicles.length) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = 'Sin vehículos';
    targetSelect.append(option);
    targetSelect.disabled = true;
    modeSelect.disabled = true;
    trafficCameraTargetId = '';
    return;
  }

  trafficVehicles.forEach(({ group }) => {
    const option = document.createElement('option');
    option.value = group.userData.trafficCameraId;
    option.textContent = `${group.name} · Grupo ${group.userData.trafficConfigIndex + 1}`;
    targetSelect.append(option);
  });
  const hasPreviousTarget = trafficVehicles.some(({ group }) =>
    group.userData.trafficCameraId === previousTargetId
  );
  targetSelect.value = hasPreviousTarget
    ? previousTargetId
    : trafficVehicles[0].group.userData.trafficCameraId;
  targetSelect.disabled = false;
  modeSelect.disabled = false;
  if (targetSelect.value !== trafficCameraTargetId) trafficCameraInitialized = false;
  trafficCameraTargetId = targetSelect.value;
}

function getTrafficCameraTargetId() {
  return $('vehicleCameraTarget')?.value || trafficCameraTargetId;
}

function updateTrafficCamera(deltaSeconds) {
  if (trafficCameraMode === 'none') return;
  const group = getTrafficCameraVehicle();
  if (!group) return;

  group.updateMatrixWorld(true);
  const dimensions = group.userData.dimensions || {};
  const width = Math.max(dimensions.width || 1.8, 1);
  const length = Math.max(dimensions.length || 4.5, 1);
  const height = Math.max(dimensions.height || 1.5, 1);
  const wheelContacts = group.userData.wheelContacts || [];
  const frontWheel = wheelContacts.reduce((front, contact) =>
    !front || contact.z < front.z ? contact : front, null);
  const wheelZ = Number.isFinite(frontWheel?.z) ? frontWheel.z : -length * 0.28;
  const wheelY = Number.isFinite(frontWheel?.centerY)
    ? frontWheel.centerY
    : Number.isFinite(frontWheel?.y) ? frontWheel.y : height * 0.25;
  const wheelRadius = Number.isFinite(frontWheel?.radius) && frontWheel.radius > 0
    ? frontWheel.radius
    : height * 0.22;
  const side = Math.sign(frontWheel?.x || 1);
  let localTarget;
  let localPosition;

  if (trafficCameraMode === 'chase') {
    localTarget = new THREE.Vector3(0, height * 0.42, 0);
    localPosition = new THREE.Vector3(width * 1.15, height * 1.15, length * 1.55);
  } else if (trafficCameraMode === 'side') {
    localTarget = new THREE.Vector3(0, wheelY, 0);
    localPosition = new THREE.Vector3(
      side * Math.max(length * 1.1, width * 2.6),
      Math.max(height * 0.38, 0.7),
      length * 0.12
    );
  } else if (trafficCameraMode === 'wheel') {
    localTarget = new THREE.Vector3(frontWheel?.x || side * width * 0.34, wheelY, wheelZ);
    localPosition = localTarget.clone().add(new THREE.Vector3(
      side * Math.max(wheelRadius * 3.8, 2),
      wheelRadius * 1.1,
      wheelRadius * 1.4
    ));
  } else {
    return;
  }

  const desiredTarget = group.localToWorld(localTarget);
  const desiredPosition = group.localToWorld(localPosition);
  const adjustment = getTrafficCameraAdjustment({
    eyeHeight: drive.eyeHeight,
    lookAhead: drive.eyeLookAhead,
    yaw: drive.eyeYaw,
    lateralOffset: drive.eyeOffsetX
  }, length);
  const travelForward = group.getWorldDirection(new THREE.Vector3());
  travelForward.y = 0;
  if (travelForward.lengthSq() < 1e-8) travelForward.set(0, 0, -1);
  travelForward.normalize();
  const routeRight = new THREE.Vector3(travelForward.z, 0, -travelForward.x);
  desiredPosition.sub(desiredTarget)
    .applyAxisAngle(new THREE.Vector3(0, 1, 0), adjustment.yawRadians)
    .add(desiredTarget)
    .addScaledVector(travelForward, adjustment.leadDistance)
    .addScaledVector(routeRight, adjustment.lateralOffset);
  desiredPosition.y += adjustment.verticalOffset;
  if (!trafficCameraInitialized) {
    trafficCameraLookTarget.copy(desiredTarget);
    camera.position.copy(desiredPosition);
    trafficCameraInitialized = true;
  } else {
    const blend = 1 - Math.exp(-5 * Math.max(deltaSeconds, 0));
    trafficCameraLookTarget.lerp(desiredTarget, blend);
    camera.position.lerp(desiredPosition, blend);
  }
  camera.up.set(0, 1, 0);
  camera.lookAt(trafficCameraLookTarget);
}

function updateTrafficVehiclePosition(group, deltaSeconds = 1 / 60) {
  const steeringConfig = trafficModelAssets[group.userData.trafficType];
  const sample = getPathSample(
    activePath,
    group.userData.progress,
    group.userData.curvatureProbeDistance
  );
  if (!sample) return false;
  const direction = group.userData.direction || 1;
  const wheelContacts = group.userData.wheelContacts || [];
  const chassisPosition = sample.position.clone();
  const travelTangent = sample.tangent.clone().multiplyScalar(direction);
  const horizontalTangent = travelTangent.clone();
  horizontalTangent.y = 0;
  if (horizontalTangent.lengthSq() < 1e-8) horizontalTangent.set(0, 0, 1);
  horizontalTangent.normalize();
  const normal = new THREE.Vector3(-horizontalTangent.z, 0, horizontalTangent.x);
  const routeNormal = new THREE.Vector3(-sample.tangent.z, 0, sample.tangent.x).normalize();
  const roadBounds = getTrafficRoadBoundsAtStation(sample.station);
  let roadOffset = 0;
  if (roadBounds) {
    const vehicleHalfWidth = group.userData.roadHalfWidth + 0.12;
    const minimumCenter = roadBounds.min + vehicleHalfWidth;
    const maximumCenter = roadBounds.max - vehicleHalfWidth;
    const asphaltCenter = (roadBounds.min + roadBounds.max) / 2;
    roadOffset = minimumCenter <= maximumCenter
      ? THREE.MathUtils.clamp(asphaltCenter, minimumCenter, maximumCenter)
      : asphaltCenter;
  }
  group.rotation.order = 'YXZ';
  group.rotation.y = Math.atan2(-horizontalTangent.x, -horizontalTangent.z);
  group.position.copy(chassisPosition)
    .addScaledVector(routeNormal, roadOffset * trafficRoadOffsetToNormalSign())
    .addScaledVector(routeNormal, direction * group.userData.lane);
  const horizontalLength = Math.hypot(horizontalTangent.x, horizontalTangent.z);
  if (!wheelContacts.length) {
    group.position.y = getRoadSurfaceHeight(
      group.position.x,
      group.position.z,
      chassisPosition.y
    ) + 0.025 + (group.userData.heightOffset || 0);
    group.rotation.x = horizontalLength > 0
      ? Math.atan2(travelTangent.y, horizontalLength)
      : 0;
    return true;
  }

  group.rotation.x = Math.atan2(travelTangent.y, horizontalLength);
  group.rotation.z = 0;
  const axleHeights = new Map();
  const getContactHeight = contact => {
    const rotatedCenter = new THREE.Vector3(
      contact.x,
      contact.centerY,
      contact.z
    ).applyEuler(group.rotation);
    const x = group.position.x + rotatedCenter.x;
    const z = group.position.z + rotatedCenter.z;
    const fallbackY = group.position.y + rotatedCenter.y - contact.radius;
    return { contact, height: getRoadSurfaceHeight(x, z, fallbackY) };
  };
  const contactHeights = wheelContacts.map(contact => {
    const { height } = getContactHeight(contact);
    const axleKey = contact.axleIndex ?? contact.z;
    if (!axleHeights.has(axleKey)) {
      axleHeights.set(axleKey, { zTotal: 0, heightTotal: 0, count: 0 });
    }
    const axle = axleHeights.get(axleKey);
    axle.zTotal += contact.z;
    axle.heightTotal += height;
    axle.count++;
    return { contact, height };
  });
  const axles = Array.from(axleHeights.values(), axle => ({
    z: axle.zTotal / axle.count,
    y: axle.heightTotal / axle.count
  }));
  const meanZ = axles.reduce((sum, axle) => sum + axle.z, 0) / axles.length;
  const meanY = axles.reduce((sum, axle) => sum + axle.y, 0) / axles.length;
  const denominator = axles.reduce((sum, axle) => sum + (axle.z - meanZ) ** 2, 0);
  const rawSlope = denominator > 0
    ? axles.reduce((sum, axle) => sum + (axle.z - meanZ) * (axle.y - meanY), 0) / denominator
    : -sample.tangent.y / horizontalLength;
  const useMeasuredWheelAttitude = group.userData.measuredWheelContacts ||
    Boolean(trafficModelAssets[group.userData.trafficType]?.trackAnimation) ||
    group.userData.trafficType === 'irizarI6';
  const slope = useMeasuredWheelAttitude
    ? rawSlope
    : THREE.MathUtils.clamp(rawSlope, -0.22, 0.22);
  const targetPitch = useMeasuredWheelAttitude
    ? Math.atan(-slope)
    : THREE.MathUtils.clamp(Math.atan(-slope), -0.22, 0.22);

  const leftRightSupports = [-1, 1].map(side => {
    const sideContacts = contactHeights.filter(({ contact }) =>
      Math.sign(contact.x || 0.001) === side
    );
    if (!sideContacts.length) return null;
    return {
      height: sideContacts.reduce((sum, item) => sum + item.height, 0) / sideContacts.length,
      offset: sideContacts.reduce((sum, item) => sum + item.contact.x, 0) / sideContacts.length
    };
  }).filter(Boolean);
  const measuredRollSlope = leftRightSupports.length === 2
    ? (leftRightSupports[1].height - leftRightSupports[0].height) / Math.max(
      useMeasuredWheelAttitude
        ? leftRightSupports[1].offset - leftRightSupports[0].offset
        : group.userData.dimensions?.width || 2,
      0.5
    )
    : 0;
  const rollSlope = useMeasuredWheelAttitude
    ? measuredRollSlope
    : THREE.MathUtils.clamp(measuredRollSlope, -0.22, 0.22);
  const targetRoll = useMeasuredWheelAttitude
    ? Math.atan(rollSlope)
    : THREE.MathUtils.clamp(Math.atan(-rollSlope), -0.22, 0.22);
  group.rotation.x = targetPitch;
  group.rotation.z = targetRoll;

  const steeringResponse = Number.isFinite(steeringConfig?.steeringResponse) &&
    steeringConfig.steeringResponse > 0
    ? steeringConfig.steeringResponse
    : 12;
  if (Number.isFinite(sample.curvature)) {
    const steerableContacts = (group.userData.trafficWheels || [])
      .filter(wheel => wheel.steerable && Number.isFinite(wheel.contact?.z))
      .map(wheel => wheel.contact);
    let wheelbase = group.userData.dimensions.length * 0.55;
    if (steerableContacts.length && wheelContacts.length) {
      const steeringAxleZ = steerableContacts.reduce((sum, contact) =>
        sum + contact.z, 0) / steerableContacts.length;
      const nearestRearAxleDistance = wheelContacts
        .map(contact => Math.abs(contact.z - steeringAxleZ))
        .filter(distance => distance > 0.35)
        .sort((a, b) => a - b)[0];
      if (Number.isFinite(nearestRearAxleDistance)) {
        wheelbase = nearestRearAxleDistance;
      }
    } else if (wheelContacts.length >= 4) {
      wheelbase = Math.max(...wheelContacts.map(contact => contact.z)) -
        Math.min(...wheelContacts.map(contact => contact.z));
    }
    const configuredMaximumSteeringAngle = steeringConfig?.maximumSteeringAngleDegrees;
    const maximumSteeringAngleDegrees =
      Number.isFinite(configuredMaximumSteeringAngle) && configuredMaximumSteeringAngle > 0
        ? configuredMaximumSteeringAngle
        : group.userData.dimensions.length >= 8 ? 26 : 35;
    const maximumSteeringAngle = THREE.MathUtils.degToRad(maximumSteeringAngleDegrees);
    const steeringTarget = THREE.MathUtils.clamp(
      Math.atan(-wheelbase * sample.curvature * direction),
      -maximumSteeringAngle,
      maximumSteeringAngle
    );
    group.userData.steeringAngle = Number.isFinite(group.userData.steeringAngle)
      ? THREE.MathUtils.lerp(
        group.userData.steeringAngle,
        steeringTarget,
        1 - Math.exp(-steeringResponse * Math.max(deltaSeconds, 0))
      )
      : steeringTarget;
  }
  for (const wheel of group.userData.trafficWheels || []) {
    if (!wheel.steeringPivot) continue;
    wheel.steeringPivot.rotation.y = wheel.steerable
      ? (group.userData.steeringAngle || 0)
      : 0;
  }

  const wheelBottomPositions = wheelContacts.map(contact => {
    const wheelBottomOffset = new THREE.Vector3(
      contact.x,
      contact.centerY - contact.radius,
      contact.z
    ).applyEuler(group.rotation);
    const groundHeight = getRoadSurfaceHeight(
      group.position.x + wheelBottomOffset.x,
      group.position.z + wheelBottomOffset.z,
      group.position.y + wheelBottomOffset.y
    );
    return groundHeight - wheelBottomOffset.y;
  }).sort((a, b) => a - b);
  const middle = Math.floor(wheelBottomPositions.length / 2);
  const medianHeight = wheelBottomPositions.length % 2
    ? wheelBottomPositions[middle]
    : (wheelBottomPositions[middle - 1] + wheelBottomPositions[middle]) / 2;
  const supportHeight = useMeasuredWheelAttitude
    ? wheelBottomPositions[wheelBottomPositions.length - 1]
    : medianHeight;
  const trafficType = group.userData.trafficType;
  const supportClearance = trafficModelAssets[trafficType]?.trackAnimation ? 0 : 0.025;
  group.position.y = supportHeight + supportClearance + (group.userData.heightOffset || 0);
  const supportsIndependentWheelMotion = group.userData.measuredWheelContacts &&
    trafficModelAssets[trafficType]?.independentWheelMotion !== false &&
    !trafficModelAssets[trafficType]?.trackAnimation;
  if (supportsIndependentWheelMotion) {
    const localUpY = new THREE.Vector3(0, 1, 0).applyEuler(group.rotation).y;
    if (Math.abs(localUpY) > 0.5) {
      for (const wheel of group.userData.trafficWheels || []) {
        if (!wheel.steeringPivot || !wheel.contact) continue;
        if (!Number.isFinite(wheel.suspensionBaseY)) {
          wheel.suspensionBaseY = Number.isFinite(wheel.basePosition?.y)
            ? wheel.basePosition.y
            : wheel.steeringPivot.position.y;
        }
        wheel.suspensionOffset = 0;
        wheel.steeringPivot.position.y = wheel.suspensionBaseY;
        const bottomOffset = new THREE.Vector3(
          wheel.contact.x,
          wheel.contact.centerY - wheel.contact.radius,
          wheel.contact.z
        ).applyEuler(group.rotation);
        const bottomX = group.position.x + bottomOffset.x;
        const bottomZ = group.position.z + bottomOffset.z;
        const bottomY = group.position.y + bottomOffset.y;
        const groundHeight = getRoadSurfaceHeight(bottomX, bottomZ, Number.NaN);
        if (!Number.isFinite(groundHeight)) continue;
        wheel.suspensionOffset = THREE.MathUtils.clamp(
          (groundHeight + 0.025 - bottomY) / localUpY,
          -0.15,
          0.15
        );
        wheel.steeringPivot.position.y += wheel.suspensionOffset;
      }
    }
  }
  if (selectedObject === group) updateSelectedVehicleProperties(group);
  return true;
}

function updateActiveVehicleInfo(group) {
  const origin = modelOrigin || { x: 0, y: 0, elevation: 0 };
  const localEasting = origin.xIsNorthing ? group.position.z + origin.y : group.position.x + origin.x;
  const localNorthing = origin.xIsNorthing ? group.position.x + origin.x : group.position.z + origin.y;
  const localElevation = group.position.y / CONFIG.vertExag + origin.elevation;
  window.activeVehicleInfo = {
    easting: localEasting,
    northing: localNorthing,
    elevation: localElevation,
    speedKmh: group.userData.realSpeedKmh
  };
}

function resetTraffic() {
  trafficVehicles.forEach(({ group }) => {
    const start = pathProgressAtStation(activePath, group.userData.configuredStation);
    if (!start) return;
    group.userData.progress = start.progress;
    if (!updateTrafficVehiclePosition(group)) return;
  });
  const infoVehicle = trafficCameraMode !== 'none'
    ? getTrafficCameraVehicle()
    : trafficVehicles[0]?.group;
  if (infoVehicle) updateActiveVehicleInfo(infoVehicle);
}

function guardrailSampleAtStation(path, station) {
  const location = pathProgressAtStation(path, station);
  if (!location) return null;
  if (location.progress >= 1) {
    const last = path[path.length - 1];
    const previous = path[path.length - 2];
    return {
      position: last.clone(),
      tangent: last.clone().sub(previous).normalize()
    };
  }
  return getPathSample(path, location.progress);
}

function createGuardrailSide(path, config, side) {
  const sideSign = roadSideSign(side);
  const roadWidth = Number.parseFloat($('corrWidth')?.value || '12');
  const roadHalfWidth = Number.isFinite(roadWidth) ? Math.max(roadWidth, 0) / 2 : 6;
  const lateralOffset = guardrailLateralOffset(
    config.reference || 'axis',
    side,
    config.horizontalOffset,
    roadHalfWidth
  );
  const interval = config.endStation - config.startStation;
  const segmentCount = Math.max(1, Math.ceil(interval / 1.5));
  const samples = [];
  for (let index = 0; index <= segmentCount; index++) {
    const station = THREE.MathUtils.lerp(
      config.startStation,
      config.endStation,
      index / segmentCount
    );
    const sample = guardrailSampleAtStation(path, station);
    if (sample) samples.push(sample);
  }
  if (samples.length < 2) return null;

  const profile = [
    [-0.06, -0.17], [0.02, -0.12], [0.02, -0.055], [-0.06, 0],
    [0.02, 0.055], [0.02, 0.12], [-0.06, 0.17]
  ];
  const ringSize = profile.length * 2;
  const positions = [];
  const indices = [];
  const railCenterHeight = config.height - 0.17;

  samples.forEach(sample => {
    const tangent = sample.tangent.clone().setY(0).normalize();
    const normal = new THREE.Vector3(-tangent.z, 0, tangent.x);
    const center = sample.position.clone()
      .addScaledVector(normal, lateralOffset);
    const roadHeight = getRoadSurfaceHeight(center.x, center.z, sample.position.y)
      + config.verticalOffset;
    center.y = roadHeight + railCenterHeight;
    profile.forEach(([depth, height]) => {
      const point = center.clone().addScaledVector(normal, sideSign * depth);
      point.y += height;
      positions.push(point.x, point.y, point.z);
    });
    for (let index = profile.length - 1; index >= 0; index--) {
      const [depth, height] = profile[index];
      const point = center.clone().addScaledVector(normal, sideSign * (depth - 0.035));
      point.y += height;
      positions.push(point.x, point.y, point.z);
    }
  });

  for (let stationIndex = 0; stationIndex < samples.length - 1; stationIndex++) {
    const ringStart = stationIndex * ringSize;
    const nextRingStart = ringStart + ringSize;
    for (let index = 0; index < ringSize; index++) {
      const next = (index + 1) % ringSize;
      const a = ringStart + index;
      const b = ringStart + next;
      const c = nextRingStart + next;
      const d = nextRingStart + index;
      indices.push(a, b, d, b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();

  const group = new THREE.Group();
  group.name = `Guardavía metálica ${side === 'right' ? 'derecha' : 'izquierda'}`;
  const beam = new THREE.Mesh(geometry, guardrailSteelMaterial);
  beam.castShadow = true;
  beam.receiveShadow = true;
  group.add(beam);

  const postStations = [];
  for (let station = config.startStation; station < config.endStation; station += 2) {
    postStations.push(station);
  }
  postStations.push(config.endStation);
  const posts = new THREE.InstancedMesh(
    guardrailPostGeometry,
    guardrailSteelMaterial,
    postStations.length
  );
  const postTransform = new THREE.Object3D();
  postStations.forEach((station, index) => {
    const sample = guardrailSampleAtStation(path, station);
    if (!sample) return;
    const tangent = sample.tangent.clone().setY(0).normalize();
    const normal = new THREE.Vector3(-tangent.z, 0, tangent.x);
    postTransform.position.copy(sample.position)
      .addScaledVector(normal, lateralOffset);
    const postHeight = config.height;
    const postGroundHeight = getRoadSurfaceHeight(
      postTransform.position.x,
      postTransform.position.z,
      sample.position.y
    ) + config.verticalOffset;
    postTransform.position.y = postGroundHeight + postHeight / 2;
    postTransform.scale.set(1, postHeight / 0.9, 1);
    postTransform.rotation.set(0, Math.atan2(tangent.x, tangent.z), 0);
    postTransform.updateMatrix();
    posts.setMatrixAt(index, postTransform.matrix);
  });
  posts.instanceMatrix.needsUpdate = true;
  posts.computeBoundingSphere();
  posts.castShadow = true;
  posts.receiveShadow = true;
  group.add(posts);

  const reflectorStations = [];
  for (let station = config.startStation; station < config.endStation; station += 8) {
    reflectorStations.push(station);
  }
  if (reflectorStations.length) {
    const reflectors = new THREE.InstancedMesh(
      guardrailReflectorGeometry,
      guardrailReflectorMaterial,
      reflectorStations.length
    );
    reflectorStations.forEach((station, index) => {
      const sample = guardrailSampleAtStation(path, station);
      if (!sample) return;
      const tangent = sample.tangent.clone().setY(0).normalize();
      const normal = new THREE.Vector3(-tangent.z, 0, tangent.x);
      postTransform.position.copy(sample.position)
        .addScaledVector(normal, lateralOffset - sideSign * 0.04);
      const reflectorGroundHeight = getRoadSurfaceHeight(
        postTransform.position.x,
        postTransform.position.z,
        sample.position.y
      ) + config.verticalOffset;
      postTransform.position.y = reflectorGroundHeight + railCenterHeight;
      postTransform.scale.set(1, 1, 1);
      postTransform.rotation.set(0, Math.atan2(tangent.x, tangent.z), 0);
      postTransform.updateMatrix();
      reflectors.setMatrixAt(index, postTransform.matrix);
    });
    reflectors.instanceMatrix.needsUpdate = true;
    reflectors.computeBoundingSphere();
    group.add(reflectors);
  }

  scene.add(group);
  return group;
}

function clearGuardrails() {
  guardrailGroups.forEach(group => {
    scene.remove(group);
    group.traverse(object => {
      if (object.isMesh && !object.isInstancedMesh) object.geometry.dispose();
    });
  });
  guardrailGroups = [];
}

function renderGuardrailConfigList() {
  const list = $('guardrailConfigList');
  if (!list) return;
  list.replaceChildren();
  if (!guardrailConfigs.length) {
    list.textContent = 'Sin guardavías configuradas.';
    return;
  }
  guardrailConfigs.forEach((config, index) => {
    const row = document.createElement('div');
    row.className = 'guardrail-config-row';
    const description = document.createElement('span');
    const verticalOffset = config.verticalOffset >= 0
      ? `+${config.verticalOffset.toFixed(2)}`
      : config.verticalOffset.toFixed(2);
    const referenceLabel = Object.prototype.hasOwnProperty.call(
      guardrailReferenceLabels,
      config.reference
    ) ? guardrailReferenceLabels[config.reference] : guardrailReferenceLabels.axis;
    description.textContent = `${config.startStation.toFixed(2)}–${config.endStation.toFixed(2)} m; ${config.sideLabel}; desde ${referenceLabel}; H ${config.horizontalOffset.toFixed(2)} m; V ${verticalOffset} m; altura ${config.height.toFixed(2)} m`;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Quitar';
    remove.addEventListener('click', () => {
      const before = guardrailConfigs.map(item => ({ ...item }));
      guardrailConfigs.splice(index, 1);
      renderGuardrailConfigList();
      rebuildGuardrails(activePath);
      pushSnapshotUndo('quitar guardavía', before, guardrailConfigs, snapshot => {
        guardrailConfigs = snapshot;
        renderGuardrailConfigList();
        rebuildGuardrails(activePath);
      });
    });
    row.append(description, remove);
    list.append(row);
  });
}

function rebuildGuardrails(path) {
  clearGuardrails();
  renderGuardrailConfigList();
  if (!path || path.length < 2) return;

  const firstStation = Number.isFinite(path[0].station) ? path[0].station : 0;
  const lastStation = Number.isFinite(path[path.length - 1].station)
    ? path[path.length - 1].station
    : firstStation + path.slice(1).reduce((distance, point, index) =>
      distance + point.distanceTo(path[index]), 0);
  const startInput = $('guardrailStart');
  const endInput = $('guardrailEnd');
  if (startInput?.dataset.userSet !== 'true') startInput.value = firstStation.toFixed(2);
  if (endInput?.dataset.userSet !== 'true') {
    endInput.value = Math.min(firstStation + 100, lastStation).toFixed(2);
  }
  updateGuardrailOffsetDefault();

  guardrailConfigs.forEach(config => {
    if (config.side === 'left' || config.side === 'both') {
      const group = createGuardrailSide(path, config, 'left');
      if (group) guardrailGroups.push(group);
    }
    if (config.side === 'right' || config.side === 'both') {
      const group = createGuardrailSide(path, config, 'right');
      if (group) guardrailGroups.push(group);
    }
  });
}

const guardrailReferenceLabels = {
  axis: 'eje del alineamiento',
  'right-edge': 'borde derecho de la calzada',
  'left-edge': 'borde izquierdo de la calzada'
};

function updateGuardrailOffsetDefault() {
  const offsetInput = $('guardrailOffsetHorizontal');
  if (!offsetInput || offsetInput.dataset.userSet === 'true') return;
  const roadWidth = Number.parseFloat($('corrWidth')?.value || '12');
  const roadHalfWidth = Number.isFinite(roadWidth) ? Math.max(roadWidth, 0) / 2 : 6;
  const reference = $('guardrailReference')?.value || 'axis';
  const defaultOffset = reference === 'axis'
    ? Math.max(roadHalfWidth, 1.5) + 0.65
    : 0.65;
  offsetInput.value = defaultOffset.toFixed(2);
}

function addGuardrailConfig() {
  const startStation = Number.parseFloat($('guardrailStart').value);
  const endStation = Number.parseFloat($('guardrailEnd').value);
  const height = Number.parseFloat($('guardrailHeight').value);
  const horizontalOffset = Number.parseFloat($('guardrailOffsetHorizontal').value);
  const verticalOffset = Number.parseFloat($('guardrailOffsetVertical').value);
  const side = $('guardrailSide').value;
  const reference = $('guardrailReference').value;
  const referenceLabel = Object.prototype.hasOwnProperty.call(
    guardrailReferenceLabels,
    reference
  ) ? guardrailReferenceLabels[reference] : null;
  const start = pathProgressAtStation(activePath, startStation);
  const end = pathProgressAtStation(activePath, endStation);
  if (!referenceLabel) {
    setStatus('Selecciona una referencia válida para proyectar la guardavía.');
    return;
  }
  if (!start || !end || endStation <= startStation) {
    setStatus('Indica progresivas válidas dentro del alineamiento y un final posterior al inicio.');
    return;
  }
  if (!Number.isFinite(height) || height < 0.5 || height > 1.5) {
    setStatus('La altura superior de la guardavía debe estar entre 0.50 y 1.50 m.');
    return;
  }
  if (!Number.isFinite(horizontalOffset) || horizontalOffset < 0 || horizontalOffset > 50) {
    setStatus('El desplazamiento horizontal desde la referencia debe estar entre 0 y 50 m.');
    return;
  }
  if (!Number.isFinite(verticalOffset) || verticalOffset < -10 || verticalOffset > 10) {
    setStatus('El desplazamiento vertical debe estar entre -10 y 10 m desde la rasante.');
    return;
  }
  const sideLabels = { left: 'lado izquierdo', right: 'lado derecho', both: 'ambos lados' };
  const before = guardrailConfigs.map(item => ({ ...item }));
  guardrailConfigs.push({
    startStation,
    endStation,
    height,
    horizontalOffset,
    verticalOffset,
    side,
    sideLabel: sideLabels[side],
    reference
  });
  renderGuardrailConfigList();
  rebuildGuardrails(activePath);
  pushSnapshotUndo('agregar guardavía', before, guardrailConfigs, snapshot => {
    guardrailConfigs = snapshot;
    renderGuardrailConfigList();
    rebuildGuardrails(activePath);
  });
  setStatus(`Guardavía metálica agregada desde ${startStation.toFixed(2)} hasta ${endStation.toFixed(2)} m, en ${sideLabels[side]}, proyectada desde ${referenceLabel} con desplazamiento H ${horizontalOffset.toFixed(2)} m y V ${verticalOffset.toFixed(2)} m, y altura ${height.toFixed(2)} m.`);
}

const roadsideAssetCatalog = [
  {
    value: 'light',
    label: 'Poste de luz LED',
    family: 'light',
    modelPath: '../Postes/poste_de_luz_1.glb'
  },
  {
    value: 'light-lamppost',
    label: 'Poste de luz LED · lamppost',
    family: 'light',
    modelPath: '../Postes/lamppost_-_poste_de_luz.glb'
  },
  {
    value: 'light-procedural',
    label: 'Poste de luz LED · procedimental',
    family: 'light'
  },
  { value: 'sign-stop', label: 'R-1 — PARE', family: 'regulatory', shape: 'stop', icon: 'pare', faceImage: new URL('../Señalizaciones/Pare.png', import.meta.url).href },
  { value: 'sign-yield', label: 'R-2 — Ceda el paso', family: 'regulatory', shape: 'yield', icon: 'yield' },
  { value: 'sign-no-entry', label: 'R-4 — NO ENTRE', family: 'regulatory', shape: 'prohibition', icon: 'no-entry', legend: 'NO ENTRE' },
  { value: 'sign-no-left', label: 'R-6 — Prohibido voltear a la izquierda', family: 'regulatory', shape: 'prohibition', icon: 'left', legend: 'NO GIRAR IZQ.' },
  { value: 'sign-no-right', label: 'R-8 — Prohibido voltear a la derecha', family: 'regulatory', shape: 'prohibition', icon: 'right', legend: 'NO GIRAR DER.' },
  { value: 'sign-uturn', label: 'R-9 — Giro solamente en U', family: 'regulatory', shape: 'restriction', icon: 'uturn' },
  { value: 'sign-no-uturn', label: 'R-10 — Prohibido voltear en U', family: 'regulatory', shape: 'prohibition', icon: 'uturn', legend: 'PROHIBIDO EN U' },
  { value: 'sign-no-overtake', label: 'R-16 — Prohibido adelantar', family: 'regulatory', shape: 'prohibition', icon: 'overtake', legend: 'NO ADELANTAR' },
  { value: 'sign-no-parking', label: 'R-27 — Prohibido estacionar', family: 'regulatory', shape: 'prohibition', icon: 'parking', legend: 'NO ESTACIONAR' },
  { value: 'sign-speed-limit', label: 'R-30 — Velocidad máxima', family: 'regulatory', shape: 'speed', legend: 'VELOCIDAD MÁX.', valueLabel: 'Límite de velocidad (km/h)', defaultValue: '40' },
  { value: 'sign-max-weight', label: 'R-32 — Peso bruto máximo', family: 'regulatory', shape: 'restriction', icon: 'weight', legend: 'PESO MÁXIMO', valueLabel: 'Peso bruto máximo', defaultValue: '20 t' },
  { value: 'sign-max-height', label: 'R-35 — Altura máxima permitida', family: 'regulatory', shape: 'restriction', icon: 'height', legend: 'ALTURA MÁX.', valueLabel: 'Altura máxima', defaultValue: '4.2 m' },
  { value: 'sign-max-width', label: 'R-36 — Ancho máximo permitido', family: 'regulatory', shape: 'restriction', icon: 'width', legend: 'ANCHO MÁX.', valueLabel: 'Ancho máximo', defaultValue: '2.6 m' },
  { value: 'sign-mandatory-left', label: 'R-5 — Giro solamente a la izquierda', family: 'regulatory', shape: 'obligation', icon: 'left', legend: 'SOLO IZQUIERDA' },
  { value: 'sign-mandatory-right', label: 'R-7 — Giro solamente a la derecha', family: 'regulatory', shape: 'obligation', icon: 'right', legend: 'SOLO DERECHA' },
  { value: 'sign-mandatory-straight', label: 'R-3 — Siga de frente', family: 'regulatory', shape: 'obligation', icon: 'up', legend: 'SIGA DE FRENTE' },
  { value: 'sign-two-way', label: 'R-11 — Circulación en ambos sentidos', family: 'regulatory', shape: 'restriction', icon: 'two-way', legend: 'DOBLE SENTIDO' },
  { value: 'sign-curve-left', label: 'P-2B — Curva a la izquierda', family: 'warning', shape: 'warning', icon: 'curve-left', faceImage: new URL('../Señalizaciones/Señales Preventivas/P-2B.png', import.meta.url).href, faceImageCrop: true },
  { value: 'sign-curve-right', label: 'P-2A — Curva a la derecha', family: 'warning', shape: 'warning', icon: 'curve-right', faceImage: new URL('../Señalizaciones/Señales Preventivas/P-2A.png', import.meta.url).href, faceImageCrop: true },
  { value: 'sign-sharp-curve-right', label: 'P-1A — Curva pronunciada a la derecha', family: 'warning', shape: 'warning', icon: 'sharp-curve-right', faceImage: new URL('../Señalizaciones/Señales Preventivas/P-1A.png', import.meta.url).href, faceImageCrop: true },
  { value: 'sign-sharp-curve-left', label: 'P-1B — Curva pronunciada a la izquierda', family: 'warning', shape: 'warning', icon: 'sharp-curve-left', faceImage: new URL('../Señalizaciones/Señales Preventivas/P-1B.png', import.meta.url).href, faceImageCrop: true },
  { value: 'sign-curves', label: 'P-4A — Curva y contra-curva a la derecha', family: 'warning', shape: 'warning', icon: 'curves' },
  { value: 'sign-sharp-curves-right', label: 'P-3A — Curva y contra-curva pronunciada a la derecha', family: 'warning', shape: 'warning', icon: 'sharp-curves-right', faceImage: new URL('../Señalizaciones/Señales Preventivas/P-3A.png', import.meta.url).href, faceImageCrop: true },
  { value: 'sign-sharp-curves-left', label: 'P-3B — Curva y contra-curva pronunciada a la izquierda', family: 'warning', shape: 'warning', icon: 'sharp-curves-left' },
  { value: 'sign-curves-left', label: 'P-4B — Curva y contra-curva a la izquierda', family: 'warning', shape: 'warning', icon: 'curves-left' },
  { value: 'sign-winding-right', label: 'P-5-1 — Camino sinuoso a la derecha', family: 'warning', shape: 'warning', icon: 'winding-right' },
  { value: 'sign-winding-left', label: 'P-5-1A — Camino sinuoso a la izquierda', family: 'warning', shape: 'warning', icon: 'winding-left' },
  { value: 'sign-u-curve-right', label: 'P-5-2A — Curva en "U" a la derecha', family: 'warning', shape: 'warning', icon: 'u-curve-right' },
  { value: 'sign-u-curve-left', label: 'P-5-2B — Curva en "U" a la izquierda', family: 'warning', shape: 'warning', icon: 'u-curve-left' },
  { value: 'sign-intersection', label: 'P-6 — Cruce de vías a nivel', family: 'warning', shape: 'warning', icon: 'crossroad' },
  { value: 'sign-staggered-right', label: 'P-6A — Intersección escalonada, primera a la derecha', family: 'warning', shape: 'warning', icon: 'staggered-right' },
  { value: 'sign-staggered-left', label: 'P-6B — Intersección escalonada, primera a la izquierda', family: 'warning', shape: 'warning', icon: 'staggered-left' },
  { value: 'sign-junction-t', label: 'P-7 — Intersección en T', family: 'warning', shape: 'warning', icon: 'junction-t' },
  { value: 'sign-junction-y', label: 'P-8 — Bifurcación en Y', family: 'warning', shape: 'warning', icon: 'junction-y' },
  { value: 'sign-side-road-right', label: 'P-9A — Empalme en ángulo recto a la derecha', family: 'warning', shape: 'warning', icon: 'side-road-right' },
  { value: 'sign-side-road-left', label: 'P-9B — Empalme en ángulo recto a la izquierda', family: 'warning', shape: 'warning', icon: 'side-road-left' },
  { value: 'sign-acute-junction-right', label: 'P-10A — Empalme en ángulo agudo a la derecha', family: 'warning', shape: 'warning', icon: 'acute-junction-right', faceImage: new URL('../Señalizaciones/Señales Preventivas/P-10A.png', import.meta.url).href, faceImageCrop: true },
  { value: 'sign-acute-junction-left', label: 'P-10B — Empalme en ángulo agudo a la izquierda', family: 'warning', shape: 'warning', icon: 'acute-junction-left' },
  { value: 'sign-roundabout', label: 'P-15 — Intersección rotatoria', family: 'warning', shape: 'warning', icon: 'roundabout' },
  { value: 'sign-merge-right', label: 'P-16A — Incorporación de tránsito a la derecha', family: 'warning', shape: 'warning', icon: 'merge-right' },
  { value: 'sign-merge-left', label: 'P-16B — Incorporación de tránsito a la izquierda', family: 'warning', shape: 'warning', icon: 'merge-left' },
  { value: 'sign-road-narrows', label: 'P-17A — Reducción de calzada a ambos lados', family: 'warning', shape: 'warning', icon: 'narrow' },
  { value: 'sign-road-narrows-right', label: 'P-17B — Reducción de calzada al lado derecho', family: 'warning', shape: 'warning', icon: 'narrow-right' },
  { value: 'sign-road-narrows-left', label: 'P-17C — Reducción de calzada al lado izquierdo', family: 'warning', shape: 'warning', icon: 'narrow-left' },
  { value: 'sign-lane-ends', label: 'P-18A — Reducción del carril externo derecho', family: 'warning', shape: 'warning', icon: 'lane-end' },
  { value: 'sign-lane-ends-left', label: 'P-18B — Reducción del carril externo izquierdo', family: 'warning', shape: 'warning', icon: 'lane-end-left' },
  { value: 'sign-road-widens', label: 'P-21 — Ensanchamiento de calzada a ambos lados', family: 'warning', shape: 'warning', icon: 'widen' },
  { value: 'sign-road-widens-right', label: 'P-21A — Ensanchamiento de calzada a la derecha', family: 'warning', shape: 'warning', icon: 'widen-right' },
  { value: 'sign-road-widens-left', label: 'P-21B — Ensanchamiento de calzada a la izquierda', family: 'warning', shape: 'warning', icon: 'widen-left' },
  { value: 'sign-extra-lane', label: 'P-22C — Carril adicional', family: 'warning', shape: 'warning', icon: 'extra-lane' },
  { value: 'sign-two-way-traffic', label: 'P-25 — Dos sentidos de tránsito', family: 'warning', shape: 'warning', icon: 'two-way-traffic' },
  { value: 'sign-three-lanes-one-counterflow', label: 'P-25B — Tres carriles, uno en contraflujo', family: 'warning', shape: 'warning', icon: 'three-lanes-one' },
  { value: 'sign-three-lanes-two-counterflow', label: 'P-25A — Tres carriles, dos en contraflujo', family: 'warning', shape: 'warning', icon: 'three-lanes-two' },
  { value: 'sign-median-start-two-way', label: 'P-28 — Inicio de vía de doble sentido con separador', family: 'warning', shape: 'warning', icon: 'median-start-two-way' },
  { value: 'sign-median-start-one-way', label: 'P-28A — Inicio de vía de un sentido con separador', family: 'warning', shape: 'warning', icon: 'median-start-one-way' },
  { value: 'sign-median-end-two-way', label: 'P-29 — Fin de vía de doble sentido con separador', family: 'warning', shape: 'warning', icon: 'median-end-two-way' },
  { value: 'sign-median-end-one-way', label: 'P-29A — Fin de vía de un sentido con separador', family: 'warning', shape: 'warning', icon: 'median-end-one-way' },
  { value: 'sign-pavement-ends', label: 'P-31 — Fin de vía pavimentada', family: 'warning', shape: 'warning', icon: 'pavement-ends' },
  { value: 'sign-road-ends', label: 'P-31A — Fin de vía', family: 'warning', shape: 'warning', icon: 'road-ends' },
  { value: 'sign-speed-hump', label: 'P-33A — Proximidad de reductor tipo resalto', family: 'warning', shape: 'warning', icon: 'hump' },
  { value: 'sign-hump-location', label: 'P-33B — Ubicación de reductor tipo resalto', family: 'warning', shape: 'warning', icon: 'hump-location' },
  { value: 'sign-bridge', label: 'Advertencia — Puente', family: 'warning', shape: 'warning', icon: 'bridge' },
  { value: 'sign-narrow-bridge', label: 'P-40 — Puente angosto (referencia del catálogo local)', family: 'warning', shape: 'warning', icon: 'narrow-bridge', faceImage: new URL('../Señalizaciones/Señales Preventivas/P-40.png', import.meta.url).href, faceImageCrop: true },
  { value: 'sign-pontoon', label: 'Advertencia — Pontón / puente corto', family: 'warning', shape: 'warning', icon: 'bridge' },
  { value: 'sign-culvert', label: 'Advertencia — Alcantarilla / obra de drenaje', family: 'warning', shape: 'warning', icon: 'culvert' },
  { value: 'sign-ford', label: 'P-34 — Proximidad de badén', family: 'warning', shape: 'warning', icon: 'baden' },
  { value: 'sign-ford-location', label: 'P-34A — Ubicación de badén', family: 'warning', shape: 'warning', icon: 'baden-location' },
  { value: 'sign-flood', label: 'Advertencia — Zona inundable', family: 'warning', shape: 'warning', icon: 'flood' },
  { value: 'sign-tunnel', label: 'P-41 — Túnel', family: 'warning', shape: 'warning', icon: 'tunnel', faceImage: new URL('../Señalizaciones/Señales Preventivas/P-41.png', import.meta.url).href, faceImageCrop: true },
  { value: 'sign-tunnel-centerline', label: 'Túnel — variante ilustrativa con eje discontinuo', family: 'warning', shape: 'warning', icon: 'tunnel-centerline' },
  { value: 'sign-crosswind', label: 'P-66 — Ráfagas de viento lateral', family: 'warning', shape: 'warning', icon: 'crosswind' },
  { value: 'sign-uneven-road', label: 'Advertencia — Calzada irregular', family: 'warning', shape: 'warning', icon: 'uneven-road' },
  { value: 'sign-loose-gravel', label: 'P-66A — Zona de arenamiento en la vía', family: 'warning', shape: 'warning', icon: 'sand' },
  { value: 'sign-min-height-warning', label: 'P-38 — Altura máxima de paso', family: 'warning', shape: 'warning', icon: 'height-limit', valueLabel: 'Altura libre máxima (m)', defaultValue: '5.50' },
  { value: 'sign-min-width-warning', label: 'P-39 — Ancho máximo de paso', family: 'warning', shape: 'warning', icon: 'width-limit', valueLabel: 'Ancho libre máximo (m)', defaultValue: '3.20', faceImage: new URL('../Señalizaciones/Señales Preventivas/P-39-fondo.png', import.meta.url).href, faceImageCrop: true, faceImageOverlay: 'width-limit' },
  { value: 'sign-max-weight-warning', label: 'P-62 — Peso bruto máximo en estructura', family: 'warning', shape: 'warning', icon: 'weight-limit', valueLabel: 'Peso bruto máximo (ton)', defaultValue: '20' },
  { value: 'sign-overtaking-zone', label: 'P-60 — Prohibido adelantar (zona)', family: 'warning', shape: 'no-overtake-zone', icon: 'overtake' },
  { value: 'sign-slippery', label: 'P-36 — Superficie deslizante', family: 'warning', shape: 'warning', icon: 'slippery' },
  { value: 'sign-pedestrian', label: 'P-48B — Cruce peatonal', family: 'warning', shape: 'warning', icon: 'pedestrian', palette: 'school' },
  { value: 'sign-pedestrian-zone', label: 'P-48 — Zona de presencia de peatones', family: 'warning', shape: 'warning', icon: 'pedestrian-zone', palette: 'school' },
  { value: 'sign-pedestrian-ahead', label: 'P-48A — Proximidad de cruce peatonal', family: 'warning', shape: 'warning', icon: 'pedestrian', palette: 'school' },
  { value: 'sign-school', label: 'P-49 — Zona escolar (banderola MTC; color y símbolo del PNG)', family: 'warning', shape: 'school-pentagon', icon: 'school', palette: 'school', faceImage: new URL('../Señalizaciones/Señales Preventivas/P-49-banderola.png', import.meta.url).href, faceImageCrop: true },
  { value: 'sign-school-ahead', label: 'P-49A — Proximidad a cruce escolar', family: 'warning', shape: 'warning', icon: 'school', palette: 'school' },
  { value: 'sign-school-crossing', label: 'P-49B — Ubicación de cruce escolar', family: 'warning', shape: 'warning', icon: 'school-crossing', palette: 'school' },
  { value: 'sign-children-playing', label: 'P-50 — Niños jugando', family: 'warning', shape: 'warning', icon: 'children', palette: 'school' },
  { value: 'sign-agricultural-machinery', label: 'P-51 — Maquinaria agrícola en la vía', family: 'warning', shape: 'warning', icon: 'tractor' },
  { value: 'sign-fire-station-exit', label: 'Advertencia — Salida de vehículos de emergencia', family: 'warning', shape: 'warning', icon: 'fire-station' },
  { value: 'sign-cyclists', label: 'P-46 — Ciclistas en la vía', family: 'warning', shape: 'warning', icon: 'cyclist' },
  { value: 'sign-cycle-crossing', label: 'P-46A — Cruce de ciclovía', family: 'warning', shape: 'warning', icon: 'cyclist' },
  { value: 'sign-cycle-crossing-location', label: 'P-46B — Ubicación de cruce de ciclistas', family: 'warning', shape: 'warning', icon: 'cyclist-location' },
  { value: 'sign-cycle-vehicles', label: 'P-46C — Vehículos en la ciclovía', family: 'warning', shape: 'warning', icon: 'cyclist-vehicle' },
  { value: 'sign-cycle-descent', label: 'P-46D — Tramo en descenso de ciclovía', family: 'warning', shape: 'warning', icon: 'grade-down' },
  { value: 'sign-cycle-ascent', label: 'P-46E — Tramo en ascenso de ciclovía', family: 'warning', shape: 'warning', icon: 'grade-up' },
  { value: 'sign-railroad', label: 'P-42 — Cruce ferroviario sin barreras', family: 'warning', shape: 'warning', icon: 'railroad' },
  { value: 'sign-railroad-barrier', label: 'P-43 — Cruce ferroviario con barreras', family: 'warning', shape: 'warning', icon: 'railroad-barrier' },
  { value: 'sign-railroad-cross', label: 'P-44 — Cruce ferroviario (Cruz de San Andrés)', family: 'warning', shape: 'warning', icon: 'railroad-cross' },
  { value: 'sign-railroad-oblique', label: 'P-44A — Cruce ferroviario oblicuo', family: 'warning', shape: 'warning', icon: 'railroad-oblique' },
  { value: 'sign-rockfall', label: 'P-37 — Zona de derrumbes', family: 'warning', shape: 'warning', icon: 'rockfall' },
  { value: 'sign-steep-grade', label: 'P-35 — Fuerte pendiente en descenso', family: 'warning', shape: 'warning', icon: 'grade-down' },
  { value: 'sign-steep-grade-up', label: 'P-35C — Fuerte pendiente en ascenso', family: 'warning', shape: 'warning', icon: 'grade-up' },
  { value: 'sign-aircraft', label: 'Advertencia — Vuelo de aviones a baja altura', family: 'warning', shape: 'warning', icon: 'aircraft' },
  { value: 'sign-animals', label: 'P-53 — Animales en la vía', family: 'warning', shape: 'warning', icon: 'animals' },
  { value: 'sign-traffic-signal-ahead', label: 'P-55 — Proximidad de semáforo', family: 'warning', shape: 'warning', icon: 'traffic-signal' },
  { value: 'sign-urban-area', label: 'P-56 — Zona urbana', family: 'warning', shape: 'warning', icon: 'urban-area' },
  { value: 'sign-chevron-right', label: 'P-61 — Delineador de curva (Chevrón derecha)', family: 'warning', shape: 'chevron', icon: 'chevron-right' },
  { value: 'sign-chevron-left', label: 'P-61 — Delineador de curva (Chevrón izquierda)', family: 'warning', shape: 'chevron', icon: 'chevron-left' },
  { value: 'sign-stop-ahead', label: 'P-58 — Proximidad de PARE', family: 'warning', shape: 'warning', icon: 'stop-ahead' },
  { value: 'sign-yield-ahead', label: 'P-59 — Proximidad de CEDA EL PASO', family: 'warning', shape: 'warning', icon: 'yield-ahead' },
  { value: 'sign-direction', label: 'Dirección / destino', family: 'information', shape: 'direction', icon: 'right', valueLabel: 'Destino / leyenda', defaultValue: 'DESTINO' },
  { value: 'sign-route-marker', label: 'I-1 — Identificación de ruta', family: 'information', shape: 'route-shield', icon: 'route' },
  {
    value: 'sign-km-marker',
    label: 'I-2A — Poste de kilometraje',
    family: 'information',
    shape: 'km-marker',
    symbol: 'Km',
    valueLabel: 'Progresiva / leyenda',
    defaultValue: '0+000',
    faceImage: new URL('../Señalizaciones/Señales Informativas/I-8.png', import.meta.url).href
  },
  { value: 'sign-hospital', label: 'I-14 — Hospital', family: 'information', shape: 'service', icon: 'hospital' },
  { value: 'sign-first-aid', label: 'I-13 — Primeros auxilios', family: 'information', shape: 'medical-service', icon: 'first-aid' },
  { value: 'sign-sanitary-service', label: 'I-15 — Servicios sanitarios', family: 'information', shape: 'service', icon: 'sanitary' },
  { value: 'sign-fuel', label: 'I-19 — Grifo', family: 'information', shape: 'service', icon: 'fuel' },
  { value: 'sign-restaurant', label: 'I-16 — Restaurante', family: 'information', shape: 'service', icon: 'restaurant' },
  { value: 'sign-lodging', label: 'I-12 — Hospedaje', family: 'information', shape: 'service', icon: 'lodging' },
  { value: 'sign-parking', label: 'I-5 — Sitio de estacionamiento', family: 'information', shape: 'service', icon: 'parking' },
  { value: 'sign-bus-stop', label: 'I-6 — Paradero de buses', family: 'information', shape: 'service', icon: 'bus-stop' },
  { value: 'sign-taxi-parking', label: 'I-7 — Estacionamiento de taxis', family: 'information', shape: 'service', icon: 'taxi' },
  { value: 'sign-shared-mobility', label: 'I-8 — Infraestructura compartida para ciclistas y movilidad personal', family: 'information', shape: 'service', icon: 'shared-mobility' },
  { value: 'sign-military-zone', label: 'I-9 — Zona militar', family: 'information', shape: 'service', icon: 'military' },
  { value: 'sign-church', label: 'I-10 — Iglesia', family: 'information', shape: 'service', icon: 'church' },
  { value: 'sign-airport', label: 'I-11 — Aeropuerto', family: 'information', shape: 'service', icon: 'aircraft' },
  { value: 'sign-rest-area', label: 'Área de descanso', family: 'information', shape: 'service', icon: 'rest-area' },
  { value: 'sign-toll', label: 'Peaje', family: 'information', shape: 'service', icon: 'toll' },
  { value: 'sign-emergency-phone', label: 'I-17 — Teléfono', family: 'information', shape: 'service', icon: 'telephone' },
  { value: 'sign-workshop', label: 'I-18 — Servicio mecánico', family: 'information', shape: 'service', icon: 'workshop' },
  { value: 'sign-tire-service', label: 'I-20 — Llantería', family: 'information', shape: 'service', icon: 'tire' },
  { value: 'sign-accessible-service', label: 'I-21 — Personas con movilidad reducida', family: 'information', shape: 'service', icon: 'wheelchair' },
  { value: 'sign-information-service', label: 'I-22 — Servicio de información', family: 'information', shape: 'service', icon: 'information' },
  { value: 'sign-toilets', label: 'I-23 — Servicios higiénicos', family: 'information', shape: 'service', icon: 'toilets' },
  { value: 'sign-rail-transport', label: 'I-24 — Transporte ferroviario', family: 'information', shape: 'service', icon: 'train' },
  { value: 'sign-mass-transit', label: 'I-25 — Transporte masivo de pasajeros', family: 'information', shape: 'service', icon: 'mass-transit' },
  { value: 'sign-recreation', label: 'I-26 — Zona recreativa', family: 'information', shape: 'service', icon: 'recreation' },
  { value: 'sign-emergency-parking', label: 'I-31 — Estacionamiento para emergencias', family: 'information', shape: 'service', icon: 'emergency-parking' },
  { value: 'sign-tsunami-evacuation', label: 'I-27 — Ruta de evacuación por tsunami', family: 'information', shape: 'service', icon: 'tsunami-route' },
  { value: 'sign-tsunami-risk', label: 'I-28 — Zona de riesgo por tsunami', family: 'information', shape: 'service', icon: 'tsunami-risk' },
  { value: 'sign-tsunami-meeting', label: 'I-29 — Punto de encuentro por tsunami', family: 'information', shape: 'service', icon: 'tsunami-meeting' },
  { value: 'sign-fire-extinguisher', label: 'I-32 — Extintor contra incendios', family: 'information', shape: 'service-red', icon: 'extinguisher' },
  { value: 'sign-fire-hydrant', label: 'I-33 — Manguera contra incendios', family: 'information', shape: 'service-red', icon: 'fire-hose' },
  { value: 'sign-emergency-exit', label: 'I-34 — Salida de emergencia', family: 'information', shape: 'emergency-green', icon: 'emergency-exit' },
  { value: 'sign-emergency-route', label: 'I-35 — Ruta de emergencia', family: 'information', shape: 'emergency-route', icon: 'emergency-route' },
  { value: 'sign-cycle-parking', label: 'I-36 — Cicloparqueadero', family: 'information', shape: 'service', icon: 'cycle-parking' },
  { value: 'sign-cycle-segregated', label: 'I-37 — Ciclovía segregada del área peatonal', family: 'information', shape: 'service', icon: 'segregated-cycle' },
  { value: 'sign-cycle-shared-pedestrian', label: 'I-38 — Infraestructura peatonal compartida con ciclistas', family: 'information', shape: 'service', icon: 'shared-cycle-pedestrian' },
  { value: 'sign-mixed-traffic', label: 'I-39 — Vía de tránsito mixto', family: 'information', shape: 'service', icon: 'mixed-traffic' },
  { value: 'sign-electric-mobility-parking', label: 'I-40 — Estacionamiento de movilidad personal eléctrica', family: 'information', shape: 'service', icon: 'electric-mobility-parking' },
  { value: 'sign-vulnerable-road-users', label: 'I-41 — Personas vulnerables', family: 'information', shape: 'service', icon: 'vulnerable' },
  { value: 'sign-cycle-workshop', label: 'I-42 — Servicio mecánico para ciclos', family: 'information', shape: 'service', icon: 'cycle-workshop' },
  { value: 'sign-ambulance-parking', label: 'I-43 — Estacionamiento de ambulancia', family: 'information', shape: 'service', icon: 'ambulance-parking' },
  { value: 'sign-weigh-station', label: 'Control de peso / báscula', family: 'information', shape: 'service', icon: 'weigh-station' },
  { value: 'sign-mototaxi-stop', label: 'I-44 — Paradero de mototaxi', family: 'information', shape: 'service', icon: 'mototaxi' },
  { value: 'sign-tourism', label: 'T-04 — Servicio de información turística', family: 'information', shape: 'tourism', icon: 'tourist-info' },
  { value: 'sign-camping', label: 'T-01 — Zona de camping', family: 'information', shape: 'tourism', icon: 'camping' },
  { value: 'sign-museum', label: 'T-02 — Museo', family: 'information', shape: 'tourism', icon: 'museum' },
  { value: 'sign-dock', label: 'T-03 — Muelle / embarcadero', family: 'information', shape: 'tourism', icon: 'dock' },
  { value: 'sign-crafts', label: 'T-05 — Artesanías', family: 'information', shape: 'tourism', icon: 'crafts' },
  { value: 'sign-archaeology', label: 'T-06 — Bienes arqueológicos', family: 'information', shape: 'tourism', icon: 'archaeological' },
  { value: 'sign-sports-facility', label: 'T-07 — Polideportivo', family: 'information', shape: 'tourism', icon: 'sports-facility' },
  { value: 'sign-car-rental', label: 'T-08 — Alquiler de vehículos', family: 'information', shape: 'tourism', icon: 'car-rental' },
  { value: 'sign-natural-attraction', label: 'T-09 — Atractivo natural', family: 'information', shape: 'tourism', icon: 'natural-attraction' },
  { value: 'sign-fishing', label: 'T-10 — Lugar de pesca', family: 'information', shape: 'tourism', icon: 'fishing' },
  { value: 'sign-coral-reef', label: 'T-11 — Arrecife coralino', family: 'information', shape: 'tourism', icon: 'coral-reef' },
  { value: 'sign-puna', label: 'T-12 — Páramo o puna', family: 'information', shape: 'tourism', icon: 'puna' },
  { value: 'sign-natural-park', label: 'T-13 — Parque o reserva natural', family: 'information', shape: 'tourism', icon: 'natural-park' },
  { value: 'sign-flora-fauna-observatory', label: 'T-14 — Observatorio de flora y fauna', family: 'information', shape: 'tourism', icon: 'flora-observatory' },
  { value: 'sign-hiking-trail', label: 'T-15 — Camino peatonal', family: 'information', shape: 'tourism', icon: 'hiking-trail' },
  { value: 'sign-paragliding', label: 'T-16 — Parapente', family: 'information', shape: 'tourism', icon: 'paragliding' },
  { value: 'sign-mountaineering', label: 'T-17 — Andinismo', family: 'information', shape: 'tourism', icon: 'mountaineering' },
  { value: 'sign-canoeing', label: 'T-18 — Canotaje', family: 'information', shape: 'tourism', icon: 'canoeing' },
  { value: 'sign-indigenous-community', label: 'T-19 — Comunidad indígena', family: 'information', shape: 'tourism', icon: 'indigenous-community' },
  { value: 'sign-national-monument', label: 'T-20 — Monumento nacional', family: 'information', shape: 'tourism', icon: 'monument' },
  { value: 'sign-road-work', label: 'PC-01 — Zona de trabajo', family: 'work', shape: 'work-warning', icon: 'worker' },
  { value: 'sign-detour', label: 'IC-04 — Desvío', family: 'work', shape: 'work-panel', icon: 'detour', valueLabel: 'Leyenda del desvío', defaultValue: 'DESVÍO' },
  { value: 'sign-lane-closed', label: 'Cierre de carril (temporal)', family: 'work', shape: 'work-panel', icon: 'lane-closed', valueLabel: 'Leyenda', defaultValue: 'CARRIL CERRADO' },
  { value: 'sign-flagger', label: 'PC-03 — Vigía', family: 'work', shape: 'work-warning', icon: 'flagger' }
];
const legacyRoadsideAssetsByValue = new Map(
  roadsideAssetCatalog.map(item => [item.value, item])
);
const roadsideImageAsset = (
  value,
  code,
  label,
  folder,
  fileName,
  family,
  shape,
  cutout = !/\.(png|webp)$/i.test(fileName)
) => {
  const existing = legacyRoadsideAssetsByValue.get(value);
  if (!existing && !shape) {
    throw new Error(`Falta la definición base de la señal ${code}.`);
  }
  const asset = {
    ...(existing || {}),
    value,
    family,
    shape: shape || existing.shape,
    label: `${code} — ${label}`,
    faceImage: new URL(
      `../Señalizaciones/${folder}/${fileName}`,
      import.meta.url
    ).href,
    faceImageCrop: true,
    faceImageCutout: cutout
  };
  if (code === 'P-38') asset.faceImageOverlay = 'height-limit';
  if (code === 'P-39') asset.faceImageOverlay = 'width-limit';
  return asset;
};
const mtc2024RegulatoryImages = [
  ['sign-stop', 'R-1', 'PARE', 'R-1.png'],
  ['sign-yield', 'R-2', 'Ceda el paso', 'R-2.png'],
  ['sign-mandatory-straight', 'R-3', 'Dirección obligada (siga de frente)', 'R-3.png'],
  ['sign-no-entry', 'R-4', 'No entre', 'R-4.png'],
  ['sign-mandatory-left', 'R-5', 'Giro solamente a la izquierda', 'R-5.png'],
  ['sign-mandatory-left-lane', 'R-5-1', 'Carril exclusivo para volteo obligado a la izquierda', 'R-5-1.png', 'regulatory-square'],
  ['sign-left-or-straight-lane', 'R-5-2', 'Carril permitido para volteo y para seguir de frente', 'R-5-2.png', 'regulatory-square'],
  ['sign-left-and-straight-lanes', 'R-5-3', 'Carril exclusivo para volteo obligado y carril para seguir de frente', 'R-5-3.png', 'regulatory-square'],
  ['sign-left-turn-both-directions', 'R-5-4', 'Volteo a la izquierda en ambos sentidos', 'R-5-4.png', 'regulatory-square'],
  ['sign-no-left', 'R-6', 'Prohibido voltear a la izquierda', 'R-6.png'],
  ['sign-mandatory-right', 'R-7', 'Giro solamente a la derecha', 'R-7.png'],
  ['sign-no-right', 'R-8', 'Prohibido voltear a la derecha', 'R-8.png'],
  ['sign-uturn', 'R-9', 'Giro solamente en U', 'R-9.png'],
  ['sign-no-uturn', 'R-10', 'Prohibido voltear en U', 'R-10.png'],
  ['sign-two-way', 'R-11', 'Circulación en ambos sentidos', 'R-11.png'],
  ['sign-no-lane-change', 'R-12', 'Prohibido cambiar de carril', 'R-12.png', 'prohibition'],
  ['sign-mandatory-circulation', 'R-14', 'Circulación obligatoria', 'R-13.png', 'obligation'],
  ['sign-one-way', 'R-14A', 'Tránsito en un sentido', 'R-14A.png', 'direction'],
  ['sign-two-way-traffic-regulatory', 'R-14B', 'Tránsito en ambos sentidos', 'R-14B.png', 'direction'],
  ['sign-no-overtake', 'R-16', 'Prohibido adelantar', 'R-16.png'],
  ['sign-no-motor-vehicles', 'R-17', 'Prohibido circulación de vehículos automotores', 'R-17.png', 'prohibition'],
  ['sign-heavy-vehicles-right', 'R-18', 'Vehículos pesados a la derecha', 'R-18.png', 'restriction'],
  ['sign-no-trucks', 'R-19', 'Prohibido el ingreso de camiones', 'R-19.png', 'prohibition'],
  ['sign-pedestrians-left', 'R-20', 'Peatones: transitar por la izquierda', 'R-20.png', 'prohibition'],
  ['sign-no-pedestrians', 'R-21', 'Prohibido el tránsito de peatones', 'R-21.png', 'prohibition'],
  ['sign-no-cyclists', 'R-22', 'Prohibido el tránsito de ciclistas', 'R-22.png', 'prohibition'],
  ['sign-no-motorcycles', 'R-23', 'Prohibido el tránsito de motocicletas', 'R-23.png', 'prohibition'],
  ['sign-no-agricultural-machinery', 'R-24', 'Prohibido el tránsito de maquinaria agrícola', 'R-24.png', 'prohibition'],
  ['sign-no-animal-drawn-vehicles', 'R-25', 'Prohibido el tránsito de vehículos de tracción animal', 'R-25.png', 'prohibition'],
  ['sign-parking-time-limit', 'R-26', 'Estacionamiento permitido por horario', 'R-26.png', 'authorization'],
  ['sign-no-parking', 'R-27', 'Prohibido estacionar', 'R-27.png', 'prohibition'],
  ['sign-no-parking-tow-zone', 'R-27A', 'Prohibido estacionar: zona de remolque', 'R-27-A.png', 'prohibition'],
  ['sign-no-stopping', 'R-28', 'Prohibido detenerse', 'R-28.png', 'prohibition'],
  ['sign-no-horn', 'R-29', 'Prohibido usar la bocina', 'R-29.png', 'prohibition'],
  ['sign-speed-limit', 'R-30', 'Velocidad máxima (valor editable)', 'R-30.png', 'speed', 'speed-limit'],
  ['sign-max-weight-per-axle', 'R-31', 'Peso máximo por eje (valor editable)', 'R-31.png', 'restriction', 'weight-per-axle', 'Peso máximo por eje (t)', '10'],
  ['sign-max-weight', 'R-32', 'Peso bruto máximo por vehículo (valor editable)', 'R-32.png', 'restriction', 'weight-total'],
  ['sign-max-length', 'R-33', 'Longitud máxima del vehículo (valor editable)', 'R-33.png', 'restriction', 'length-limit', 'Longitud máxima (m)', '10'],
  ['sign-bus-only', 'R-34', 'Circulación exclusiva de buses', 'R-34.png', 'authorization'],
  ['sign-max-height', 'R-35', 'Altura máxima permitida (valor editable)', 'R-35.png', 'restriction', 'height-limit-regulatory'],
  ['sign-max-width', 'R-36', 'Ancho máximo permitido (valor editable)', 'R-36.png', 'restriction', 'width-limit-regulatory'],
  ['sign-weight-control', 'R-37', 'Control', 'R-37.png', 'restriction'],
  ['sign-low-beams-when-passing', 'R-40', 'Usar luces bajas al cruzarse con vehículos', 'R-40.png', 'restriction'],
  ['sign-cycleway', 'R-42', 'Ciclovía', 'R-42.png', 'obligation'],
  ['sign-use-chains', 'R-43', 'Uso obligatorio de cadenas', 'R-43.png', 'obligation'],
  ['sign-no-bus-stop', 'R-44', 'Paradero prohibido', 'R-44.png', 'prohibition'],
  ['sign-no-mototaxis', 'R-45', 'Prohibido el tránsito de mototaxis', 'R-45.png', 'prohibition']
].map(([value, code, label, fileName, shape, overlay, valueLabel, defaultValue]) => {
  const asset = roadsideImageAsset(
    value,
    code,
    label,
    'Señales Reguladoras',
    fileName,
    'regulatory',
    shape
  );
  if (overlay) asset.faceImageOverlay = overlay;
  if (valueLabel) asset.valueLabel = valueLabel;
  if (defaultValue) asset.defaultValue = defaultValue;
  return asset;
});
const mtc2024RegulatoryAssetValues = new Set(
  mtc2024RegulatoryImages.map(item => item.value)
);
const noOfficialImageAssets = (rows, folder, family, defaultShape) =>
  rows.map(([value, code, label, fileName, shape]) =>
    roadsideImageAsset(
      value,
      code,
      `NO OFICIAL — ${label}`,
      folder,
      fileName,
      family,
      shape || defaultShape
    )
  );
const legacyRegulatoryImages = noOfficialImageAssets([
  ['legacy-r-13', 'R-13', 'Circulación obligatoria (código local anterior)', 'R-13.png', 'obligation'],
  ['legacy-r-15', 'R-15', 'Mantenga su derecha', 'R-15.png'],
  ['legacy-r-18-1', 'R-18-1', 'Tránsito lento: mantenerse a la derecha', 'R-18-1.png'],
  ['legacy-r-18-2', 'R-18-2', 'Camiones: usar carril derecho', 'R-18-2.png'],
  ['legacy-r-30-1', 'R-30-1', 'Velocidad máxima y mínima', 'R-30-1.png'],
  ['legacy-r-30-2', 'R-30-2', 'Velocidad máxima para camiones', 'R-30-2.png'],
  ['legacy-r-30-3', 'R-30-3', 'Velocidad máxima nocturna', 'R-30-3.png'],
  ['legacy-r-30-4', 'R-30-4', 'Reducir velocidad', 'R-30-4.png'],
  ['legacy-r-38', 'R-38', 'No entre (código local no vigente)', 'R-38.png'],
  ['legacy-r-39', 'R-39', 'No deje piedras en la pista', 'R-39.png'],
  ['legacy-r-41', 'R-41', 'Use solo luces bajas', 'R-41.png'],
  ['legacy-r-46', 'R-46', 'Control de peso (código local anterior)', 'R-46.png']
], 'Señales Reguladoras', 'regulatory', 'restriction');
const legacyRegulatoryEditableFields = new Map([
  ['legacy-r-30-1', {
    valueLabel: 'Velocidades máxima / mínima (km/h)',
    defaultValue: '80 / 55',
    faceImageOverlay: 'speed-range'
  }],
  ['legacy-r-30-2', {
    valueLabel: 'Velocidad máxima para camiones (km/h)',
    defaultValue: '35',
    faceImageOverlay: 'speed-limit-truck'
  }],
  ['legacy-r-30-3', {
    valueLabel: 'Velocidad máxima nocturna (km/h)',
    defaultValue: '70',
    faceImageOverlay: 'speed-limit-night'
  }],
  ['legacy-r-30-4', {
    valueLabel: 'Velocidad para reducir (km/h)',
    defaultValue: '55',
    faceImageOverlay: 'speed-limit-reduce'
  }]
]);
legacyRegulatoryImages.forEach(asset => {
  Object.assign(asset, legacyRegulatoryEditableFields.get(asset.value));
});
const mtc2024PreventiveImages = [
  ['sign-sharp-curve-right', 'P-1A', 'Curva pronunciada a la derecha', 'P-1A.png'],
  ['sign-sharp-curve-left', 'P-1B', 'Curva pronunciada a la izquierda', 'P-1B.png'],
  ['sign-curve-right', 'P-2A', 'Curva a la derecha', 'P-2A.png'],
  ['sign-curve-left', 'P-2B', 'Curva a la izquierda', 'P-2B.png'],
  ['sign-sharp-curves-right', 'P-3A', 'Curva y contra-curva pronunciada a la derecha', 'P-3A.png'],
  ['sign-sharp-curves-left', 'P-3B', 'Curva y contra-curva pronunciada a la izquierda', 'P-3B.png'],
  ['sign-curves', 'P-4A', 'Curva y contra-curva a la derecha', 'P-4A.jpeg'],
  ['sign-curves-left', 'P-4B', 'Curva y contra-curva a la izquierda', 'P-4B.jpeg'],
  ['sign-winding-right', 'P-5-1', 'Camino sinuoso a la derecha', 'P-5-1.png'],
  ['sign-u-curve-right', 'P-5-2A', 'Curva en U a la derecha', 'P-5-2A.png'],
  ['sign-u-curve-left', 'P-5-2B', 'Curva en U a la izquierda', 'P-5-2B.png'],
  ['sign-intersection', 'P-6', 'Cruce de vías a nivel', 'P-6.png'],
  ['sign-junction-t', 'P-7', 'Intersección en T', 'P-7.png'],
  ['sign-junction-y', 'P-8', 'Bifurcación en Y', 'P-8.png'],
  ['sign-side-road-right', 'P-9A', 'Empalme en ángulo recto con vía lateral a la derecha', 'P-9A.png'],
  ['sign-side-road-left', 'P-9B', 'Empalme en ángulo recto con vía lateral a la izquierda', 'P-9B.png'],
  ['sign-acute-junction-right', 'P-10A', 'Empalme en ángulo agudo a la derecha', 'P-10A.png'],
  ['sign-acute-junction-left', 'P-10B', 'Empalme en ángulo agudo a la izquierda', 'P-10B.png'],
  ['sign-roundabout', 'P-15', 'Intersección rotatoria', 'P-15.png'],
  ['sign-merge-right', 'P-16A', 'Incorporación de tránsito a la derecha', 'P-16A.png'],
  ['sign-merge-left', 'P-16B', 'Incorporación de tránsito a la izquierda', 'P-16B.png'],
  ['sign-road-narrows', 'P-17A', 'Reducción de calzada a ambos lados', 'P-17.png'],
  ['sign-road-narrows-right', 'P-17B', 'Reducción de calzada lado derecho (archivo P-19; código anterior no oficial)', 'P-19.png', 'warning'],
  ['sign-road-narrows-left', 'P-17C', 'Reducción de calzada lado izquierdo (archivo P-20; código anterior no oficial)', 'P-20.png', 'warning'],
  ['sign-lane-ends', 'P-18A', 'Reducción del carril externo al lado derecho', 'P-18.png'],
  ['sign-road-widens', 'P-21', 'Ensanchamiento de la calzada en ambos lados', 'P-21.png'],
  ['sign-extra-lane', 'P-22C', 'Carril adicional', 'P-22.png'],
  ['sign-two-way-traffic', 'P-25', 'Dos sentidos de tránsito', 'P-25.png'],
  ['sign-median-start-two-way', 'P-28', 'Inicio de vía de doble sentido con separador central', 'P-28.png'],
  ['sign-median-start-one-way', 'P-28A', 'Inicio de vía de un sentido con separador central (archivo P-30; código anterior no oficial)', 'P-30.png'],
  ['sign-median-end-two-way', 'P-29', 'Final de vía de doble sentido con separador central', 'P-29.png'],
  ['sign-pavement-ends', 'P-31', 'Final de vía pavimentada', 'P-31.png'],
  ['sign-speed-hump', 'P-33A', 'Proximidad de reductor de velocidad tipo resalto (archivo P-33; código anterior no oficial)', 'P-33.png'],
  ['sign-ford', 'P-34', 'Proximidad de badén', 'P-34.png'],
  ['sign-steep-grade', 'P-35', 'Fuerte pendiente en descenso', 'P-35.png'],
  ['sign-slippery', 'P-36', 'Superficie deslizante', 'P-36.png'],
  ['sign-rockfall', 'P-37', 'Zona de derrumbes', 'P-37.png'],
  ['sign-min-height-warning', 'P-38', 'Altura máxima permitida', 'P-38.png'],
  ['sign-min-width-warning', 'P-39', 'Ancho máximo permitido (valor editable)', 'P-39-fondo.png'],
  ['sign-tunnel', 'P-41', 'Túnel', 'P-41.png'],
  ['sign-railroad', 'P-42', 'Cruce ferroviario a nivel sin barreras', 'P-42.png'],
  ['sign-railroad-barrier', 'P-43', 'Cruce ferroviario a nivel con barreras', 'P-43.png'],
  ['sign-railroad-cross', 'P-44', 'Cruce ferroviario a nivel: Cruz de San Andrés', 'P-44.png'],
  ['sign-aircraft', 'P-45', 'Vuelo de aviones a baja altura', 'P45.png'],
  ['sign-cyclists', 'P-46', 'Ciclistas en la vía', 'P-46.png'],
  ['sign-pedestrian-zone', 'P-48', 'Zona de presencia de peatones', 'P-48.png'],
  ['sign-school', 'P-49', 'Zona escolar', 'P-49-banderola.png'],
  ['sign-children-playing', 'P-50', 'Niños jugando', 'P-50.png'],
  ['sign-agricultural-machinery', 'P-51', 'Maquinaria agrícola en la vía', 'P-51.png'],
  ['sign-fire-station-exit', 'P-52', 'Salida de vehículos de bomberos', 'P-52.png'],
  ['sign-animals', 'P-53', 'Animales en la vía', 'P-53.png'],
  ['sign-traffic-signal-ahead', 'P-55', 'Proximidad de semáforo', 'P-55.png'],
  ['sign-urban-area', 'P-56', 'Zona urbana', 'P-56.png'],
  ['sign-stop-ahead', 'P-58', 'Proximidad de PARE', 'P-58.png'],
  ['sign-yield-ahead', 'P-59', 'Proximidad de CEDA EL PASO', 'P-59.png'],
  ['sign-overtaking-zone', 'P-60', 'Prohibido adelantar', 'P-60.png'],
  ['sign-chevron-right', 'P-61', 'Delineador de curva horizontal (chevrón)', 'P-61.png']
].map(([value, code, label, fileName, shape]) =>
  roadsideImageAsset(
    value,
    code,
    label,
    'Señales Preventivas',
    fileName,
    'warning',
    shape
  )
);
const legacyPreventiveImages = [
  {
    value: 'sign-undulating-road-legacy',
    code: 'P-32',
    label: 'NO OFICIAL — Calzada ondulada',
    fileName: 'P-32.png'
  },
  {
    value: 'legacy-p-11',
    code: 'P-11',
    label: 'NO OFICIAL — Cruce de vías a nivel (código local anterior)',
    fileName: 'P-11.png'
  },
  {
    value: 'legacy-p-12',
    code: 'P-12',
    label: 'NO OFICIAL — Intersección en cruz (código local anterior)',
    fileName: 'P-12.png'
  },
  {
    value: 'legacy-p-13a',
    code: 'P-13A',
    label: 'NO OFICIAL — Intersección lateral a la derecha',
    fileName: 'P-13A.png'
  },
  {
    value: 'legacy-p-13b',
    code: 'P-13B',
    label: 'NO OFICIAL — Intersección lateral a la izquierda',
    fileName: 'P-13B.png'
  },
  {
    value: 'legacy-p-14a',
    code: 'P-14A',
    label: 'NO OFICIAL — Incorporación lateral a la derecha',
    fileName: 'P-14A.png'
  },
  {
    value: 'legacy-p-14b',
    code: 'P-14B',
    label: 'NO OFICIAL — Incorporación lateral a la izquierda',
    fileName: 'P-14B.png'
  },
  {
    value: 'legacy-p-23',
    code: 'P-23',
    label: 'NO OFICIAL — Calzada angosta a ambos lados',
    fileName: 'P-23.png'
  },
  {
    value: 'legacy-p-24',
    code: 'P-24',
    label: 'NO OFICIAL — Calzada angosta al lado derecho',
    fileName: 'P-24.png'
  },
  {
    value: 'legacy-p-26',
    code: 'P-26',
    label: 'NO OFICIAL — Flecha de dirección a la izquierda',
    fileName: 'P-26.png',
    shape: 'direction'
  },
  {
    value: 'legacy-p-27',
    code: 'P-27',
    label: 'NO OFICIAL — Flecha de direcciones opuestas',
    fileName: 'P-27.png',
    shape: 'direction'
  },
  {
    value: 'legacy-p-19',
    code: 'P-19',
    label: 'NO OFICIAL — Reducción de calzada a la derecha (código local anterior)',
    fileName: 'P-19.png'
  },
  {
    value: 'legacy-p-20',
    code: 'P-20',
    label: 'NO OFICIAL — Reducción de calzada a la izquierda (código local anterior)',
    fileName: 'P-20.png'
  },
  {
    value: 'legacy-p-30',
    code: 'P-30',
    label: 'NO OFICIAL — Inicio de vía de un sentido con separador central',
    fileName: 'P-30.png'
  },
  {
    value: 'legacy-p-33',
    code: 'P-33',
    label: 'NO OFICIAL — Proximidad de reductor tipo resalto (código local anterior)',
    fileName: 'P-33.png'
  },
  {
    value: 'legacy-p-40',
    code: 'P-40',
    label: 'NO OFICIAL — Puente angosto',
    fileName: 'P-40.png'
  },
  {
    value: 'legacy-p-47',
    code: 'P-47',
    label: 'NO OFICIAL — Zona de trabajo (código local anterior)',
    fileName: 'P-47.png'
  },
  {
    value: 'sign-stop-control-distance-legacy',
    code: 'P-54',
    label: 'NO OFICIAL — Alto a una distancia por control',
    fileName: 'P-54.png',
    valueLabel: 'Distancia hasta el control (m)',
    defaultValue: '100',
    faceImageOverlay: 'stop-distance'
  },
  {
    value: 'sign-unspecified-danger-legacy',
    code: 'P-57',
    label: 'NO OFICIAL — Peligro no especificado',
    fileName: 'P-57.png'
  }
].map(({ value, code, label, fileName, shape, ...options }) => ({
  ...roadsideImageAsset(
    value,
    code,
    label,
    'Señales Preventivas',
    fileName,
    'warning',
    shape || 'warning'
  ),
  ...options
}));
const mtc2024InformativeImages = [
  ['sign-route-panamerican', 'I-1A', 'Escudo indicador de carretera del Sistema Vial Interamericano', 'I-1.png', 'route-shield', false],
  ['sign-route-national-example', 'I-1B', 'Identificación de ruta de la Red Vial Nacional', 'I-2.png', 'route-shield', false, 'route-code-national', '1S'],
  ['sign-route-regional-example', 'I-1C', 'Identificación de ruta de la Red Vial Departamental o Regional', 'I-3.png', 'route-shield', false, 'route-code-regional', '102'],
  ['sign-speed-control-highway', 'I-3', 'Control de velocidad en autopista (valor editable)', 'I-4.png', 'regulatory-square', false, 'information-speed', ''],
  ['sign-speed-control-segment', 'I-4', 'Control de velocidad en tramo de autopista (valor editable)', 'I-4.png', 'regulatory-square', false, 'information-speed', ''],
  ['sign-parking', 'I-5', 'Sitio de parqueo (estacionamiento)', 'I-19.png'],
  ['sign-bus-stop', 'I-6', 'Paradero de buses', 'I-20.png'],
  ['sign-taxi-parking', 'I-7', 'Estacionamiento de taxis', 'I-21.png'],
  ['sign-shared-mobility', 'I-8', 'Infraestructura compartida para ciclistas y vehículos de movilidad personal', 'I-22.png'],
  ['sign-church', 'I-10', 'Iglesia', 'I-25.png'],
  ['sign-airport', 'I-11', 'Aeropuerto', 'I-26.png'],
  ['sign-lodging', 'I-12', 'Hospedaje', 'I-27.png'],
  ['sign-first-aid', 'I-13', 'Primeros auxilios', 'I-28.png'],
  ['sign-hospital', 'I-14', 'Hospital', 'I-29.png'],
  ['sign-sanitary-service', 'I-15', 'Servicios sanitarios', 'I-30.png'],
  ['sign-restaurant', 'I-16', 'Restaurante', 'I-31.png'],
  ['sign-emergency-phone', 'I-17', 'Teléfono', 'I-32.png'],
  ['sign-workshop', 'I-18', 'Servicio mecánico', 'I-33.png'],
  ['sign-fuel', 'I-19', 'Grifo', 'I-34.png'],
  ['sign-accessible-service', 'I-21', 'Personas con movilidad reducida', 'I-39.png'],
  ['sign-camping', 'T-01', 'Zona de camping', 'I-35.png'],
  ['sign-museum', 'T-02', 'Museo', 'I-23.png']
].map(([value, code, label, fileName, shape, cutout, overlay, defaultValue]) => {
  const asset = roadsideImageAsset(
    value,
    code,
    label,
    'Señales Informativas',
    fileName,
    'information',
    shape,
    cutout
  );
  if (overlay) {
    asset.faceImageOverlay = overlay;
    asset.valueLabel = overlay.startsWith('route-code')
      ? 'Código de ruta'
      : 'Velocidad de control (km/h)';
    asset.defaultValue = defaultValue;
    if (overlay.startsWith('route-code')) {
      asset.routeNameLabel = 'Nombre del departamento / región';
      asset.defaultRouteName = 'TACNA';
    }
  }
  return asset;
});
const legacyInformativeImages = noOfficialImageAssets([
  ['legacy-i-1', 'I-1', 'Escudo de ruta del archivo local (código no vigente)', 'I-1.png', 'route-shield'],
  ['legacy-i-10-arrow', 'I-10', 'Flecha de orientación a la izquierda', 'I-10.png'],
  ['legacy-i-11-arrow', 'I-11', 'Flecha de orientación hacia la derecha y arriba', 'I-11.png'],
  ['legacy-i-12-arrow', 'I-12', 'Flecha de orientación hacia la izquierda y arriba', 'I-12.png'],
  ['legacy-i-13-arrow', 'I-13', 'Flecha de orientación de frente', 'I-13.png'],
  ['legacy-i-14-arrow', 'I-14', 'Flecha de orientación a la derecha', 'I-14.png'],
  ['legacy-i-15-arrow', 'I-15', 'Flecha de orientación diagonal', 'I-15.png'],
  ['legacy-i-16-arrow', 'I-16', 'Flechas de orientación en ambos sentidos', 'I-16.png'],
  ['legacy-i-17-crossing', 'I-17', 'Cruce (gráfico local no coincidente con el código vigente)', 'I-17.png'],
  ['legacy-i-17a-detour', 'I-17A', 'Desvío (código local no vigente)', 'I-17A.png', 'work-panel'],
  ['legacy-i-18-1', 'I-18-1', 'Nombre y longitud de puente', 'I-18-1.png'],
  ['legacy-i-18-2', 'I-18-2', 'Nombre de localidad', 'I-18-2.png'],
  ['legacy-i-18-3', 'I-18-3', 'Límite departamental', 'I-18-3.png'],
  ['legacy-i-18', 'I-18', 'Nombre de paso y altitud', 'I-18.png'],
  ['legacy-i-19', 'I-19', 'Estacionamiento (código local anterior; MTC 2024: I-5)', 'I-19.png'],
  ['legacy-i-20', 'I-20', 'Paradero de buses (código local anterior; MTC 2024: I-6)', 'I-20.png'],
  ['legacy-i-21', 'I-21', 'Estacionamiento de taxis (código local anterior; MTC 2024: I-7)', 'I-21.png'],
  ['legacy-i-22', 'I-22', 'Bicicletas con flecha direccional (código local anterior; MTC 2024: I-8)', 'I-22.png'],
  ['legacy-i-23', 'I-23', 'Museo (código local anterior; MTC 2024: T-02)', 'I-23.png'],
  ['legacy-i-24', 'I-24', 'Gráfico local de transporte y distancia (no coincide con transporte ferroviario)', 'I-24.png', 'service'],
  ['legacy-i-25', 'I-25', 'Iglesia (código local anterior; MTC 2024: I-10)', 'I-25.png'],
  ['legacy-i-26', 'I-26', 'Aeropuerto (código local anterior; MTC 2024: I-11)', 'I-26.png'],
  ['legacy-i-27', 'I-27', 'Hospedaje (código local anterior; MTC 2024: I-12)', 'I-27.png'],
  ['legacy-i-28', 'I-28', 'Primeros auxilios (código local anterior; MTC 2024: I-13)', 'I-28.png'],
  ['legacy-i-29', 'I-29', 'Hospital (código local anterior; MTC 2024: I-14)', 'I-29.png'],
  ['legacy-i-30', 'I-30', 'Servicios sanitarios (código local anterior; MTC 2024: I-15)', 'I-30.png'],
  ['legacy-i-31', 'I-31', 'Restaurante (código local anterior; MTC 2024: I-16)', 'I-31.png'],
  ['legacy-i-32', 'I-32', 'Teléfono (código local anterior; MTC 2024: I-17)', 'I-32.png'],
  ['legacy-i-33', 'I-33', 'Servicio mecánico (código local anterior; MTC 2024: I-18)', 'I-33.png'],
  ['legacy-i-34', 'I-34', 'Grifo (código local anterior; MTC 2024: I-19)', 'I-34.png'],
  ['legacy-i-35', 'I-35', 'Zona de camping (código local anterior; MTC 2024: T-01)', 'I-35.png'],
  ['legacy-i-36', 'I-36', 'Estacionamiento de casa rodante (gráfico local no coincidente con cicloparqueadero)', 'I-36.png', 'service'],
  ['legacy-i-39', 'I-39', 'Personas con movilidad reducida (código local anterior; MTC 2024: I-21)', 'I-39.png', 'service'],
  ['legacy-i-37-directional-grid', 'I-37', 'Tablero de orientación con esquema vial y destinos (gráfico local no coincidente con señal ciclista MTC 2024)', 'I-37.png'],
  ['legacy-i-38-directional-grid', 'I-38', 'Tablero de orientación con esquema vial y destinos (variante local no coincidente con señal ciclista MTC 2024)', 'I-38.png'],
  ['legacy-i-5-arrow', 'I-5', 'Tablero direccional con destinos (no corresponde a parqueo)', 'I-5.png', 'image-direction-destinations'],
  ['legacy-i-5a-arrow', 'I-5A', 'Tablero de destino con referencia de salida', 'I-5A.png', 'image-exit-destination'],
  ['legacy-i-6-arrow', 'I-6', 'Tablero direccional con destinos (no corresponde a paradero)', 'I-6.png', 'image-distance-destinations'],
  ['legacy-i-7-arrow', 'I-7', 'Tablero direccional con distancias (no corresponde a taxi)', 'I-7.png', 'image-distance-rows'],
  ['legacy-i-9-arrow', 'I-9', 'Flecha de orientación a la derecha (no corresponde a zona militar)', 'I-9.png']
], 'Señales Informativas', 'information', 'direction');
const legacyInformativeEditableFields = new Map([
  ['legacy-i-5-arrow', {
    valueLabel: 'Destino de frente',
    defaultValue: 'ICA',
    valueLabel2: 'Destino a la derecha',
    defaultValue2: 'PUCUSANA',
    faceImageOverlay: 'destination-rows',
    faceImageCutout: true,
    faceImageAspectRatio: 2.2456,
    faceImageHasTransparentPanels: true
  }],
  ['legacy-i-5a-arrow', {
    valueLabel: 'Número de salida',
    defaultValue: '58',
    valueLabel2: 'Destino',
    defaultValue2: 'PUCUSANA',
    faceImageOverlay: 'exit-destination',
    faceImageCutout: true,
    faceImageAspectRatio: 1.5285,
    faceImageHasTransparentPanels: true
  }],
  ['legacy-i-17a-detour', {
    valueLabel: 'Texto del desvío',
    defaultValue: 'DESVÍO',
    faceImageOverlay: 'detour-text',
    faceImageCutout: true,
    faceImageAspectRatio: 1.347
  }],
  ['legacy-i-18-1', {
    valueLabel: 'Nombre del puente',
    defaultValue: 'PUENTE 24 DE JULIO',
    valueLabel2: 'Longitud del puente',
    defaultValue2: '120 m',
    faceImageOverlay: 'bridge-text',
    faceImageCutout: true,
    faceImageAspectRatio: 2.986
  }],
  ['legacy-i-18-2', {
    valueLabel: 'Nombre de localidad',
    defaultValue: 'CHICLAYO',
    faceImageOverlay: 'location-text',
    faceImageCutout: true,
    faceImageAspectRatio: 3.017
  }],
  ['legacy-i-18-3', {
    valueLabel: 'Departamento donde termina el límite',
    defaultValue: 'AYACUCHO',
    valueLabel2: 'Departamento donde inicia el límite',
    defaultValue2: 'JUNÍN',
    faceImageOverlay: 'department-limit',
    faceImageCutout: true,
    faceImageAspectRatio: 2.476
  }],
  ['legacy-i-18', {
    valueLabel: 'Nombre del paso',
    defaultValue: 'ABRA PORCULLA',
    valueLabel2: 'Altitud',
    defaultValue2: '4,500 msnm',
    faceImageOverlay: 'pass-altitude',
    faceImageCutout: true,
    faceImageAspectRatio: 3.126
  }],
  ['legacy-i-37-directional-grid', {
    valueLabel: 'Destino superior',
    defaultValue: 'ICA',
    valueLabel2: 'Destino central',
    defaultValue2: 'LIMA',
    faceImageOverlay: 'legacy-directional-board-2',
    faceImageAspectRatio: 1910 / 1310
  }],
  ['legacy-i-38-directional-grid', {
    valueLabel: 'Destino superior',
    defaultValue: 'LIMA',
    valueLabel2: 'Destino inferior',
    defaultValue2: 'CUSCO',
    faceImageOverlay: 'legacy-directional-board-2',
    faceImageAspectRatio: 1910 / 1310
  }],
  ['legacy-i-6-arrow', {
    valueLabel: 'Destino de frente',
    defaultValue: 'ICA',
    valueLabel2: 'Distancia de frente',
    defaultValue2: '284 km',
    valueLabel3: 'Destino a la derecha',
    defaultValue3: 'PUCUSANA',
    valueLabel4: 'Distancia a la derecha',
    defaultValue4: '8 km',
    faceImageOverlay: 'distance-destinations',
    faceImageCutout: true,
    faceImageAspectRatio: 3.0931,
    faceImageHasTransparentPanels: true
  }],
  ['legacy-i-7-arrow', {
    valueLabel: 'Primer destino',
    defaultValue: 'LURIN',
    valueLabel2: 'Distancia al primer destino',
    defaultValue2: '22 km',
    valueLabel3: 'Segundo destino',
    defaultValue3: 'ICA',
    valueLabel4: 'Distancia al segundo destino',
    defaultValue4: '317 km',
    faceImageOverlay: 'distance-rows',
    faceImageCutout: true,
    faceImageAspectRatio: 2.337,
    faceImageHasTransparentPanels: true
  }]
]);
legacyInformativeImages.forEach(asset => {
  Object.assign(asset, legacyInformativeEditableFields.get(asset.value));
});
const retainedRoadsideAssets = roadsideAssetCatalog.filter(item =>
  item.family !== 'warning' &&
  item.family !== 'information' &&
  (item.family !== 'work' || item.value !== 'sign-lane-closed')
);
const editableRouteAssets = [
  {
    ...legacyRoadsideAssetsByValue.get('sign-route-marker'),
    label: 'Identificación de ruta — elemento anterior',
    visibleInCatalog: false
  },
  {
    ...legacyRoadsideAssetsByValue.get('sign-km-marker'),
    label: 'I-2A — Postes de kilometraje'
  }
];
const currentInformativeAssetValues = new Set([
  ...mtc2024InformativeImages.map(item => item.value),
  ...editableRouteAssets.map(item => item.value)
]);
const additionalOfficialInformativeAssets = roadsideAssetCatalog.filter(item =>
  item.family === 'information' &&
  /^[IT]-\d/.test(item.label) &&
  item.value !== 'sign-route-marker' &&
  !currentInformativeAssetValues.has(item.value)
);
const roadWorkImage = roadsideImageAsset(
  'sign-road-work',
  'PC-01',
  'Zona de trabajo (archivo P-47; código anterior no oficial)',
  'Señales Preventivas',
  'P-47.png',
  'work'
);
const officialRoadsideImagePaths = new Set([
  ...mtc2024RegulatoryImages,
  ...mtc2024PreventiveImages,
  ...mtc2024InformativeImages,
  ...additionalOfficialInformativeAssets,
  roadWorkImage
].map(item => item.faceImage).filter(Boolean));
const withoutOfficialImageDuplicates = assets =>
  assets.filter(item => !officialRoadsideImagePaths.has(item.faceImage));
roadsideAssetCatalog.splice(
  0,
  roadsideAssetCatalog.length,
  ...retainedRoadsideAssets.filter(item =>
    item.value !== 'sign-road-work' &&
    !mtc2024RegulatoryAssetValues.has(item.value)
  ),
  roadWorkImage,
  ...editableRouteAssets,
  ...additionalOfficialInformativeAssets,
  ...mtc2024RegulatoryImages,
  ...withoutOfficialImageDuplicates(legacyRegulatoryImages),
  ...mtc2024PreventiveImages,
  ...withoutOfficialImageDuplicates(legacyPreventiveImages),
  ...mtc2024InformativeImages,
  ...withoutOfficialImageDuplicates(legacyInformativeImages)
);
const roadsideProjectTypesByAsset = new Map([
  ['sign-no-parking', ['urban']],
  ['sign-speed-hump', ['urban']],
  ['sign-pedestrian', ['urban', 'rural']],
  ['sign-school', ['urban', 'rural']],
  ['sign-cyclists', ['urban', 'rural', 'highway', 'cycleway']],
  ['sign-cycle-crossing', ['cycleway']],
  ['sign-cycle-crossing-location', ['cycleway']],
  ['sign-cycle-vehicles', ['cycleway']],
  ['sign-cycle-descent', ['cycleway']],
  ['sign-cycle-ascent', ['cycleway']],
  ['sign-parking', ['urban', 'rural', 'highway']],
  ['sign-no-overtake', ['rural', 'highway']],
  ['sign-max-weight', ['rural', 'highway']],
  ['sign-max-height', ['rural', 'highway']],
  ['sign-max-width', ['rural', 'highway']],
  ['sign-curve-left', ['rural', 'highway']],
  ['sign-curve-right', ['rural', 'highway']],
  ['sign-curves', ['rural', 'highway']],
  ['sign-bridge', ['rural', 'highway']],
  ['sign-narrow-bridge', ['rural', 'highway']],
  ['sign-pontoon', ['rural', 'highway']],
  ['sign-culvert', ['rural', 'highway']],
  ['sign-ford', ['rural', 'highway']],
  ['sign-ford-location', ['rural', 'highway']],
  ['sign-hump-location', ['urban', 'rural', 'highway']],
  ['sign-flood', ['rural', 'highway']],
  ['sign-tunnel', ['rural', 'highway']],
  ['sign-tunnel-centerline', ['rural', 'highway']],
  ['sign-crosswind', ['rural', 'highway']],
  ['sign-uneven-road', ['urban', 'rural', 'highway']],
  ['sign-loose-gravel', ['rural', 'highway']],
  ['sign-min-height-warning', ['rural', 'highway']],
  ['sign-min-width-warning', ['rural', 'highway']],
  ['sign-max-weight-warning', ['rural', 'highway']],
  ['sign-overtaking-zone', ['rural', 'highway']],
  ['sign-railroad-barrier', ['rural', 'highway']],
  ['sign-railroad-cross', ['rural', 'highway']],
  ['sign-u-curve-right', ['urban', 'rural', 'highway', 'cycleway']],
  ['sign-u-curve-left', ['urban', 'rural', 'highway', 'cycleway']],
  ['sign-railroad', ['rural', 'highway']],
  ['sign-rockfall', ['rural', 'highway']],
  ['sign-steep-grade', ['rural', 'highway']],
  ['sign-animals', ['rural', 'highway']],
  ['sign-chevron-right', ['rural', 'highway']],
  ['sign-chevron-left', ['rural', 'highway']],
  ['sign-route-marker', ['rural', 'highway']],
  ['sign-km-marker', ['rural', 'highway']],
  ['sign-rest-area', ['rural', 'highway']],
  ['sign-toll', ['highway']],
  ['sign-emergency-phone', ['rural', 'highway']],
  ['sign-bus-stop', ['urban', 'rural', 'highway']],
  ['sign-workshop', ['rural', 'highway']],
  ['sign-weigh-station', ['rural', 'highway']],
  ['sign-tourism', ['rural', 'highway']],
  ['sign-camping', ['rural', 'highway']],
  ['sign-museum', ['rural', 'highway']],
  ['sign-dock', ['rural', 'highway']],
  ['sign-crafts', ['rural', 'highway']],
  ['sign-archaeology', ['rural', 'highway']],
  ['sign-sports-facility', ['rural', 'highway']],
  ['sign-car-rental', ['rural', 'highway']],
  ['sign-natural-attraction', ['rural', 'highway']],
  ['sign-fishing', ['rural', 'highway']],
  ['sign-coral-reef', ['rural', 'highway']],
  ['sign-puna', ['rural', 'highway']],
  ['sign-natural-park', ['rural', 'highway']],
  ['sign-flora-fauna-observatory', ['rural', 'highway']],
  ['sign-hiking-trail', ['rural', 'highway']],
  ['sign-paragliding', ['rural', 'highway']],
  ['sign-mountaineering', ['rural', 'highway']],
  ['sign-canoeing', ['rural', 'highway']],
  ['sign-indigenous-community', ['rural', 'highway']],
  ['sign-national-monument', ['rural', 'highway']],
  ['sign-road-work', ['urban', 'rural', 'highway', 'cycleway']],
  ['sign-detour', ['urban', 'rural', 'highway', 'cycleway']],
  ['sign-lane-closed', ['urban', 'rural', 'highway', 'cycleway']],
  ['sign-flagger', ['urban', 'rural', 'highway', 'cycleway']]
]);
roadsideAssetCatalog.forEach(item => {
  item.projectTypes = item.projectTypes || roadsideProjectTypesByAsset.get(item.value) || ['urban', 'rural', 'highway'];
});
const roadsideAssetFamilyLabels = {
  light: 'Alumbrado',
  regulatory: 'Reglamentarias y de obligación',
  warning: 'Preventivas',
  information: 'Informativas y de servicios',
  work: 'Zona de trabajo'
};
function isRoadsideLightType(type) {
  return roadsideAssetCatalog.find(item => item.value === type)?.family === 'light';
}
const roadsideAssetLabelCollator = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });
const roadsideProjectTypeLabels = {
  urban: 'urbana',
  rural: 'rural',
  highway: 'carretera/pista',
  cycleway: 'ciclovía'
};
function roadsideAssetOptionGroups(projectType = 'all', selectedFamily = 'all') {
  return Object.entries(roadsideAssetFamilyLabels)
    .sort(([, labelA], [, labelB]) => roadsideAssetLabelCollator.compare(labelA, labelB))
    .map(([family, label]) => {
      const items = roadsideAssetCatalog.filter(item =>
        item.visibleInCatalog !== false &&
        item.family === family &&
        (selectedFamily === 'all' || item.family === selectedFamily) &&
        (projectType === 'all' || item.projectTypes.includes(projectType))
      ).sort((itemA, itemB) => roadsideAssetLabelCollator.compare(itemA.label, itemB.label));
      if (!items.length) return null;
      const group = document.createElement('optgroup');
      group.label = label;
      items.forEach(item => {
        const option = document.createElement('option');
        option.value = item.value;
        option.textContent = item.label;
        group.append(option);
      });
      return group;
    }).filter(Boolean);
}
function renderRoadsideAssetTypeOptions(preferredType) {
  const select = $('roadsideAssetType');
  const selectedType = preferredType || select.value;
  select.replaceChildren(...roadsideAssetOptionGroups(
    $('roadsideProjectType').value,
    $('roadsideAssetFamily').value
  ));
  if ([...select.options].some(option => option.value === selectedType)) {
    select.value = selectedType;
  } else {
    select.selectedIndex = 0;
  }
}
function selectRoadsideAssetType(type) {
  const projectType = $('roadsideProjectType').value;
  const asset = roadsideAssetCatalog.find(item => item.value === type);
  const family = $('roadsideAssetFamily').value;
  if (asset && (
    (projectType !== 'all' && !asset.projectTypes.includes(projectType)) ||
    (family !== 'all' && asset.family !== family)
  )) {
    $('roadsideProjectType').value = 'all';
    $('roadsideAssetFamily').value = 'all';
    renderRoadsideAssetTypeOptions(type);
  } else {
    $('roadsideAssetType').value = type;
  }
}
function updateRoadsideAssetZoneNote() {
  const asset = roadsideAssetCatalog.find(item => item.value === $('roadsideAssetType').value);
  const zones = asset?.projectTypes.map(type => roadsideProjectTypeLabels[type] || type) || [];
  $('roadsideAssetZoneNote').textContent = asset
    ? `Uso recomendado (orientativo): ${zones.join(', ')}.`
    : '';
}
const roadsideSignDefinitions = new Map(
  roadsideAssetCatalog.filter(item => item.family !== 'light').map(item => [item.value, item])
);
const roadsideAssetLabels = Object.fromEntries(
  roadsideAssetCatalog.map(item => [item.value, item.label])
);
function roadsideAssetDisplayLabel(type, routeClass) {
  if (type !== 'sign-route-marker') return roadsideAssetLabels[type];
  const routeMarkerCodes = { national: 'I-1B', departmental: 'I-1C', provincial: 'I-1D' };
  return `${routeMarkerCodes[routeClass] || routeMarkerCodes.national} — Identificación de ruta`;
}
const roadsideRouteClassLabels = {
  national: 'Nacional',
  departmental: 'Departamental',
  provincial: 'Provincial / vecinal'
};

function updateRoadsideAssetHeight() {
  const isLight = isRoadsideLightType($('roadsideAssetType').value);
  const isKilometerMarker = $('roadsideAssetType').value === 'sign-km-marker';
  const isRouteMarker = $('roadsideAssetType').value === 'sign-route-marker';
  const definition = roadsideSignDefinitions.get($('roadsideAssetType').value);
  $('roadsideSupportZoneRow').hidden = !['regulatory', 'warning'].includes(definition?.family);
  const valueInput = $('roadsideAssetValue');
  $('roadsideAssetHeightCaption').textContent = isLight
    ? 'Altura total del poste (m)'
    : isKilometerMarker ? 'Altura visible del hito (m)' : 'Altura del centro de la señal (m)';
  $('roadsideAssetHeight').min = isLight ? '3' : isKilometerMarker ? '1.0' : '1';
  $('roadsideAssetHeight').max = isLight ? '20' : isKilometerMarker ? '1.5' : '8';
  $('roadsideAssetHeight').value = isLight ? '8' : isKilometerMarker ? '1.2' : '2.2';
  $('roadsideAssetValueRow').hidden = !definition?.valueLabel;
  $('roadsideLightBatchControls').hidden = !isLight;
  $('roadsideAssetDirectionRow').hidden = isLight;
  $('selectedRoadsideAssetDirectionRow').hidden = isLight;
  $('roadsideSignSizeControls').hidden = isLight;
  $('roadsideSignSizeNote').hidden = isLight;
  $('roadsideAssetRouteRow').hidden = !isKilometerMarker && !isRouteMarker;
  $('roadsideAssetValueCaption').textContent = definition?.valueLabel || '';
  if (valueInput.dataset.type !== $('roadsideAssetType').value) {
    valueInput.dataset.type = $('roadsideAssetType').value;
    valueInput.dataset.userSet = 'false';
    valueInput.value = definition?.defaultValue || '';
  }
  [2, 3, 4].forEach(index => {
    const input = $(`roadsideAssetValue${index}`);
    const label = definition?.[`valueLabel${index}`];
    $(`roadsideAssetValue${index}Row`).hidden = !label;
    $(`roadsideAssetValue${index}Caption`).textContent = label || '';
    if (input.dataset.type !== $('roadsideAssetType').value) {
      input.dataset.type = $('roadsideAssetType').value;
      input.value = definition?.[`defaultValue${index}`] || '';
    }
  });
  const routeNameInput = $('roadsideAssetRouteName');
  $('roadsideAssetRouteNameRow').hidden = !definition?.routeNameLabel;
  $('roadsideAssetRouteNameCaption').textContent = definition?.routeNameLabel || '';
  if (routeNameInput.dataset.type !== $('roadsideAssetType').value) {
    routeNameInput.dataset.type = $('roadsideAssetType').value;
    routeNameInput.value = definition?.defaultRouteName || '';
  }
  syncKilometerMarkerValue();
  syncSelectedRoadsideAssetValueEditor(definition);
  updateRoadsideAssetZoneNote();
}

function syncSelectedRoadsideAssetValueEditor(definition, values = {}, force = false) {
  const row = $('selectedRoadsideAssetValueRow');
  if (!row) return;
  const type = $('roadsideAssetType').value;
  [1, 2, 3, 4].forEach(index => {
    const field = index === 1 ? 'value' : `value${index}`;
    const suffix = index === 1 ? '' : index;
    const label = definition?.[`valueLabel${suffix}`];
    const input = $(`selectedRoadsideAssetValue${suffix}`);
    $(`selectedRoadsideAssetValue${suffix}Row`).hidden = !label;
    $(`selectedRoadsideAssetValue${suffix}Caption`).textContent = label || '';
    if (force || input.dataset.type !== type) {
      const mainInput = $(`roadsideAssetValue${suffix}`);
      input.value = values[field] ?? mainInput.value ?? definition?.[`defaultValue${suffix}`] ?? '';
      input.dataset.type = type;
    }
  });
  $('selectedRoadsideAssetRouteNameRow').hidden = !definition?.routeNameLabel;
  $('selectedRoadsideAssetRouteNameCaption').textContent = definition?.routeNameLabel || '';
  const routeNameInput = $('selectedRoadsideAssetRouteName');
  if (force || routeNameInput.dataset.type !== type) {
    routeNameInput.value = values.routeName ?? $('roadsideAssetRouteName').value ?? '';
    routeNameInput.dataset.type = type;
  }
}

function syncKilometerMarkerValue() {
  const valueInput = $('roadsideAssetValue');
  if ($('roadsideAssetType').value !== 'sign-km-marker' || valueInput.dataset.userSet === 'true') return;
  const station = Number.parseFloat($('roadsideAssetStation').value);
  if (Number.isFinite(station)) valueInput.value = formatKilometerMarker(station);
}

function createKilometerMarkerTexture(imageUrl, routeCode, value) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 1111;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No se pudo crear la cara del hito kilométrico.');

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;

  const drawMarker = image => {
    context.clearRect(0, 0, canvas.width, canvas.height);
    if (image) {
      context.drawImage(image, 72, 30, 144, 626, 0, 0, canvas.width, canvas.height);
    } else {
      context.fillStyle = '#083f7d';
      context.fillRect(0, 0, canvas.width, canvas.height);
    }

    context.fillStyle = '#083f7d';
    context.fillRect(14, 14, 228, 40);
    context.fillStyle = '#ffffff';
    context.font = `700 ${Math.min(30, 210 / Math.max(routeCode.length, 1))}px Arial, sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(routeCode.trim().toUpperCase() || 'KM', 128, 34, 214);

    const characters = [...String(value || '0+000').replace(/\s/g, '')];
    const panelTop = 216;
    const panelHeight = 704;
    const panelLeft = 14;
    const panelWidth = 228;
    context.beginPath();
    context.roundRect(panelLeft, panelTop, panelWidth, panelHeight, 11);
    context.fillStyle = '#ffffff';
    context.fill();
    context.strokeStyle = '#202326';
    context.lineWidth = 6;
    context.stroke();

    const rowHeight = panelHeight / characters.length;
    context.font = `700 ${Math.min(104, rowHeight * 0.76)}px Arial, sans-serif`;
    context.fillStyle = '#202326';
    characters.forEach((character, index) => {
      const rowTop = panelTop + rowHeight * index;
      context.fillText(character, 128, rowTop + rowHeight / 2, panelWidth - 20);
      if (index < characters.length - 1) {
        context.beginPath();
        context.moveTo(panelLeft + 5, rowTop + rowHeight);
        context.lineTo(panelLeft + panelWidth - 5, rowTop + rowHeight);
        context.stroke();
      }
    });
  };

  drawMarker(null);
  const image = new Image();
  image.addEventListener('load', () => {
    drawMarker(image);
    texture.needsUpdate = true;
  }, { once: true });
  image.addEventListener('error', () => {
    const message = `No se pudo cargar la imagen del hito kilométrico: ${imageUrl}`;
    console.error(message);
    setStatus(message);
  }, { once: true });
  image.src = imageUrl;
  return texture;
}

function roundedRectShape(width, height, radius = 0.04) {
  const r = Math.min(radius, width * 0.45, height * 0.45);
  const hw = width / 2;
  const hh = height / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
  shape.lineTo(hw, hh - r);
  shape.quadraticCurveTo(hw, hh, hw - r, hh);
  shape.lineTo(-hw + r, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
  shape.lineTo(-hw, -hh + r);
  shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return shape;
}

function roundedPolygonShape(points, radius = 0.03) {
  const shape = new THREE.Shape();
  const count = points.length;
  points.forEach((curr, idx) => {
    const prev = points[(idx - 1 + count) % count];
    const next = points[(idx + 1) % count];
    const v1x = prev[0] - curr[0];
    const v1y = prev[1] - curr[1];
    const v2x = next[0] - curr[0];
    const v2y = next[1] - curr[1];
    const l1 = Math.hypot(v1x, v1y) || 1;
    const l2 = Math.hypot(v2x, v2y) || 1;
    const r = Math.min(radius, l1 * 0.3, l2 * 0.3);
    const p1x = curr[0] + (v1x / l1) * r;
    const p1y = curr[1] + (v1y / l1) * r;
    const p2x = curr[0] + (v2x / l2) * r;
    const p2y = curr[1] + (v2y / l2) * r;
    if (idx === 0) shape.moveTo(p1x, p1y);
    else shape.lineTo(p1x, p1y);
    shape.quadraticCurveTo(curr[0], curr[1], p2x, p2y);
  });
  shape.closePath();
  return shape;
}

function addSignPlateExtrusion(group, shape, material, y, z, depth = 0.022) {
  const mesh = new THREE.Mesh(
    new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: true,
      bevelSegments: 2,
      steps: 1,
      bevelSize: 0.004,
      bevelThickness: 0.004
    }),
    material
  );
  mesh.position.set(0, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

function signOctagon(radius) {
  return Array.from({ length: 8 }, (_, index) => {
    const angle = Math.PI / 8 + index * Math.PI / 4;
    return [Math.cos(angle) * radius, Math.sin(angle) * radius];
  });
}

function signSchoolPentagon(halfW, halfH) {
  return [
    [-halfW, -halfH],
    [halfW, -halfH],
    [halfW, halfH * 0.16],
    [0, halfH],
    [-halfW, halfH * 0.16]
  ];
}

function drawRoadSignIcon(context, icon, color, size = 58) {
  context.save();
  context.scale(size / 100, size / 100);
  context.strokeStyle = color;
  context.fillStyle = color;
  context.lineWidth = 6;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  const line = (...points) => {
    context.beginPath();
    points.forEach(([x, y], index) => {
      if (index === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    });
    context.stroke();
  };
  const arrow = direction => {
    const points = {
      up: [[0, 36], [0, -28]],
      down: [[0, -36], [0, 28]],
      left: [[36, 0], [-28, 0]],
      right: [[-36, 0], [28, 0]]
    }[direction];
    const [start, end] = points;
    line(start, end);
    const head = direction === 'up' ? [[-17, -11], end, [17, -11]]
      : direction === 'down' ? [[-17, 11], end, [17, 11]]
        : direction === 'left' ? [[11, -17], end, [11, 17]]
          : [[-11, -17], end, [-11, 17]];
    line(head[0], head[1], head[2]);
  };
  const person = (offsetX = 0, offsetY = 0, scale = 1) => {
    context.save();
    context.translate(offsetX, offsetY);
    context.scale(scale, scale);
    context.fillStyle = color;
    context.beginPath();
    context.arc(2, -31, 7, 0, Math.PI * 2);
    context.fill();
    context.beginPath();
    context.moveTo(-4, -23);
    context.lineTo(7, -21);
    context.lineTo(10, -5);
    context.lineTo(5, 5);
    context.lineTo(-5, 3);
    context.lineTo(-8, -8);
    context.closePath();
    context.fill();
    context.lineWidth = 5.5;
    line([-5, -17], [-16, -5], [-21, -13]);
    line([6, -17], [17, -7], [23, -15]);
    context.lineWidth = 6;
    line([-2, 3], [-12, 17], [-19, 34]);
    line([5, 3], [15, 17], [20, 34]);
    context.restore();
  };
  const car = (x, y, scale = 1) => {
    context.save();
    context.translate(x, y);
    context.scale(scale, scale);
    context.fillStyle = color;
    context.beginPath();
    context.moveTo(-36, 12);
    context.lineTo(-35, 1);
    context.quadraticCurveTo(-34, -5, -23, -7);
    context.lineTo(-14, -20);
    context.quadraticCurveTo(-11, -24, -5, -24);
    context.lineTo(12, -24);
    context.quadraticCurveTo(19, -23, 23, -14);
    context.lineTo(29, -7);
    context.lineTo(35, -4);
    context.lineTo(37, 7);
    context.quadraticCurveTo(37, 12, 32, 12);
    context.closePath();
    context.fill();
    context.fillStyle = '#ffffff';
    context.beginPath();
    context.moveTo(-17, -8);
    context.lineTo(-11, -18);
    context.quadraticCurveTo(-10, -20, -6, -20);
    context.lineTo(-3, -20);
    context.lineTo(-3, -8);
    context.closePath();
    context.fill();
    context.beginPath();
    context.moveTo(1, -8);
    context.lineTo(1, -20);
    context.lineTo(11, -20);
    context.quadraticCurveTo(14, -20, 16, -17);
    context.lineTo(22, -8);
    context.closePath();
    context.fill();
    context.fillStyle = color;
    [-21, 21].forEach(wheelX => {
      context.beginPath();
      context.arc(wheelX, 13, 8, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = '#ffffff';
      context.beginPath();
      context.arc(wheelX, 13, 3.2, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = color;
    });
    context.restore();
  };
  const boldArrow = direction => {
    context.save();
    if (direction === 'down') context.rotate(Math.PI);
    else if (direction === 'left') context.rotate(-Math.PI / 2);
    else if (direction === 'right') context.rotate(Math.PI / 2);
    context.fillStyle = color;
    context.beginPath();
    context.moveTo(0, -38);
    context.lineTo(24, -10);
    context.lineTo(10, -10);
    context.lineTo(10, 38);
    context.lineTo(-10, 38);
    context.lineTo(-10, -10);
    context.lineTo(-24, -10);
    context.closePath();
    context.fill();
    context.restore();
  };

  switch (icon) {
    case 'up': boldArrow('up'); break;
    case 'left': boldArrow('left'); break;
    case 'right': boldArrow('right'); break;
    case 'two-way':
      context.save();
      context.translate(-18, 0);
      context.scale(0.84, 0.84);
      boldArrow('up');
      context.restore();
      context.save();
      context.translate(18, 0);
      context.scale(0.84, 0.84);
      boldArrow('down');
      context.restore();
      break;
    case 'uturn':
      context.beginPath();
      context.moveTo(24, 34);
      context.lineTo(24, -10);
      context.quadraticCurveTo(24, -36, 0, -36);
      context.quadraticCurveTo(-24, -36, -24, -10);
      context.lineTo(-24, 18);
      context.stroke();
      line([-39, 2], [-24, 18], [-9, 2]);
      break;
    case 'u-curve-right':
    case 'u-curve-left': {
      context.save();
      if (icon === 'u-curve-left') context.scale(-1, 1);
      context.fillStyle = color;
      context.beginPath();
      context.moveTo(-29, 46);
      context.lineTo(-29, -9);
      context.bezierCurveTo(-29, -29, -17, -42, 4, -42);
      context.lineTo(13, -42);
      context.bezierCurveTo(31, -42, 39, -30, 39, -10);
      context.lineTo(39, 7);
      context.lineTo(50, 7);
      context.lineTo(29, 38);
      context.lineTo(8, 7);
      context.lineTo(19, 7);
      context.lineTo(19, -9);
      context.bezierCurveTo(19, -17, 15, -21, 7, -21);
      context.lineTo(4, -21);
      context.bezierCurveTo(-4, -21, -8, -17, -8, -9);
      context.lineTo(-8, 46);
      context.closePath();
      context.fill();
      context.restore();
      break;
    }
    case 'overtake':
      car(-18, 12, 0.74);
      car(25, -12, 0.74);
      line([-18, 32], [18, 32]);
      break;
    case 'curve-left':
    case 'curve-right': {
      const direction = icon === 'curve-left' ? -1 : 1;
      context.save();
      context.scale(direction, 1);
      context.lineWidth = 8;
      context.beginPath();
      context.moveTo(-13, 40);
      context.lineTo(-13, 10);
      context.bezierCurveTo(-13, -12, -1, -27, 20, -27);
      context.lineTo(33, -27);
      context.stroke();
      line([[18, -42], [34, -27], [18, -12]]);
      context.restore();
      break;
    }
    case 'sharp-curve-right':
    case 'sharp-curve-left': {
      context.save();
      if (icon === 'sharp-curve-left') context.scale(-1, 1);
      line([[-12, 42], [-12, 3], [-4, -15], [20, -15]]);
      line([[7, -29], [22, -15], [7, -1]]);
      context.restore();
      break;
    }
    case 'sharp-curves-right':
    case 'sharp-curves-left':
    case 'curves-left':
    case 'winding-right':
    case 'winding-left': {
      context.save();
      if (['sharp-curves-left', 'curves-left', 'winding-left'].includes(icon)) context.scale(-1, 1);
      context.lineWidth = icon.startsWith('sharp-') ? 8 : 6;
      if (icon.startsWith('winding-')) {
        context.beginPath();
        context.moveTo(-13, 43);
        context.bezierCurveTo(-15, 20, 19, 20, 19, 1);
        context.bezierCurveTo(19, -17, -15, -12, -15, -31);
        context.bezierCurveTo(-15, -43, -4, -43, 13, -43);
        context.stroke();
        line([[3, -34], [14, -43], [3, -51]]);
      } else {
        const sharp = icon.startsWith('sharp-');
        context.beginPath();
        context.moveTo(-12, 42);
        context.lineTo(-12, sharp ? 3 : 8);
        context.lineTo(sharp ? 2 : 5, sharp ? -14 : -18);
        context.lineTo(sharp ? 20 : 19, sharp ? -14 : -18);
        context.lineTo(sharp ? 20 : 19, sharp ? -31 : -36);
        context.stroke();
        line([[sharp ? 7 : 6, sharp ? -22 : -27], [sharp ? 20 : 19, sharp ? -35 : -40], [sharp ? 33 : 32, sharp ? -22 : -27]]);
      }
      context.restore();
      break;
    }
    case 'curves':
      context.beginPath();
      context.moveTo(-14, 42);
      context.bezierCurveTo(-14, 15, 20, 15, 20, -8);
      context.bezierCurveTo(20, -29, -12, -18, -12, -42);
      context.stroke();
      line([[-27, -29], [-12, -43], [2, -29]]);
      break;
    case 'staggered-right':
    case 'staggered-left':
      context.save();
      if (icon === 'staggered-left') context.scale(-1, 1);
      line([[0, 40], [0, -40]]);
      line([[0, 12], [30, 12]]);
      line([[0, -19], [-27, -19]]);
      context.restore();
      break;
    case 'crossroad':
      context.fillRect(-12, -40, 24, 80);
      context.fillRect(-39, -12, 78, 24);
      context.fillStyle = '#ffffff';
      context.fillRect(-2, -40, 4, 24);
      context.fillRect(-2, 16, 4, 24);
      context.fillRect(-39, -2, 24, 4);
      context.fillRect(15, -2, 24, 4);
      break;
    case 'junction-t':
      context.lineWidth = 8;
      line([[0, 38], [0, -12], [-34, -12]]);
      line([[-34, -12], [34, -12]]);
      break;
    case 'junction-y':
      context.lineWidth = 8;
      line([[0, 38], [0, 8], [-30, -30]]);
      line([[0, 8], [30, -30]]);
      break;
    case 'side-road-right':
    case 'side-road-left':
      context.save();
      if (icon === 'side-road-left') context.scale(-1, 1);
      line([[0, 40], [0, -40]]);
      line([[0, 0], [32, 0]]);
      context.restore();
      break;
    case 'acute-junction-right':
    case 'acute-junction-left':
      context.save();
      if (icon === 'acute-junction-left') context.scale(-1, 1);
      line([[0, 40], [0, -40]]);
      line([[0, 5], [14, -8], [33, -29]]);
      context.restore();
      break;
    case 'roundabout':
      context.beginPath();
      context.arc(0, 0, 27, -Math.PI * 0.75, Math.PI * 1.45);
      context.stroke();
      line([[21, -27], [34, -20], [20, -12]]);
      context.beginPath();
      context.arc(0, 0, 12, 0, Math.PI * 2);
      context.stroke();
      break;
    case 'merge-right':
    case 'merge-left':
      context.save();
      if (icon === 'merge-left') context.scale(-1, 1);
      line([[-22, 38], [-22, -38]]);
      line([[22, 38], [22, -38]]);
      line([[0, 38], [0, 4], [13, -8], [22, -8]]);
      context.restore();
      break;
    case 'narrow':
      line([[-34, -38], [-18, 38]]);
      line([[34, -38], [18, 38]]);
      line([[0, -33], [0, -16]]);
      line([[0, 0], [0, 17]]);
      break;
    case 'narrow-right':
    case 'narrow-left':
      context.save();
      if (icon === 'narrow-left') context.scale(-1, 1);
      line([[-33, -38], [-33, 38]]);
      line([[33, -38], [12, 38]]);
      line([[0, -30], [0, -13]]);
      line([[0, 1], [0, 18]]);
      context.restore();
      break;
    case 'lane-end':
      line([[-34, 38], [-34, -38]]);
      line([[34, 38], [34, -38]]);
      line([[0, 38], [0, -5], [20, -28]]);
      line([[10, -28], [20, -28], [20, -18]]);
      break;
    case 'lane-end-left':
      context.save();
      context.scale(-1, 1);
      line([[-34, 38], [-34, -38]]);
      line([[34, 38], [34, -38]]);
      line([[0, 38], [0, -5], [20, -28]]);
      line([[10, -28], [20, -28], [20, -18]]);
      context.restore();
      break;
    case 'widen':
      line([[-32, 38], [-32, -38]]);
      line([[32, 38], [32, -38]]);
      line([[0, 38], [-8, 8], [-24, -23]]);
      line([[0, 38], [8, 8], [24, -23]]);
      break;
    case 'widen-right':
    case 'widen-left':
      context.save();
      if (icon === 'widen-left') context.scale(-1, 1);
      line([[-32, 38], [-32, -38]]);
      line([[32, 38], [32, -38]]);
      line([[-5, 38], [-5, -2], [18, -30]]);
      context.restore();
      break;
    case 'extra-lane':
      line([[-30, 38], [-30, -38]]);
      line([[30, 38], [30, -38]]);
      line([[0, 38], [0, -7], [-22, -30]]);
      line([[-32, -30], [-22, -30], [-22, -20]]);
      break;
    case 'two-way-traffic':
      arrow('up');
      context.save();
      context.translate(23, 0);
      context.scale(0.75, 0.75);
      boldArrow('down');
      context.restore();
      break;
    case 'three-lanes-one':
    case 'three-lanes-two':
      line([[-29, -38], [-29, 38]]);
      line([[0, -38], [0, 38]]);
      line([[29, -38], [29, 38]]);
      boldArrow('up');
      context.save();
      context.translate(-20, 0);
      context.scale(0.55, 0.55);
      boldArrow('down');
      context.restore();
      if (icon === 'three-lanes-two') {
        context.save();
        context.translate(20, 0);
        context.scale(0.55, 0.55);
        boldArrow('down');
        context.restore();
      } else {
        context.save();
        context.translate(20, 0);
        context.scale(0.55, 0.55);
        boldArrow('up');
        context.restore();
      }
      break;
    case 'median-start-two-way':
    case 'median-start-one-way':
    case 'median-end-two-way':
    case 'median-end-one-way':
      line([[-32, -38], [-32, 38]]);
      line([[32, -38], [32, 38]]);
      line([[-5, -38], [-5, -9], [0, 0], [-5, 9], [-5, 38]]);
      line([[5, -38], [5, -9], [0, 0], [5, 9], [5, 38]]);
      if (icon.endsWith('two-way')) {
        context.save();
        context.translate(-18, 0);
        context.scale(0.45, 0.45);
        boldArrow('up');
        context.restore();
        context.save();
        context.translate(18, 0);
        context.scale(0.45, 0.45);
        boldArrow('down');
        context.restore();
      } else {
        arrow('up');
      }
      break;
    case 'pavement-ends':
    case 'road-ends':
      line([[-32, 38], [-32, -38]]);
      line([[32, 38], [32, -38]]);
      line([[-8, 38], [-8, 8], [0, 0], [8, 8], [8, 38]]);
      if (icon === 'pavement-ends') {
        line([[-37, -8], [37, -8]]);
        line([[-37, -28], [-22, -28]]);
        line([[22, -28], [37, -28]]);
      } else {
        line([[-24, -8], [24, -8]]);
        line([[-18, -25], [18, -25]]);
      }
      break;
    case 'hump':
      context.beginPath();
      context.moveTo(-38, 15);
      context.lineTo(-38, -7);
      context.lineTo(-22, -7);
      context.quadraticCurveTo(0, -20, 22, -7);
      context.lineTo(38, -7);
      context.lineTo(38, 15);
      context.closePath();
      context.fill();
      line([[-38, 23], [38, 23]]);
      break;
    case 'hump-location':
      context.beginPath();
      context.moveTo(-38, 9);
      context.lineTo(-38, -11);
      context.lineTo(-22, -11);
      context.quadraticCurveTo(0, -23, 22, -11);
      context.lineTo(38, -11);
      context.lineTo(38, 9);
      context.closePath();
      context.fill();
      line([[-38, 17], [38, 17]]);
      arrow('down');
      break;
    case 'baden':
    case 'baden-location':
      context.beginPath();
      context.moveTo(-39, -11);
      context.lineTo(-21, -11);
      context.lineTo(-12, 9);
      context.lineTo(12, 9);
      context.lineTo(21, -11);
      context.lineTo(39, -11);
      context.lineTo(39, 12);
      context.lineTo(22, 12);
      context.lineTo(12, 27);
      context.lineTo(-12, 27);
      context.lineTo(-22, 12);
      context.lineTo(-39, 12);
      context.closePath();
      context.fill();
      if (icon === 'baden-location') {
        context.save();
        context.translate(0, 30);
        context.scale(0.52, 0.52);
        boldArrow('down');
        context.restore();
      }
      break;
    case 'height-limit':
      line([[-31, -32], [-31, 32]]);
      line([[31, -32], [31, 32]]);
      line([[-31, -25], [31, -25]]);
      line([[-31, 25], [31, 25]]);
      context.beginPath();
      context.moveTo(0, -38);
      context.lineTo(-10, -22);
      context.lineTo(10, -22);
      context.closePath();
      context.fill();
      context.beginPath();
      context.moveTo(0, 38);
      context.lineTo(-10, 22);
      context.lineTo(10, 22);
      context.closePath();
      context.fill();
      break;
    case 'width-limit':
      line([[-31, -29], [31, -29]]);
      line([[-31, 29], [31, 29]]);
      context.beginPath();
      context.moveTo(-36, 0);
      context.lineTo(-47, -10);
      context.lineTo(-47, 10);
      context.closePath();
      context.fill();
      context.beginPath();
      context.moveTo(36, 0);
      context.lineTo(47, -10);
      context.lineTo(47, 10);
      context.closePath();
      context.fill();
      break;
    case 'railroad-barrier':
      line([[-12, -38], [-12, 38]]);
      line([[12, -38], [12, 38]]);
      for (let y = -32; y <= 32; y += 16) line([-29, y], [29, y]);
      line([[-38, -23], [35, -23]]);
      line([[27, -31], [35, -23], [27, -15]]);
      break;
    case 'railroad-cross':
      line([[-32, -32], [32, 32]]);
      line([[-32, 32], [32, -32]]);
      line([[-38, 0], [38, 0]]);
      break;
    case 'railroad-oblique':
      line([[-17, -40], [-17, 40]]);
      line([[17, -40], [17, 40]]);
      context.save();
      context.rotate(Math.PI / 5);
      line([[-8, -39], [-8, 39]]);
      line([[8, -39], [8, 39]]);
      for (let y = -32; y <= 32; y += 16) line([-24, y], [24, y]);
      context.restore();
      break;
    case 'sand':
      context.beginPath();
      context.moveTo(-39, -10);
      context.quadraticCurveTo(-18, -28, 1, -10);
      context.quadraticCurveTo(21, -31, 39, -10);
      context.lineTo(39, 4);
      context.lineTo(-39, 4);
      context.closePath();
      context.fill();
      line([[-39, 24], [-18, 17], [0, 24], [18, 17], [39, 24]]);
      line([[-37, 34], [37, 34]]);
      break;
    case 'bridge':
    case 'narrow-bridge':
      line([[-38, -12], [38, -12]]);
      line([[-38, -4], [38, -4]]);
      line([[-34, -12], [-34, 30]]);
      line([[34, -12], [34, 30]]);
      context.beginPath();
      context.moveTo(-30, 30);
      context.quadraticCurveTo(-15, -1, 0, 30);
      context.quadraticCurveTo(15, -1, 30, 30);
      context.stroke();
      if (icon === 'narrow-bridge') {
        line([[-24, -23], [-11, -23]]);
        line([[24, -23], [11, -23]]);
        line([[-11, -23], [-18, -30]]);
        line([[11, -23], [18, -30]]);
      }
      break;
    case 'culvert':
      line([[-37, -23], [37, -23]]);
      line([[-37, -23], [-19, 5], [19, 5], [37, -23]]);
      context.beginPath();
      context.arc(0, 15, 13, Math.PI, Math.PI * 2);
      context.stroke();
      line([[-13, 15], [-13, 29], [13, 29], [13, 15]]);
      break;
    case 'ford':
      car(0, -17, 0.62);
      line([[-38, 17], [-25, 10], [-12, 17], [1, 10], [14, 17], [27, 10], [38, 17]]);
      line([[-38, 31], [-25, 24], [-12, 31], [1, 24], [14, 31], [27, 24], [38, 31]]);
      break;
    case 'flood':
      line([[-34, -20], [-34, 32]]);
      line([[34, -20], [34, 32]]);
      line([[-34, -20], [34, -20]]);
      line([[-37, 0], [-24, -7], [-11, 0], [2, -7], [15, 0], [28, -7], [38, 0]]);
      line([[-37, 20], [-24, 13], [-11, 20], [2, 13], [15, 20], [28, 13], [38, 20]]);
      break;
    case 'tunnel':
    case 'tunnel-centerline':
      context.beginPath();
      context.moveTo(-26, 22);
      context.lineTo(-26, -6);
      context.arc(0, -6, 26, Math.PI, 0);
      context.lineTo(26, 22);
      context.closePath();
      context.fill();
      line([[-26, 22], [-38, 34]]);
      line([[26, 22], [38, 34]]);
      if (icon === 'tunnel-centerline') {
        context.fillRect(-2, 25, 4, 4);
        context.fillRect(-3, 34, 6, 5);
        context.fillRect(-5, 44, 10, 6);
      }
      break;
    case 'crosswind':
      line([[-37, -25], [-15, -25]]);
      context.beginPath();
      context.moveTo(-15, -25);
      context.bezierCurveTo(2, -25, -2, -10, 12, -10);
      context.lineTo(35, -10);
      context.moveTo(-37, 0);
      context.lineTo(3, 0);
      context.bezierCurveTo(17, 0, 12, 16, 29, 16);
      context.moveTo(-37, 25);
      context.lineTo(-8, 25);
      context.stroke();
      line([[26, 8], [35, 16], [26, 24]]);
      break;
    case 'uneven-road':
      line([[-36, 30], [-23, -8], [-11, 9], [0, -23], [12, 9], [23, -8], [36, 30]]);
      line([[-36, 30], [36, 30]]);
      break;
    case 'loose-gravel':
      car(2, -15, 0.66);
      [[-29, 23, 6], [-10, 31, 5], [13, 24, 7], [31, 32, 4], [-1, 12, 4]].forEach(([x, y, radius]) => {
        context.beginPath();
        context.arc(x, y, radius, 0, Math.PI * 2);
        context.fill();
      });
      break;
    case 'slippery':
      car(0, -10, 0.82);
      context.beginPath();
      context.moveTo(-36, 25);
      context.bezierCurveTo(-23, 10, -11, 42, 2, 25);
      context.bezierCurveTo(15, 8, 25, 40, 38, 24);
      context.stroke();
      break;
    case 'pedestrian':
      [-30, -15, 0, 15, 30].forEach((x, index) => {
        context.save();
        context.translate(x, 30 + index * 1.5);
        context.scale(1 - index * 0.055, 0.72);
        context.fillRect(-5, -4, 10, 8);
        context.restore();
      });
      person(0, -1, 0.92);
      break;
    case 'pedestrian-zone':
      person(-14, 0, 0.72);
      person(18, 3, 0.72);
      line([[-35, 38], [35, 38]]);
      break;
    case 'school':
      person(-17, 2, 0.86);
      person(17, 7, 0.72);
      break;
    case 'school-crossing':
      [-30, -15, 0, 15, 30].forEach(x => line([[x, 24], [x, 38]]));
      person(0, 0, 0.9);
      break;
    case 'children':
      person(-15, 5, 0.82);
      person(17, 8, 0.68);
      line([[-1, -6], [14, -15]]);
      break;
    case 'cyclist':
    case 'cyclist-location':
      context.lineWidth = 5;
      [-23, 23].forEach(wx => {
        context.beginPath();
        context.arc(wx, 18, 14, 0, Math.PI * 2);
        context.stroke();
      });
      line([-23, 18], [-4, 18], [10, -2], [-9, -2], [-23, 18]);
      line([10, -2], [23, 18]);
      line([10, -2], [14, -12], [20, -12]);
      context.beginPath();
      context.arc(2, -29, 7, 0, Math.PI * 2);
      context.fill();
      line([2, -20], [-6, -2], [-4, 18]);
      line([0, -16], [14, -10]);
      if (icon === 'cyclist-location') {
        context.save();
        context.translate(25, -23);
        context.scale(0.38, 0.38);
        boldArrow('down');
        context.restore();
      }
      break;
    case 'cyclist-vehicle':
      context.save();
      context.translate(-16, 8);
      context.scale(0.62, 0.62);
      [-23, 23].forEach(wx => {
        context.beginPath();
        context.arc(wx, 18, 14, 0, Math.PI * 2);
        context.stroke();
      });
      line([-23, 18], [-4, 18], [10, -2], [-9, -2], [-23, 18]);
      line([10, -2], [23, 18]);
      context.restore();
      car(22, -15, 0.48);
      break;
    case 'aircraft':
      context.save();
      context.rotate(-Math.PI / 8);
      context.beginPath();
      context.moveTo(0, -40);
      context.lineTo(8, -8);
      context.lineTo(37, 5);
      context.lineTo(37, 13);
      context.lineTo(9, 8);
      context.lineTo(6, 30);
      context.lineTo(17, 37);
      context.lineTo(17, 42);
      context.lineTo(0, 38);
      context.lineTo(-17, 42);
      context.lineTo(-17, 37);
      context.lineTo(-6, 30);
      context.lineTo(-9, 8);
      context.lineTo(-37, 13);
      context.lineTo(-37, 5);
      context.lineTo(-8, -8);
      context.closePath();
      context.fill();
      context.restore();
      break;
    case 'tractor':
      context.strokeRect(-29, -14, 40, 26);
      context.strokeRect(-17, -29, 21, 15);
      context.beginPath();
      context.arc(-17, 20, 12, 0, Math.PI * 2);
      context.stroke();
      context.beginPath();
      context.arc(22, 20, 18, 0, Math.PI * 2);
      context.stroke();
      line([[12, -9], [24, -9], [31, 2]]);
      break;
    case 'fire-station':
      context.strokeRect(-30, -20, 48, 36);
      context.beginPath();
      context.arc(-19, 20, 7, 0, Math.PI * 2);
      context.stroke();
      context.beginPath();
      context.arc(12, 20, 7, 0, Math.PI * 2);
      context.stroke();
      context.beginPath();
      context.arc(-8, -27, 8, Math.PI, 0);
      context.stroke();
      line([[18, -9], [37, -9]]);
      break;
    case 'traffic-signal':
      context.strokeRect(-19, -38, 38, 76);
      [-22, 0, 22].forEach(y => {
        context.beginPath();
        context.arc(0, y, 7, 0, Math.PI * 2);
        context.fill();
      });
      line([[0, 38], [0, 46]]);
      break;
    case 'urban-area':
      context.strokeRect(-34, -9, 23, 45);
      context.strokeRect(-6, -31, 21, 67);
      context.strokeRect(20, 1, 17, 35);
      [-26, -18, 2, 10, 26].forEach(x => {
        line([[x, 5], [x, 11]]);
        line([[x, 21], [x, 27]]);
      });
      break;
    case 'chevron-right':
    case 'chevron-left': {
      const dir = icon === 'chevron-left' ? -1 : 1;
      context.save();
      context.scale(dir, 1);
      context.fillStyle = color;
      context.beginPath();
      context.moveTo(-30, -45);
      context.lineTo(-4, -45);
      context.lineTo(30, 0);
      context.lineTo(-4, 45);
      context.lineTo(-30, 45);
      context.lineTo(4, 0);
      context.closePath();
      context.fill();
      context.restore();
      break;
    }
    case 'stop-ahead': {
      context.fillStyle = '#c81d25';
      context.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = Math.PI / 8 + i * Math.PI / 4;
        const px = Math.cos(a) * 24;
        const py = 12 + Math.sin(a) * 24;
        if (i === 0) context.moveTo(px, py);
        else context.lineTo(px, py);
      }
      context.closePath();
      context.fill();
      context.strokeStyle = '#ffffff';
      context.lineWidth = 2.5;
      context.stroke();
      context.fillStyle = '#ffffff';
      context.font = 'bold 9px Arial, sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText('PARE', 0, 12);
      context.save();
      context.translate(0, -28);
      context.scale(0.55, 0.55);
      boldArrow('up');
      context.restore();
      break;
    }
    case 'railroad':
      line([[-8, -39], [-8, 39]]);
      line([[8, -39], [8, 39]]);
      for (let y = -32; y <= 32; y += 16) line([-24, y], [24, y]);
      line([[-35, -32], [35, 32]]);
      line([[-35, 32], [35, -32]]);
      break;
    case 'rockfall':
      line([[-37, 36], [-16, -28], [0, -8], [11, -36], [37, 36]]);
      context.beginPath();
      context.arc(5, 0, 8, 0, Math.PI * 2);
      context.fill();
      context.beginPath();
      context.arc(22, 16, 6, 0, Math.PI * 2);
      context.fill();
      break;
    case 'grade-down':
    case 'grade-up': {
      const direction = icon === 'grade-down' ? 1 : -1;
      line([[-38, -22 * direction - 8], [38, 22 * direction - 8]]);
      line([[-38, -22 * direction + 8], [38, 22 * direction + 8]]);
      context.font = 'bold 22px Arial, sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText('8%', 14, -30 * direction);
      break;
    }
    case 'animals':
      context.beginPath();
      context.ellipse(0, 3, 26, 13, 0, 0, Math.PI * 2);
      context.fill();
      context.beginPath();
      context.arc(23, -10, 10, 0, Math.PI * 2);
      context.fill();
      line([[-17, 9], [-23, 35]]);
      line([[-5, 13], [-5, 36]]);
      line([[12, 11], [17, 35]]);
      line([[24, -18], [16, -32], [8, -27]]);
      line([[25, -18], [34, -33], [40, -26]]);
      break;
    case 'hospital':
      context.font = 'bold 76px Arial, sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText('H', 0, 2);
      break;
    case 'first-aid':
      context.fillRect(-10, -38, 20, 76);
      context.fillRect(-38, -10, 76, 20);
      break;
    case 'sanitary':
      line([[-30, -20], [-30, -3], [-12, -3], [-12, 7]]);
      line([[-22, -20], [-22, -12]]);
      context.beginPath();
      context.moveTo(-12, 7);
      context.lineTo(29, 7);
      context.lineTo(24, 23);
      context.lineTo(-5, 23);
      context.closePath();
      context.stroke();
      line([[0, 23], [0, 31]]);
      break;
    case 'toilets':
      context.beginPath();
      context.arc(-18, -24, 6, 0, Math.PI * 2);
      context.fill();
      context.beginPath();
      context.arc(18, -24, 6, 0, Math.PI * 2);
      context.fill();
      line([[-18, -17], [-18, 16]]);
      line([[18, -17], [18, 2], [8, 17], [28, 17], [18, 2]]);
      line([[-25, -5], [-11, -5]]);
      line([[11, -5], [25, -5]]);
      break;
    case 'telephone':
    case 'emergency-phone':
      context.beginPath();
      context.arc(0, 0, 30, Math.PI * 0.2, Math.PI * 1.8);
      context.stroke();
      line([[-30, -18], [-20, -28], [-11, -18], [-17, -10], [-8, 4], [6, 14], [14, 8], [24, 17], [14, 28]]);
      break;
    case 'bus-stop':
      context.font = 'bold 48px Arial, sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText('P', 0, -17);
      context.save();
      context.translate(0, 20);
      context.scale(0.65, 0.48);
      context.strokeRect(-31, -30, 62, 58);
      context.strokeRect(-23, -22, 46, 20);
      line([[-31, 8], [31, 8]]);
      [-19, 19].forEach(x => {
        context.beginPath();
        context.arc(x, 28, 6, 0, Math.PI * 2);
        context.stroke();
      });
      context.restore();
      break;
    case 'taxi':
      context.font = 'bold 50px Arial, sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText('T', 0, -16);
      car(0, 20, 0.62);
      break;
    case 'shared-mobility':
      context.save();
      context.translate(-18, 8);
      context.scale(0.55, 0.55);
      [-23, 23].forEach(wx => {
        context.beginPath();
        context.arc(wx, 18, 14, 0, Math.PI * 2);
        context.stroke();
      });
      line([-23, 18], [-4, 18], [10, -2], [-9, -2], [-23, 18]);
      line([10, -2], [23, 18]);
      context.restore();
      context.save();
      context.translate(23, 7);
      context.scale(0.48, 0.48);
      line([[-10, 4], [9, 4], [9, 23]]);
      line([[9, 4], [17, -10]]);
      context.beginPath();
      context.arc(-11, 25, 7, 0, Math.PI * 2);
      context.stroke();
      context.beginPath();
      context.arc(14, 25, 7, 0, Math.PI * 2);
      context.stroke();
      context.restore();
      break;
    case 'military':
      context.beginPath();
      context.arc(0, -15, 17, Math.PI, 0);
      context.lineTo(22, -9);
      context.lineTo(15, -3);
      context.lineTo(15, 7);
      context.lineTo(8, 11);
      context.lineTo(8, 22);
      context.lineTo(-8, 22);
      context.lineTo(-8, 11);
      context.lineTo(-15, 7);
      context.lineTo(-15, -3);
      context.lineTo(-22, -9);
      context.closePath();
      context.fill();
      context.fillRect(-28, 22, 56, 13);
      break;
    case 'church':
      context.strokeRect(-27, -4, 54, 39);
      line([[-35, -4], [0, -32], [35, -4]]);
      line([[0, -32], [0, -44]]);
      line([[-8, -38], [8, -38]]);
      context.beginPath();
      context.arc(0, 13, 9, Math.PI, 0);
      context.stroke();
      break;
    case 'tsunami-route':
      line([[-36, 20], [-19, 20], [-9, 12], [0, 20], [14, 20], [24, 12], [37, 20]]);
      line([[-36, 32], [-19, 32], [-9, 24], [0, 32], [14, 32], [24, 24], [37, 32]]);
      person(-4, -5, 0.65);
      boldArrow('up');
      break;
    case 'tsunami-risk':
      line([[-38, 22], [-22, 22], [-12, 12], [0, 22], [15, 22], [27, 12], [38, 22]]);
      line([[-38, 34], [-22, 34], [-12, 24], [0, 34], [15, 34], [27, 24], [38, 34]]);
      line([[-31, 5], [-10, -18], [7, 1], [21, -22], [37, 5]]);
      break;
    case 'tsunami-meeting':
      person(-19, 5, 0.55);
      person(19, 5, 0.55);
      context.beginPath();
      context.arc(0, -18, 16, 0, Math.PI * 2);
      context.stroke();
      line([[-8, -18], [8, -18]]);
      line([[0, -26], [0, -10]]);
      break;
    case 'segregated-cycle':
      line([[0, -37], [0, 37]]);
      context.save();
      context.translate(-18, 7);
      context.scale(0.5, 0.5);
      [-23, 23].forEach(wx => {
        context.beginPath();
        context.arc(wx, 18, 14, 0, Math.PI * 2);
        context.stroke();
      });
      line([-23, 18], [-4, 18], [10, -2], [-9, -2], [-23, 18]);
      context.restore();
      person(20, 0, 0.62);
      break;
    case 'shared-cycle-pedestrian':
      context.save();
      context.translate(-17, 7);
      context.scale(0.5, 0.5);
      [-23, 23].forEach(wx => {
        context.beginPath();
        context.arc(wx, 18, 14, 0, Math.PI * 2);
        context.stroke();
      });
      line([-23, 18], [-4, 18], [10, -2], [-9, -2], [-23, 18]);
      context.restore();
      person(21, 0, 0.62);
      break;
    case 'mixed-traffic':
      car(-15, -15, 0.58);
      context.save();
      context.translate(19, 16);
      context.scale(0.5, 0.5);
      [-23, 23].forEach(wx => {
        context.beginPath();
        context.arc(wx, 18, 14, 0, Math.PI * 2);
        context.stroke();
      });
      line([-23, 18], [-4, 18], [10, -2], [-9, -2], [-23, 18]);
      context.restore();
      break;
    case 'electric-mobility-parking':
      context.font = 'bold 48px Arial, sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText('E', 0, -18);
      context.save();
      context.translate(0, 19);
      context.scale(0.65, 0.65);
      line([[-10, 4], [9, 4], [9, 23]]);
      line([[9, 4], [17, -10]]);
      context.beginPath();
      context.arc(-11, 25, 7, 0, Math.PI * 2);
      context.stroke();
      context.beginPath();
      context.arc(14, 25, 7, 0, Math.PI * 2);
      context.stroke();
      context.restore();
      break;
    case 'vulnerable':
      person(-8, 0, 0.78);
      line([[20, -23], [20, 35]]);
      line([[15, 35], [25, 35]]);
      break;
    case 'cycle-workshop':
      context.save();
      context.translate(-13, 9);
      context.scale(0.5, 0.5);
      [-23, 23].forEach(wx => {
        context.beginPath();
        context.arc(wx, 18, 14, 0, Math.PI * 2);
        context.stroke();
      });
      line([-23, 18], [-4, 18], [10, -2], [-9, -2], [-23, 18]);
      context.restore();
      context.save();
      context.translate(22, -12);
      context.rotate(Math.PI / 4);
      context.scale(0.55, 0.55);
      line([[0, -28], [0, 12]]);
      context.beginPath();
      context.arc(0, -32, 12, Math.PI, 0);
      context.stroke();
      context.restore();
      break;
    case 'ambulance-parking':
      context.font = 'bold 40px Arial, sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText('E', 0, -25);
      context.strokeRect(-33, -5, 56, 31);
      context.strokeRect(23, 3, 12, 23);
      context.beginPath();
      context.arc(-20, 29, 7, 0, Math.PI * 2);
      context.stroke();
      context.beginPath();
      context.arc(20, 29, 7, 0, Math.PI * 2);
      context.stroke();
      line([[-8, 2], [-8, 18]]);
      line([[-16, 10], [0, 10]]);
      break;
    case 'tire':
      context.beginPath();
      context.arc(0, 0, 30, 0, Math.PI * 2);
      context.stroke();
      context.beginPath();
      context.arc(0, 0, 15, 0, Math.PI * 2);
      context.stroke();
      for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 4) {
        line([[Math.cos(angle) * 19, Math.sin(angle) * 19], [Math.cos(angle) * 27, Math.sin(angle) * 27]]);
      }
      break;
    case 'wheelchair':
      context.beginPath();
      context.arc(-1, -28, 6, 0, Math.PI * 2);
      context.fill();
      line([[-1, -20], [3, 0], [22, 0], [11, 19], [-8, 19]]);
      context.beginPath();
      context.arc(-10, 18, 19, 0, Math.PI * 2);
      context.stroke();
      line([[2, -8], [-15, -8]]);
      break;
    case 'information':
    case 'tourist-info':
      context.beginPath();
      context.arc(0, -26, 7, 0, Math.PI * 2);
      context.fill();
      context.fillRect(-5, -12, 10, 43);
      if (icon === 'tourist-info') {
        context.beginPath();
        context.arc(0, 5, 39, 0, Math.PI * 2);
        context.stroke();
      }
      break;
    case 'train':
      context.strokeRect(-27, -34, 54, 54);
      context.strokeRect(-18, -25, 36, 16);
      line([[-27, -2], [27, -2]]);
      line([[-34, 16], [34, 16]]);
      line([[-24, 16], [-16, 29], [16, 29], [24, 16]]);
      line([[-15, -34], [-15, -43], [-4, -43], [-4, -34]]);
      [-16, 16].forEach(x => {
        context.beginPath();
        context.arc(x, 15, 5, 0, Math.PI * 2);
        context.stroke();
      });
      line([[-35, 34], [35, 34]]);
      [-28, -10, 10, 28].forEach(x => line([[x, 30], [x, 38]]));
      break;
    case 'mass-transit':
      context.save();
      context.translate(0, 3);
      context.scale(0.95, 0.95);
      context.strokeRect(-31, -30, 62, 58);
      context.strokeRect(-23, -22, 46, 20);
      line([[-31, 8], [31, 8]]);
      [-19, 19].forEach(x => {
        context.beginPath();
        context.arc(x, 28, 6, 0, Math.PI * 2);
        context.stroke();
      });
      context.restore();
      break;
    case 'recreation':
      [-23, 0, 23].forEach((x, index) => {
        const top = index === 1 ? -37 : -27;
        context.beginPath();
        context.moveTo(x, top);
        context.lineTo(x - 15, top + 28);
        context.lineTo(x - 6, top + 28);
        context.lineTo(x - 19, top + 48);
        context.lineTo(x + 19, top + 48);
        context.lineTo(x + 6, top + 28);
        context.lineTo(x + 15, top + 28);
        context.closePath();
        context.fill();
      });
      break;
    case 'emergency-parking':
      line([[-30, -40], [-30, 40]]);
      line([[30, -40], [30, 2], [12, 20], [12, 40]]);
      [-31, -14, 3].forEach(y => line([[-1, y], [-1, y + 9]]));
      line([[12, 40], [30, 40]]);
      break;
    case 'extinguisher':
      context.strokeRect(-17, -18, 34, 52);
      line([[-8, -18], [-8, -30], [11, -30], [11, -18]]);
      line([[11, -25], [28, -25], [28, -7]]);
      line([[0, -7], [0, 22]]);
      break;
    case 'hydrant':
      context.strokeRect(-14, -17, 28, 49);
      context.strokeRect(-24, -25, 48, 12);
      line([[-23, -2], [-34, -2], [-34, 9], [-18, 9]]);
      line([[23, -2], [34, -2], [34, 9], [18, 9]]);
      line([[-7, -34], [-7, -26]]);
      line([[7, -34], [7, -26]]);
      break;
    case 'fire-hose':
      context.strokeRect(-20, -34, 40, 68);
      context.beginPath();
      context.arc(0, -2, 20, 0, Math.PI * 2);
      context.stroke();
      context.beginPath();
      context.arc(0, -2, 8, 0, Math.PI * 2);
      context.stroke();
      line([[20, -2], [34, -2], [34, 18], [25, 28]]);
      line([[-26, -27], [-18, -27]]);
      break;
    case 'emergency-exit':
      context.strokeRect(-25, -36, 44, 72);
      context.beginPath();
      context.arc(4, -1, 3, 0, Math.PI * 2);
      context.fill();
      arrow('right');
      break;
    case 'emergency-route':
      person(18, 5, 0.62);
      context.save();
      context.translate(-23, 0);
      context.scale(0.55, 0.55);
      boldArrow('left');
      context.restore();
      break;
    case 'cycle-parking':
      context.font = 'bold 35px Arial, sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText('P', 0, -25);
      context.save();
      context.translate(0, 18);
      context.scale(0.55, 0.55);
      context.lineWidth = 7;
      [-23, 23].forEach(wx => {
        context.beginPath();
        context.arc(wx, 18, 14, 0, Math.PI * 2);
        context.stroke();
      });
      line([-23, 18], [-4, 18], [10, -2], [-9, -2], [-23, 18]);
      line([10, -2], [23, 18]);
      context.restore();
      break;
    case 'mototaxi':
      context.font = 'bold 24px Arial, sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText('T', 0, -27);
      context.strokeRect(-25, -8, 47, 22);
      context.beginPath();
      context.arc(-19, 20, 8, 0, Math.PI * 2);
      context.stroke();
      context.beginPath();
      context.arc(20, 20, 8, 0, Math.PI * 2);
      context.stroke();
      line([[-25, 14], [-15, -1], [1, -1], [12, 14]]);
      break;
    case 'camping':
      line([[-39, 32], [0, -33], [39, 32], [-39, 32]]);
      line([[-17, 32], [0, 4], [17, 32]]);
      line([[0, -33], [0, 32]]);
      break;
    case 'museum':
      line([[-37, -23], [0, -39], [37, -23]]);
      line([[-34, -19], [34, -19]]);
      [-24, -8, 8, 24].forEach(x => {
        context.strokeRect(x - 4, -15, 8, 45);
      });
      line([[-39, 33], [39, 33]]);
      break;
    case 'dock':
      line([[-35, 10], [35, 10], [20, 29], [-20, 29], [-35, 10]]);
      line([[0, 8], [0, -33], [24, -4], [0, -4]]);
      line([[-37, 37], [37, 37]]);
      break;
    case 'crafts':
      context.beginPath();
      context.moveTo(-20, -32);
      context.lineTo(20, -32);
      context.lineTo(15, -20);
      context.lineTo(25, 16);
      context.quadraticCurveTo(0, 38, -25, 16);
      context.lineTo(-15, -20);
      context.closePath();
      context.stroke();
      line([[-18, -10], [18, -10]]);
      line([[-20, 2], [20, 2]]);
      line([[-17, 14], [17, 14]]);
      break;
    case 'archaeological':
      line([[-36, 34], [36, 34]]);
      line([[-30, 34], [-30, 22], [-19, 22], [-19, 11], [-8, 11], [-8, 0], [3, 0], [3, -11], [14, -11], [14, -22], [28, -22], [28, 34]]);
      line([[-37, -2], [-23, -15], [-10, -5], [6, -23], [17, -10], [35, -27]]);
      break;
    case 'sports-facility':
      context.beginPath();
      context.arc(0, 0, 31, 0, Math.PI * 2);
      context.stroke();
      line([[-31, 0], [31, 0]]);
      line([[0, -31], [0, 31]]);
      context.beginPath();
      context.arc(0, 0, 10, 0, Math.PI * 2);
      context.stroke();
      break;
    case 'car-rental':
      car(-8, 5, 0.78);
      context.beginPath();
      context.arc(21, -25, 8, 0, Math.PI * 2);
      context.stroke();
      line([[16, -19], [6, -9], [14, -1]]);
      break;
    case 'natural-attraction':
      line([[-37, 30], [-16, -5], [-2, 12], [17, -24], [38, 30], [-37, 30]]);
      context.beginPath();
      context.arc(-25, -25, 8, 0, Math.PI * 2);
      context.stroke();
      break;
    case 'fishing':
      context.beginPath();
      context.moveTo(-28, -34);
      context.quadraticCurveTo(16, -35, 14, 8);
      context.stroke();
      line([[14, 8], [14, 18]]);
      context.beginPath();
      context.moveTo(-5, 13);
      context.quadraticCurveTo(4, 1, 13, 13);
      context.quadraticCurveTo(4, 25, -5, 13);
      context.stroke();
      line([[14, 18], [14, 25]]);
      line([[-36, 34], [-15, 34], [-5, 29], [8, 34], [23, 34], [36, 29]]);
      break;
    case 'coral-reef':
      line([[0, 37], [0, -5], [-18, -21], [-17, -35]]);
      line([[-17, -22], [-31, -32]]);
      line([[0, 6], [18, -9], [18, -28]]);
      line([[18, -10], [32, -21]]);
      line([[0, 20], [-15, 8], [-29, 8]]);
      line([[0, 16], [15, 4], [30, 4]]);
      break;
    case 'puna':
      line([[-39, 28], [-20, -1], [-7, 12], [10, -32], [26, 5], [37, -8], [40, 28], [-39, 28]]);
      [-28, -12, 24, 34].forEach(x => line([[x, 38], [x, 28]]));
      break;
    case 'natural-park':
      line([[-36, 34], [36, 34]]);
      line([[-28, 34], [-28, 4], [-13, -16], [2, 4], [2, 34]]);
      line([[-21, 4], [-13, -31], [-5, 4]]);
      context.beginPath();
      context.arc(22, -21, 11, 0, Math.PI * 2);
      context.stroke();
      break;
    case 'flora-observatory':
      line([[-30, 36], [30, 36]]);
      line([[0, 36], [0, 1]]);
      context.beginPath();
      context.arc(0, -12, 20, 0, Math.PI * 2);
      context.stroke();
      line([[-20, -12], [20, -12]]);
      context.beginPath();
      context.arc(-7, -12, 6, 0, Math.PI * 2);
      context.stroke();
      context.beginPath();
      context.arc(7, -12, 6, 0, Math.PI * 2);
      context.stroke();
      break;
    case 'hiking-trail':
      person(-6, 2, 0.72);
      line([[18, 3], [29, 37]]);
      line([[23, 20], [33, 17]]);
      line([[-37, 38], [37, 38]]);
      break;
    case 'paragliding':
      context.beginPath();
      context.moveTo(-36, -4);
      context.quadraticCurveTo(0, -45, 36, -4);
      context.stroke();
      line([[-36, -4], [-21, -6], [-8, 0], [0, 3], [8, 0], [21, -6], [36, -4]]);
      line([[-21, -6], [-5, 16], [5, 16], [21, -6]]);
      context.beginPath();
      context.arc(0, 20, 5, 0, Math.PI * 2);
      context.fill();
      line([[0, 25], [-5, 37]]);
      break;
    case 'mountaineering':
      line([[-38, 34], [-18, 0], [-4, 18], [14, -31], [39, 34], [-38, 34]]);
      person(3, -4, 0.38);
      line([[8, 5], [20, -8]]);
      break;
    case 'canoeing':
      line([[-36, 18], [-23, 29], [23, 29], [36, 18]]);
      line([[-33, 37], [-14, 37], [0, 32], [17, 37], [35, 37]]);
      line([[0, -30], [0, 14]]);
      line([[-29, -23], [29, 13]]);
      line([[-34, -18], [-24, -28]]);
      line([[24, 8], [34, -2]]);
      break;
    case 'indigenous-community':
      line([[-37, 34], [37, 34]]);
      line([[-33, 34], [-33, 4], [-20, -7], [-7, 4], [-7, 34]]);
      line([[-28, 4], [-20, -3], [-12, 4]]);
      line([[3, 34], [3, -4], [18, -18], [33, -4], [33, 34]]);
      line([[8, -4], [18, -13], [28, -4]]);
      line([[18, -18], [18, -33]]);
      break;
    case 'monument':
      line([[-37, -22], [37, -22]]);
      line([[-31, -28], [0, -38], [31, -28]]);
      [-24, -8, 8, 24].forEach(x => line([[x, -18], [x, 27]]));
      line([[-37, 32], [37, 32]]);
      line([[-30, 27], [30, 27]]);
      break;
    case 'yield-ahead':
      context.beginPath();
      context.moveTo(0, 36);
      context.lineTo(-38, -30);
      context.lineTo(38, -30);
      context.closePath();
      context.stroke();
      break;
    case 'weight':
      context.fillRect(-34, -22, 68, 34);
      context.fillRect(-20, -34, 34, 17);
      [-21, 22].forEach(wheelX => {
        context.beginPath();
        context.arc(wheelX, 15, 8, 0, Math.PI * 2);
        context.fill();
      });
      break;
    case 'height':
      line([[-30, 34], [-30, -34]]);
      line([[30, 34], [30, -34]]);
      line([[-40, -25], [-30, -36], [-20, -25]]);
      line([[20, 25], [30, 36], [40, 25]]);
      line([[-30, 0], [30, 0]]);
      break;
    case 'width':
      line([[-36, -26], [36, -26]]);
      line([[-36, 26], [36, 26]]);
      line([[-27, -36], [-38, -26], [-27, -16]]);
      line([[27, -36], [38, -26], [27, -16]]);
      line([[0, -26], [0, 26]]);
      break;
    case 'fuel':
      context.strokeRect(-22, -35, 40, 68);
      context.strokeRect(-14, -25, 24, 19);
      line([[18, -22], [31, -15], [31, 25], [24, 32]]);
      line([[-28, 37], [25, 37]]);
      break;
    case 'restaurant':
      line([[-25, -36], [-25, -7], [-8, -7], [-8, -36]]);
      line([[-16, -7], [-16, 38]]);
      line([[21, -36], [21, 38]]);
      context.beginPath();
      context.arc(21, -17, 10, Math.PI, Math.PI * 2);
      context.stroke();
      break;
    case 'lodging':
      line([[-37, 30], [37, 30]]);
      line([[-32, 30], [-32, -25]]);
      line([[32, 30], [32, -6]]);
      context.strokeRect(-24, -12, 19, 17);
      line([[-24, 5], [32, 5]]);
      break;
    case 'parking':
      context.font = 'bold 86px Arial, sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText('E', 0, 2);
      break;
    case 'rest-area':
      context.beginPath();
      context.arc(-25, -19, 12, 0, Math.PI * 2);
      context.stroke();
      line([[-25, -7], [-25, 16]]);
      line([[-25, 1], [-38, 12]]);
      line([[-25, 16], [-35, 34]]);
      line([[-25, 16], [-15, 34]]);
      line([[-8, 8], [31, 8]]);
      line([[-8, 8], [-8, 23], [31, 23], [31, 8]]);
      line([[0, 23], [0, 34]]);
      line([[24, 23], [24, 34]]);
      break;
    case 'toll':
      line([[-39, -18], [39, -18]]);
      line([[-28, -18], [-28, 33]]);
      line([[28, -18], [28, 33]]);
      line([[-34, -18], [-34, -31], [34, -31], [34, -18]]);
      line([[-18, 8], [35, 8]]);
      line([[-18, 8], [-18, 15], [35, 15]]);
      line([[35, 8], [35, 15]]);
      break;
    case 'bus':
      context.strokeRect(-31, -30, 62, 58);
      context.strokeRect(-23, -22, 46, 20);
      line([[-31, 8], [31, 8]]);
      [-19, 19].forEach(x => {
        context.beginPath();
        context.arc(x, 28, 6, 0, Math.PI * 2);
        context.stroke();
      });
      break;
    case 'workshop':
      line([[-27, 35], [10, -2]]);
      context.beginPath();
      context.arc(20, -19, 16, -Math.PI * 0.75, Math.PI * 0.25);
      context.stroke();
      line([[30, -30], [40, -40]]);
      line([[17, -28], [28, -39]]);
      break;
    case 'weigh-station':
      context.fillRect(-29, -17, 44, 29);
      context.fillRect(-19, -29, 22, 14);
      [-18, 12].forEach(x => {
        context.beginPath();
        context.arc(x, 16, 7, 0, Math.PI * 2);
        context.fill();
      });
      line([[-38, 34], [38, 34]]);
      line([[-30, 28], [30, 28]]);
      break;
    case 'tourism':
      context.beginPath();
      context.arc(0, -10, 25, Math.PI, 0);
      context.lineTo(25, 26);
      context.lineTo(-25, 26);
      context.closePath();
      context.stroke();
      line([[-34, 34], [34, 34]]);
      break;
    case 'worker':
    case 'flagger':
      person(0, 0, 0.9);
      context.beginPath();
      context.arc(0, -30, 11, Math.PI, Math.PI * 2);
      context.stroke();
      line([[17, -12], [32, -35]]);
      if (icon === 'flagger') {
        context.beginPath();
        context.moveTo(30, -36);
        context.lineTo(48, -30);
        context.lineTo(31, -21);
        context.closePath();
        context.fill();
      } else {
        line([[-24, 30], [26, 30]]);
      }
      break;
    case 'detour':
      arrow('right');
      break;
    case 'lane-closed':
      line([[-34, 38], [-34, -38]]);
      line([[34, 38], [34, -38]]);
      line([[0, 38], [0, 5], [22, -26]]);
      line([[10, -26], [22, -26], [22, -14]]);
      break;
    case 'route':
      context.beginPath();
      context.moveTo(-34, -38);
      context.lineTo(34, -38);
      context.lineTo(31, 5);
      context.lineTo(0, 40);
      context.lineTo(-31, 5);
      context.closePath();
      context.stroke();
      break;
  }
  context.restore();
}

function createSignFaceTexture(definition, config) {
  const isRegulatoryPlate = ['prohibition', 'restriction', 'obligation', 'authorization', 'speed'].includes(definition.shape);
  const isChevron = definition.shape === 'chevron';
  const isWidePanel = ['direction', 'work-panel', 'emergency-green', 'emergency-route'].includes(definition.shape);
  const canvas = document.createElement('canvas');
  canvas.width = isWidePanel ? 1280 : isChevron ? 768 : isRegulatoryPlate ? 896 : 1024;
  canvas.height = isWidePanel ? 768 : isChevron ? 1280 : isRegulatoryPlate ? 1344 : 1024;
  const faceImageAspectRatio = Number(definition.faceImageAspectRatio);
  if (definition.faceImage && Number.isFinite(faceImageAspectRatio) && faceImageAspectRatio > 0) {
    canvas.height = Math.round(canvas.width / faceImageAspectRatio);
  }
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No se pudo crear la cara de la señal.');
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.save();
  const baseRef = isRegulatoryPlate ? canvas.width : canvas.height;
  const unit = baseRef / 100;
  context.translate(canvas.width / 2, canvas.height / 2);
  context.scale(unit, unit);
  context.lineJoin = 'round';
  context.lineCap = 'round';
  const ink = '#141719';
  const red = '#cf1f26';
  const white = '#f9f8f2';
  const yellow = '#f6c318';
  const schoolGreen = '#d7ed00';
  const textScale = THREE.MathUtils.clamp(
    Number(config.textScale) || 1,
    MIN_ROADSIDE_SIGN_SCALE,
    MAX_ROADSIDE_SIGN_SCALE
  );
  const symbolScale = THREE.MathUtils.clamp(
    Number(config.symbolScale) || 1,
    MIN_ROADSIDE_SIGN_SCALE,
    MAX_ROADSIDE_SIGN_SCALE
  );
  const drawIcon = (icon, color, size) => drawRoadSignIcon(context, icon, color, size * symbolScale);
  const drawPolygon = (points, fill, stroke, lineWidth = 3) => {
    context.beginPath();
    points.forEach(([x, y], index) => {
      if (index === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    });
    context.closePath();
    if (fill) {
      context.fillStyle = fill;
      context.fill();
    }
    if (stroke) {
      context.strokeStyle = stroke;
      context.lineWidth = lineWidth;
      context.stroke();
    }
  };
  const drawRoundedRect = (x, y, w, h, r, fill, stroke, lineWidth = 3) => {
    context.beginPath();
    context.roundRect(x, y, w, h, r);
    if (fill) {
      context.fillStyle = fill;
      context.fill();
    }
    if (stroke) {
      context.strokeStyle = stroke;
      context.lineWidth = lineWidth;
      context.stroke();
    }
  };
  const centeredText = (text, x, y, maxWidth, fontSize, color = ink) => {
    context.save();
    context.translate(x, y);
    context.scale(textScale, textScale);
    context.fillStyle = color;
    context.font = `700 ${fontSize}px Arial, sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(text, 0, 0, maxWidth);
    context.restore();
  };
  const fittedText = (text, x, y, maxWidth, fontSize, color = ink, alignment = 'center') => {
    const value = String(text ?? '');
    if (!value) return;
    context.save();
    context.translate(x, y);
    context.scale(textScale, textScale);
    context.fillStyle = color;
    context.font = `700 ${fontSize}px Arial, sans-serif`;
    context.textAlign = alignment;
    context.textBaseline = 'middle';
    const measuredWidth = context.measureText(value).width;
    const scaledWidth = measuredWidth * textScale;
    const fittedFontSize = scaledWidth > maxWidth
      ? fontSize * maxWidth / scaledWidth
      : fontSize;
    context.font = `700 ${fittedFontSize}px Arial, sans-serif`;
    context.fillText(value, 0, 0);
    context.restore();
  };
  const fittedCenteredText = (text, x, y, maxWidth, fontSize, color = ink) =>
    fittedText(text, x, y, maxWidth, fontSize, color);
  const circle = (cx, cy, radius, fill, stroke, lineWidth) => {
    context.beginPath();
    context.arc(cx, cy, radius, 0, Math.PI * 2);
    context.fillStyle = fill;
    context.fill();
    if (stroke) {
      context.strokeStyle = stroke;
      context.lineWidth = lineWidth;
      context.stroke();
    }
  };

  if (definition.shape === 'stop') {
    const octagon = radius => Array.from({ length: 8 }, (_, index) => {
      const angle = Math.PI / 8 + index * Math.PI / 4;
      return [Math.cos(angle) * radius, Math.sin(angle) * radius];
    });
    drawPolygon(octagon(48), red);
    drawPolygon(octagon(43.5), red, white, 3.8);
    centeredText('PARE', 0, 2, 76, 26, white);
  } else if (definition.shape === 'yield') {
    drawPolygon([[-48, -35], [48, -35], [0, 48]], red);
    drawPolygon([[-37, -27], [37, -27], [0, 35]], white);
    centeredText('CEDA EL', 0, -9, 54, 11.5);
    centeredText('PASO', 0, 5, 44, 11.5);
  } else if (isRegulatoryPlate) {
    // Placa rectangular vertical MTC Perú (relación 2:3 -> -50..50 x -75..75)
    drawRoundedRect(-49, -74, 98, 148, 6, white, ink, 2.5);
    drawRoundedRect(-45, -70, 90, 140, 4.5, null, ink, 1.4);
    const circleY = -21;
    if (definition.shape === 'prohibition' && definition.icon === 'no-entry') {
      circle(0, circleY, 37, red, red, 1);
      context.fillStyle = white;
      context.fillRect(-27, circleY - 7.5, 54, 15);
      centeredText('NO', 0, circleY - 21, 45, 11, white);
      centeredText('ENTRE', 0, circleY + 21, 52, 11, white);
    } else {
      const isAuthorization = definition.shape === 'authorization';
      circle(0, circleY, 37, white, isAuthorization ? '#21864a' : red, 6.5);
      context.save();
      context.translate(0, circleY);
      if (definition.shape === 'speed' || definition.icon === 'speed') {
        centeredText(config.value || '40', 0, -2, 56, 30);
        centeredText('km/h', 0, 19, 44, 10.5);
      } else if (definition.shape === 'restriction' && ['weight', 'height', 'width'].includes(definition.icon)) {
        context.save();
        context.translate(0, -6);
        drawIcon(definition.icon, ink, 42);
        context.restore();
        centeredText(config.value || definition.defaultValue || '', 0, 22, 54, 11.5);
      } else {
        drawIcon(definition.icon, ink, 48);
      }
      if (definition.shape === 'prohibition') {
        context.strokeStyle = red;
        context.lineWidth = 6.5;
        context.beginPath();
        context.moveTo(-25, -25);
        context.lineTo(25, 25);
        context.stroke();
      }
      context.restore();
    }
    const legendText = (definition.legend || '').toUpperCase();
    if (legendText) {
      const words = legendText.split(' ');
      if (words.length >= 2 && legendText.length > 12) {
        const mid = Math.ceil(words.length / 2);
        centeredText(words.slice(0, mid).join(' '), 0, 39, 80, 11.5);
        centeredText(words.slice(mid).join(' '), 0, 54, 80, 11.5);
      } else {
        centeredText(legendText, 0, 46, 82, 12.5);
      }
    }  } else if (definition.shape === 'school-pentagon') {
    const outer = [[-48, 48], [48, 48], [48, -8], [0, -48], [-48, -8]];
    const inner = [[-44, 44], [44, 44], [44, -6], [0, -43], [-44, -6]];
    drawPolygon(outer, schoolGreen, ink, 2.5);
    drawPolygon(inner, null, ink, 2.2);
    context.save();
    context.translate(0, 7);
    drawIcon(definition.icon, ink, 62);
    context.restore();
  } else if (definition.shape === 'chevron') {
    drawRoundedRect(-48, -80, 96, 160, 6, yellow, ink, 2.8);
    drawRoundedRect(-44, -76, 88, 152, 4, null, ink, 1.8);
    context.save();
    context.scale(0.9, 1.15);
    drawIcon(definition.icon, ink, 74);
    context.restore();
  } else if (definition.shape === 'warning' || definition.shape === 'work-warning') {
    const fill = definition.shape === 'work-warning'
      ? '#f58220'
      : definition.palette === 'school' ? schoolGreen : yellow;
    drawPolygon([[0, -48], [48, 0], [0, 48], [-48, 0]], fill, ink, 2.4);
    drawPolygon([[0, -43.5], [43.5, 0], [0, 43.5], [-43.5, 0]], null, ink, 2.2);
    if (['height-limit', 'width-limit', 'weight-limit'].includes(definition.icon)) {
      if (definition.icon !== 'weight-limit') drawIcon(definition.icon, ink, 58);
      const value = (config.value || definition.defaultValue || '').trim();
      const isWeight = definition.icon === 'weight-limit';
      centeredText(isWeight ? `${value} Ton` : value, 0, 1, 68, isWeight ? 16 : 17);
    } else {
      drawIcon(definition.icon, ink, 58);
    }
  } else if (definition.shape === 'no-overtake-zone') {
    drawPolygon([[-45, -32], [45, -32], [0, 46]], yellow, ink, 2.5);
    drawIcon(definition.icon, ink, 54);
  } else if (definition.shape === 'route-shield') {
    const routeColors = { national: '#c92d32', departmental: '#1767a5', provincial: '#21864a' };
    const routeColor = routeColors[config.routeClass] || routeColors.national;
    const shield = [[-40, -46], [40, -46], [36, 5], [0, 47], [-36, 5]];
    drawPolygon(shield, white, ink, 3);
    context.save();
    context.beginPath();
    shield.forEach(([x, y], index) => {
      if (index === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    });
    context.closePath();
    context.clip();
    context.fillStyle = routeColor;
    context.fillRect(-42, -46, 84, 22);
    context.restore();
    const routeParts = (config.routeCode || 'RUTA').trim().split(/\s+/);
    const routePrefix = routeParts.length > 1 ? routeParts.shift() : '';
    const routeNumber = routeParts.join(' ') || config.routeCode || 'RUTA';
    if (routePrefix) centeredText(routePrefix.toUpperCase(), 0, -35, 76, 14, white);
    centeredText(routeNumber.toUpperCase(), 0, 8, 65, 20);
  } else if (definition.shape === 'direction') {
    drawRoundedRect(-82, -45, 164, 90, 5, '#08713f', white, 2.2);
    drawRoundedRect(-78, -41, 156, 82, 3.5, null, white, 1.5);
    fittedText((config.value || 'DESTINO').toUpperCase(), -67, 0, 98, 20, white, 'left');
    context.save();
    context.translate(57, 0);
    drawIcon(definition.icon, white, 42);
    context.restore();
  } else if (definition.shape === 'emergency-green') {
    drawRoundedRect(-82, -45, 164, 90, 4, '#08713f', white, 2.2);
    drawRoundedRect(-78, -41, 156, 82, 3.5, null, white, 1.5);
    context.save();
    context.translate(-48, 0);
    drawIcon(definition.icon, white, 50);
    context.restore();
    centeredText('SALIDA DE', 28, -12, 92, 12, white);
    centeredText('EMERGENCIA', 28, 8, 92, 12, white);
  } else if (definition.shape === 'emergency-route') {
    drawPolygon([[-82, 0], [-48, -45], [82, -45], [82, 45], [-48, 45]], '#08713f', white, 2.2);
    context.save();
    context.translate(-12, -1);
    drawIcon(definition.icon, white, 50);
    context.restore();
    centeredText('150 m', 48, 27, 55, 11, white);
  } else if (['service', 'service-red', 'medical-service', 'tourism', 'work-panel'].includes(definition.shape)) {
    const background = definition.shape === 'work-panel'
      ? '#f58220'
      : definition.shape === 'tourism' ? '#7b4c24'
        : definition.shape === 'service-red' ? '#c82027' : '#08649b';
    const borderInk = definition.shape === 'work-panel' ? ink : white;
    const isSquareServiceSign = ['service', 'service-red', 'medical-service', 'tourism'].includes(definition.shape);
    const halfWidth = isSquareServiceSign ? 46 : 82;
    const halfHeight = isSquareServiceSign ? 46 : 45;
    drawRoundedRect(-halfWidth, -halfHeight, halfWidth * 2, halfHeight * 2, 4, background, borderInk, 2.2);
    drawRoundedRect(-halfWidth + 4, -halfHeight + 4, halfWidth * 2 - 8, halfHeight * 2 - 8, 2.5, null, borderInk, 1.4);
    const foreground = definition.shape === 'work-panel' ? ink : white;
    if (definition.shape === 'medical-service') {
      drawRoundedRect(-38, -38, 76, 76, 1, white, '#08649b', 1.8);
      drawIcon(definition.icon, '#c82027', 64);
    } else if (definition.shape === 'work-panel') {
      const message = (config.value || definition.defaultValue || '').toUpperCase();
      fittedCenteredText(message, -18, 0, 112, message.length > 12 ? 13 : 18, foreground);
      context.save();
      context.translate(58, 0);
      drawIcon(definition.icon === 'detour' ? 'right' : definition.icon, foreground, 42);
      context.restore();
    } else {
      drawIcon(definition.icon, foreground, isSquareServiceSign ? 66 : 54);
    }
  }

  context.restore();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  if (definition.faceImage) {
    const image = new Image();
    image.addEventListener('load', () => {
      context.clearRect(0, 0, canvas.width, canvas.height);
      let sourceX = 0;
      let sourceY = 0;
      let sourceWidth = image.naturalWidth;
      let sourceHeight = image.naturalHeight;
      if (definition.faceImageCrop) {
        const sourceCanvas = document.createElement('canvas');
        sourceCanvas.width = image.naturalWidth;
        sourceCanvas.height = image.naturalHeight;
        const sourceContext = sourceCanvas.getContext('2d');
        if (!sourceContext) throw new Error('No se pudo analizar la transparencia de la imagen de la señal.');
        sourceContext.drawImage(image, 0, 0);
        if (definition.faceImageCutout) {
          const imageData = sourceContext.getImageData(
            0,
            0,
            sourceCanvas.width,
            sourceCanvas.height
          );
          const pixels = imageData.data;
          const pixelCount = sourceCanvas.width * sourceCanvas.height;
          const isNeutral = index => {
            const offset = index * 4;
            if (pixels[offset + 3] <= 8) return false;
            const red = pixels[offset];
            const green = pixels[offset + 1];
            const blue = pixels[offset + 2];
            return Math.max(red, green, blue) - Math.min(red, green, blue) <= 42;
          };
          const visited = new Uint8Array(pixelCount);
          const queue = new Int32Array(pixelCount);
          let queueStart = 0;
          let queueEnd = 0;
          const enqueueIfBackground = index => {
            if (visited[index] || !isNeutral(index)) return;
            visited[index] = 1;
            queue[queueEnd++] = index;
          };
          for (let x = 0; x < sourceCanvas.width; x += 1) {
            enqueueIfBackground(x);
            enqueueIfBackground((sourceCanvas.height - 1) * sourceCanvas.width + x);
          }
          for (let y = 0; y < sourceCanvas.height; y += 1) {
            enqueueIfBackground(y * sourceCanvas.width);
            enqueueIfBackground(y * sourceCanvas.width + sourceCanvas.width - 1);
          }
          while (queueStart < queueEnd) {
            const index = queue[queueStart++];
            pixels[index * 4 + 3] = 0;
            const x = index % sourceCanvas.width;
            if (x > 0) enqueueIfBackground(index - 1);
            if (x + 1 < sourceCanvas.width) enqueueIfBackground(index + 1);
            if (index >= sourceCanvas.width) enqueueIfBackground(index - sourceCanvas.width);
            if (index + sourceCanvas.width < pixelCount) {
              enqueueIfBackground(index + sourceCanvas.width);
            }
          }
          sourceContext.putImageData(imageData, 0, 0);
        }
        const pixels = sourceContext.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height).data;
        let minX = sourceCanvas.width;
        let minY = sourceCanvas.height;
        let maxX = -1;
        let maxY = -1;
        for (let y = 0; y < sourceCanvas.height; y += 1) {
          for (let x = 0; x < sourceCanvas.width; x += 1) {
            if (pixels[(y * sourceCanvas.width + x) * 4 + 3] <= 8) continue;
            minX = Math.min(minX, x);
            minY = Math.min(minY, y);
            maxX = Math.max(maxX, x);
            maxY = Math.max(maxY, y);
          }
        }
        if (maxX < minX || maxY < minY) {
          const message = `La imagen de la señal no contiene píxeles visibles: ${definition.faceImage}`;
          console.error(message);
          setStatus(message);
          return;
        }
        sourceX = minX;
        sourceY = minY;
        sourceWidth = maxX - minX + 1;
        sourceHeight = maxY - minY + 1;
      }
      context.drawImage(
        image,
        sourceX,
        sourceY,
        sourceWidth,
        sourceHeight,
        0,
        0,
        canvas.width,
        canvas.height
      );
      if (definition.faceImageOverlay === 'width-limit') {
        context.save();
        context.translate(canvas.width / 2, canvas.height / 2);
        context.scale(baseRef / 100, baseRef / 100);
        drawIcon('width-limit', ink, 80);
        centeredText((config.value || definition.defaultValue || '').trim(), 0, 1, 50, 16);
        context.restore();
      } else if (definition.faceImageOverlay === 'height-limit') {
        context.save();
        context.translate(canvas.width / 2, canvas.height / 2);
        context.scale(baseRef / 100, baseRef / 100);
        drawRoundedRect(-27, -10, 54, 20, 2, yellow, null, 0);
        centeredText(`${(config.value || definition.defaultValue || '').trim()} m`, 0, 0, 50, 15, ink);
        context.restore();
      } else if (definition.faceImageOverlay === 'stop-distance') {
        context.save();
        context.translate(canvas.width / 2, canvas.height / 2);
        context.scale(baseRef / 100, baseRef / 100);
        drawPolygon([[0, -43], [43, 0], [0, 43], [-43, 0]], yellow, null, 0);
        centeredText('ALTO A', 0, -9, 54, 11, ink);
        centeredText(`${(config.value || definition.defaultValue || '').trim()} m`, 0, 9, 54, 14, ink);
        context.restore();
      } else if (definition.faceImageOverlay === 'destination-rows') {
        const green = '#006633';
        context.save();
        context.translate(canvas.width / 2, canvas.height / 2);
        context.scale(baseRef / 100, baseRef / 100);
        drawRoundedRect(-98, -38, 196, 76, 1, green, null, 0);
        context.save();
        context.translate(-66, -18);
        drawIcon('up', white, 36);
        context.restore();
        fittedText(config.value || definition.defaultValue || '', -43, -18, 130, 28, white, 'left');
        fittedText(config.value2 || definition.defaultValue2 || '', -95, 21.5, 140, 28, white, 'left');
        context.save();
        context.translate(68, 21.5);
        drawIcon('right', white, 36);
        context.restore();
        context.restore();
      } else if (definition.faceImageOverlay === 'exit-destination') {
        context.save();
        context.translate(canvas.width / 2, canvas.height / 2);
        context.scale(baseRef / 100, baseRef / 100);
        drawRoundedRect(-13, -46, 82, 20, 1, '#f4ae00', null, 0);
        fittedCenteredText(
          `SALIDA ${config.value || definition.defaultValue || ''}`,
          28,
          -36,
          79,
          21,
          ink
        );
        drawRoundedRect(-55, -19, 116, 28, 1, '#006633', null, 0);
        fittedCenteredText(config.value2 || definition.defaultValue2 || '', 0, -8, 116, 25, white);
        context.restore();
      } else if (definition.faceImageOverlay === 'distance-destinations') {
        const green = '#006633';
        context.save();
        context.translate(canvas.width / 2, canvas.height / 2);
        context.scale(baseRef / 100, baseRef / 100);
        drawRoundedRect(-136, -42, 272, 84, 1, green, null, 0);
        context.save();
        context.translate(-116, -19);
        drawIcon('up', white, 32);
        context.restore();
        fittedText(config.value || definition.defaultValue || '', -99, -19, 151, 42, white, 'left');
        fittedText(config.value2 || definition.defaultValue2 || '', 132, -19, 80, 32, white, 'right');
        fittedText(config.value3 || definition.defaultValue3 || '', -132, 20, 146, 38, white, 'left');
        fittedCenteredText(config.value4 || definition.defaultValue4 || '', 57, 20, 82, 34, white);
        context.save();
        context.translate(116, 20);
        drawIcon('right', white, 32);
        context.restore();
        context.restore();
      } else if (definition.faceImageOverlay === 'distance-rows') {
        const green = '#006633';
        context.save();
        context.translate(canvas.width / 2, canvas.height / 2);
        context.scale(baseRef / 100, baseRef / 100);
        drawRoundedRect(-106, -40, 212, 80, 1, green, null, 0);
        [
          [config.value || definition.defaultValue, -50.5, -18.5, 95, 30],
          [config.value2 || definition.defaultValue2, 50, -18.5, 90, 30],
          [config.value3 || definition.defaultValue3, -50.5, 18.5, 95, 30],
          [config.value4 || definition.defaultValue4, 50, 18.5, 90, 30]
        ].forEach(([text, x, y, width, fontSize]) => {
          fittedCenteredText(text || '', x, y, width, fontSize, white);
        });
        context.restore();
      } else if (definition.faceImageOverlay === 'legacy-directional-board-2') {
        const destinations = [
          [config.value || definition.defaultValue, -35],
          [config.value2 || definition.defaultValue2, 4]
        ];
        context.save();
        context.translate(canvas.width / 2, canvas.height / 2);
        context.scale(baseRef / 100, baseRef / 100);
        destinations.forEach(([text, y]) => {
          fittedCenteredText(text || '', 0, y, 56, 16, white);
        });
        context.restore();
      } else if ([
        'detour-text',
        'bridge-text',
        'location-text',
        'department-limit',
        'pass-altitude'
      ].includes(definition.faceImageOverlay)) {
        const drawEditableLine = (text, x, y, width, fontSize, height = 24, color = ink) => {
          drawRoundedRect(x - width / 2, y - height / 2, width, height, 1, '#ffffff', null, 0);
          fittedCenteredText(text || '', x, y, width - 2, fontSize, color);
        };
        context.save();
        context.translate(canvas.width / 2, canvas.height / 2);
        context.scale(baseRef / 100, baseRef / 100);
        if (definition.faceImageOverlay === 'detour-text') {
          drawEditableLine(config.value || definition.defaultValue, 0, 0, 100, 38, 40);
        } else if (definition.faceImageOverlay === 'bridge-text') {
          drawRoundedRect(-130, -38, 260, 76, 2, '#ffffff', null, 0);
          drawEditableLine(config.value || definition.defaultValue, 0, -16, 250, 20, 32);
          drawEditableLine(
            `Longitud: ${config.value2 || definition.defaultValue2 || ''}`,
            0,
            16,
            250,
            20,
            32
          );
        } else if (definition.faceImageOverlay === 'location-text') {
          drawEditableLine(config.value || definition.defaultValue, 0, 0, 232, 34, 42);
        } else if (definition.faceImageOverlay === 'department-limit') {
          const drawDepartment = (text, y) => {
            drawRoundedRect(12, y - 12, 90, 24, 1, '#ffffff', null, 0);
            fittedText(text || '', 13, y, 86, 16, ink, 'left');
          };
          drawDepartment(config.value || definition.defaultValue, 0);
          drawDepartment(config.value2 || definition.defaultValue2, 25);
        } else {
          drawRoundedRect(-134, -39, 268, 78, 2, '#ffffff', null, 0);
          drawEditableLine(config.value || definition.defaultValue, 0, -16, 260, 21, 30);
          drawEditableLine(
            `Altitud: ${config.value2 || definition.defaultValue2 || ''}`,
            0,
            20,
            260,
            20,
            30
          );
        }
        context.restore();
      } else if (definition.faceImageOverlay === 'speed-range') {
        const [maximum, minimum] = (config.value || definition.defaultValue || '')
          .split(/\s*[/;|]\s*/);
        context.save();
        context.translate(canvas.width / 2, canvas.height / 2);
        context.scale(baseRef / 100, baseRef / 100);
        drawRoundedRect(-27, -16, 54, 24, 1, white, null, 0);
        centeredText(maximum || '', 0, -4, 52, 23, ink);
        drawRoundedRect(-27, 18, 54, 24, 1, white, null, 0);
        centeredText(minimum || '', 0, 30, 52, 23, ink);
        context.restore();
      } else if ([
        'speed-limit-truck',
        'speed-limit-night',
        'speed-limit-reduce'
      ].includes(definition.faceImageOverlay)) {
        const value = (config.value || definition.defaultValue || '').trim();
        const isReduceSpeed = definition.faceImageOverlay === 'speed-limit-reduce';
        const y = isReduceSpeed ? 10 : -18;
        if (value) {
          context.save();
          context.translate(canvas.width / 2, canvas.height / 2);
          context.scale(baseRef / 100, baseRef / 100);
          drawRoundedRect(
            isReduceSpeed ? -40 : -29,
            isReduceSpeed ? -6 : y - 17,
            isReduceSpeed ? 80 : 58,
            isReduceSpeed ? 32 : 34,
            1,
            white,
            null,
            0
          );
          centeredText(value, 0, y, isReduceSpeed ? 76 : 56, isReduceSpeed ? 42 : 29, ink);
          context.restore();
        }
      } else if (definition.faceImageOverlay === 'route-code-national') {
        context.save();
        context.translate(canvas.width / 2, canvas.height / 2);
        context.scale(baseRef / 100, baseRef / 100);
        drawRoundedRect(-36, -20, 72, 14, 1, '#e31324', null, 0);
        centeredText(
          (config.routeName || definition.defaultRouteName || '').trim().toUpperCase(),
          0,
          -13,
          68,
          11,
          white
        );
        drawRoundedRect(-24, 10, 48, 20, 1, white, null, 0);
        centeredText(
          (config.value || definition.defaultValue || '').trim().toUpperCase(),
          0,
          20,
          44,
          18,
          ink
        );
        context.restore();
      } else if (definition.faceImageOverlay === 'route-code-regional') {
        context.save();
        context.translate(canvas.width / 2, canvas.height / 2);
        context.scale(baseRef / 100, baseRef / 100);
        drawRoundedRect(-30, -27, 60, 18, 1, white, null, 0);
        centeredText(
          (config.routeName || definition.defaultRouteName || '').trim().toUpperCase(),
          0,
          -18,
          56,
          11,
          ink
        );
        drawRoundedRect(-24, -4, 48, 18, 1, white, null, 0);
        centeredText(
          (config.value || definition.defaultValue || '').trim().toUpperCase(),
          0,
          5,
          44,
          18,
          ink
        );
        context.restore();
      } else if (definition.faceImageOverlay === 'speed-limit') {
        const value = (config.value || definition.defaultValue || '').trim();
        if (value) {
          context.save();
          context.translate(canvas.width / 2, canvas.height / 2);
          context.scale(baseRef / 100, baseRef / 100);
          drawRoundedRect(-27, -29, 54, 24, 1, white, null, 0);
          centeredText(value, 0, -17, 50, 27, ink);
          context.restore();
        }
      } else if (definition.faceImageOverlay === 'weight-per-axle') {
        const value = (config.value || definition.defaultValue || '').trim();
        if (value) {
          context.save();
          context.translate(canvas.width / 2, canvas.height / 2);
          context.scale(baseRef / 100, baseRef / 100);
          drawRoundedRect(-28, -11, 56, 16, 1, white, null, 0);
          centeredText(`${value} ton`, 0, -3, 53, 14, ink);
          context.restore();
        }
      } else if (definition.faceImageOverlay === 'weight-total') {
        const value = (config.value || definition.defaultValue || '').trim().replace(/\s*(?:t|ton(?:eladas?)?)$/i, '');
        if (value) {
          context.save();
          context.translate(canvas.width / 2, canvas.height / 2);
          context.scale(baseRef / 100, baseRef / 100);
          drawRoundedRect(-23, -30, 46, 22, 1, white, null, 0);
          centeredText(value, 0, -19, 42, 27, ink);
          context.restore();
        }
      } else if (definition.faceImageOverlay === 'length-limit') {
        const value = (config.value || definition.defaultValue || '').trim().replace(/\s*m$/i, '');
        if (value) {
          context.save();
          context.translate(canvas.width / 2, canvas.height / 2);
          context.scale(baseRef / 100, baseRef / 100);
          drawRoundedRect(-14, -11, 28, 18, 1, white, null, 0);
          centeredText(`${value} m`, 0, -2, 26, 13, ink);
          context.restore();
        }
      } else if (definition.faceImageOverlay === 'height-limit-regulatory') {
        const value = (config.value || definition.defaultValue || '').trim().replace(/\s*m$/i, '');
        if (value) {
          context.save();
          context.translate(canvas.width / 2, canvas.height / 2);
          context.scale(baseRef / 100, baseRef / 100);
          drawRoundedRect(-23, -24, 46, 20, 1, white, null, 0);
          centeredText(`${value} m`, 0, -14, 43, 16, ink);
          context.restore();
        }
      } else if (definition.faceImageOverlay === 'width-limit-regulatory') {
        const value = (config.value || definition.defaultValue || '').trim().replace(/\s*m$/i, '');
        if (value) {
          context.save();
          context.translate(canvas.width / 2, canvas.height / 2);
          context.scale(baseRef / 100, baseRef / 100);
          drawRoundedRect(-18, -25, 36, 18, 1, white, null, 0);
          centeredText(value, 0, -16, 33, 13, ink);
          context.restore();
        }
      } else if (definition.faceImageOverlay === 'information-speed') {
        const value = (config.value || definition.defaultValue || '').trim();
        if (value) {
          context.save();
          context.translate(canvas.width / 2, canvas.height / 2);
          context.scale(baseRef / 100, baseRef / 100);
          centeredText(value, 0, 0, 60, 29, '#101725');
          context.restore();
        }
      }
      texture.needsUpdate = true;
    }, { once: true });
    image.addEventListener('error', () => {
      const message = `No se pudo cargar la imagen de la señal: ${definition.faceImage}`;
      console.error(message);
      setStatus(message);
    }, { once: true });
    image.src = definition.faceImage;
  }
  return texture;
}

function getEditableInformationBoardSlots(definition, config) {
  const readValue = index => {
    const suffix = index === 1 ? '' : index;
    return String(config[`value${suffix}`] || definition[`defaultValue${suffix}`] || '');
  };
  const overlay = definition.faceImageOverlay;
  const slots = [];
  const addSlot = (text, fontSize, maxWidth) => slots.push({ text, fontSize, maxWidth });

  if (overlay === 'destination-rows') {
    addSlot(readValue(1), 28, 130);
    addSlot(readValue(2), 28, 140);
  } else if (overlay === 'exit-destination') {
    addSlot(`SALIDA ${readValue(1)}`, 21, 79);
    addSlot(readValue(2), 25, 116);
  } else if (overlay === 'distance-destinations') {
    [
      [readValue(1), 42, 151],
      [readValue(2), 32, 80],
      [readValue(3), 38, 146],
      [readValue(4), 34, 82]
    ].forEach(([text, fontSize, maxWidth]) => addSlot(text, fontSize, maxWidth));
  } else if (overlay === 'distance-rows') {
    [
      [readValue(1), 30, 95],
      [readValue(2), 30, 90],
      [readValue(3), 30, 95],
      [readValue(4), 30, 90]
    ].forEach(([text, fontSize, maxWidth]) => addSlot(text, fontSize, maxWidth));
  } else if (overlay === 'legacy-directional-board-2') {
    [readValue(1), readValue(2)].forEach(text => addSlot(text, 16, 56));
  } else if (overlay === 'detour-text') {
    addSlot(readValue(1), 38, 98);
  } else if (overlay === 'bridge-text') {
    addSlot(readValue(1), 20, 248);
    addSlot(`Longitud: ${readValue(2)}`, 20, 248);
  } else if (overlay === 'location-text') {
    addSlot(readValue(1), 34, 230);
  } else if (overlay === 'department-limit') {
    addSlot(readValue(1), 16, 86);
    addSlot(readValue(2), 16, 86);
  } else if (overlay === 'pass-altitude') {
    addSlot(readValue(1), 21, 258);
    addSlot(`Altitud: ${readValue(2)}`, 20, 258);
  } else if (definition.shape === 'direction') {
    addSlot(readValue(1).toUpperCase(), 20, 98);
  } else if (definition.shape === 'work-panel') {
    const message = readValue(1).toUpperCase();
    addSlot(message, message.length > 12 ? 13 : 18, 112);
  }

  return slots;
}

function getEditableInformationBoardSizing(definition, config, controlScale = 1) {
  const slots = getEditableInformationBoardSlots(definition, config);
  if (!slots.length) {
    return { scale: controlScale, requiresShorterText: false, isDynamic: false };
  }

  const context = document.createElement('canvas').getContext('2d');
  if (!context) throw new Error('No se pudo medir el texto del tablero informativo.');

  const textScale = THREE.MathUtils.clamp(
    Number(config.textScale) || 1,
    MIN_ROADSIDE_SIGN_SCALE,
    MAX_ROADSIDE_SIGN_SCALE
  );
  const requiredScale = slots.reduce((scale, slot) => {
    context.font = `700 ${slot.fontSize * textScale}px Arial, sans-serif`;
    return Math.max(scale, context.measureText(slot.text).width / slot.maxWidth);
  }, controlScale);
  const maximumScale = Math.max(controlScale, MAX_DYNAMIC_INFORMATION_BOARD_SCALE);

  return {
    scale: Math.max(
      controlScale,
      Math.min(requiredScale, MAX_DYNAMIC_INFORMATION_BOARD_SCALE)
    ),
    requiresShorterText: requiredScale > maximumScale,
    isDynamic: true
  };
}

function drawCatalogSign(group, definition, config, addMesh) {
  const y = config.height;
  const signZ = 0.014;
  const plateThickness = 0.018;
  const aluminumBackMaterial = new THREE.MeshStandardMaterial({
    color: 0xc2c9cf,
    roughness: 0.30,
    metalness: 0.82,
    envMapIntensity: 1.15
  });
  const railMaterial = new THREE.MeshStandardMaterial({
    color: 0x9aa4ac,
    roughness: 0.35,
    metalness: 0.80
  });
  let width = 0.78;
  let height = 0.78;
  let plateShape;

  if (definition.shape === 'stop') {
    width = 0.78;
    height = 0.78;
    plateShape = roundedPolygonShape(signOctagon(0.39), 0.016);
  } else if (definition.shape === 'yield') {
    width = 0.88;
    height = 0.84;
    plateShape = roundedPolygonShape([[-0.44, 0.31], [0.44, 0.31], [0, -0.44]], 0.032);
  } else if (['prohibition', 'restriction', 'obligation', 'authorization', 'speed'].includes(definition.shape)) {
    // Placa vertical reglamentaria MTC Perú (0.60 x 0.90 m)
    width = 0.64;
    height = 0.96;
    plateShape = roundedRectShape(width, height, 0.036);
  } else if (definition.shape === 'school-pentagon') {
    width = 0.78;
    height = 0.78;
    plateShape = roundedPolygonShape(signSchoolPentagon(0.39, 0.39), 0.022);
  } else if (definition.shape === 'information-marker') {
    width = 0.56;
    height = 0.96;
    plateShape = roundedRectShape(width, height, 0.025);
  } else if (definition.shape === 'regulatory-square') {
    width = 0.78;
    height = 0.78;
    plateShape = roundedRectShape(width, height, 0.036);
  } else if (definition.shape === 'chevron') {
    width = 0.56;
    height = 0.92;
    plateShape = roundedRectShape(width, height, 0.032);
  } else if (definition.shape === 'warning' || definition.shape === 'work-warning') {
    width = 0.96;
    height = 0.96;
    plateShape = roundedPolygonShape([[0, 0.48], [0.48, 0], [0, -0.48], [-0.48, 0]], 0.028);
  } else if (definition.shape === 'no-overtake-zone') {
    width = 0.96;
    height = 0.96;
    plateShape = roundedPolygonShape([[-0.45, 0.32], [0.45, 0.32], [0, -0.46]], 0.028);
  } else if (definition.shape === 'route-shield') {
    width = 0.72;
    height = 0.82;
    plateShape = roundedPolygonShape([[-0.36, 0.41], [0.36, 0.41], [0.32, -0.04], [0, -0.41], [-0.32, -0.04]], 0.024);
  } else if (['service', 'service-red', 'medical-service', 'tourism'].includes(definition.shape)) {
    width = 0.96;
    height = 0.96;
    plateShape = roundedRectShape(width, height, 0.04);
  } else if (definition.shape === 'emergency-route') {
    width = 1.64;
    height = 0.90;
    plateShape = roundedPolygonShape([[-0.82, 0], [-0.48, 0.45], [0.82, 0.45], [0.82, -0.45], [-0.48, -0.45]], 0.025);
  } else {
    width = ['direction', 'work-panel', 'emergency-green'].includes(definition.shape) ||
      definition.faceImageAspectRatio ? 1.56 : 1.38;
    height = definition.faceImageAspectRatio
      ? width / definition.faceImageAspectRatio
      : ['direction', 'work-panel', 'emergency-green'].includes(definition.shape) ? 0.88 : 0.82;
    plateShape = roundedRectShape(width, height, 0.04);
  }

  if (!definition.faceImageHasTransparentPanels) {
    addSignPlateExtrusion(group, plateShape, aluminumBackMaterial, y, signZ, plateThickness);
  }

  // Rieles U posteriores de aluminio (estilo 3ds Max / detalle constructivo real)
  const railSpan = Math.min(width * 0.72, 0.95);
  const railOffset = Math.min(height * 0.28, 0.24);
  [-railOffset, railOffset].forEach(dy => {
    addMesh(
      new THREE.BoxGeometry(railSpan, 0.034, 0.022),
      railMaterial,
      0,
      y + dy,
      signZ - 0.011
    );
  });

  const texture = createSignFaceTexture(definition, config);
  const faceMaterial = definition.faceImage
    ? new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      alphaTest: 0.02,
      side: THREE.FrontSide,
      toneMapped: false
    })
    : new THREE.MeshPhysicalMaterial({
      map: texture,
      roughness: 0.24,
      metalness: 0.04,
      clearcoat: 0.85,
      clearcoatRoughness: 0.14,
      reflectivity: 0.85,
      envMapIntensity: 0.95,
      transparent: true,
      alphaTest: 0.02,
      depthWrite: true,
      side: THREE.FrontSide
    });
  const face = new THREE.Mesh(new THREE.PlaneGeometry(width, height), faceMaterial);
  face.position.set(0, y, signZ + plateThickness + 0.005);
  face.renderOrder = 2;
  face.castShadow = false;
  face.receiveShadow = true;
  group.add(face);
}

const roadsideLightModelCache = new Map();

async function attachRoadsideLightModel(group, config) {
  const asset = roadsideAssetCatalog.find(item => item.value === config.type);
  if (!asset?.modelPath) return;
  let modelPromise = roadsideLightModelCache.get(asset.modelPath);
  if (!modelPromise) {
    modelPromise = loadGLTFUrl(new URL(asset.modelPath, import.meta.url).href);
    roadsideLightModelCache.set(asset.modelPath, modelPromise);
  }
  try {
    const template = await modelPromise;
    if (group.userData.disposed) return;
    const model = cloneWithSkeletons(template);
    const normalized = normalizeModel(
      model,
      config.height * (Number.parseFloat($('vertExag')?.value) || 1)
    );
    normalized.name = asset.label;
    normalized.traverse(object => {
      if (!object.isMesh) return;
      object.castShadow = true;
      object.receiveShadow = true;
    });
    group.userData.lightProceduralRoot.visible = false;
    group.userData.lightModel = normalized;
    group.add(normalized);
  } catch (error) {
    console.error(`No se pudo cargar el poste de luz "${asset.label}".`, error);
    setStatus(`No se pudo cargar el modelo "${asset.label}": ${error.message}`);
  }
}

function createRoadsideAsset(path, config, side, attachToScene = true) {
  const sideSign = roadSideSign(side);
  const sample = guardrailSampleAtStation(path, config.station);
  if (!sample) return null;
  const tangent = sample.tangent.clone().setY(0);
  if (tangent.lengthSq() < 1e-8) return null;
  tangent.normalize();
  const normal = new THREE.Vector3(-tangent.z, 0, tangent.x);
  const group = new THREE.Group();
  group.name = `${roadsideAssetDisplayLabel(config.type, config.routeClass)} ${side === 'left' ? 'izquierdo' : 'derecho'}`;
  group.userData.roadsideAssetId = config.id;
  group.userData.roadsideSide = side;
  group.userData.roadsideDirection = config.direction || 'vuelta';
  group.position.copy(sample.position).addScaledVector(normal, sideSign * config.horizontalOffset);
  group.position.y = getRoadSurfaceHeight(
    group.position.x,
    group.position.z,
    sample.position.y
  ) + config.verticalOffset;
  const directionSign = group.userData.roadsideDirection === 'ida' ? -1 : 1;
  group.rotation.y = Math.atan2(tangent.x * directionSign, tangent.z * directionSign);

  const poleMaterial = new THREE.MeshStandardMaterial({
    color: 0xb7c0c7,
    roughness: 0.28,
    metalness: 0.84,
    envMapIntensity: 1.2
  });
  const hardwareMaterial = new THREE.MeshStandardMaterial({
    color: 0x3b4248,
    roughness: 0.36,
    metalness: 0.78
  });
  const baseMaterial = new THREE.MeshStandardMaterial({
    color: 0x868a88,
    roughness: 0.88,
    metalness: 0.04
  });
  const addMesh = (geometry, material, x, y, z, target = group) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    target.add(mesh);
    return mesh;
  };
  const addAnchoredFooting = (
    zOffset = 0,
    plinthRadius = 0.2,
    flangeRadius = 0.14,
    target = group
  ) => {
    addMesh(new THREE.CylinderGeometry(plinthRadius * 0.9, plinthRadius, 0.14, 16), baseMaterial, 0, 0.07, zOffset, target);
    addMesh(new THREE.BoxGeometry(flangeRadius * 2, 0.022, flangeRadius * 2), poleMaterial, 0, 0.15, zOffset, target);
    const boltOffset = flangeRadius * 0.68;
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([bx, bz]) => {
      addMesh(new THREE.CylinderGeometry(0.014, 0.014, 0.028, 6), hardwareMaterial, bx * boltOffset, 0.172, zOffset + bz * boltOffset, target);
    });
  };

  if (isRoadsideLightType(config.type)) {
    const proceduralRoot = new THREE.Group();
    group.add(proceduralRoot);
    group.userData.lightProceduralRoot = proceduralRoot;
    const height = config.height;
    addAnchoredFooting(0, 0.24, 0.17, proceduralRoot);
    addMesh(new THREE.CylinderGeometry(0.055, 0.115, height, 16), poleMaterial, 0, height / 2, 0, proceduralRoot);
    addMesh(new THREE.CylinderGeometry(0.072, 0.078, 0.16, 16), hardwareMaterial, 0, height - 0.16, 0, proceduralRoot);
    addMesh(
      new THREE.BoxGeometry(1.22, 0.065, 0.065),
      poleMaterial,
      sideSign * 0.61,
      height - 0.14,
      0,
      proceduralRoot
    );
    const headX = sideSign * 1.18;
    addMesh(
      new THREE.BoxGeometry(0.58, 0.11, 0.30),
      hardwareMaterial,
      headX,
      height - 0.15,
      0,
      proceduralRoot
    );
    addMesh(
      new THREE.BoxGeometry(0.52, 0.025, 0.24),
      poleMaterial,
      headX,
      height - 0.09,
      0,
      proceduralRoot
    );
    addMesh(
      new THREE.BoxGeometry(0.44, 0.022, 0.22),
      new THREE.MeshBasicMaterial({ color: 0xffe9ab }),
      headX,
      height - 0.21,
      0,
      proceduralRoot
    );
    if (config.type !== 'light-procedural') {
      void attachRoadsideLightModel(group, config);
    }
  } else if (config.type === 'sign-km-marker') {
    const exposedHeight = config.height;
    const buriedDepth = 0.4;
    const textScale = THREE.MathUtils.clamp(
      Number(config.textScale) || 1,
      MIN_ROADSIDE_SIGN_SCALE,
      MAX_ROADSIDE_SIGN_SCALE
    );
    const markerGroup = new THREE.Group();
    group.add(markerGroup);
    const addMarkerMesh = (geometry, material, x, y, z) => {
      const mesh = addMesh(geometry, material, x, y, z);
      group.remove(mesh);
      markerGroup.add(mesh);
      return mesh;
    };
    const postBody = new THREE.MeshStandardMaterial({ color: 0x083f7d, roughness: 0.72, metalness: 0.03 });
    const postShape = roundedRectShape(0.25, exposedHeight + buriedDepth, 0.025);
    addSignPlateExtrusion(markerGroup, postShape, postBody, (exposedHeight - buriedDepth) / 2, -0.144, 0.14);
    const routeCode = config.routeCode?.trim() || 'Km';
    const markerDefinition = roadsideSignDefinitions.get(config.type);
    if (!markerDefinition?.faceImage) throw new Error('Falta la imagen base del hito kilométrico I-2A.');
    const markerTexture = createKilometerMarkerTexture(
      markerDefinition.faceImage,
      routeCode,
      config.value || formatKilometerMarker(config.station)
    );
    const markerFaceMaterial = new THREE.MeshBasicMaterial({
      map: markerTexture,
      toneMapped: false,
      side: THREE.FrontSide
    });
    const markerFace = addMarkerMesh(
      new THREE.PlaneGeometry(0.25, exposedHeight),
      markerFaceMaterial,
      0,
      exposedHeight / 2,
      0.026
    );
    markerFace.renderOrder = 2;
    markerFace.castShadow = false;
    markerFace.receiveShadow = false;
    markerGroup.scale.setScalar(textScale);
  } else {
    const definition = roadsideSignDefinitions.get(config.type);
    if (!definition) return null;
    const textScale = THREE.MathUtils.clamp(
      Number(config.textScale) || 1,
      MIN_ROADSIDE_SIGN_SCALE,
      MAX_ROADSIDE_SIGN_SCALE
    );
    const symbolScale = THREE.MathUtils.clamp(
      Number(config.symbolScale) || 1,
      MIN_ROADSIDE_SIGN_SCALE,
      MAX_ROADSIDE_SIGN_SCALE
    );
    const controlScale = Math.max(1, textScale, symbolScale);
    const boardSizing = getEditableInformationBoardSizing(definition, config, controlScale);
    const boardScale = boardSizing.scale;
    const postZ = -0.048;
    const postHeight = config.height + 0.36;
    addAnchoredFooting(postZ, 0.18, 0.125);
    const hasStripedSupport = ['regulatory', 'warning'].includes(definition.family);
    if (hasStripedSupport) {
      const supportBaseMaterial = new THREE.MeshStandardMaterial({
        color: 0xf3f2eb,
        roughness: 0.82,
        metalness: 0.02
      });
      const supportStripeMaterial = new THREE.MeshStandardMaterial({
        color: 0x17191a,
        roughness: 0.82,
        metalness: 0.02
      });
      const stripeHeight = config.supportZone === 'urban' ? 0.3 : 0.5;
      const radiusAt = y => 0.046 + (0.038 - 0.046) * y / postHeight;
      addMesh(
        new THREE.CylinderGeometry(0.038, 0.046, postHeight, 16),
        supportBaseMaterial,
        0,
        postHeight / 2,
        postZ
      );
      for (let bandBottom = 0, bandIndex = 0;
        bandBottom < postHeight;
        bandIndex += 1, bandBottom += stripeHeight) {
        if (bandIndex % 2 !== 0) continue;
        const bandHeight = Math.min(stripeHeight, postHeight - bandBottom);
        const bandTop = bandBottom + bandHeight;
        addMesh(
          new THREE.CylinderGeometry(
            radiusAt(bandTop) + 0.0006,
            radiusAt(bandBottom) + 0.0006,
            bandHeight,
            16
          ),
          supportStripeMaterial,
          0,
          bandBottom + bandHeight / 2,
          postZ
        );
      }
    } else {
      addMesh(
        new THREE.CylinderGeometry(0.038, 0.046, postHeight, 16),
        poleMaterial,
        0,
        postHeight / 2,
        postZ
      );
    }
    addMesh(new THREE.CylinderGeometry(0.044, 0.044, 0.022, 16), hardwareMaterial, 0, postHeight + 0.01, postZ);
    const boardHeight = definition.faceImageAspectRatio
      ? 1.56 / definition.faceImageAspectRatio
      : 0.88;
    const mountScale = boardSizing.isDynamic ? boardScale : 1;
    const clampOffset = boardSizing.isDynamic
      ? Math.min(boardHeight * 0.28, 0.24) * boardScale
      : definition.shape === 'warning' ? 0.24 : 0.22;
    [-clampOffset, clampOffset].forEach(dy => {
      addMesh(
        new THREE.CylinderGeometry(0.050 * mountScale, 0.050 * mountScale, 0.045 * mountScale, 16),
        hardwareMaterial,
        0,
        config.height + dy,
        postZ
      );
      addMesh(
        new THREE.BoxGeometry(0.06 * mountScale, 0.04 * mountScale, 0.04 * mountScale),
        hardwareMaterial,
        0,
        config.height + dy,
        postZ + 0.03
      );
      addMesh(
        new THREE.CylinderGeometry(0.012 * mountScale, 0.012 * mountScale, 0.02 * mountScale, 6),
        poleMaterial,
        0,
        config.height + dy,
        postZ - 0.052
      ).rotation.x = Math.PI / 2;
    });
    const signGroup = new THREE.Group();
    group.add(signGroup);
    const addSignMesh = (geometry, material, x, y, z) => {
      const mesh = addMesh(geometry, material, x, y, z);
      group.remove(mesh);
      signGroup.add(mesh);
      return mesh;
    };
    drawCatalogSign(signGroup, definition, {
      ...config,
      textScale: textScale / boardScale,
      symbolScale: symbolScale / boardScale
    }, addSignMesh);
    signGroup.scale.setScalar(boardScale);
    signGroup.position.y = config.height * (1 - boardScale);
  }
  if (attachToScene) scene.add(group);
  return group;
}

function disposeRoadsideAssetGroup(group) {
  group.userData.disposed = true;
  scene.remove(group);
  group.traverse(object => {
    if (!object.isMesh) return;
    object.geometry?.dispose();
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    materials.forEach(material => {
      material?.map?.dispose();
      material?.dispose();
    });
  });
}

function clearRoadsideAssets() {
  roadsideAssetGroups.forEach(disposeRoadsideAssetGroup);
  roadsideAssetGroups = [];
}

function loadRoadsideAssetEditor(config) {
  selectRoadsideAssetType(config.type);
  updateRoadsideAssetHeight();
  $('roadsideSupportZone').value = config.supportZone || 'rural';
  $('roadsideAssetStation').value = config.station.toFixed(2);
  $('roadsideAssetSide').value = config.side;
  $('roadsideAssetDirection').value = config.direction || 'vuelta';
  $('roadsideAssetDirectionRow').hidden = isRoadsideLightType(config.type);
  $('roadsideAssetHeight').value = config.height;
  $('roadsideAssetCount').value = '1';
  $('roadsideAssetSpacing').value = '40';
  $('roadsideAssetOffsetHorizontal').value = config.horizontalOffset;
  $('roadsideAssetOffsetVertical').value = config.verticalOffset;
  $('roadsideAssetValue').value = config.value ||
    roadsideSignDefinitions.get(config.type)?.defaultValue || '';
  [2, 3, 4].forEach(index => {
    $('roadsideAssetValue' + index).value = config['value' + index] ||
      roadsideSignDefinitions.get(config.type)?.['defaultValue' + index] || '';
  });
  $('roadsideAssetValue').dataset.userSet = config.automaticKilometerValue ? 'false' : 'true';
  $('roadsideAssetRouteName').value = config.routeName ||
    roadsideSignDefinitions.get(config.type)?.defaultRouteName || '';
  syncKilometerMarkerValue();
  $('roadsideAssetRouteClass').value = config.routeClass || 'national';
  $('roadsideAssetRouteCode').value = config.routeCode || '';
  $('roadsideAssetTextScale').value = Math.round((config.textScale || 1) * 100);
  $('roadsideAssetSymbolScale').value = Math.round((config.symbolScale || 1) * 100);
  $('roadsideAssetStation').dataset.userSet = 'true';
  $('roadsideAssetOffsetHorizontal').dataset.userSet = 'true';
  $('roadsideAssetDetails').open = true;
  $('btnUpdateRoadsideAsset').hidden = false;
  const selectedType = $('selectedRoadsideAssetType');
  selectedType.replaceChildren(...roadsideAssetOptionGroups());
  selectedType.value = config.type;
  $('selectedRoadsideAssetStation').value = config.station;
  $('selectedRoadsideAssetSide').value = config.side;
  $('selectedRoadsideAssetDirection').value = config.direction || 'vuelta';
  $('selectedRoadsideAssetDirectionRow').hidden = isRoadsideLightType(config.type);
  $('selectedRoadsideAssetHeight').min = $('roadsideAssetHeight').min;
  $('selectedRoadsideAssetHeight').max = $('roadsideAssetHeight').max;
  $('selectedRoadsideAssetHeight').value = config.height;
  $('selectedRoadsideAssetOffsetHorizontal').value = config.horizontalOffset;
  $('selectedRoadsideAssetOffsetVertical').value = config.verticalOffset;
  syncSelectedRoadsideAssetValueEditor(roadsideSignDefinitions.get(config.type), {
    value: $('roadsideAssetValue').value,
    value2: $('roadsideAssetValue2').value,
    value3: $('roadsideAssetValue3').value,
    value4: $('roadsideAssetValue4').value,
    routeName: $('roadsideAssetRouteName').value
  }, true);
}

function applySelectedRoadsideAssetProperties() {
  const assetId = selectedObject?.userData?.roadsideAssetId;
  if (assetId === undefined) {
    setStatus('Selecciona un poste o una señal antes de guardar sus propiedades.');
    return;
  }
  $('roadsideAssetType').value = $('selectedRoadsideAssetType').value;
  updateRoadsideAssetHeight();
  $('roadsideAssetStation').value = $('selectedRoadsideAssetStation').value;
  $('roadsideAssetSide').value = $('selectedRoadsideAssetSide').value;
  $('roadsideAssetDirection').value = $('selectedRoadsideAssetDirection').value;
  $('roadsideAssetHeight').value = $('selectedRoadsideAssetHeight').value;
  $('roadsideAssetOffsetHorizontal').value = $('selectedRoadsideAssetOffsetHorizontal').value;
  $('roadsideAssetOffsetVertical').value = $('selectedRoadsideAssetOffsetVertical').value;
  [1, 2, 3, 4].forEach(index => {
    const suffix = index === 1 ? '' : index;
    if (!$(`selectedRoadsideAssetValue${suffix}Row`).hidden) {
      $(`roadsideAssetValue${suffix}`).value =
        $(`selectedRoadsideAssetValue${suffix}`).value.trim();
    }
  });
  if (!$('selectedRoadsideAssetValueRow').hidden) {
    $('roadsideAssetValue').dataset.userSet = 'true';
  }
  if (!$('selectedRoadsideAssetRouteNameRow').hidden) {
    $('roadsideAssetRouteName').value = $('selectedRoadsideAssetRouteName').value.trim();
  }
  $('roadsideAssetStation').dataset.userSet = 'true';
  $('roadsideAssetOffsetHorizontal').dataset.userSet = 'true';
  updateSelectedRoadsideAssetConfig();
}

function renderRoadsideAssetConfigList() {
  const list = $('roadsideAssetConfigList');
  if (!list) return;
  list.replaceChildren();
  if (!roadsideAssetConfigs.length) {
    list.textContent = 'Sin postes ni señales agregados.';
    return;
  }
  roadsideAssetConfigs.forEach(config => {
    const row = document.createElement('div');
    row.className = 'roadside-asset-config-row';
    const verticalOffset = config.verticalOffset >= 0
      ? `+${config.verticalOffset.toFixed(2)}`
      : config.verticalOffset.toFixed(2);
    const sideLabel = config.side === 'both'
      ? 'ambos lados'
      : config.side === 'left' ? 'lado izquierdo' : 'lado derecho';
    const directionLabel = isRoadsideLightType(config.type)
      ? ''
      : `; sentido ${config.direction || 'vuelta'}`;
    const description = document.createElement('span');
    const editableValues = [config.value, config.value2, config.value3, config.value4]
      .filter(Boolean)
      .join(' / ');
    const displayValue = config.type === 'sign-speed-limit' && config.value
      ? `${config.value} km/h`
      : editableValues;
    const valueLabel = displayValue ? `; ${displayValue}` : '';
    const definition = roadsideSignDefinitions.get(config.type);
    const routeNameLabel = definition?.routeNameLabel && config.routeName
      ? `; ${config.routeName}`
      : '';
    const routeLabel = config.type === 'sign-km-marker' || config.type === 'sign-route-marker'
      ? `; red ${roadsideRouteClassLabels[config.routeClass] || roadsideRouteClassLabels.national}${config.routeCode ? `, ruta ${config.routeCode}` : ''}`
      : '';
    const supportStripeLabel = ['regulatory', 'warning'].includes(definition?.family)
      ? `; franjas ${config.supportZone === 'urban' ? '0,30 m urbana' : '0,50 m rural'}`
      : '';
    const sizeLabel = isRoadsideLightType(config.type)
      ? ''
      : `; letras ${Math.round((config.textScale || 1) * 100)}%, símbolos ${Math.round((config.symbolScale || 1) * 100)}%`;
    description.textContent = `${roadsideAssetDisplayLabel(config.type, config.routeClass)}${routeNameLabel}${valueLabel}${routeLabel}${supportStripeLabel}; ${config.station.toFixed(2)} m; ${sideLabel}${directionLabel}; H ${config.horizontalOffset.toFixed(2)} m; V ${verticalOffset} m; altura ${config.height.toFixed(2)} m${sizeLabel}`;
    const actions = document.createElement('div');
    actions.className = 'roadside-asset-actions';
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.textContent = 'Editar';
    edit.addEventListener('click', () => {
      const group = roadsideAssetGroups.find(item => item.userData.roadsideAssetId === config.id);
      if (!group) {
        setStatus('No se encontró el elemento en la escena para editarlo.');
        return;
      }
      enableOrbitMode(true);
      selectObject(group);
      fitCameraToObject(group);
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Quitar';
    remove.addEventListener('click', () => {
      if (selectedObject?.userData?.roadsideAssetId === config.id) clearSelection();
      const before = roadsideAssetConfigs.map(item => ({ ...item }));
      roadsideAssetConfigs = roadsideAssetConfigs.filter(item => item.id !== config.id);
      renderRoadsideAssetConfigList();
      rebuildRoadsideAssets(activePath);
      pushSnapshotUndo('quitar elemento de vía', before, roadsideAssetConfigs, snapshot => {
        roadsideAssetConfigs = snapshot;
        renderRoadsideAssetConfigList();
        rebuildRoadsideAssets(activePath);
      });
    });
    actions.append(edit, remove);
    row.append(description, actions);
    list.append(row);
  });
}

function rebuildRoadsideAssets(path) {
  if (selectedObject?.userData?.roadsideAssetId !== undefined) clearSelection();
  clearRoadsideAssets();
  renderRoadsideAssetConfigList();
  if (!path || path.length < 2) return;
  const stationInput = $('roadsideAssetStation');
  const horizontalOffsetInput = $('roadsideAssetOffsetHorizontal');
  if (stationInput?.dataset.userSet !== 'true') {
    stationInput.value = Number.isFinite(path[0].station) ? path[0].station.toFixed(2) : '0';
  }
  syncKilometerMarkerValue();
  if (horizontalOffsetInput?.dataset.userSet !== 'true') {
    horizontalOffsetInput.value = (
      Math.max(Number.parseFloat($('corrWidth')?.value || '12') / 2, 1.5) + 0.65
    ).toFixed(2);
  }
  roadsideAssetConfigs.forEach(config => {
    if (config.side === 'left' || config.side === 'both') {
      const group = createRoadsideAsset(path, config, 'left');
      if (group) roadsideAssetGroups.push(group);
    }
    if (config.side === 'right' || config.side === 'both') {
      const group = createRoadsideAsset(path, config, 'right');
      if (group) roadsideAssetGroups.push(group);
    }
  });
  updateRoadsideAssetDirectionVisibility();
}

function updateRoadsideAssetDirectionVisibility() {
  const filter = $('roadsideDirectionFilter')?.value || 'both';
  roadsideAssetGroups.forEach(group => {
    const config = roadsideAssetConfigs.find(item => item.id === group.userData.roadsideAssetId);
    if (!config) {
      group.visible = false;
      return;
    }
    group.visible = isRoadsideLightType(config.type) || filter === 'both' ||
      (config.direction || 'vuelta') === filter;
  });
  const selectedConfig = roadsideAssetConfigs.find(
    item => item.id === selectedObject?.userData?.roadsideAssetId
  );
  if (selectedConfig && !isRoadsideLightType(selectedConfig.type) && filter !== 'both' &&
      (selectedConfig.direction || 'vuelta') !== filter) clearSelection();
}

function addRoadsideAssetConfig() {
  saveRoadsideAssetConfig();
}

function updateSelectedRoadsideAssetConfig() {
  const configId = selectedObject?.userData?.roadsideAssetId;
  if (configId === undefined) {
    setStatus('Selecciona un poste o una señal antes de actualizarlo.');
    return;
  }
  saveRoadsideAssetConfig(configId);
}

function saveRoadsideAssetConfig(configId = null) {
  if (activePath.length < 2) {
    setStatus('Carga un alineamiento antes de agregar postes o señales.');
    return;
  }
  const existingConfigIndex = configId === null
    ? -1
    : roadsideAssetConfigs.findIndex(config => config.id === configId);
  if (configId !== null && existingConfigIndex < 0) {
    setStatus('No se encontró la configuración del poste o señal seleccionado.');
    return;
  }
  const existingConfig = existingConfigIndex >= 0
    ? roadsideAssetConfigs[existingConfigIndex]
    : null;
  const type = $('roadsideAssetType').value;
  const station = Number.parseFloat($('roadsideAssetStation').value);
  const height = Number.parseFloat($('roadsideAssetHeight').value);
  const horizontalOffset = Number.parseFloat($('roadsideAssetOffsetHorizontal').value);
  const verticalOffset = Number.parseFloat($('roadsideAssetOffsetVertical').value);
  const side = $('roadsideAssetSide').value;
  const definition = roadsideSignDefinitions.get(type);
  const isLight = isRoadsideLightType(type);
  const valueInput = $('roadsideAssetValue');
  const value = type === 'sign-km-marker' && valueInput.dataset.userSet !== 'true' && Number.isFinite(station)
    ? formatKilometerMarker(station)
    : valueInput.value.trim();
  const extraValues = [2, 3, 4].map(index =>
    $(`roadsideAssetValue${index}`).value.trim()
  );
  const routeName = definition?.routeNameLabel
    ? $('roadsideAssetRouteName').value.trim()
    : '';
  const routeClass = $('roadsideAssetRouteClass').value;
  const routeCode = $('roadsideAssetRouteCode').value.trim();
  const supportZone = $('roadsideSupportZone').value;
  const count = isLight && configId === null
    ? Number.parseInt($('roadsideAssetCount').value, 10)
    : 1;
  const spacing = isLight ? Number.parseFloat($('roadsideAssetSpacing').value) : 0;
  const textScalePercent = isLight ? 100 : Number.parseFloat($('roadsideAssetTextScale').value);
  const symbolScalePercent = isLight ? 100 : Number.parseFloat($('roadsideAssetSymbolScale').value);
  const isKilometerMarker = type === 'sign-km-marker';
  const minimumHeight = isLight ? 3 : 1;
  const maximumHeight = isLight ? 20 : isKilometerMarker ? 1.5 : 8;
  if (!roadsideAssetLabels[type] || (!isLight && !definition) || !Number.isFinite(station)) {
    setStatus('Indica una progresiva válida dentro del alineamiento.');
    return;
  }
  if (!Number.isInteger(count) || count < 1 || count > 100) {
    setStatus('La cantidad debe estar entre 1 y 100 elementos.');
    return;
  }
  if (isLight && (!Number.isFinite(spacing) || spacing < 5 || spacing > 1000)) {
    setStatus('La separación entre postes de luz debe estar entre 5 y 1000 m.');
    return;
  }
  if (!Number.isFinite(textScalePercent) || textScalePercent < MIN_ROADSIDE_SIGN_SCALE * 100 || textScalePercent > MAX_ROADSIDE_SIGN_SCALE * 100 ||
      !Number.isFinite(symbolScalePercent) || symbolScalePercent < MIN_ROADSIDE_SIGN_SCALE * 100 || symbolScalePercent > MAX_ROADSIDE_SIGN_SCALE * 100) {
    setStatus(`El tamaño de letras y símbolos debe estar entre ${MIN_ROADSIDE_SIGN_SCALE * 100}% y ${MAX_ROADSIDE_SIGN_SCALE * 100}%.`);
    return;
  }
  const stations = Array.from({ length: count }, (_, index) => station + index * spacing);
  if (stations.some(itemStation => !pathProgressAtStation(activePath, itemStation))) {
    setStatus('La progresiva y la cantidad deben quedar dentro del alineamiento cargado.');
    return;
  }
  for (let index = 1; index <= 4; index += 1) {
    const suffix = index === 1 ? '' : index;
    const label = definition?.[`valueLabel${suffix}`];
    const fieldValue = index === 1 ? value : extraValues[index - 2];
    if (label && !fieldValue) {
      setStatus(`Completa el campo "${label}".`);
      return;
    }
  }
  if (definition?.routeNameLabel && !routeName) {
    setStatus(`Completa el campo "${definition.routeNameLabel}".`);
    return;
  }
  if (type === 'sign-speed-limit' && (!/^\d{1,3}$/.test(value) || Number(value) < 10 || Number(value) > 120 || Number(value) % 10 !== 0)) {
    setStatus('El límite de velocidad debe ser un múltiplo de 10 entre 10 y 120 km/h, según el Manual MTC.');
    return;
  }
  if (['sign-speed-control-highway', 'sign-speed-control-segment'].includes(type) &&
      (!/^\d{1,3}$/.test(value) || Number(value) < 1)) {
    setStatus('Ingresa una velocidad numérica en km/h para el control del tramo.');
    return;
  }
  if (type === 'legacy-r-30-1' && !/^\d{1,3}\s*[/;|]\s*\d{1,3}$/.test(value)) {
    setStatus('Ingresa la velocidad máxima y mínima, separadas por “/”.');
    return;
  }
  if ([
    'legacy-r-30-2',
    'legacy-r-30-3',
    'legacy-r-30-4'
  ].includes(type) && !/^\d{1,3}$/.test(value)) {
    setStatus('Ingresa un valor numérico de velocidad en km/h.');
    return;
  }
  if (!Number.isFinite(height) || height < minimumHeight || height > maximumHeight) {
    setStatus(`La altura debe estar entre ${minimumHeight} y ${maximumHeight} m para este elemento.`);
    return;
  }
  if (!Number.isFinite(horizontalOffset) || horizontalOffset < 0 || horizontalOffset > 50) {
    setStatus('El desplazamiento horizontal debe estar entre 0 y 50 m desde el eje.');
    return;
  }
  if (!Number.isFinite(verticalOffset) || verticalOffset < -10 || verticalOffset > 10) {
    setStatus('El desplazamiento vertical debe estar entre -10 y 10 m desde el eje.');
    return;
  }
  const controlScale = Math.max(1, textScalePercent / 100, symbolScalePercent / 100);
  const boardSizing = definition
    ? getEditableInformationBoardSizing(definition, {
      value,
      value2: extraValues[0],
      value3: extraValues[1],
      value4: extraValues[2],
      textScale: textScalePercent / 100
    }, controlScale)
    : { requiresShorterText: false };
  const automaticKilometerValue = isKilometerMarker && valueInput.dataset.userSet !== 'true';
  const before = roadsideAssetConfigs.map(item => ({ ...item }));
  const addedConfigs = stations.map(itemStation => ({
    id: existingConfig ? existingConfig.id : nextRoadsideAssetId++,
    type,
    station: itemStation,
    height,
    horizontalOffset,
    verticalOffset,
    side,
    direction: isLight ? null : $('roadsideAssetDirection').value,
    value: isKilometerMarker && automaticKilometerValue ? formatKilometerMarker(itemStation) : value,
    value2: extraValues[0],
    value3: extraValues[1],
    value4: extraValues[2],
    routeName,
    automaticKilometerValue,
    routeClass,
    routeCode,
    supportZone,
    textScale: textScalePercent / 100,
    symbolScale: symbolScalePercent / 100
  }));
  const addedIds = new Set(addedConfigs.map(config => config.id));
  if (existingConfig) roadsideAssetConfigs.splice(existingConfigIndex, 1, addedConfigs[0]);
  else roadsideAssetConfigs.push(...addedConfigs);
  renderRoadsideAssetConfigList();
  rebuildRoadsideAssets(activePath);
  const expectedGroupCount = addedConfigs.length * (side === 'both' ? 2 : 1);
  const createdGroupCount = roadsideAssetGroups.filter(group =>
    addedIds.has(group.userData.roadsideAssetId)
  ).length;
  if (createdGroupCount !== expectedGroupCount) {
    roadsideAssetConfigs = before;
    rebuildRoadsideAssets(activePath);
    setStatus('No se pudieron proyectar todos los postes o señales. Revisa la progresiva y la geometría del alineamiento.');
    return;
  }
  pushSnapshotUndo(
    existingConfig ? 'editar elemento de vía' : 'agregar elemento de vía',
    before,
    roadsideAssetConfigs,
    snapshot => {
      roadsideAssetConfigs = snapshot;
      renderRoadsideAssetConfigList();
      rebuildRoadsideAssets(activePath);
    }
  );
  const sideLabel = side === 'both'
    ? 'ambos lados'
    : side === 'left' ? 'lado izquierdo' : 'lado derecho';
  const speedLabel = type === 'sign-speed-limit' ? ` (${value} km/h)` : '';
  const quantityLabel = existingConfig
    ? `${roadsideAssetDisplayLabel(type, routeClass)}${speedLabel} actualizado en ${station.toFixed(2)} m`
    : isLight
      ? `${count} poste${count === 1 ? '' : 's'} de luz desde ${station.toFixed(2)} m, separados ${spacing.toFixed(2)} m`
      : `${roadsideAssetDisplayLabel(type, routeClass)}${speedLabel} agregado en ${station.toFixed(2)} m`;
  const boardWarning = boardSizing.requiresShorterText
    ? ' El texto supera el límite de ampliación; acórtalo para conservar la legibilidad.'
    : '';
  setStatus(`${quantityLabel}, ${sideLabel}; H ${horizontalOffset.toFixed(2)} m, V ${verticalOffset.toFixed(2)} m, altura ${height.toFixed(2)} m.${boardWarning}`);
  if (existingConfig) {
    const updatedGroup = roadsideAssetGroups.find(group =>
      group.userData.roadsideAssetId === existingConfig.id
    );
    if (updatedGroup) selectObject(updatedGroup);
  }
}

// ---------- Corredor vial realista ----------
let corridorMesh = null;
let corridorFrequencySourceSurface = null;
let corridorGapUnderlay = null;
let sidewalkMeshes = [];
let markingMesh = null;
let manualRoadMarkingMesh = null;
let manualRoadMarkingConfigs = [];
let nextManualRoadMarkingId = 1;
let manualRoadMarkingPathCache = { path: null, points: [] };
const manualRoadMarkingTextures = new Map();
let roadMarkingOffsets = {};
let legacyRoadMarkingOffsets = { center: 0, left: 0, right: 0 };
let corridorComponents = [];
let selectedCorridorComponentId = null;
let selectedCorridorComponentKeys = new Set();
const corridorComponentVisibility = new Map();
const corridorMaterialAssignments = new Map();
const corridorMaterialColorOverrides = new Map();
const deletedCorridorComponentKeys = new Set();
let preserveLoadedCorridorPresentation = false;
const undoHistory = [];
const redoHistory = [];
const maxHistoryEntries = 100;
let applyingHistory = false;
let corridorMaterialAlignment = null;
let subassemblyDefinitions = [];
let selectedSubassemblyId = null;
let subassemblySequence = 0;
const subassemblyHistorySnapshots = new Map();

function pushUndoAction(action) {
  if (applyingHistory) return;
  undoHistory.push(action);
  if (undoHistory.length > maxHistoryEntries) {
    undoHistory.shift().discard?.();
  }
  redoHistory.forEach(item => item.discard?.());
  redoHistory.length = 0;
}

function resetApplicationHistory() {
  [...undoHistory, ...redoHistory].forEach(action => action.discard?.());
  undoHistory.length = 0;
  redoHistory.length = 0;
  pendingCameraHistory = null;
}

function pushSnapshotUndo(label, before, after, restore) {
  const beforeSnapshot = JSON.parse(JSON.stringify(before));
  const afterSnapshot = JSON.parse(JSON.stringify(after));
  if (JSON.stringify(beforeSnapshot) === JSON.stringify(afterSnapshot)) return;
  const baselineKey = activeElementBaselineKey;
  const restoreSnapshot = snapshot => {
    if (baselineKey && activeElementBaselineKey !== baselineKey) {
      const record = corridorBaselines.find(item => item.key === baselineKey);
      if (record) selectCorridorBaseline(record, { announce: false });
    }
    restore(snapshot);
    if (baselineKey) saveActiveElementConfiguration();
  };
  pushUndoAction({
    label,
    undo: () => restoreSnapshot(JSON.parse(JSON.stringify(beforeSnapshot))),
    redo: () => restoreSnapshot(JSON.parse(JSON.stringify(afterSnapshot)))
  });
}

function undoApplicationAction() {
  const action = undoHistory.pop();
  if (!action) {
    setStatus('No hay acciones para deshacer.');
    return;
  }
  applyingHistory = true;
  try {
    action.undo();
    redoHistory.push(action);
    setStatus(`Deshecho: ${action.label}.`);
  } catch (error) {
    undoHistory.push(action);
    setStatus(`No se pudo deshacer "${action.label}": ${error.message}`);
  } finally {
    applyingHistory = false;
  }
}

function redoApplicationAction() {
  const action = redoHistory.pop();
  if (!action) {
    setStatus('No hay acciones para rehacer.');
    return;
  }
  applyingHistory = true;
  try {
    action.redo();
    undoHistory.push(action);
    setStatus(`Rehecho: ${action.label}.`);
  } catch (error) {
    redoHistory.push(action);
    setStatus(`No se pudo rehacer "${action.label}": ${error.message}`);
  } finally {
    applyingHistory = false;
  }
}

function applyCorridorComponentDeletions(deletionKeys, entries, deleted) {
  const hadAsphalt = corridorComponents.some(component => component.key === 'asphalt');
  deletionKeys.forEach(key => {
    if (deleted) deletedCorridorComponentKeys.add(key);
    else deletedCorridorComponentKeys.delete(key);
  });
  const components = new Set(entries.map(entry => entry.component));
  if (deleted) {
    entries.forEach(({ component }) => scene.remove(component.mesh));
    corridorComponents = corridorComponents.filter(component => !components.has(component));
  } else {
    entries.slice().sort((a, b) => a.index - b.index).forEach(({ component, index }) => {
      corridorComponents.splice(Math.min(index, corridorComponents.length), 0, component);
      scene.add(component.mesh);
    });
  }
  renderCorridorComponentControls();
  const hasAsphalt = corridorComponents.some(component => component.key === 'asphalt');
  if (hadAsphalt !== hasAsphalt) rebuildRoadMarkings();
  else updateCorridorVisibility();
}

function isCorridorComponentVisible(key) {
  if (corridorComponentVisibility.has(key)) return corridorComponentVisibility.get(key);
  return true;
}

function corridorComponentDeletionKey(component) {
  return `${component.key}\u0000${normalizeCorridorMaterialName(component.label)}`;
}

function disposeCorridorComponent(component) {
  scene.remove(component.mesh);
  resetCorridorComponentMaterial(component.mesh);
  component.mesh.geometry?.dispose();
  if (Array.isArray(component.mesh.material)) {
    component.mesh.material.forEach(material => material.dispose());
  } else {
    component.mesh.material?.dispose();
  }
}

function disposeCorridorGapUnderlay(mesh = corridorGapUnderlay) {
  if (!mesh) return;
  scene.remove(mesh);
  const untrimmedGeometry = mesh.userData.untrimmedGeometry;
  mesh.geometry?.dispose();
  if (untrimmedGeometry && untrimmedGeometry !== mesh.geometry) untrimmedGeometry.dispose();
  if (Array.isArray(mesh.material)) mesh.material.forEach(material => material.dispose());
  else mesh.material?.dispose();
  if (mesh === corridorGapUnderlay) corridorGapUnderlay = null;
}

function updateCorridorGapUnderlay(alignment, origin, showComponents) {
  const source = terrainMesh;
  if (!source || source.userData.source !== 'LandXML TIN' ||
    !/corredor|corridor/i.test(source.name || '')) {
    disposeCorridorGapUnderlay();
    return;
  }
  if (!showComponents) {
    if (corridorGapUnderlay) corridorGapUnderlay.visible = false;
    return;
  }

  const slopeComponents = corridorComponents.filter(component =>
    isTerrainSlopeComponent(component) && isCorridorComponentVisible(component.key)
  );
  const signature = slopeComponents
    .map(component => component.mesh.uuid)
    .sort()
    .join('|');
  if (corridorGapUnderlay?.userData.slopeTrimSignature === signature) {
    corridorGapUnderlay.visible = true;
    return;
  }

  disposeCorridorGapUnderlay();
  const originalGeometry = source.userData.untrimmedGeometry || source.geometry;
  const underlay = source.clone();
  underlay.geometry = originalGeometry.clone();
  delete underlay.userData.untrimmedGeometry;
  underlay.material = Array.isArray(source.material)
    ? source.material.map(material => material.clone())
    : source.material.clone();

  const clippedTriangles = trimSurfaceMeshToRoad(underlay, alignment, origin, slopeComponents);
  if (!clippedTriangles) {
    disposeCorridorGapUnderlay(underlay);
    return;
  }
  const untrimmedGeometry = underlay.userData.untrimmedGeometry;
  if (untrimmedGeometry && untrimmedGeometry !== underlay.geometry) untrimmedGeometry.dispose();
  delete underlay.userData.untrimmedGeometry;
  underlay.name = `${source.name} - respaldo de huecos`;
  underlay.userData.source = 'LandXML Corridor Gap Underlay';
  underlay.userData.slopeTrimSignature = signature;
  underlay.visible = true;
  underlay.castShadow = false;
  underlay.receiveShadow = true;
  underlay.renderOrder = 0;
  scene.add(underlay);
  corridorGapUnderlay = underlay;
}

function deleteCorridorComponentGroup(component) {
  const deletionKeys = Array.from(component.deletionKeys);
  const deletionKeySet = new Set(deletionKeys);
  const removed = corridorComponents
    .map((item, index) => ({ component: item, index }))
    .filter(entry => deletionKeySet.has(corridorComponentDeletionKey(entry.component)));
  if (!removed.length) return;
  if (selectedObject && removed.some(({ component: item }) =>
    item.mesh === selectedObject || item.mesh.getObjectById(selectedObject.id) === selectedObject
  )) clearSelection();
  if (selectedCorridorComponentKeys.size && removed.some(({ component: item }) =>
    selectedCorridorComponentKeys.has(item.key)
  )) clearCorridorComponentSelection();
  const label = component.label;
  let groupDeleted = true;
  applyCorridorComponentDeletions(deletionKeys, removed, true);
  pushUndoAction({
    label: `eliminar ${label}`,
    undo: () => {
      applyCorridorComponentDeletions(deletionKeys, removed, false);
      groupDeleted = false;
    },
    redo: () => {
      applyCorridorComponentDeletions(deletionKeys, removed, true);
      groupDeleted = true;
    },
    invalidatesOnCorridorRebuild: true,
    discard: () => {
      if (groupDeleted) removed.forEach(({ component: item }) => disposeCorridorComponent(item));
    }
  });
  setStatus(`${label} eliminado del corredor. Ctrl+Z para deshacer.`);
}

function isTerrainSlopeComponent(component) {
  const styleKey = component.mesh?.userData?.slopeStyleKey || component.key;
  return styleKey === 'cut-slope' || styleKey === 'fill-slope';
}

function trimCorridorSlopesToRoad(alignment, origin, components = corridorComponents) {
  const slopeComponents = components.filter(component =>
    component.mesh?.isMesh &&
    isTerrainSlopeComponent(component) &&
    !component.mesh.userData.roadOverlapTrimApplied
  );
  if (!slopeComponents.length) return;
  const roadFootprint = roadFootprintIndex(alignment, origin, 4, 0.15);
  if (!roadFootprint.triangles.length) return;
  slopeComponents.forEach(component => {
    const mesh = component.mesh;
    trimSurfaceMeshToRoad(mesh, alignment, origin, [], roadFootprint);
    const untrimmedGeometry = mesh.userData.untrimmedGeometry;
    if (untrimmedGeometry && untrimmedGeometry !== mesh.geometry) {
      untrimmedGeometry.dispose();
      delete mesh.userData.untrimmedGeometry;
    }
  });
}

function combinedRoadFootprint(alignments, origin) {
  const triangles = alignments.flatMap(alignment =>
    roadFootprintIndex(alignment, origin, 4, 0.15).triangles
  );
  const candidateBuffer = [];
  return {
    triangles,
    candidates(minX, maxX, minZ, maxZ) {
      candidateBuffer.length = 0;
      triangles.forEach((triangle, index) => {
        if (triangle.maxX < minX - 1e-8 || triangle.minX > maxX + 1e-8 ||
          triangle.maxZ < minZ - 1e-8 || triangle.minZ > maxZ + 1e-8) return;
        candidateBuffer.push(index);
      });
      return candidateBuffer;
    }
  };
}

function trimBenchComponentsAtIntersections(alignment, origin, components = corridorComponents) {
  const otherAlignments = Array.from(new Set(
    corridorBaselines
      .map(record => record.alignment)
      .filter(candidate => candidate && candidate !== alignment)
  ));
  if (!otherAlignments.length) return 0;
  const intersectionFootprint = combinedRoadFootprint(otherAlignments, origin);
  if (!intersectionFootprint.triangles.length) return 0;
  let trimmedCount = 0;
  components
    .filter(component =>
      component.mesh?.isMesh &&
      component.key === 'bench' &&
      !component.mesh.userData.intersectionTrimApplied
    )
    .forEach(component => {
      const removed = trimSurfaceMeshToRoad(
        component.mesh,
        alignment,
        origin,
        [],
        intersectionFootprint
      );
      component.mesh.userData.intersectionTrimApplied = true;
      if (removed > 0) trimmedCount += removed;
    });
  return trimmedCount;
}

function trimTerrainForVisibleCorridorSlopes(mesh, alignment, origin, showComponents) {
  const slopeComponents = showComponents
    ? corridorComponents.filter(component =>
      isTerrainSlopeComponent(component) && isCorridorComponentVisible(component.key)
    )
    : [];
  const signature = slopeComponents
    .map(component => component.mesh.uuid)
    .sort()
    .join('|');
  if (mesh.userData.slopeTrimSignature === signature) return;
  trimSurfaceMeshToRoad(mesh, alignment, origin, slopeComponents);
  mesh.userData.slopeTrimSignature = signature;
}

function clearCorridorComponents() {
  clearCorridorComponentSelection();
  disposeCorridorGapUnderlay();
  [undoHistory, redoHistory].forEach(history => {
    for (let index = history.length - 1; index >= 0; index--) {
      if (!history[index].invalidatesOnCorridorRebuild) continue;
      history.splice(index, 1)[0].discard?.();
    }
  });
  corridorComponents.forEach(disposeCorridorComponent);
  corridorComponents = [];
  renderCorridorComponentControls();
}

function normalizeCorridorMaterialName(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase()
    .replace(/^(?:link|point|shape):\s*/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function canonicalCorridorSlopeName(value) {
  const slopeStyle = corridorSlopeStyleKey(value);
  if (slopeStyle === 'fill-slope') {
    return 'Talud de Relleno';
  }
  if (slopeStyle === 'cut-slope') {
    return 'Talud de Corte';
  }
  return null;
}

function canonicalCorridorComponentName(value) {
  return canonicalCorridorSlopeName(value) || value;
}

const corridorMaterialPresetCache = new Map();

function inferCorridorMaterialPreset(componentLabel) {
  const name = normalizeCorridorMaterialName(String(componentLabel || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2'));
  if (corridorMaterialPresetCache.has(name)) return corridorMaterialPresetCache.get(name);
  const preset = inferCorridorMaterialPresetFromName(name);
  corridorMaterialPresetCache.set(name, preset);
  return preset;
}

function inferCorridorMaterialPresetFromName(name) {
  if (!name) return 'original';
  if (corridorSlopeStyleKey(name)) return 'earth';
  const paddedName = ` ${name} `;
  const namedPresets = corridorMaterialPresets
    .filter(preset => preset.key !== 'original')
    .flatMap(preset => [preset.label, preset.key].map(value => ({
      key: preset.key,
      phrase: normalizeCorridorMaterialName(value)
    })))
    .filter(item => item.phrase);
  const exactMatch = namedPresets.find(item => item.phrase === name);
  if (exactMatch) return exactMatch.key;
  const namedMatch = namedPresets
    .filter(item => paddedName.includes(` ${item.phrase} `))
    .sort((a, b) => b.phrase.length - a.phrase.length)[0];
  if (namedMatch) return namedMatch.key;

  if (/\b(pavimento rigido|pavimento de concreto rigido|rigid pavement|rigid concrete pavement|pcc pavement)\b/.test(name)) {
    return 'rigid-pavement';
  }
  if (/\b(pavimento semirrigido|pavimento semi rigido|semi rigid pavement|semirigid pavement)\b/.test(name)) {
    return 'concrete-pavement';
  }

  if (/\b(asfalto envejecido|asfalto deteriorado|worn asphalt|weathered asphalt)\b/.test(name)) return 'asphalt-weathered';
  if (/\b(grava (?:de )?rio|river gravel|river pebbles)\b/.test(name)) return 'river-gravel';
  if (/\b(grava compactada|compacted gravel|ripio compactado)\b/.test(name)) return 'compacted-gravel';
  if (/\b(grava arenosa|sandy gravel)\b/.test(name)) return 'sandy-gravel';
  if (/\b(arena|sand)\b/.test(name)) return 'sand';
  if (/\b(material propio|mat propio|own material)\b/.test(name)) return 'own-material';
  if (/\b(material (?:de )?prestamo|mat prestamo|borrow material)\b/.test(name)) return 'borrow-material';
  if (/\b(subrasante|subgrade|sub grade)\b/.test(name)) return 'subgrade';
  if (/\b(subbase|sub base)\b/.test(name)) return 'subbase';
  if (/\b(base granular|road base|\bbase\b)\b/.test(name)) return 'base';
  const hasGabionName = /\b(gavion(?:es)?|gabion(?:s)?)\b/.test(name);
  const hasGabionMeshName = /\b(malla|alambre|mesh|wire)\b/.test(name);
  if ((hasGabionName && hasGabionMeshName) ||
      /\b(malla galvanizada|galvanized mesh|alambre galvanizado|galvanized wire)\b/.test(name)) {
    return 'gabion-mesh';
  }
  if (hasGabionName) return 'gabion-cage';
  if (/\b(enrocado|riprap|escollera|rockfill)\b/.test(name)) return 'riprap';
  if (/\btop\b/.test(name) && /\b(carril|eje|hombro|hd|hi)\b/.test(name)) return 'asphalt';
  if (/\bdatum\b/.test(name) && /\b(carril|eje|hombro|hd|hi)\b/.test(name)) return 'afirmado';
  if (/\b(flujo|agua|water|rio|river|arroyo|quebrada|stream)\b/.test(name)) return 'water';
  if (/\b(asfalto|asphalt|bitumen)\b/.test(name)) return 'asphalt';
  if (/\bsub[\s-]*base\b/.test(name)) return 'aggregate';
  if (/\b(base|base granular|road base)\b/.test(name)) return 'base';
  if (/\b(cuneta|gutter|ditch)\b/.test(name)) return 'concrete';
  if (/\b(material propio|material prestamo|material de prestamo|borrow|corte|relleno|hinge|daylight|tc|tr|fill slope|slope fill|cut slope|slope cut|sub[\s-]*rasante|subgrade|soil|suelo|tierra)\b/.test(name)) {
    return 'earth';
  }
  if (/\b(muro|corona|talon|zapata|footing|foundation)\b/.test(name)) return 'concrete';
  if (/\b(hombro)\b/.test(name)) return 'asphalt';
  if (/\b(banqueta|berm|bench)\b/.test(name)) return 'grass';

  const relatedNames = [
    { key: 'subbase', names: ['subbase', 'sub base', 'sub-base granular'] },
    { key: 'base', names: ['base granular', 'base de pavimento', 'road base', 'base'] },
    { key: 'asphalt-weathered', names: ['asfalto envejecido', 'asfalto deteriorado', 'worn asphalt', 'weathered asphalt'] },
    { key: 'asphalt-new', names: ['asfalto nuevo', 'asfalto fresco', 'new asphalt', 'fresh asphalt'] },
    { key: 'asphalt-floor', names: ['asfalto industrial', 'asphalt floor', 'piso asfaltico'] },
    { key: 'asphalt-snow', names: ['asfalto nevado', 'asphalt snow', 'asphalt with snow'] },
    { key: 'concrete-floor', names: ['concreto pulido', 'concreto industrial', 'concrete floor', 'polished concrete'] },
    { key: 'concrete-painted', names: ['concreto pintado', 'painted concrete'] },
    { key: 'concrete-moss', names: ['concreto con musgo', 'concreto musgoso', 'mossy concrete', 'concrete moss'] },
    { key: 'concrete-debris', names: ['concreto con escombros', 'concreto demolido', 'concrete debris'] },
    { key: 'concrete-gravel', names: ['concreto con grava', 'gravel embedded concrete', 'gravel concrete'] },
    { key: 'concrete-rock', names: ['concreto con roca', 'rock embedded concrete', 'concrete rock'] },
    { key: 'concrete-terrazzo', names: ['terrazzo', 'terrazo'] },
    { key: 'concrete-stone', names: ['concreto piedra natural', 'concrete stone', 'losas de concreto'] },
    { key: 'grass-ground', names: ['terreno con cesped', 'grass ground', 'cesped terreno'] },
    { key: 'plaster', names: ['pared estucada', 'plaster wall', 'revoque'] },
    { key: 'stucco', names: ['estuco blanco', 'white stucco', 'stucco'] },
    { key: 'red-soil', names: ['suelo rojo', 'barro rojo', 'red dirt', 'red soil'] },
    { key: 'mossy-cobblestone', names: ['adoquin musgoso', 'mossy cobblestone'] },
    { key: 'sandy-gravel-2', names: ['grava arenosa gruesa', 'coarse sandy gravel'] },
    { key: 'coast-sand', names: ['arena costera', 'coast sand', 'playa'] },
    { key: 'bicolour-gravel', names: ['grava bicolor', 'bicolour gravel'] },
    { key: 'pebble-floor', names: ['piso de piedras multicolor', 'piedras multicolor', 'pebble floor'] },
    { key: 'rock-tile', names: ['piso de losa de roca', 'rock tile', 'losa de roca'] },
    { key: 'river-pebbles', names: ['cantos rodados', 'river pebbles', 'grava seca rio'] },
    { key: 'shell-gravel', names: ['grava con conchas', 'shell gravel', 'piso con conchas'] },
    { key: 'snow-floor', names: ['nieve', 'snow floor', 'piso nevado'] },
    { key: 'pool-mosaic', names: ['pool tile', 'mosaico', 'mosaic', 'azulejo piscina'] },
    { key: 'black-earth', names: ['tierra negra', 'black soil', 'blackearth', 'topsoil'] },
    { key: 'red-earth', names: ['tierra roja', 'red soil', 'red earth', 'laterite'] },
    { key: 'metallic-paint', names: ['metallic paint', 'pintura metalica', 'metallic finish'] },
    { key: 'asphalt', names: ['asphalt', 'asfalto', 'bitumen', 'pavimento asfaltico', 'asfaltico', 'pave'] },
    { key: 'concrete', names: ['concrete', 'concreto', 'hormigon', 'horm', 'cemento', 'cement', 'conc'] },
    { key: 'water', names: ['agua', 'water', 'rio', 'river', 'stream', 'piscina'] },
    { key: 'ceramic', names: ['ceramica', 'ceramic', 'azulejo', 'tile'] },
    { key: 'glazing', names: ['acristalamiento', 'glazing', 'ventana', 'window'] },
    { key: 'masonry', names: ['mamposteria', 'masonry'] },
    { key: 'mirror', names: ['espejo', 'mirror'] },
    { key: 'metal', names: ['metal', 'aluminio', 'aluminum', 'cobre', 'copper', 'bronce', 'bronze'] },
    { key: 'plastic', names: ['plastico', 'plastic', 'pvc', 'polymer'] },
    { key: 'solid-glass', names: ['vidrio', 'vidrio solido', 'solid glass', 'glass'] },
    { key: 'stone', names: ['piedra', 'stone'] },
    { key: 'cobblestone', names: ['adoquin', 'empedrado', 'cobblestone', 'chancado'] },
    { key: 'concrete-pavers', names: ['adoquin de concreto', 'concrete pavers', 'pavers'] },
    { key: 'brick-pavement', names: ['emboquillado', 'adoquin de ladrillo', 'brick pavement', 'pavimento de ladrillo'] },
    { key: 'stone-wall', names: ['piedra de muro', 'muro de piedra', 'stone wall', 'mamposteria de piedra'] },
    { key: 'concrete-pavement', names: ['pavimento semirrigido', 'pavimento de concreto', 'concrete pavement', 'loseta de concreto'] },
    { key: 'rigid-pavement', names: ['pavimento rigido de concreto', 'pavimento de concreto rigido', 'jointed plain concrete pavement', 'pcc pavement'] },
    { key: 'clay-roof-tiles', names: ['teja', 'tejas', 'enchape ceramico', 'clay tile', 'roof tile'] },
    { key: 'wall-paint', names: ['pintura de muro', 'wall paint'] },
    { key: 'wood', names: ['madera', 'wood', 'timber'] },
    { key: 'aggregate', names: ['grava', 'gravel', 'aggregate', 'agregado', 'granular', 'subbase granular', 'subbase'] },
    { key: 'river-gravel', names: ['grava de rio', 'grava rio', 'river gravel', 'river pebbles'] },
    { key: 'compacted-gravel', names: ['grava compactada', 'compacted gravel', 'ripio compactado'] },
    { key: 'sandy-gravel', names: ['grava arenosa', 'sandy gravel'] },
    { key: 'sand', names: ['arena', 'sand'] },
    { key: 'afirmado', names: ['afirmado', 'base granular', 'road base'] },
    { key: 'natural-soil', names: ['suelo natural', 'natural soil'] },
    { key: 'subgrade', names: ['subrasante', 'subgrade', 'sub grade'] },
    { key: 'earth', names: ['tierra', 'earth', 'soil', 'suelo', 'relleno', 'talud de corte', 'talud de relleno', 'corte', 'arcilla', 'clay'] },
    { key: 'brick', names: ['ladrillo', 'brick'] },
    { key: 'solado', names: ['solado'] },
    { key: 'steel', names: ['acero', 'steel'] },
    { key: 'grass', names: ['cesped', 'grass', 'hierba', 'pasto', 'vegetacion'] },
    { key: 'rock', names: ['roca', 'rock'] }
  ];
  const relatedMatch = relatedNames
    .flatMap(item => item.names.map(value => ({
      key: item.key,
      phrase: normalizeCorridorMaterialName(value)
    })))
    .filter(item => item.phrase && paddedName.includes(` ${item.phrase} `))
    .sort((a, b) => b.phrase.length - a.phrase.length)[0];
  return relatedMatch?.key || 'original';
}

function captureCorridorMaterialAssignments(keys) {
  return new Map(Array.from(keys, key => [key, corridorMaterialAssignments.get(key)]));
}

function captureCorridorMaterialColorOverrides(keys) {
  return new Map(Array.from(keys, key => [key, corridorMaterialColorOverrides.get(key)]));
}

function applyCorridorComponentMaterial(component, materialKey) {
  applyCorridorMaterialPreset(component.mesh, materialKey);
  const colorOverride = corridorMaterialColorOverrides.get(component.key);
  if (!colorOverride) return;

  if (materialKey === 'original') {
    const material = component.mesh.material;
    component.mesh.material = Array.isArray(material)
      ? material.map(item => item?.clone?.() || item)
      : material?.clone?.() || material;
  }
  const materials = Array.isArray(component.mesh.material)
    ? component.mesh.material
    : [component.mesh.material];
  materials.forEach(material => {
    const color = material?.color?.isColor
      ? material.color
      : material?.uniforms?.color?.value;
    if (color?.isColor) color.set(colorOverride);
  });
}

function restoreCorridorMaterialAssignments(snapshot) {
  snapshot.forEach((materialKey, key) => {
    if (materialKey === undefined) corridorMaterialAssignments.delete(key);
    else corridorMaterialAssignments.set(key, materialKey);
  });
  const affectedKeys = new Set(snapshot.keys());
  corridorComponents
    .filter(component => affectedKeys.has(component.key))
    .forEach(component => {
      const materialKey = corridorMaterialAssignments.get(component.key)
        ?? inferCorridorMaterialPreset(component.label);
      applyCorridorComponentMaterial(component, materialKey);
    });
  refreshFrequencyCorridorSurfaceMaterials(affectedKeys);
  renderCorridorComponentControls();
}

function restoreCorridorMaterialColorOverrides(snapshot) {
  snapshot.forEach((color, key) => {
    if (color === undefined) corridorMaterialColorOverrides.delete(key);
    else corridorMaterialColorOverrides.set(key, color);
  });
  const affectedKeys = new Set(snapshot.keys());
  corridorComponents
    .filter(component => affectedKeys.has(component.key))
    .forEach(component => {
      const materialKey = corridorMaterialAssignments.get(component.key)
        ?? inferCorridorMaterialPreset(component.label);
      applyCorridorComponentMaterial(component, materialKey);
    });
  refreshFrequencyCorridorSurfaceMaterials(affectedKeys);
  renderCorridorComponentControls();
}

function materialSnapshotsMatch(first, second) {
  if (first.size !== second.size) return false;
  for (const [key, value] of first) {
    if (second.get(key) !== value) return false;
  }
  return true;
}

function renderCorridorComponentControls() {
  const list = $('corridorComponentList');
  const summary = $('corridorComponentSummary');
  if (!list || !summary) return;
  const search = $('corridorComponentSearch');
  const searchTerm = search?.value.trim().toLocaleLowerCase() || '';
  const previousRoot = list.querySelector('.corridor-tree-root');
  const previousCategoryOpenState = new Map(
    Array.from(list.querySelectorAll('.corridor-tree-category')).map(categoryNode => [
      categoryNode.querySelector('.corridor-tree-category-name')?.textContent,
      categoryNode.open
    ])
  );
  list.replaceChildren();
  renderCorridorMaterialLibrary();
  const groups = new Map();
  corridorComponents.forEach(component => {
    if (component.mesh.userData.subassemblyId) return;
    const type = component.mesh.userData.codeType || 'Shape';
    const category = type === 'Point' ? 'Points'
      : type === 'Link' ? 'Links'
        : 'Shapes';
    if (!groups.has(category)) groups.set(category, new Map());
    const elements = groups.get(category);
    const sourceLabel = component.label.replace(/^(?:Link|Point|Shape):\s*/i, '').trim();
    const labelText = canonicalCorridorComponentName(sourceLabel);
    const canonicalKey = normalizeCorridorMaterialName(labelText);
    if (!elements.has(canonicalKey)) {
      elements.set(canonicalKey, {
        ...component,
        label: labelText,
        type,
        sectionCount: 0,
        componentCount: 0,
        keys: new Set(),
        deletionKeys: new Set()
      });
    }
    const element = elements.get(canonicalKey);
    element.keys.add(component.key);
    element.deletionKeys.add(corridorComponentDeletionKey(component));
    element.sectionCount += component.sectionCount || 0;
    element.componentCount++;
    element.affectsTerrainSlope = element.affectsTerrainSlope || isTerrainSlopeComponent(component);
  });
  const elementCount = Array.from(groups.values()).reduce((count, elements) => count + elements.size, 0);
  summary.textContent = elementCount
    ? `Explorador del corredor (${elementCount})`
    : 'Componentes del corredor';
  if (!elementCount) {
    list.textContent = 'El archivo no contiene capas de componentes reconocibles.';
    return;
  }

  const root = document.createElement('details');
  root.className = 'corridor-tree-root';
  root.open = previousRoot ? previousRoot.open : true;
  const rootSummary = document.createElement('summary');
  rootSummary.className = 'corridor-tree-root-label';
  rootSummary.textContent = activeAlignment?.name || 'Alineamiento';
  root.append(rootSummary);

  const categoryOrder = ['Points', 'Links', 'Shapes'];
  categoryOrder.forEach(category => {
    const elements = groups.get(category);
    if (!elements) return;

    const categoryNode = document.createElement('details');
    categoryNode.className = 'corridor-tree-category';
    categoryNode.open = previousCategoryOpenState.has(category)
      ? previousCategoryOpenState.get(category)
      : !searchTerm;
    const categorySummary = document.createElement('summary');
    const categoryName = document.createElement('span');
    categoryName.className = 'corridor-tree-category-name';
    categoryName.textContent = category;
    const categoryCount = document.createElement('span');
    categoryCount.className = 'corridor-tree-count';
    categoryCount.textContent = String(elements.size);
    categorySummary.append(categoryName, categoryCount);
    categoryNode.append(categorySummary);

    const actions = document.createElement('div');
    actions.className = 'corridor-tree-actions';
    [
      { label: 'Seleccionar todo', visible: true },
      { label: 'Deseleccionar todo', visible: false }
    ].forEach(action => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = action.label;
      button.setAttribute('aria-label', `${action.label} en ${category}`);
      button.addEventListener('click', () => {
        elements.forEach(component => {
          component.keys.forEach(key => corridorComponentVisibility.set(key, action.visible));
        });
        updateCorridorVisibility(
          Array.from(elements.values()).some(component => component.affectsTerrainSlope)
        );
        renderCorridorComponentControls();
      });
      actions.append(button);
    });
    categoryNode.append(actions);

    const items = document.createElement('div');
    items.className = 'corridor-tree-items';
    elements.forEach(component => {
      const labelText = component.label.replace(/^(?:Link|Point|Shape):\s*/i, '');
      if (searchTerm && !labelText.toLocaleLowerCase().includes(searchTerm)) return;

      const row = document.createElement('div');
      row.className = 'corridor-component-row';
      const toggle = document.createElement('label');
      toggle.className = 'corridor-component-toggle';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = Array.from(component.keys).every(key => isCorridorComponentVisible(key));
      checkbox.setAttribute('aria-label', `Mostrar ${category}: ${labelText}`);
      checkbox.addEventListener('change', () => {
        component.keys.forEach(key => corridorComponentVisibility.set(key, checkbox.checked));
        updateCorridorVisibility(component.affectsTerrainSlope);
      });
      const swatch = document.createElement('span');
      swatch.className = 'corridor-component-swatch';
      const manualMaterialKey = Array.from(component.keys)
        .map(key => corridorMaterialAssignments.get(key))
        .find(key => key !== undefined);
      const suggestedMaterialKey = inferCorridorMaterialPreset(component.label);
      const materialKey = manualMaterialKey ?? suggestedMaterialKey;
      const materialPreset = corridorMaterialPresets.find(item => item.key === materialKey);
      let colorOverride = Array.from(component.keys)
        .map(key => corridorMaterialColorOverrides.get(key))
        .find(color => color !== undefined);
      const presetColor = key => {
        const preset = corridorMaterialPresets.find(item => item.key === key);
        const color = key === 'original' ? component.color : preset?.color;
        return `#${Number(color ?? 0x8b949e).toString(16).padStart(6, '0').slice(-6)}`;
      };
      swatch.style.backgroundColor = colorOverride || presetColor(materialKey);
      const name = document.createElement('span');
      name.className = 'corridor-tree-element-name';
      name.textContent = labelText;
      name.title = labelText;
      const count = document.createElement('span');
      count.className = 'corridor-tree-element-count';
      count.textContent = category === 'Points'
        ? `${component.sectionCount} pts`
        : `${component.componentCount} tramos`;
      toggle.append(checkbox, swatch);
      const selectionId = corridorExplorerSelectionId(category, labelText);
      const selectButton = document.createElement('button');
      selectButton.type = 'button';
      selectButton.className = 'corridor-component-select';
      selectButton.setAttribute('aria-label', `Seleccionar y enfocar ${category}: ${labelText}`);
      selectButton.setAttribute('aria-pressed', String(selectedCorridorComponentId === selectionId));
      selectButton.dataset.selectionId = selectionId;
      selectButton.title = `Seleccionar y enfocar ${labelText} en la vista 3D`;
      const focusIcon = document.createElement('span');
      focusIcon.className = 'corridor-component-focus-icon';
      focusIcon.setAttribute('aria-hidden', 'true');
      focusIcon.textContent = '⌖';
      selectButton.append(name, count, focusIcon);
      selectButton.addEventListener('click', () => {
        focusCorridorComponentGroup(component, category, selectionId);
      });
      const itemHeader = document.createElement('div');
      itemHeader.className = 'corridor-tree-item-header';
      itemHeader.append(toggle, selectButton);
      const deleteButton = document.createElement('button');
      deleteButton.type = 'button';
      deleteButton.className = 'corridor-component-delete';
      deleteButton.textContent = 'Eliminar';
      deleteButton.setAttribute('aria-label', `Eliminar ${category}: ${labelText}`);
      deleteButton.addEventListener('click', () => deleteCorridorComponentGroup(component));
      itemHeader.append(deleteButton);

      const materialSelect = document.createElement('select');
      materialSelect.className = 'corridor-component-material';
      materialSelect.setAttribute('aria-label', `Material para ${category}: ${labelText}`);
      const materialControls = document.createElement('div');
      materialControls.className = 'corridor-component-material-controls';
      materialSelect.title = manualMaterialKey
        ? 'Material asignado manualmente a este elemento'
        : materialKey === 'original'
          ? 'No se encontró una coincidencia; se conserva el material original'
          : `Material sugerido por el nombre del código: ${materialPreset.label}`;
      const renderedMaterialKeys = new Set();
      const renderedMaterialLabels = new Set();
      corridorMaterialPresets.forEach(preset => {
        const normalizedLabel = preset.label
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLocaleLowerCase()
          .replace(/\s*[\/\-]\s*/g, ' ')
          .replace(/[^a-z0-9]+/g, ' ')
          .trim();
        if (renderedMaterialKeys.has(preset.key) || renderedMaterialLabels.has(normalizedLabel)) return;
        renderedMaterialKeys.add(preset.key);
        renderedMaterialLabels.add(normalizedLabel);
        const option = document.createElement('option');
        option.value = preset.key;
        option.textContent = preset.label;
        materialSelect.append(option);
      });
      materialSelect.value = materialKey;
      const materialColorRow = document.createElement('label');
      materialColorRow.className = 'corridor-component-material-color';
      materialColorRow.textContent = 'Color:';
      const materialColor = document.createElement('input');
      materialColor.type = 'color';
      materialColor.className = 'corridor-component-color';
      materialColor.value = colorOverride || presetColor(materialKey);
      materialColor.setAttribute('aria-label', `Color de ${category}: ${labelText}`);
      materialColor.title = `Personalizar el color de ${labelText}`;
      materialColorRow.append(materialColor);
      materialSelect.addEventListener('change', () => {
        const materialKey = materialSelect.value;
        const before = captureCorridorMaterialAssignments(component.keys);
        const after = new Map(Array.from(component.keys, key => [key, materialKey]));
        component.keys.forEach(key => corridorMaterialAssignments.set(key, materialKey));
        corridorComponents
          .filter(item => component.keys.has(item.key))
          .forEach(item => applyCorridorComponentMaterial(item, materialKey));
        refreshFrequencyCorridorSurfaceMaterials(component.keys);
        materialSelect.title = 'Material asignado manualmente a este elemento';
        const selectedPreset = corridorMaterialPresets.find(item => item.key === materialKey);
        colorOverride = Array.from(component.keys)
          .map(key => corridorMaterialColorOverrides.get(key))
          .find(color => color !== undefined);
        const baseColor = materialKey === 'original'
          ? component.color
          : selectedPreset?.color;
        const colorValue = colorOverride ||
          `#${Number(baseColor ?? 0x8b949e).toString(16).padStart(6, '0').slice(-6)}`;
        materialColor.value = colorValue;
        swatch.style.backgroundColor = colorValue;
        renderCorridorMaterialLibrary();
        if (!materialSnapshotsMatch(before, after)) {
          pushUndoAction({
            label: `cambiar material de ${labelText}`,
            undo: () => restoreCorridorMaterialAssignments(before),
            redo: () => restoreCorridorMaterialAssignments(after)
          });
        }
      });
      materialColor.addEventListener('change', () => {
        const before = captureCorridorMaterialColorOverrides(component.keys);
        const color = materialColor.value.toLowerCase();
        component.keys.forEach(key => corridorMaterialColorOverrides.set(key, color));
        corridorComponents
          .filter(item => component.keys.has(item.key))
          .forEach(item => {
            const assignedKey = corridorMaterialAssignments.get(item.key)
              ?? inferCorridorMaterialPreset(item.label);
            applyCorridorComponentMaterial(item, assignedKey);
          });
        refreshFrequencyCorridorSurfaceMaterials(component.keys);
        colorOverride = color;
        swatch.style.backgroundColor = color;
        renderCorridorMaterialLibrary();
        const after = captureCorridorMaterialColorOverrides(component.keys);
        if (!materialSnapshotsMatch(before, after)) {
          pushUndoAction({
            label: `cambiar color de ${labelText}`,
            undo: () => restoreCorridorMaterialColorOverrides(before),
            redo: () => restoreCorridorMaterialColorOverrides(after)
          });
        }
      });
      materialControls.append(materialSelect, materialColorRow);
      row.append(itemHeader, materialControls);
      items.append(row);
    });

    if (items.childElementCount > 0) {
      categoryNode.append(items);
      root.append(categoryNode);
    }
  });
  if (!root.querySelector('.corridor-tree-category')) {
    const empty = document.createElement('div');
    empty.className = 'corridor-tree-empty';
    empty.textContent = 'No hay elementos que coincidan con la búsqueda.';
    root.append(empty);
  }
  list.append(root);
}

function renderCorridorMaterialLibrary() {
  const library = $('corridorMaterialLibrary');
  if (!library) return;
  library.replaceChildren();
  const detectedMaterialKeys = new Set(corridorComponents.map(component =>
    corridorMaterialAssignments.get(component.key) ?? inferCorridorMaterialPreset(component.label)
  ));
  if (!detectedMaterialKeys.size) {
    library.textContent = 'Carga un corredor para detectar sus materiales.';
    return;
  }
  const renderedMaterialKeys = new Set();
  const renderedMaterialLabels = new Set();
  corridorMaterialPresets.forEach(preset => {
    if (!detectedMaterialKeys.has(preset.key)) return;
    const normalizedLabel = preset.label
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLocaleLowerCase()
      .replace(/\s*[\/\-]\s*/g, ' ')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    if (renderedMaterialKeys.has(preset.key) || renderedMaterialLabels.has(normalizedLabel)) return;
    renderedMaterialKeys.add(preset.key);
    renderedMaterialLabels.add(normalizedLabel);
    const item = document.createElement('span');
    item.className = 'corridor-material-option';
    const swatch = document.createElement('span');
    swatch.className = 'corridor-material-swatch';
    const colorOverride = corridorComponents
      .filter(component => (corridorMaterialAssignments.get(component.key)
        ?? inferCorridorMaterialPreset(component.label)) === preset.key)
      .map(component => corridorMaterialColorOverrides.get(component.key))
      .find(color => color !== undefined);
    swatch.style.backgroundColor = colorOverride ||
      `#${preset.color.toString(16).padStart(6, '0')}`;
    const label = document.createElement('span');
    label.textContent = preset.label;
    item.append(swatch, label);
    library.append(item);
  });
}

$('corridorComponentSearch')?.addEventListener('input', renderCorridorComponentControls);
renderCorridorMaterialLibrary();

function currentSubassemblyDefinition() {
  return subassemblyDefinitions.find(definition => definition.id === selectedSubassemblyId) || null;
}

function makeSubassemblyId(prefix) {
  const suffix = window.crypto?.randomUUID
    ? window.crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${suffix}`;
}

function setSubassemblyStatus(message) {
  $('subassemblyComposerStatus').textContent = message;
  setStatus(message);
}

function shapePointIds(definition, linkIds) {
  const selectedLinks = definition.links.filter(link => linkIds.includes(link.id));
  if (selectedLinks.length < 3) return null;
  const pointIds = [selectedLinks[0].fromPointId, selectedLinks[0].toPointId];
  for (const link of selectedLinks.slice(1)) {
    const previous = pointIds[pointIds.length - 1];
    if (link.fromPointId === previous) pointIds.push(link.toPointId);
    else if (link.toPointId === previous) pointIds.push(link.fromPointId);
    else return null;
  }
  if (pointIds[pointIds.length - 1] !== pointIds[0]) return null;
  const contourIds = pointIds.slice(0, -1);
  const pointsById = new Map(definition.points.map(point => [point.id, point]));
  const area = contourIds.reduce((sum, id, index) => {
    const point = pointsById.get(id);
    const next = pointsById.get(contourIds[(index + 1) % contourIds.length]);
    return sum + point.x * next.y - next.x * point.y;
  }, 0) / 2;
  return Math.abs(area) > 0.0001 ? contourIds : null;
}

function createComposerField(labelText, type, value, onChange, limits = {}) {
  const label = document.createElement('label');
  label.className = 'subassembly-field';
  const title = document.createElement('span');
  title.textContent = labelText;
  const input = document.createElement('input');
  input.type = type;
  input.value = String(value);
  if (type === 'number') {
    input.min = String(limits.min ?? -100);
    input.max = String(limits.max ?? 100);
    input.step = String(limits.step ?? 0.1);
  } else {
    input.maxLength = 48;
  }
  input.addEventListener('change', () => {
    const nextValue = type === 'number' ? input.valueAsNumber : input.value.trim();
    if (type === 'number' && !Number.isFinite(nextValue)) {
      input.value = String(value);
      setSubassemblyStatus(`El valor de "${labelText}" debe ser numérico.`);
      return;
    }
    onChange(nextValue);
  });
  label.append(title, input);
  return label;
}

function createComposerSelect(labelText, options, selectedValue, onChange) {
  const label = document.createElement('label');
  label.className = 'subassembly-field';
  const title = document.createElement('span');
  title.textContent = labelText;
  const select = document.createElement('select');
  options.forEach(optionData => {
    const option = document.createElement('option');
    option.value = optionData.value;
    option.textContent = optionData.label;
    select.append(option);
  });
  select.value = selectedValue;
  select.addEventListener('change', () => onChange(select.value));
  label.append(title, select);
  return label;
}

function finishSubassemblyEdit(definition, message, refreshList = true) {
  const before = subassemblyHistorySnapshots.get(definition.id);
  const after = JSON.parse(JSON.stringify(definition));
  if (before && JSON.stringify(before) !== JSON.stringify(after)) {
    pushSnapshotUndo(`editar ${definition.name}`, before, after, snapshot => {
      restoreSubassemblyDefinition(definition.id, snapshot);
    });
  }
  renderSubassemblyPreview(definition);
  if (definition.applied) rebuildAppliedSubassemblyComponents();
  if (refreshList) renderSubassemblyComposer();
  subassemblyHistorySnapshots.set(definition.id, after);
  setSubassemblyStatus(message);
}

function restoreSubassemblyDefinition(definitionId, snapshot) {
  const definition = subassemblyDefinitions.find(item => item.id === definitionId);
  if (!definition) throw new Error('El subensamblaje ya no está disponible.');
  const wasApplied = definition.applied;
  Object.assign(definition, snapshot);
  const materialPrefix = `subassembly:${definition.id}:shape:`;
  Array.from(corridorMaterialAssignments.keys())
    .filter(key => key.startsWith(materialPrefix))
    .forEach(key => corridorMaterialAssignments.delete(key));
  Array.from(corridorMaterialColorOverrides.keys())
    .filter(key => key.startsWith(materialPrefix))
    .forEach(key => corridorMaterialColorOverrides.delete(key));
  definition.shapes.forEach(shape => {
    if (shape.material) {
      corridorMaterialAssignments.set(
        `${materialPrefix}${shape.code.toLocaleLowerCase()}`,
        shape.material
      );
    }
  });
  selectedSubassemblyId = definition.id;
  if (wasApplied || definition.applied) rebuildAppliedSubassemblyComponents();
  renderSubassemblyComposer();
  subassemblyHistorySnapshots.set(definition.id, JSON.parse(JSON.stringify(definition)));
}

function removeSubassemblyElement(definition, type, elementId) {
  if (type === 'point') {
    definition.points = definition.points.filter(point => point.id !== elementId);
    const pointIds = new Set(definition.points.map(point => point.id));
    definition.links = definition.links.filter(link =>
      pointIds.has(link.fromPointId) && pointIds.has(link.toPointId)
    );
    const linkIds = new Set(definition.links.map(link => link.id));
    definition.shapes.forEach(shape => {
      shape.linkIds = shape.linkIds.filter(linkId => linkIds.has(linkId));
    });
  } else if (type === 'link') {
    definition.links = definition.links.filter(link => link.id !== elementId);
    definition.shapes.forEach(shape => {
      shape.linkIds = shape.linkIds.filter(linkId => linkId !== elementId);
    });
  } else {
    const shape = definition.shapes.find(item => item.id === elementId);
    if (shape) {
      const key = `subassembly:${definition.id}:shape:${shape.code.toLocaleLowerCase()}`;
      corridorMaterialAssignments.delete(key);
      corridorMaterialColorOverrides.delete(key);
      corridorComponentVisibility.delete(key);
    }
    definition.shapes = definition.shapes.filter(shape => shape.id !== elementId);
  }
  if (type !== 'shape') {
    const validShapes = definition.shapes.filter(shape => shapePointIds(definition, shape.linkIds));
    const validShapeIds = new Set(validShapes.map(shape => shape.id));
    definition.shapes
      .filter(shape => !validShapeIds.has(shape.id))
      .forEach(shape => {
        const key = `subassembly:${definition.id}:shape:${shape.code.toLocaleLowerCase()}`;
        corridorMaterialAssignments.delete(key);
        corridorMaterialColorOverrides.delete(key);
        corridorComponentVisibility.delete(key);
      });
    definition.shapes = validShapes;
  }
  finishSubassemblyEdit(definition, `${type === 'point' ? 'Point' : type === 'link' ? 'Link' : 'Shape'} eliminado.`);
}

function renderSubassemblyComponentList(definition) {
  const list = $('subassemblyComponentList');
  list.replaceChildren();
  if (!definition) {
    list.textContent = 'Crea una definición para agregar componentes.';
    return;
  }

  const pointOptions = definition.points.map(point => ({
    value: point.id,
    label: `${point.code} (${point.x.toFixed(2)}, ${point.y.toFixed(2)})`
  }));
  const addGroup = (title, items) => {
    const group = document.createElement('section');
    group.className = 'subassembly-component-group';
    const heading = document.createElement('h4');
    heading.textContent = `${title} (${items.length})`;
    group.append(heading);
    items.forEach(item => {
      const row = document.createElement('div');
      row.className = 'subassembly-component-row';
      const card = document.createElement('details');
      card.className = 'subassembly-component';
      const summary = document.createElement('summary');
      summary.textContent = `${title.slice(0, -1)} · ${item.code}`;
      const fields = document.createElement('div');
      fields.className = 'subassembly-fields';
      fields.append(createComposerField('Código', 'text', item.code, value => {
        item.code = value || item.code;
        finishSubassemblyEdit(definition, `${title.slice(0, -1)} actualizado.`);
      }));

      if (title === 'Points') {
        fields.append(
          createComposerField('Offset X (m)', 'number', item.x, value => {
            item.x = value;
            finishSubassemblyEdit(definition, `Point ${item.code} actualizado.`, false);
          }),
          createComposerField('Elevación Y (m)', 'number', item.y, value => {
            item.y = value;
            finishSubassemblyEdit(definition, `Point ${item.code} actualizado.`, false);
          })
        );
      } else if (title === 'Links') {
        const pointChoices = pointOptions.map(point => ({ ...point }));
        fields.append(
          createComposerSelect('Desde Point', pointChoices, item.fromPointId, value => {
            item.fromPointId = value;
            finishSubassemblyEdit(definition, `Link ${item.code} actualizado.`, false);
          }),
          createComposerSelect('Hasta Point', pointChoices, item.toPointId, value => {
            item.toPointId = value;
            finishSubassemblyEdit(definition, `Link ${item.code} actualizado.`, false);
          })
        );
      } else {
        const materialChoices = corridorMaterialPresets.map(preset => ({
          value: preset.key,
          label: preset.label
        }));
        fields.append(createComposerSelect('Material', materialChoices, item.material, value => {
          item.material = value;
          corridorMaterialAssignments.set(
            `subassembly:${definition.id}:shape:${item.code.toLocaleLowerCase()}`,
            value
          );
          finishSubassemblyEdit(definition, `Shape ${item.code} actualizado.`, false);
        }));
        const boundary = document.createElement('fieldset');
        boundary.className = 'subassembly-shape-links';
        const legend = document.createElement('legend');
        legend.textContent = 'Links de contorno (en orden)';
        boundary.append(legend);
        definition.links.forEach(link => {
          const label = document.createElement('label');
          const checkbox = document.createElement('input');
          checkbox.type = 'checkbox';
          checkbox.checked = item.linkIds.includes(link.id);
          checkbox.addEventListener('change', () => {
            const selectedIds = new Set(item.linkIds);
            if (checkbox.checked) selectedIds.add(link.id);
            else selectedIds.delete(link.id);
            item.linkIds = definition.links
              .filter(candidate => selectedIds.has(candidate.id))
              .map(candidate => candidate.id);
            finishSubassemblyEdit(definition, `Contorno de Shape ${item.code} actualizado.`, false);
          });
          label.append(checkbox, document.createTextNode(`${link.code}: ${
            definition.points.find(point => point.id === link.fromPointId)?.code || '?'
          } → ${
            definition.points.find(point => point.id === link.toPointId)?.code || '?'
          }`));
          boundary.append(label);
        });
        fields.append(boundary);
      }

      const removeButton = document.createElement('button');
      removeButton.type = 'button';
      removeButton.className = 'subassembly-delete-component';
      removeButton.textContent = `Eliminar ${title.slice(0, -1)}`;
      removeButton.addEventListener('click', () => removeSubassemblyElement(definition, title.slice(0, -1).toLowerCase(), item.id));
      card.append(summary, fields);
      row.append(card, removeButton);
      group.append(row);
    });
    if (items.length) list.append(group);
  };
  addGroup('Points', definition.points);
  addGroup('Links', definition.links);
  addGroup('Shapes', definition.shapes);
  if (!list.childElementCount) list.textContent = 'Agrega Point, Link y Shape desde la cinta o estos controles.';
}

function renderSubassemblyPreview(definition = currentSubassemblyDefinition()) {
  const svg = $('subassemblyPreview');
  const message = $('subassemblyPreviewMessage');
  const namespace = 'http://www.w3.org/2000/svg';
  svg.replaceChildren();
  if (!definition || !definition.points.length) {
    message.textContent = 'Agrega Points para ver la sección.';
    return;
  }
  const width = 320;
  const height = 180;
  const padding = 28;
  const xs = definition.points.map(point => point.x);
  const ys = definition.points.map(point => point.y);
  const minX = Math.min(0, ...xs);
  const maxX = Math.max(0, ...xs);
  const minY = Math.min(0, ...ys);
  const maxY = Math.max(0, ...ys);
  const scale = Math.min(
    (width - padding * 2) / Math.max(maxX - minX, 1),
    (height - padding * 2) / Math.max(maxY - minY, 1)
  );
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const toScreen = point => ({
    x: width / 2 + (point.x - centerX) * scale,
    y: height / 2 - (point.y - centerY) * scale
  });
  const addSvg = (tag, attributes) => {
    const element = document.createElementNS(namespace, tag);
    Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, String(value)));
    svg.append(element);
    return element;
  };
  const originX = toScreen({ x: 0, y: 0 }).x;
  const originY = toScreen({ x: 0, y: 0 }).y;
  addSvg('line', { x1: padding, y1: originY, x2: width - padding, y2: originY, class: 'subassembly-axis' });
  addSvg('line', { x1: originX, y1: padding, x2: originX, y2: height - padding, class: 'subassembly-axis' });
  const pointsById = new Map(definition.points.map(point => [point.id, point]));
  definition.shapes.forEach(shape => {
    const pointIds = shapePointIds(definition, shape.linkIds);
    if (!pointIds) return;
    const points = pointIds.map(id => pointsById.get(id)).filter(Boolean);
    if (points.length < 3) return;
    const material = corridorMaterialPresets.find(preset => preset.key === shape.material);
    const fill = material ? `#${material.color.toString(16).padStart(6, '0')}` : '#8b949e';
    addSvg('polygon', {
      points: points.map(point => {
        const screen = toScreen(point);
        return `${screen.x},${screen.y}`;
      }).join(' '),
      fill,
      class: 'subassembly-preview-shape'
    });
  });
  definition.links.forEach(link => {
    const from = pointsById.get(link.fromPointId);
    const to = pointsById.get(link.toPointId);
    if (!from || !to) return;
    const start = toScreen(from);
    const end = toScreen(to);
    addSvg('line', {
      x1: start.x, y1: start.y, x2: end.x, y2: end.y,
      class: 'subassembly-preview-link'
    });
    const label = addSvg('text', { x: (start.x + end.x) / 2 + 3, y: (start.y + end.y) / 2 - 3 });
    label.textContent = link.code;
  });
  definition.points.forEach(point => {
    const screen = toScreen(point);
    addSvg('circle', { cx: screen.x, cy: screen.y, r: 4, class: 'subassembly-preview-point' });
    const label = addSvg('text', { x: screen.x + 6, y: screen.y - 5 });
    label.textContent = point.code;
  });
  const invalidShapes = definition.shapes.filter(shape => !shapePointIds(definition, shape.linkIds)).length;
  message.textContent = invalidShapes
    ? `${invalidShapes} Shape(s) requieren un contorno cerrado con área distinta de cero.`
    : 'X: offset lateral · Y: elevación relativa a la línea base.';
}

function renderSubassemblyComposer() {
  const select = $('subassemblySelect');
  const current = currentSubassemblyDefinition();
  select.replaceChildren();
  subassemblyDefinitions.forEach(definition => {
    const option = document.createElement('option');
    option.value = definition.id;
    option.textContent = definition.name;
    select.append(option);
  });
  if (current) select.value = current.id;
  select.disabled = !subassemblyDefinitions.length;
  $('subassemblyName').disabled = !current;
  $('subassemblyName').value = current?.name || '';
  $('deleteSubassemblyDefinition').disabled = !current;
  ['addSubassemblyPoint', 'addSubassemblyLink', 'addSubassemblyShape'].forEach(id => {
    $(id).disabled = !current;
  });
  $('applySubassemblyToCorridor').disabled = !current || !current.points.length;
  $('applySubassemblyToCorridor').textContent = current?.applied
    ? 'Quitar del corredor'
    : 'Aplicar al corredor';
  renderSubassemblyComponentList(current);
  renderSubassemblyPreview(current);
  subassemblyDefinitions.forEach(definition => {
    if (!subassemblyHistorySnapshots.has(definition.id)) {
      subassemblyHistorySnapshots.set(definition.id, JSON.parse(JSON.stringify(definition)));
    }
  });
  renderToolspace();
}

function createSubassemblyDefinition() {
  const nextNumber = subassemblyDefinitions.length + 1;
  const definition = {
    id: makeSubassemblyId('subassembly'),
    name: `Subensamblaje ${nextNumber}`,
    applied: false,
    points: [],
    links: [],
    shapes: []
  };
  const index = subassemblyDefinitions.length;
  subassemblyDefinitions.push(definition);
  selectedSubassemblyId = definition.id;
  const snapshot = JSON.parse(JSON.stringify(definition));
  subassemblyHistorySnapshots.set(definition.id, snapshot);
  pushUndoAction({
    label: 'crear subensamblaje',
    undo: () => {
      const currentIndex = subassemblyDefinitions.findIndex(item => item.id === definition.id);
      if (currentIndex < 0) throw new Error('El subensamblaje ya no está disponible.');
      subassemblyDefinitions.splice(currentIndex, 1);
      subassemblyHistorySnapshots.delete(definition.id);
      selectedSubassemblyId = subassemblyDefinitions[0]?.id || null;
      rebuildAppliedSubassemblyComponents();
      renderSubassemblyComposer();
    },
    redo: () => {
      subassemblyDefinitions.splice(Math.min(index, subassemblyDefinitions.length), 0, definition);
      selectedSubassemblyId = definition.id;
      subassemblyHistorySnapshots.set(definition.id, JSON.parse(JSON.stringify(definition)));
      rebuildAppliedSubassemblyComponents();
      renderSubassemblyComposer();
    }
  });
  renderSubassemblyComposer();
  setSubassemblyStatus(`${definition.name} creado.`);
  return definition;
}

function ensureSubassemblyDefinition() {
  return currentSubassemblyDefinition() || createSubassemblyDefinition();
}

function addSubassemblyPoint() {
  const definition = ensureSubassemblyDefinition();
  const index = definition.points.length + 1;
  definition.points.push({
    id: makeSubassemblyId('point'),
    code: `P${index}`,
    x: (index - 1) * 1.5,
    y: 0
  });
  finishSubassemblyEdit(definition, `Point P${index} agregado.`);
}

function addSubassemblyLink() {
  const definition = ensureSubassemblyDefinition();
  if (definition.points.length < 2) {
    renderSubassemblyComposer();
    setSubassemblyStatus('Agrega al menos dos Points antes de crear un Link.');
    return;
  }
  const index = definition.links.length;
  const from = definition.points[index % definition.points.length];
  const to = definition.points[(index + 1) % definition.points.length];
  const linkNumber = index + 1;
  definition.links.push({
    id: makeSubassemblyId('link'),
    code: `L${linkNumber}`,
    fromPointId: from.id,
    toPointId: to.id
  });
  finishSubassemblyEdit(definition, `Link L${linkNumber} agregado entre ${from.code} y ${to.code}.`);
}

function addSubassemblyShape() {
  const definition = ensureSubassemblyDefinition();
  if (definition.links.length < 3) {
    renderSubassemblyComposer();
    setSubassemblyStatus('Agrega al menos tres Links conectados para delimitar un Shape.');
    return;
  }
  const linkIds = definition.links.map(link => link.id);
  if (!shapePointIds(definition, linkIds)) {
    renderSubassemblyComposer();
    setSubassemblyStatus('Los Links deben formar un contorno cerrado con área distinta de cero; ajusta los offsets y elevaciones de sus Points.');
    return;
  }
  const shapeNumber = definition.shapes.length + 1;
  definition.shapes.push({
    id: makeSubassemblyId('shape'),
    code: `S${shapeNumber}`,
    linkIds,
    material: 'concrete'
  });
  finishSubassemblyEdit(definition, `Shape S${shapeNumber} agregado.`);
}

function toggleSubassemblyApplication() {
  const definition = currentSubassemblyDefinition();
  if (!definition) return;
  if (!definition.applied && (!activePath || activePath.length < 2)) {
    setSubassemblyStatus('Carga un alineamiento antes de aplicar el subensamblaje al corredor.');
    return;
  }
  if (!definition.applied) {
    const invalidShapes = definition.shapes.filter(shape => !shapePointIds(definition, shape.linkIds));
    if (invalidShapes.length) {
      setSubassemblyStatus('Cada Shape debe formar un contorno cerrado con área distinta de cero antes de aplicarlo.');
      return;
    }
  }
  const before = subassemblyHistorySnapshots.get(definition.id)
    || JSON.parse(JSON.stringify(definition));
  definition.applied = !definition.applied;
  const after = JSON.parse(JSON.stringify(definition));
  pushSnapshotUndo(`cambiar aplicación de ${definition.name}`, before, after, snapshot => {
    restoreSubassemblyDefinition(definition.id, snapshot);
  });
  rebuildAppliedSubassemblyComponents();
  renderSubassemblyComposer();
  subassemblyHistorySnapshots.set(definition.id, after);
  setSubassemblyStatus(definition.applied
    ? `${definition.name} aplicado al corredor.`
    : `${definition.name} quitado del corredor.`);
}

function deleteCurrentSubassemblyDefinition() {
  const definition = currentSubassemblyDefinition();
  if (!definition) return;
  const index = subassemblyDefinitions.findIndex(item => item.id === definition.id);
  const snapshot = JSON.parse(JSON.stringify(definition));
  subassemblyDefinitions = subassemblyDefinitions.filter(item => item.id !== definition.id);
  subassemblyHistorySnapshots.delete(definition.id);
  selectedSubassemblyId = subassemblyDefinitions[0]?.id || null;
  rebuildAppliedSubassemblyComponents();
  renderSubassemblyComposer();
  pushUndoAction({
    label: `eliminar ${definition.name}`,
    undo: () => {
      subassemblyDefinitions.splice(Math.min(index, subassemblyDefinitions.length), 0, definition);
      Object.assign(definition, JSON.parse(JSON.stringify(snapshot)));
      selectedSubassemblyId = definition.id;
      subassemblyHistorySnapshots.set(definition.id, JSON.parse(JSON.stringify(definition)));
      rebuildAppliedSubassemblyComponents();
      renderSubassemblyComposer();
    },
    redo: () => {
      subassemblyDefinitions = subassemblyDefinitions.filter(item => item.id !== definition.id);
      subassemblyHistorySnapshots.delete(definition.id);
      selectedSubassemblyId = subassemblyDefinitions[0]?.id || null;
      rebuildAppliedSubassemblyComponents();
      renderSubassemblyComposer();
    }
  });
  setSubassemblyStatus(`${definition.name} eliminado.`);
}

function validateSubassemblyDefinitions(value) {
  if (!Array.isArray(value) || value.length > 50) {
    throw new Error('La lista de subensamblajes del proyecto no es válida.');
  }
  return value.map(definition => {
    if (!definition || typeof definition !== 'object' ||
      typeof definition.id !== 'string' || typeof definition.name !== 'string' ||
      !Array.isArray(definition.points) || !Array.isArray(definition.links) ||
      !Array.isArray(definition.shapes) || definition.points.length > 500 ||
      definition.links.length > 500 || definition.shapes.length > 100) {
      throw new Error('Una definición de subensamblaje está incompleta o tiene demasiados componentes.');
    }
    const points = definition.points.map(point => {
      if (!point || typeof point.id !== 'string' || typeof point.code !== 'string' ||
        !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
        Math.abs(point.x) > 100 || Math.abs(point.y) > 100) {
        throw new Error(`Point inválido en "${definition.name}".`);
      }
      return { id: point.id, code: point.code.slice(0, 48), x: point.x, y: point.y };
    });
    const pointIds = new Set(points.map(point => point.id));
    const links = definition.links.map(link => {
      if (!link || typeof link.id !== 'string' || typeof link.code !== 'string' ||
        !pointIds.has(link.fromPointId) || !pointIds.has(link.toPointId) ||
        link.fromPointId === link.toPointId) {
        throw new Error(`Link inválido en "${definition.name}".`);
      }
      return {
        id: link.id,
        code: link.code.slice(0, 48),
        fromPointId: link.fromPointId,
        toPointId: link.toPointId
      };
    });
    const linkIds = new Set(links.map(link => link.id));
    const shapes = definition.shapes.map(shape => {
      if (!shape || typeof shape.id !== 'string' || typeof shape.code !== 'string' ||
        !Array.isArray(shape.linkIds) || shape.linkIds.some(id => !linkIds.has(id)) ||
        !corridorMaterialPresets.some(preset => preset.key === shape.material)) {
        throw new Error(`Shape inválido en "${definition.name}".`);
      }
      return {
        id: shape.id,
        code: shape.code.slice(0, 48),
        linkIds: [...new Set(shape.linkIds)],
        material: shape.material
      };
    });
    return {
      id: definition.id,
      name: definition.name.trim().slice(0, 64) || 'Subensamblaje',
      applied: definition.applied === true,
      points,
      links,
      shapes
    };
  });
}

function subassemblyWorldPoint(path, index, componentPoint) {
  const previous = path[Math.max(0, index - 1)];
  const next = path[Math.min(path.length - 1, index + 1)];
  const tangentX = next.x - previous.x;
  const tangentZ = next.z - previous.z;
  const length = Math.hypot(tangentX, tangentZ) || 1;
  const handedness = modelOrigin?.xIsNorthing ? -1 : 1;
  const rightX = tangentZ / length * handedness;
  const rightZ = -tangentX / length * handedness;
  return new THREE.Vector3(
    path[index].x + rightX * componentPoint.x,
    path[index].y + componentPoint.y * CONFIG.vertExag,
    path[index].z + rightZ * componentPoint.x
  );
}

function makeSubassemblyComponent(definition, type, code, mesh, sectionCount, materialKey = 'original') {
  const key = `subassembly:${definition.id}:${type.toLowerCase()}:${code.toLocaleLowerCase()}`;
  const assignedMaterial = corridorMaterialAssignments.get(key) || materialKey;
  mesh.name = `${type}: ${code} · ${definition.name}`;
  mesh.userData.source = `MIU Subassembly ${type}`;
  mesh.userData.codeType = type;
  mesh.userData.componentKey = key;
  mesh.userData.subassemblyId = definition.id;
  if (!corridorMaterialAssignments.has(key)) corridorMaterialAssignments.set(key, materialKey);
  applyCorridorComponentMaterial({ key, mesh }, assignedMaterial);
  const color = mesh.material?.color?.getHex?.() || 0x7aa2c1;
  return { key, label: `${type}: ${code}`, color, sectionCount, mesh };
}

function buildSubassemblyComponents(definition, path) {
  if (!path || path.length < 2) return [];
  const pointsById = new Map(definition.points.map(point => [point.id, point]));
  const result = [];
  definition.points.forEach(point => {
    const positions = path.flatMap((_, index) => {
      const world = subassemblyWorldPoint(path, index, point);
      world.y += 0.05;
      return [world.x, world.y, world.z];
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    const mesh = new THREE.Points(geometry, new THREE.PointsMaterial({
      color: 0xffc857,
      size: 0.16,
      sizeAttenuation: true,
      depthWrite: false
    }));
    result.push(makeSubassemblyComponent(definition, 'Point', point.code, mesh, path.length));
  });

  definition.links.forEach(link => {
    const from = pointsById.get(link.fromPointId);
    const to = pointsById.get(link.toPointId);
    if (!from || !to) return;
    const positions = [];
    const indices = [];
    path.forEach((_, index) => {
      const start = subassemblyWorldPoint(path, index, from);
      const end = subassemblyWorldPoint(path, index, to);
      start.y += 0.035;
      end.y += 0.035;
      positions.push(start.x, start.y, start.z, end.x, end.y, end.z);
      if (index > 0) {
        const previous = (index - 1) * 2;
        const current = index * 2;
        indices.push(previous, current, previous + 1, previous + 1, current, current + 1);
      }
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
      color: 0x79c0ff,
      roughness: 0.8,
      side: THREE.DoubleSide
    }));
    mesh.receiveShadow = true;
    result.push(makeSubassemblyComponent(definition, 'Link', link.code, mesh, path.length));
  });

  definition.shapes.forEach(shape => {
    const orderedIds = shapePointIds(definition, shape.linkIds);
    const crossSectionPoints = orderedIds?.map(id => pointsById.get(id)).filter(Boolean) || [];
    if (crossSectionPoints.length < 3) return;
    const positions = [];
    path.forEach((_, index) => {
      crossSectionPoints.forEach(point => {
        const world = subassemblyWorldPoint(path, index, point);
        world.y += 0.025;
        positions.push(world.x, world.y, world.z);
      });
    });
    const indices = [];
    const pointCount = crossSectionPoints.length;
    for (let station = 0; station < path.length - 1; station++) {
      for (let pointIndex = 0; pointIndex < pointCount; pointIndex++) {
        const nextPoint = (pointIndex + 1) % pointCount;
        const start = station * pointCount + pointIndex;
        const startNext = station * pointCount + nextPoint;
        const end = (station + 1) * pointCount + pointIndex;
        const endNext = (station + 1) * pointCount + nextPoint;
        indices.push(start, end, startNext, startNext, end, endNext);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const materialPreset = corridorMaterialPresets.find(preset => preset.key === shape.material);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
      color: materialPreset?.color || 0xb8b5aa,
      roughness: 0.85,
      side: THREE.DoubleSide
    }));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    result.push(makeSubassemblyComponent(definition, 'Shape', shape.code, mesh, path.length, shape.material));
  });
  return result;
}

function rebuildAppliedSubassemblyComponents() {
  const removed = corridorComponents.filter(component => component.mesh.userData.subassemblyId);
  removed.forEach(component => {
    scene.remove(component.mesh);
    resetCorridorComponentMaterial(component.mesh);
    component.mesh.geometry.dispose();
    if (Array.isArray(component.mesh.material)) {
      component.mesh.material.forEach(material => material.dispose());
    } else {
      component.mesh.material.dispose();
    }
  });
  corridorComponents = corridorComponents.filter(component => !component.mesh.userData.subassemblyId);
  if (activePath?.length > 1) {
    subassemblyDefinitions
      .filter(definition => definition.applied)
      .forEach(definition => {
        const generated = buildSubassemblyComponents(definition, activePath);
        corridorComponents.push(...generated);
        generated.forEach(component => scene.add(component.mesh));
      });
  }
  renderCorridorComponentControls();
  updateCorridorVisibility();
}

function updateCorridorVisibility(updateTerrainTrim = true) {
  const showCorridor = $('chkCorridor').checked;
  const showComponents = showCorridor && corridorComponents.length > 0 && $('chkComponents').checked;
  const hideGeneralCorridor = toolspaceStyleOverrides.get('corridor:general') === 'none';
  const hasFrequencySurface = Boolean(corridorMesh?.userData?.frequencyGenerated);
  
  // Show/hide corridor mesh and components based on checkbox state
  if (corridorMesh) {
    const sharedSurfaceHidden = corridorMesh.userData?.source === 'LandXML TIN' &&
      toolspaceStyleOverrides.get(getSurfaceToolspaceKey(corridorMesh)) === 'none';
    const corridorVisible = showCorridor &&
      (!showComponents || hasFrequencySurface) &&
      !hideGeneralCorridor && !sharedSurfaceHidden;
    corridorMesh.visible = corridorVisible;
    (corridorMesh.userData.lines || []).forEach(line => {
      line.visible = corridorVisible;
    });
  }
  if (hasFrequencySurface) {
    corridorMesh.children.forEach(copy => {
      const key = copy.userData.frequencyComponentKey;
      const component = corridorComponents.find(item => item.key === key);
      const hiddenGroup = component &&
        toolspaceStyleOverrides.get(corridorComponentToolspaceKey(component.key, component.label)) === 'none';
      copy.visible = !showComponents ||
        (isCorridorComponentVisible(key) && !hiddenGroup);
    });
  }
  if (corridorFrequencySourceSurface) corridorFrequencySourceSurface.visible = false;
  sidewalkMeshes.forEach(mesh => {
    mesh.visible = showCorridor && !showComponents && !hideGeneralCorridor;
  });
  if (markingMesh) {
    markingMesh.visible = showCorridor && $('chkRoadMarkings').checked && !hideGeneralCorridor;
  }
  if (manualRoadMarkingMesh) {
    manualRoadMarkingMesh.visible = showCorridor && $('chkRoadMarkings').checked && !hideGeneralCorridor;
  }
  corridorComponents.forEach(component => {
    const hiddenGroup = toolspaceStyleOverrides.get(corridorComponentToolspaceKey(
      component.key,
      component.label
    )) === 'none';
    const subassemblyId = component.mesh?.userData?.subassemblyId;
    const hiddenSubassembly = subassemblyId &&
      toolspaceStyleOverrides.get(`subassembly:${toolspaceToken(subassemblyId)}`) === 'none';
    const replacedByFrequencySurface = hasFrequencySurface &&
      corridorMesh.visible && isFrequencySurfaceComponent(component);
    component.mesh.visible = showComponents &&
      isCorridorComponentVisible(component.key) && !hiddenGroup &&
      !hiddenSubassembly && !replacedByFrequencySurface;
  });
  refreshCorridorComponentSelection();

  if (activeAlignment) {
    updateCorridorGapUnderlay(
      activeAlignment,
      modelOrigin || alignmentModelOrigin(activeAlignment),
      showComponents
    );
  } else {
    disposeCorridorGapUnderlay();
  }

  if (updateTerrainTrim && terrainMesh?.userData.source === 'LandXML TIN' && activeAlignment &&
    !/corredor|corridor/i.test(terrainMesh.name || '')) {
    trimTerrainForVisibleCorridorSlopes(
      terrainMesh,
      activeAlignment,
      modelOrigin || alignmentModelOrigin(activeAlignment),
      showComponents
    );
  }
  
  // Show/hide materials panel when toggling constructive layers
  if (materialsPanel) {
    if (showComponents && activeSurfaceData?.surfaces) {
      materialsPanel.style.display = 'block';
    } else {
      materialsPanel.style.display = 'none';
    }
  }
  
  if (selectedObject && !isEffectivelyVisible(selectedObject)) clearSelection();
}

function isFrequencySurfaceComponent(component) {
  const mesh = component.mesh;
  if (mesh?.userData?.source !== 'LandXML Corridor Shape') return false;
  const description = `${component.label || ''} ${mesh.name || ''}`;
  const materialKey = corridorMaterialAssignments.get(component.key)
    ?? inferCorridorMaterialPreset(description);
  return /asfalto|asphalt|rodadura|pavement|carpeta/i.test(description) ||
    materialKey.startsWith('asphalt');
}

function cloneCorridorMaterial(material) {
  return Array.isArray(material)
    ? material.map(item => item.clone())
    : material.clone();
}

function refreshFrequencyCorridorSurfaceMaterials(affectedKeys = null) {
  if (!corridorMesh?.userData?.frequencyGenerated) return;
  corridorMesh.children.forEach(copy => {
    const key = copy.userData.frequencyComponentKey;
    if (affectedKeys && !affectedKeys.has(key)) return;
    const component = corridorComponents.find(item =>
      item.key === key && isFrequencySurfaceComponent(item)
    );
    if (!component) return;
    if (Array.isArray(copy.material)) copy.material.forEach(material => material.dispose());
    else copy.material?.dispose();
    copy.material = cloneCorridorMaterial(component.mesh.material);
  });
}

function createFrequencyCorridorSurface(components, alignment) {
  const asphaltShapes = components.filter(isFrequencySurfaceComponent);
  if (!asphaltShapes.length) return null;

  const group = new THREE.Group();
  group.name = `${alignment.name || 'Corredor'} · frecuencia 3D`;
  group.userData.source = 'LandXML Frequency Corridor';
  group.userData.frequencyGenerated = true;
  asphaltShapes.forEach(component => {
    const source = component.mesh;
    const copy = source.clone();
    copy.geometry = source.geometry.clone();
    copy.material = cloneCorridorMaterial(source.material);
    copy.visible = true;
    copy.userData = {
      ...source.userData,
      source: 'LandXML Frequency Corridor',
      frequencyComponentKey: component.key
    };
    group.add(copy);
  });
  return group;
}

function disposeCorridorDisplayObject(object) {
  const geometries = new Set();
  const materials = new Set();
  object.traverse(child => {
    if (child.geometry) geometries.add(child.geometry);
    if (Array.isArray(child.material)) child.material.forEach(material => materials.add(material));
    else if (child.material) materials.add(child.material);
  });
  geometries.forEach(geometry => geometry.dispose());
  materials.forEach(material => material.dispose());
}

function buildCorridor(points, width, preserveComponents = false) {
  if (!preserveComponents) clearCorridorComponents();
  if (corridorMesh) {
    const sharedTerrainMesh = corridorMesh === terrainMesh;
    const importedSurface = corridorMesh.userData?.source === 'LandXML TIN';
    if (!importedSurface) retainedTerrainMeshes.delete(corridorMesh);
    (corridorMesh.userData.lines || []).forEach(line => {
      scene.remove(line);
      line.geometry.dispose();
      line.material.dispose();
    });
    if (!sharedTerrainMesh && !importedSurface) {
      scene.remove(corridorMesh);
      disposeCorridorDisplayObject(corridorMesh);
    }
    corridorMesh = null;
    window.corridorMesh = null;
  }
  sidewalkMeshes.forEach(m => { scene.remove(m); m.geometry.dispose(); m.material.dispose(); });
  sidewalkMeshes = [];
  clearRoadMarkings();
  if (!points || points.length < 2) return;

  const left = [], right = [], center = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    let tangent;
    if (i === 0) tangent = points[1].clone().sub(points[0]);
    else if (i === points.length - 1) tangent = points[i].clone().sub(points[i-1]);
    else tangent = points[i+1].clone().sub(points[i-1]);
    tangent.y = 0;
    if (tangent.length() < 1e-6) tangent.set(0, 0, 1);
    tangent.normalize();
    const normal = new THREE.Vector3(-tangent.z, 0, tangent.x);
    const half = width / 2;
    const sw = 1.2; // ancho acera
    const l = p.clone().add(normal.clone().multiplyScalar(half + sw));
    const r = p.clone().add(normal.clone().multiplyScalar(-(half + sw)));
    const lc = p.clone().add(normal.clone().multiplyScalar(half));
    const rc = p.clone().add(normal.clone().multiplyScalar(-half));
    [l, r, lc, rc].forEach(v => { v.y = p.y + 0.15; });
    left.push(l); right.push(r); center.push({ l: lc, r: rc });
  }

  // Asfalto (centro)
  const verts = [], idx = [];
  for (let i = 0; i < points.length; i++) {
    verts.push(center[i].l.x, center[i].l.y, center[i].l.z);
    verts.push(center[i].r.x, center[i].r.y, center[i].r.z);
  }
  for (let i = 0; i < points.length - 1; i++) {
    const a = i*2, b = i*2+1, c = (i+1)*2, d = (i+1)*2+1;
    idx.push(a, c, b); idx.push(b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const uv = new Float32Array(points.length * 2 * 2);
  for (let i = 0; i < points.length; i++) {
    uv[i*4] = 0; uv[i*4+1] = i * 0.5;
    uv[i*4+2] = 1; uv[i*4+3] = i * 0.5;
  }
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const mat = new THREE.MeshStandardMaterial({
    map: asphaltTex,
    color: 0xffffff,
    bumpMap: asphaltTex,
    bumpScale: 0.012,
    roughness: 0.74,
    metalness: 0,
    envMapIntensity: 0.4
  });
  corridorMesh = new THREE.Mesh(geo, mat);
  corridorMesh.userData.generated = true;
  corridorMesh.receiveShadow = true; corridorMesh.castShadow = true;
  corridorMesh.visible = $('chkCorridor').checked;
  scene.add(corridorMesh);
  // Bordes del pavimento
  const el = new THREE.BufferGeometry().setFromPoints(left);
  const er = new THREE.BufferGeometry().setFromPoints(right);
  const matLine = new THREE.LineBasicMaterial({ color: 0x42494b, transparent: true, opacity: 0.7 });
  const lineL = new THREE.Line(el, matLine);
  const lineR = new THREE.Line(er, matLine);
  lineL.visible = $('chkCorridor').checked;
  lineR.visible = $('chkCorridor').checked;
  scene.add(lineL);
  scene.add(lineR);
  // guardar referencias para toggle
  corridorMesh.userData.lines = [lineL, lineR];

  // Acera izquierda
  const sw = 1.2;
  function makeSidewalk(edgePts, innerPts) {
    const v = [], ii = [];
    for (let i = 0; i < points.length; i++) {
      v.push(edgePts[i].x, edgePts[i].y, edgePts[i].z);
      v.push(innerPts[i].x, innerPts[i].y, innerPts[i].z);
    }
    for (let i = 0; i < points.length - 1; i++) {
      const a = i*2, b = i*2+1, c = (i+1)*2, d = (i+1)*2+1;
      ii.push(a, c, b); ii.push(b, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    g.setIndex(ii);
    g.computeVertexNormals();
    const m = new THREE.MeshStandardMaterial({ color: 0xb0b0b0, roughness: 0.8 });
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = true; mesh.castShadow = true;
    mesh.visible = $('chkCorridor').checked;
    scene.add(mesh);
    sidewalkMeshes.push(mesh);
  }
  const innerLeft = center.map(c => c.l);
  const innerRight = center.map(c => c.r);
  makeSidewalk(left, innerLeft);
  makeSidewalk(right, innerRight);

  const distances = [0];
  for (let i = 1; i < points.length; i++) {
    distances.push(distances[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z));
  }
  corridorMesh.userData.markingData = { points, center, width, distances };
  markingMesh = buildGeneratedRoadMarkings(corridorMesh.userData.markingData, currentRoadMarkingOptions());
  if (markingMesh) {
    markingMesh.visible = $('chkCorridor').checked && $('chkRoadMarkings').checked;
    scene.add(markingMesh);
  }
  createTraffic(points);
  rebuildGuardrails(points);
  rebuildRoadsideAssets(points);
  window.corridorMesh = corridorMesh;
  updateCorridorVisibility(false);
  updateManualRoadMarkingStationRange();
  if (manualRoadMarkingConfigs.length) rebuildManualRoadMarkings();
}

function currentRoadMarkingOptions() {
  const parsedHeight = Number.parseFloat($('markingHeightAboveProfile')?.value);
  return {
    roadClass: $('markingRoadClass')?.value || 'conventional',
    centerType: $('markingCenterType')?.value || 'double-continuous',
    zone: $('markingZone')?.value || 'rural',
    horizontalOffsetCenter: legacyRoadMarkingOffsets.center,
    horizontalOffsetLeft: legacyRoadMarkingOffsets.left,
    horizontalOffsetRight: legacyRoadMarkingOffsets.right,
    roadMarkingOffsets: { ...roadMarkingOffsets },
    heightAboveProfile: Number.isFinite(parsedHeight) ? THREE.MathUtils.clamp(parsedHeight, -1, 5) : 0.025
  };
}

function syncRoadMarkingControlState() {
  const centerType = $('markingCenterType')?.value || 'double-continuous';
  const zoneEl = $('markingZone');
  if (zoneEl) {
    zoneEl.disabled = centerType === 'double-continuous' || centerType === 'single-continuous';
  }
  const selectedZoneEl = $('selectedMarkingZone');
  if (selectedZoneEl) {
    const selectedCenterType = $('selectedMarkingCenterType')?.value || centerType;
    selectedZoneEl.disabled = selectedCenterType === 'double-continuous' || selectedCenterType === 'single-continuous';
  }
}

function updateManualRoadMarkingEditor(type, prefix = 'manualRoadMarking', resetDimensions = false) {
  const definition = MANUAL_ROAD_MARKING_TYPES.find(item => item.id === type);
  const widthRow = $(`${prefix}WidthRow`);
  const symbolWidthRow = $(`${prefix}SymbolWidthRow`);
  const lengthRow = $(`${prefix}LengthRow`);
  const stripeWidthRow = $(`${prefix}StripeWidthRow`);
  const stripeGapRow = $(`${prefix}StripeGapRow`);
  const stripeCountRow = $(`${prefix}StripeCountRow`);
  const speedValueRow = $(`${prefix}SpeedValueRow`);
  const widthInput = $(`${prefix}SymbolWidth`);
  const lengthInput = $(`${prefix}Length`);
  const speedValueInput = $(`${prefix}SpeedValue`);
  const lengthLabel = $(`${prefix}LengthLabel`);
  const dimensionStatus = $(`${prefix}DimensionStatus`);
  const isRoadWidthLayout = definition?.layout === 'road-width';
  const isCrossing = definition?.layout === 'crossing';
  const isSpeedLimit = type?.startsWith('speed-limit-50');
  const hasSymbolFootprint = !isRoadWidthLayout && !isCrossing;

  if (widthRow) widthRow.hidden = !isRoadWidthLayout && !isCrossing;
  if (symbolWidthRow) symbolWidthRow.hidden = !hasSymbolFootprint;
  if (speedValueRow) speedValueRow.hidden = !isSpeedLimit;
  if (lengthRow) lengthRow.hidden = isRoadWidthLayout;
  if (lengthLabel) {
    lengthLabel.textContent = isCrossing
      ? 'Profundidad del cruce peatonal (m)'
      : 'Longitud del símbolo (m)';
  }
  if (lengthInput) {
    lengthInput.min = isCrossing ? '2' : '0.1';
    lengthInput.max = isCrossing ? '20' : '40';
  }
  if (resetDimensions && definition) {
    if (widthInput) widthInput.value = String(definition.width ?? 1);
    if (lengthInput) lengthInput.value = String(definition.length ?? 3.2);
    if (isSpeedLimit && speedValueInput) speedValueInput.value = '50';
  }
  if (dimensionStatus) {
    const defaultWidth = definition?.width ?? 1;
    const defaultLength = definition?.length ?? 3.2;
    const currentWidth = Number.parseFloat(widthInput?.value);
    const currentLength = Number.parseFloat(lengthInput?.value);
    const isCustom = hasSymbolFootprint && (
      !Number.isFinite(currentWidth) ||
      !Number.isFinite(currentLength) ||
      Math.abs(currentWidth - defaultWidth) > 1e-6 ||
      Math.abs(currentLength - defaultLength) > 1e-6
    );
    dimensionStatus.hidden = !hasSymbolFootprint;
    dimensionStatus.dataset.custom = String(isCustom);
    dimensionStatus.textContent = isCustom
      ? definition?.referenceImage
        ? 'Límite personalizado; se conserva la proporción del pictograma.'
        : 'Dimensiones personalizadas; verifica la figura MTC correspondiente.'
      : definition?.referenceImage
        ? 'Plantilla de referencia; proporción original conservada.'
        : 'Dimensiones de referencia del catálogo.';
  }

  if (stripeWidthRow) stripeWidthRow.hidden = !isCrossing;
  if (stripeGapRow) stripeGapRow.hidden = !isCrossing;
  if (stripeCountRow) stripeCountRow.hidden = !isCrossing;
}

function getManualRoadMarkingPathPoints() {
  if (manualRoadMarkingPathCache.path === activePath) return manualRoadMarkingPathCache.points;
  let runningStation = 0;
  const points = activePath.map((point, index) => {
    if (Number.isFinite(point.station)) {
      runningStation = point.station;
    } else if (index > 0) {
      const previous = activePath[index - 1];
      runningStation += Math.hypot(point.x - previous.x, point.z - previous.z);
    }
    return { point, station: runningStation };
  });
  manualRoadMarkingPathCache = { path: activePath, points };
  return points;
}

function roadMarkingPathFrameAt(station) {
  const points = getManualRoadMarkingPathPoints();
  return roadMarkingFrameAtStation(points, station);
}

function disposeManualRoadMarkingMesh() {
  if (!manualRoadMarkingMesh) return;
  scene.remove(manualRoadMarkingMesh);
  manualRoadMarkingMesh.traverse(object => {
    object.geometry?.dispose();
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    materials.forEach(material => {
      if (object.userData.disposeManualRoadMarkingTexture) material?.map?.dispose();
      material?.dispose();
    });
  });
  manualRoadMarkingMesh = null;
}

function manualRoadMarkingReferenceTexture(type) {
  if (!type.referenceImage) return null;
  if (manualRoadMarkingTextures.has(type.referenceImage)) {
    return manualRoadMarkingTextures.get(type.referenceImage);
  }
  const source = encodeURI(type.referenceImage);
  const texture = new THREE.TextureLoader().load(source, undefined, undefined, error => {
    console.error(`No se pudo cargar la plantilla de marcación ${type.referenceImage}.`, error);
    setStatus(`No se pudo cargar la plantilla ${type.referenceImage}.`);
  });
  texture.colorSpace = THREE.SRGBColorSpace;
  manualRoadMarkingTextures.set(type.referenceImage, texture);
  return texture;
}

function manualRoadMarkingSpeedTextTexture(value) {
  const text = String(value ?? 50);
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No se pudo crear la tipografía de la señal de velocidad.');

  context.textAlign = 'center';
  context.textBaseline = 'alphabetic';
  context.fillStyle = '#ffffff';
  context.font = '900 100px "Arial Black", Arial, Helvetica, sans-serif';
  const initialWidth = context.measureText(text).width;
  const fontSize = Math.min(size * 0.66, size * 0.76 * 100 / initialWidth);
  context.font = `900 ${fontSize}px "Arial Black", Arial, Helvetica, sans-serif`;
  const metrics = context.measureText(text);
  const ascent = Number.isFinite(metrics.actualBoundingBoxAscent)
    ? metrics.actualBoundingBoxAscent
    : fontSize * 0.72;
  const descent = Number.isFinite(metrics.actualBoundingBoxDescent)
    ? metrics.actualBoundingBoxDescent
    : fontSize * 0.18;
  const baseline = size / 2 + (ascent - descent) / 2;
  context.fillText(text, size / 2, baseline);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  return texture;
}

function manualRoadMarkingReferenceGeometry(config, type, frame) {
  const markingWidth = Number.isFinite(config.markingWidth) ? config.markingWidth : type.width;
  const markingLength = Number.isFinite(config.length) ? config.length : type.length;
  const imageRotation = type.rotateTexture || 0;
  const swapFootprintAxes = Math.abs(Math.sin(imageRotation)) > 1 - 1e-8;
  const imageAspect = swapFootprintAxes
    ? 1 / type.referenceAspect
    : type.referenceAspect;
  let imageWidth = markingWidth;
  let imageLength = imageWidth / imageAspect;
  if (imageLength > markingLength) {
    imageLength = markingLength;
    imageWidth = imageLength * imageAspect;
  }
  const planeWidth = swapFootprintAxes ? imageLength : imageWidth;
  const planeLength = swapFootprintAxes ? imageWidth : imageLength;
  const rotation = THREE.MathUtils.degToRad(config.rotation || 0) + imageRotation;
  const cosine = Math.cos(rotation);
  const sine = Math.sin(rotation);
  const corners = [
    [-planeWidth / 2, -planeLength / 2, 0, 0],
    [planeWidth / 2, -planeLength / 2, 1, 0],
    [planeWidth / 2, planeLength / 2, 1, 1],
    [-planeWidth / 2, planeLength / 2, 0, 1]
  ];
  const positions = [];
  const uvs = [];

  corners.forEach(([x, z, u, v]) => {
    const rotatedX = x * cosine + z * sine;
    const rotatedZ = -x * sine + z * cosine;
    const worldX = frame.position.x +
      frame.right.x * (config.offset + rotatedX) + frame.forward.x * rotatedZ;
    const worldZ = frame.position.z +
      frame.right.z * (config.offset + rotatedX) + frame.forward.z * rotatedZ;
    positions.push(worldX, -worldZ, 0);
    uvs.push(type.flipReferenceU ? 1 - u : u, v);
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  return geometry;
}

function conformMarkingGeometryToSurface(
  sourceGeometry,
  fallbackY,
  markingLift,
  frame = null,
  station = null,
  preserveUvs = false
) {
  const positions = sourceGeometry.attributes.position;
  const indices = sourceGeometry.index;
  const sourceUvs = preserveUvs ? sourceGeometry.attributes.uv : null;
  const triangles = [];
  const count = indices ? indices.count : positions.count;

  for (let index = 0; index < count; index += 3) {
    const getVertex = vertexIndex => {
      const sourceIndex = indices ? indices.getX(vertexIndex) : vertexIndex;
      return {
        position: new THREE.Vector3(
          positions.getX(sourceIndex),
          0,
          positions.getY(sourceIndex)
        ),
        uv: sourceUvs
          ? new THREE.Vector2(sourceUvs.getX(sourceIndex), sourceUvs.getY(sourceIndex))
          : null
      };
    };
    const a = getVertex(index);
    const b = getVertex(index + 1);
    const c = getVertex(index + 2);
    triangles.push([a, b, c]);
  }

  const midpoint = (first, second) => ({
    position: first.position.clone().lerp(second.position, 0.5),
    uv: first.uv && second.uv ? first.uv.clone().lerp(second.uv, 0.5) : null
  });
  const conformTriangle = (a, b, c, depth) => {
    const ab = a.position.distanceTo(b.position);
    const bc = b.position.distanceTo(c.position);
    const ca = c.position.distanceTo(a.position);
    if (depth >= 7 || Math.max(ab, bc, ca) <= 0.25) {
      return [[a, b, c]];
    }
    const abMid = midpoint(a, b);
    const bcMid = midpoint(b, c);
    const caMid = midpoint(c, a);
    return [
      ...conformTriangle(a, abMid, caMid, depth + 1),
      ...conformTriangle(abMid, b, bcMid, depth + 1),
      ...conformTriangle(caMid, bcMid, c, depth + 1),
      ...conformTriangle(abMid, bcMid, caMid, depth + 1)
    ];
  };

  const output = [];
  const outputUvs = [];
  triangles.forEach(triangle => {
    conformTriangle(triangle[0], triangle[1], triangle[2], 0).forEach(face => {
      face.forEach(vertex => {
        const worldX = vertex.position.x;
        const worldZ = -vertex.position.z;
        let roadY = getRoadSurfaceHeight(worldX, worldZ, fallbackY);
        if (frame && Number.isFinite(station) && activeAlignment) {
          const deltaX = worldX - frame.position.x;
          const deltaZ = worldZ - frame.position.z;
          const stationOffset = deltaX * frame.forward.x + deltaZ * frame.forward.z;
          const lateralOffset = deltaX * frame.right.x + deltaZ * frame.right.z;
          const origin = modelOrigin || alignmentModelOrigin(activeAlignment);
          const designElevation = roadSurfaceElevationAt(
            activeAlignment,
            station + stationOffset,
            lateralOffset
          );
          if (Number.isFinite(designElevation)) {
            roadY = (designElevation - origin.elevation) * CONFIG.vertExag;
          }
        }
        output.push(worldX, roadY + markingLift, worldZ);
        if (vertex.uv) outputUvs.push(vertex.uv.x, vertex.uv.y);
      });
    });
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(output, 3));
  if (outputUvs.length) {
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(outputUvs, 2));
  }
  const indicesOutput = [];
  for (let index = 0; index < output.length / 3; index += 3) {
    indicesOutput.push(index, index + 1, index + 2);
  }
  geometry.setIndex(indicesOutput);
  geometry.computeVertexNormals();
  return geometry;
}

function buildManualRoadMarking(config) {
  const frame = roadMarkingPathFrameAt(config.station);
  if (!frame) return null;
  const group = new THREE.Group();
  const type = MANUAL_ROAD_MARKING_TYPES.find(item => item.id === config.type);
  group.name = type?.label || 'Marcación vial';
  group.userData.manualRoadMarkingId = config.id;
  group.userData.roadMarkingId = `manual-${config.id}`;
  group.userData.roadMarkingOffset = config.offset;
  group.userData.manualRoadMarking = true;

  const rotation = THREE.MathUtils.degToRad(config.rotation || 0);
  const cosine = Math.cos(rotation);
  const sine = Math.sin(rotation);
  const markingLift = config.height * CONFIG.vertExag;
  if (type?.referenceImage) {
    const sourceGeometry = manualRoadMarkingReferenceGeometry(config, type, frame);
    const geometry = conformMarkingGeometryToSurface(
      sourceGeometry,
      frame.position.y,
      markingLift,
      frame,
      config.station,
      true
    );
    sourceGeometry.dispose();
    const texture = manualRoadMarkingReferenceTexture(type);
    if (!texture) throw new Error(`Falta la plantilla de marcación ${type.referenceImage}.`);
    const mesh = new THREE.Mesh(geometry, markingRibbonMaterial(type.color ?? MARKING_COLORS.white, texture));
    mesh.renderOrder = 11;
    mesh.userData.manualRoadMarkingId = config.id;
    group.add(mesh);
  } else {
    const isSpeedLimit = type?.id.startsWith('speed-limit-50');
    const shapes = buildManualRoadMarkingShapes(config);
    const renderedShapes = isSpeedLimit
      ? shapes.slice(0, SPEED_LIMIT_RING_SEGMENTS)
      : shapes;
    renderedShapes.forEach(points => {
      if (points.length < 3) return;
      const shape = new THREE.Shape();
      points.forEach(([x, z], index) => {
        const rotatedX = x * cosine + z * sine;
        const rotatedZ = -x * sine + z * cosine;
        const worldX = frame.position.x +
          frame.right.x * (config.offset + rotatedX) + frame.forward.x * rotatedZ;
        const worldZ = frame.position.z +
          frame.right.z * (config.offset + rotatedX) + frame.forward.z * rotatedZ;
        if (index === 0) shape.moveTo(worldX, -worldZ);
        else shape.lineTo(worldX, -worldZ);
      });
      shape.closePath();
      const sourceGeometry = new THREE.ShapeGeometry(shape);
      const geometry = conformMarkingGeometryToSurface(
        sourceGeometry,
        frame.position.y,
        markingLift,
        frame,
        config.station
      );
      sourceGeometry.dispose();
      const mesh = new THREE.Mesh(
        geometry,
        markingRibbonMaterial(points.color ?? type?.color ?? MARKING_COLORS.white)
      );
      mesh.renderOrder = 11;
      mesh.userData.manualRoadMarkingId = config.id;
      group.add(mesh);
    });
    if (isSpeedLimit) {
      const footprint = manualRoadMarkingFootprint(type.id, config);
      if (!footprint) throw new Error(`No se pudo calcular la huella de ${type.label}.`);
      const textDiameter = Math.min(footprint.width, footprint.length) * 0.88;
      const textType = { referenceAspect: 1, flipReferenceU: true };
      const textConfig = {
        ...config,
        markingWidth: textDiameter,
        length: textDiameter
      };
      const sourceGeometry = manualRoadMarkingReferenceGeometry(textConfig, textType, frame);
      const geometry = conformMarkingGeometryToSurface(
        sourceGeometry,
        frame.position.y,
        markingLift,
        frame,
        config.station,
        true
      );
      sourceGeometry.dispose();
      const texture = manualRoadMarkingSpeedTextTexture(config.speedValue ?? 50);
      const mesh = new THREE.Mesh(
        geometry,
        markingRibbonMaterial(type.color ?? MARKING_COLORS.white, texture)
      );
      mesh.renderOrder = 12;
      mesh.userData.manualRoadMarkingId = config.id;
      mesh.userData.disposeManualRoadMarkingTexture = true;
      group.add(mesh);
    }
  }
  return group.children.length ? group : null;
}

function rebuildManualRoadMarkings() {
  const selectedId = selectedObject?.userData?.manualRoadMarkingId;
  disposeManualRoadMarkingMesh();
  manualRoadMarkingMesh = new THREE.Group();
  manualRoadMarkingMesh.name = 'Marcaciones puntuales del corredor';
  manualRoadMarkingConfigs.forEach(config => {
    const marking = buildManualRoadMarking(config);
    if (marking) manualRoadMarkingMesh.add(marking);
  });
  if (!manualRoadMarkingMesh.children.length) {
    manualRoadMarkingMesh = null;
    if (selectedId !== undefined) clearSelection();
    return;
  }
  manualRoadMarkingMesh.visible = $('chkCorridor').checked && $('chkRoadMarkings').checked;
  scene.add(manualRoadMarkingMesh);
  if (selectedId !== undefined) {
    const updatedMarking = manualRoadMarkingMesh.children.find(marking =>
      marking.userData.manualRoadMarkingId === selectedId
    );
    if (updatedMarking) selectObject(updatedMarking);
    else clearSelection();
  }
}

function selectedManualRoadMarkingConfig() {
  const id = selectedObject?.userData?.manualRoadMarkingId;
  return manualRoadMarkingConfigs.find(config => config.id === id) || null;
}

function updateManualRoadMarkingStationRange() {
  if (activePath.length < 2) return;
  const firstStation = Number.isFinite(activePath[0].station) ? activePath[0].station : 0;
  const lastStation = Number.isFinite(activePath[activePath.length - 1].station)
    ? activePath[activePath.length - 1].station
    : firstStation + activePath.slice(1).reduce((distance, point, index) =>
      distance + Math.hypot(
        point.x - activePath[index].x,
        point.z - activePath[index].z
      ), 0);
  ['manualRoadMarkingStation', 'selectedManualRoadMarkingStation'].forEach(id => {
    const input = $(id);
    if (!input) return;
    input.min = String(firstStation);
    input.max = String(lastStation);
    if (!input.value || Number(input.value) < firstStation || Number(input.value) > lastStation) {
      input.value = String(firstStation);
    }
  });
}

function readManualRoadMarkingEditor(prefix) {
  const type = $(`${prefix}Type`).value;
  const station = Number.parseFloat($(`${prefix}Station`).value);
  const offset = Number.parseFloat($(`${prefix}Offset`).value);
  const roadWidth = Number.parseFloat($(`${prefix}Width`).value);
  const definition = MANUAL_ROAD_MARKING_TYPES.find(item => item.id === type);
  const markingWidthInput = Number.parseFloat($(`${prefix}SymbolWidth`)?.value);
  const markingWidth = Number.isFinite(markingWidthInput)
    ? markingWidthInput
    : definition?.width ?? 1;
  const length = Number.parseFloat($(`${prefix}Length`).value);
  const stripeWidth = Number.parseFloat($(`${prefix}StripeWidth`)?.value);
  const stripeGap = Number.parseFloat($(`${prefix}StripeGap`)?.value);
  const stripeCount = Number.parseFloat($(`${prefix}StripeCount`)?.value);
  const speedValue = Number.parseFloat($(`${prefix}SpeedValue`)?.value);
  const rotation = Number.parseFloat($(`${prefix}Rotation`).value);
  const height = Number.parseFloat($(`${prefix}Height`).value);
  if (!MANUAL_ROAD_MARKING_TYPES.some(item => item.id === type)) {
    return { error: 'Selecciona un tipo de marcación válido.' };
  }
  if (!Number.isFinite(station) || !roadMarkingPathFrameAt(station)) {
    return { error: 'La progresiva debe estar dentro del intervalo del alineamiento activo.' };
  }
  if (!Number.isFinite(offset) || offset < -20 || offset > 20) {
    return { error: 'El desplazamiento lateral debe estar entre -20 y 20 m.' };
  }
  if ((definition?.layout === 'road-width' || definition?.layout === 'crossing') &&
      (!Number.isFinite(roadWidth) || roadWidth < 1 || roadWidth > 40)) {
    return { error: 'El ancho de calzada/carril debe estar entre 1 y 40 m.' };
  }
  if (type === 'pedestrian-crossing' &&
      (!Number.isFinite(length) || length < 2 || length > 20)) {
    return { error: 'La profundidad del cruce peatonal debe estar entre 2 y 20 m.' };
  }
  if (definition?.layout !== 'pedestrian-crossing' &&
      (!Number.isFinite(length) || length < 0.1 || length > 40)) {
    return { error: 'La longitud del símbolo debe estar entre 0,10 y 40 m.' };
  }
  if (definition?.layout !== 'road-width' && definition?.layout !== 'crossing' &&
      (!Number.isFinite(markingWidth) || markingWidth < 0.1 || markingWidth > 40)) {
    return { error: 'El ancho del símbolo debe estar entre 0,10 y 40 m.' };
  }
  if (type === 'pedestrian-crossing' &&
      (!Number.isFinite(stripeWidth) || stripeWidth < 0.30 || stripeWidth > 0.50)) {
    return { error: 'El ancho de franja debe estar entre 0,30 y 0,50 m según la normativa.' };
  }
  if (type === 'pedestrian-crossing' &&
      (!Number.isFinite(stripeGap) || stripeGap < 0.10 || stripeGap > 1.50)) {
    return { error: 'La separación entre franjas debe estar entre 0,10 y 1,50 m.' };
  }
  if (type === 'pedestrian-crossing' &&
      (!Number.isInteger(stripeCount) || stripeCount < 0 || stripeCount > 40)) {
    return { error: 'El número de franjas debe ser entre 0 (automático) y 40.' };
  }
  if (type.startsWith('speed-limit-50') &&
      (!Number.isInteger(speedValue) || speedValue < 10 || speedValue > 130 ||
       speedValue % 10 !== 0)) {
    return { error: 'La velocidad debe ser un múltiplo de 10 entre 10 y 130 km/h.' };
  }
  let crossingLength = length;
  if (type === 'pedestrian-crossing' && stripeCount > 0) {
    crossingLength = Math.max(
      length,
      pedestrianCrossingDepthForStripeCount(stripeCount, stripeWidth, stripeGap)
    );
    if (crossingLength > 20) {
      return {
        error: `Ese número de franjas requiere ${crossingLength.toFixed(2)} m de profundidad; el máximo es 20 m.`
      };
    }
  }
  if (!Number.isFinite(rotation) || rotation < -180 || rotation > 180) {
    return { error: 'La rotación debe estar entre -180° y 180°.' };
  }
  if (!Number.isFinite(height) || height < -1 || height > 5) {
    return { error: 'La altura sobre la rasante debe estar entre -1 y 5 m.' };
  }
  return {
    config: {
      type,
      station,
      offset,
      roadWidth,
      markingWidth,
      length: crossingLength,
      stripeWidth: type === 'pedestrian-crossing'
        ? THREE.MathUtils.clamp(Number.isFinite(stripeWidth) ? stripeWidth : 0.40, 0.30, 0.50)
        : 0.40,
      stripeGap: type === 'pedestrian-crossing'
        ? THREE.MathUtils.clamp(Number.isFinite(stripeGap) ? stripeGap : 0.40, 0.10, 1.50)
        : 0.40,
      stripeCount: type === 'pedestrian-crossing'
        ? (Number.isInteger(stripeCount) ? stripeCount : 0)
        : 0,
      speedValue: type.startsWith('speed-limit-50') ? speedValue : 50,
      rotation,
      height
    }
  };
}

function restoreManualRoadMarkings(configs) {
  manualRoadMarkingConfigs = configs.map(config => ({ ...config }));
  nextManualRoadMarkingId = manualRoadMarkingConfigs.reduce(
    (maximum, config) => Math.max(maximum, config.id),
    0
  ) + 1;
  rebuildManualRoadMarkings();
}

function addManualRoadMarking() {
  if (activePath.length < 2) {
    setStatus('Carga o genera un alineamiento antes de agregar una marcación.');
    return;
  }
  const result = readManualRoadMarkingEditor('manualRoadMarking');
  if (result.error) {
    setStatus(result.error);
    return;
  }
  const before = manualRoadMarkingConfigs.map(config => ({ ...config }));
  const config = { ...result.config, id: nextManualRoadMarkingId++ };
  manualRoadMarkingConfigs = [...manualRoadMarkingConfigs, config];
  rebuildManualRoadMarkings();
  const added = manualRoadMarkingMesh?.children.find(marking =>
    marking.userData.manualRoadMarkingId === config.id
  );
  if (!added) {
    manualRoadMarkingConfigs = before;
    rebuildManualRoadMarkings();
    setStatus('No se pudo ubicar la marcación sobre el corredor en esa progresiva.');
    return;
  }
  selectObject(added);
  $('manualRoadMarkingLength').value = String(config.length);
  pushSnapshotUndo('agregar marcación vial', before, manualRoadMarkingConfigs, restoreManualRoadMarkings);
  setStatus(`Marcación agregada en la progresiva ${config.station.toFixed(2)} m.`);
}

function applySelectedManualRoadMarkingProperties() {
  const current = selectedManualRoadMarkingConfig();
  if (!current) {
    setStatus('Selecciona una marcación puntual antes de editarla.');
    return;
  }
  const result = readManualRoadMarkingEditor('selectedManualRoadMarking');
  if (result.error) {
    setStatus(result.error);
    return;
  }
  const before = manualRoadMarkingConfigs.map(config => ({ ...config }));
  manualRoadMarkingConfigs = manualRoadMarkingConfigs.map(config =>
    config.id === current.id ? { ...result.config, id: current.id } : config
  );
  rebuildManualRoadMarkings();
  pushSnapshotUndo('editar marcación vial', before, manualRoadMarkingConfigs, restoreManualRoadMarkings);
  setStatus(`Marcación actualizada en la progresiva ${result.config.station.toFixed(2)} m.`);
}

function loadSelectedRoadMarkingProperties(marking) {
  const isManual = marking.userData?.manualRoadMarking === true;
  $('selectedGeneratedRoadMarkingProperties').hidden = isManual;
  $('selectedManualRoadMarkingProperties').hidden = !isManual;
  if (isManual) {
    const config = manualRoadMarkingConfigs.find(item =>
      item.id === marking.userData.manualRoadMarkingId
    );
    if (!config) return;
    const definition = MANUAL_ROAD_MARKING_TYPES.find(item => item.id === config.type);
    const source = $('manualRoadMarkingType');
    const target = $('selectedManualRoadMarkingType');
    const options = Array.from(source.children, child => child.cloneNode(true));
    const hasCurrentType = Array.from(source.options).some(option => option.value === config.type);
    if (!hasCurrentType) {
      const legacyOption = document.createElement('option');
      legacyOption.value = config.type;
      legacyOption.textContent = config.type === 'speed-limit-50-high'
        ? '50 km/h (existente, tamaño alta velocidad)'
        : MANUAL_ROAD_MARKING_TYPES.find(item => item.id === config.type)?.label || config.type;
      legacyOption.hidden = true;
      options.push(legacyOption);
    }
    target.replaceChildren(...options);
    target.value = config.type;
    $('selectedManualRoadMarkingStation').value = String(config.station);
    $('selectedManualRoadMarkingOffset').value = String(config.offset);
    $('selectedManualRoadMarkingWidth').value = String(config.roadWidth);
    $('selectedManualRoadMarkingSymbolWidth').value =
      String(config.markingWidth ?? definition?.width ?? 1);
    $('selectedManualRoadMarkingLength').value = String(config.length);
    $('selectedManualRoadMarkingStripeWidth').value =
      String(Number.isFinite(config.stripeWidth) ? config.stripeWidth : 0.40);
    $('selectedManualRoadMarkingStripeGap').value =
      String(Number.isFinite(config.stripeGap) ? config.stripeGap : 0.40);
    $('selectedManualRoadMarkingStripeCount').value =
      String(Number.isInteger(config.stripeCount) ? config.stripeCount : 0);
    $('selectedManualRoadMarkingSpeedValue').value = String(config.speedValue ?? 50);
    $('selectedManualRoadMarkingRotation').value = String(config.rotation);
    $('selectedManualRoadMarkingHeight').value = String(config.height);
    updateManualRoadMarkingEditor(config.type, 'selectedManualRoadMarking');
    return;
  }
  [
    ['markingRoadClass', 'selectedMarkingRoadClass'],
    ['markingCenterType', 'selectedMarkingCenterType'],
    ['markingZone', 'selectedMarkingZone']
  ].forEach(([sourceId, targetId]) => {
    const source = $(sourceId);
    const target = $(targetId);
    target.replaceChildren(...Array.from(source.children, child => child.cloneNode(true)));
    target.value = source.value;
  });
  $('selectedMarkingHeightAboveProfile').value = $('markingHeightAboveProfile').value;
  $('selectedRoadMarkingOffset').value = Number(marking.userData.roadMarkingOffset).toFixed(2);
  $('selectedRoadMarkingOffset').dataset.markingId = marking.userData.roadMarkingId;
  syncRoadMarkingControlState();
}

function buildGeneratedRoadMarkings(markingData, markingOptions = {}) {
  const { points, center, width, distances } = markingData;
  if (!points || points.length < 2) return null;

  const spec = resolveRoadMarkingSpec(markingOptions);
  const group = new THREE.Group();
  group.name = 'Marcas de vía (corredor generado)';

  const halfWidth = width / 2;
  const markingLift = Number.isFinite(Number(markingOptions.heightAboveProfile))
    ? Number(markingOptions.heightAboveProfile)
    : 0.025;
  const pointAt = (index, offsetFromCenter, ribbonWidth, side, horizontalOffset) => {
    const lateralPosition = offsetFromCenter - horizontalOffset + side * ribbonWidth / 2;
    const t = (halfWidth - lateralPosition) / width;
    const point = new THREE.Vector3()
      .copy(center[index].r)
      .lerp(center[index].l, t);
    point.y += markingLift;
    return point;
  };
  const buildSamples = (offsetFromCenter, ribbonWidth, horizontalOffset = 0) => points.map((_, index) => ({
    distance: distances[index],
    left: pointAt(index, offsetFromCenter, ribbonWidth, -1, horizontalOffset),
    right: pointAt(index, offsetFromCenter, ribbonWidth, 1, horizontalOffset)
  }));
  const addLineGroup = (id, label, offset, build) => {
    const lineGroup = new THREE.Group();
    lineGroup.name = label;
    lineGroup.userData.roadMarkingId = id;
    lineGroup.userData.roadMarkingOffset = offset;
    build(lineGroup);
    if (lineGroup.children.length) group.add(lineGroup);
  };
  spec.centerLines.forEach((line, index) => {
    const id = `center-${index}`;
    const override = Number(markingOptions.roadMarkingOffsets?.[id]);
    const offset = Number.isFinite(override) ? override : line.offset - spec.horizontalOffsetCenter;
    addLineGroup(id, `Marca central ${index + 1}`, offset, lineGroup => {
      addMarkingRibbons(
        lineGroup,
        buildSamples(offset, line.width),
        Infinity,
        line.color,
        line.dashPattern
      );
    });
  });

  if (halfWidth > DEFAULT_EDGE_INSET + spec.edgeWidth) {
    [
      { id: 'edge-left', label: 'Marca de borde izquierda', offset: -halfWidth + DEFAULT_EDGE_INSET, correction: spec.horizontalOffsetLeft },
      { id: 'edge-right', label: 'Marca de borde derecha', offset: halfWidth - DEFAULT_EDGE_INSET, correction: spec.horizontalOffsetRight }
    ].forEach(edge => {
      const override = Number(markingOptions.roadMarkingOffsets?.[edge.id]);
      const offset = Number.isFinite(override) ? override : edge.offset - edge.correction;
      addLineGroup(edge.id, edge.label, offset, lineGroup => {
        addMarkingRibbons(
          lineGroup,
          buildSamples(offset, spec.edgeWidth),
          Infinity,
          spec.edgeColor
        );
      });
    });
  }

  return group.children.length ? group : null;
}

function rebuildRoadMarkings() {
  const options = currentRoadMarkingOptions();
  const signature = JSON.stringify({ ...options, vertExag: CONFIG.vertExag });
  const selectedMarkingId = selectedObject?.userData?.roadMarkingId;
  if (roadMarkingRebuildTimer) {
    window.clearTimeout(roadMarkingRebuildTimer);
    roadMarkingRebuildTimer = 0;
  }
  if (markingMesh && markingMesh.userData?.markingSignature === signature) {
    updateCorridorVisibility();
    return;
  }
  clearRoadMarkings();
  if (activeAlignment && corridorComponents.some(component => component.key === 'asphalt')) {
    const origin = modelOrigin || alignmentModelOrigin(activeAlignment);
    markingMesh = crossSectionRoadMarkings(activeAlignment, CONFIG.vertExag, origin, options);
    if (markingMesh) {
      markingMesh.userData.markingSignature = signature;
      scene.add(markingMesh);
    }
  } else if (corridorMesh?.userData?.markingData) {
    markingMesh = buildGeneratedRoadMarkings(corridorMesh.userData.markingData, options);
    if (markingMesh) {
      markingMesh.userData.markingSignature = signature;
      scene.add(markingMesh);
    }
  }
  updateCorridorVisibility();
  if (selectedMarkingId && markingMesh) {
    const updatedMarking = [];
    markingMesh.traverse(object => {
      if (object.userData?.roadMarkingId === selectedMarkingId) updatedMarking.push(object);
    });
    if (updatedMarking[0]) selectObject(updatedMarking[0]);
  }
}

function applySelectedRoadMarkingOffset() {
  const markingId = selectedObject?.userData?.roadMarkingId;
  const offset = Number.parseFloat($('selectedRoadMarkingOffset').value);
  const height = Number.parseFloat($('selectedMarkingHeightAboveProfile').value);
  const roadClass = $('selectedMarkingRoadClass').value;
  const centerType = $('selectedMarkingCenterType').value;
  const zone = $('selectedMarkingZone').value;
  if (!markingId) {
    setStatus('Selecciona una marca de vía antes de modificar su desplazamiento.');
    return;
  }
  if (!Number.isFinite(offset) || offset < -10 || offset > 10) {
    setStatus('El desplazamiento desde el eje debe estar entre -10 y 10 m.');
    return;
  }
  if (!Number.isFinite(height) || height < -1 || height > 5) {
    setStatus('La altura sobre la rasante debe estar entre -1 y 5 m.');
    return;
  }
  const before = {
    roadClass: $('markingRoadClass').value,
    centerType: $('markingCenterType').value,
    zone: $('markingZone').value,
    height: $('markingHeightAboveProfile').value,
    offsets: { ...roadMarkingOffsets }
  };
  $('markingRoadClass').value = roadClass;
  $('markingCenterType').value = centerType;
  $('markingZone').value = zone;
  $('markingHeightAboveProfile').value = String(height);
  roadMarkingOffsets[markingId] = offset;
  syncRoadMarkingControlState();
  rebuildRoadMarkings();
  const after = {
    roadClass,
    centerType,
    zone,
    height: String(height),
    offsets: { ...roadMarkingOffsets }
  };
  pushSnapshotUndo('editar propiedades de marca de vía', before, after, snapshot => {
    $('markingRoadClass').value = snapshot.roadClass;
    $('markingCenterType').value = snapshot.centerType;
    $('markingZone').value = snapshot.zone;
    $('markingHeightAboveProfile').value = snapshot.height;
    roadMarkingOffsets = { ...snapshot.offsets };
    syncRoadMarkingControlState();
    rebuildRoadMarkings();
  });
  setStatus(`Propiedades de las marcas actualizadas; desplazamiento de la seleccionada: ${offset.toFixed(2)} m desde el eje.`);
}

let roadMarkingRebuildTimer = 0;
function scheduleRoadMarkingRebuild(delay = 80) {
  if (roadMarkingRebuildTimer) window.clearTimeout(roadMarkingRebuildTimer);
  roadMarkingRebuildTimer = window.setTimeout(() => {
    roadMarkingRebuildTimer = 0;
    rebuildRoadMarkings();
  }, delay);
}

function addRoadMarkings() {
  const checkbox = $('chkRoadMarkings');
  if (checkbox) {
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change', { bubbles: true }));
  }
  rebuildRoadMarkings();
  const status = $('roadMarkingStatus');
  const hasMarkings = Boolean(markingMesh);
  if (status) {
    status.textContent = hasMarkings
      ? 'Marcas de vía añadidas al corredor.'
      : 'Carga o genera un corredor antes de añadir marcas.';
  }
  setStatus(hasMarkings
    ? 'Marcas de vía añadidas y configuradas.'
    : 'No hay corredor disponible para añadir marcas de vía.');
  if (hasMarkings) setToolbarButtonState('hudMarkings', true);
  return hasMarkings;
}

function clearRoadMarkings() {
  if (!markingMesh) return;
  scene.remove(markingMesh);
  markingMesh.traverse(object => {
    if (object.geometry) object.geometry.dispose();
    if (Array.isArray(object.material)) object.material.forEach(material => material.dispose());
    else object.material?.dispose();
  });
  markingMesh = null;
}

function rebuildAlignmentCorridorComponents(alignment, origin) {
  const sourceSectionCount = alignment.crossSectionsSourceCount ??
    alignment.crossSections?.length ?? 0;
  const generatedComponents = crossSectionComponentMeshes(
    alignment,
    CONFIG.vertExag,
    origin,
    asphaltTex,
    $('chkInterpolateSlopeGaps').checked,
    terrainMesh,
    sourceSectionCount <= 500
      ? null
      : { includePoints: true, includeLinks: true, includeShapes: true, includeSlopeFills: false }
  );
  const baselineKey = getAlignmentToolspaceKey(alignment);
  generatedComponents.forEach(component => {
    component.baselineName = alignment.name;
    component.baselineKey = baselineKey;
    component.mesh.userData.toolspaceOwnerKey = baselineKey;
    component.mesh.userData.baselineName = alignment.name;
  });
  corridorComponents = generatedComponents.filter(component => {
    const deleted = deletedCorridorComponentKeys.has(corridorComponentDeletionKey(component));
    if (deleted) disposeCorridorComponent(component);
    return !deleted;
  });
  corridorComponents.forEach(component => {
    const materialKey = corridorMaterialAssignments.get(component.key)
      ?? inferCorridorMaterialPreset(component.label);
    applyCorridorComponentMaterial(component, materialKey);
  });
  subassemblyDefinitions
    .filter(definition => definition.applied)
    .forEach(definition => {
      corridorComponents.push(...buildSubassemblyComponents(definition, activePath));
    });
  corridorComponents.forEach(component => {
    component.baselineName = alignment.name;
    component.baselineKey = baselineKey;
    component.mesh.userData.toolspaceOwnerKey = baselineKey;
    component.mesh.userData.baselineName = alignment.name;
  });
  corridorComponents.forEach(component => {
    if (component.mesh?.isLineSegments &&
      component.mesh.userData.source === 'LandXML Corridor Link' &&
      component.key === 'link:top' && !corridorComponentVisibility.has(component.key)) {
      corridorComponentVisibility.set(component.key, false);
    }
  });
  trimCorridorSlopesToRoad(alignment, origin);
  corridorComponents.forEach(component => scene.add(component.mesh));
  renderCorridorComponentControls();

  if (terrainMesh?.userData.source === 'LandXML TIN' &&
    !/corredor|corridor/i.test(terrainMesh.name || '')) {
    const showComponents = $('chkCorridor').checked && $('chkComponents').checked;
    trimTerrainForVisibleCorridorSlopes(
      terrainMesh,
      alignment,
      origin,
      showComponents
    );
  }
}

function clearImportedBaselineComponents() {
  const removedComponents = new Set();
  importedBaselineComponents.forEach(components => {
    components.forEach(component => {
      removedComponents.add(component);
      disposeCorridorComponent(component);
    });
  });
  importedBaselineComponents.clear();
  corridorComponents = corridorComponents.filter(component => !removedComponents.has(component));
}

async function rebuildAdditionalBaselineComponents() {
  clearImportedBaselineComponents();
  const additionalBaselines = corridorBaselines.filter(record =>
    record.alignment !== activeAlignment
  );
  const previousStatus = $('status').textContent;
  const origin = modelOrigin || (activeAlignment
    ? alignmentModelOrigin(activeAlignment)
    : null);
  for (let index = 0; index < additionalBaselines.length; index++) {
    const { alignment } = additionalBaselines[index];
    const displayAlignment = corridorDisplayAlignment(alignment);
    setStatus(`Construyendo baseline "${alignment.name}" (${index + 2}/${corridorBaselines.length})...`);
    await new Promise(resolve => setTimeout(resolve, 0));
    const baselineOrigin = origin || alignmentModelOrigin(alignment);
    const sourceSectionCount = alignment.crossSectionsSourceCount ??
      alignment.crossSections?.length ?? 0;
    const baselineKey = getAlignmentToolspaceKey(alignment);
    const components = crossSectionComponentMeshes(
      displayAlignment,
      CONFIG.vertExag,
      baselineOrigin,
      asphaltTex,
      $('chkInterpolateSlopeGaps').checked,
      terrainMesh,
      sourceSectionCount <= 500
        ? null
        : { includePoints: true, includeLinks: true, includeShapes: true, includeSlopeFills: false }
    );
    const hasImportedTopData = (displayAlignment.crossSections || []).some(section =>
      section.surfaces.some(surface =>
        /corredor general|^top$/i.test(String(surface.name || ''))
      )
    );
    components.forEach(component => {
      component.baselineName = alignment.name;
      component.baselineKey = baselineKey;
      component.mesh.userData.toolspaceOwnerKey = baselineKey;
      component.mesh.userData.baselineName = alignment.name;
      const materialKey = corridorMaterialAssignments.get(component.key)
        ?? inferCorridorMaterialPreset(component.label);
      applyCorridorComponentMaterial(component, materialKey);
    });
    trimCorridorSlopesToRoad(displayAlignment, baselineOrigin, components);
    trimBenchComponentsAtIntersections(alignment, baselineOrigin, components);
    components.forEach(component => {
      if (component.mesh?.isLineSegments &&
        component.mesh.userData.source === 'LandXML Corridor Link' &&
        component.key === 'link:top' && !corridorComponentVisibility.has(component.key)) {
        corridorComponentVisibility.set(component.key, false);
      }
      scene.add(component.mesh);
    });
    importedBaselineComponents.set(baselineKey, components);
    corridorComponents.push(...components);
  }
  updateCorridorVisibility(false);
  renderCorridorComponentControls();
  renderToolspace();
  setStatus(previousStatus);
}

function buildAlignmentVisualization(alignment) {
  clearAlignmentLabels();
  clearImportedBaselineComponents();
  if (corridorMaterialAlignment !== alignment) {
    if (!preserveLoadedCorridorPresentation) {
      corridorMaterialAssignments.clear();
      corridorMaterialColorOverrides.clear();
      corridorComponentVisibility.clear();
    }

    preserveLoadedCorridorPresentation = false;
    deletedCorridorComponentKeys.clear();
    corridorMaterialAlignment = alignment;
    $('corridorComponentSearch').value = '';
  }
  clearSelection();
  const origin = modelOrigin || useModelOrigin(alignmentModelOrigin(alignment));
  if (currentProfile) alignment.externalProfile = currentProfile;
  const displayAlignment = corridorDisplayAlignment(alignment);
  const naturalMesh = crossSectionSurfaceToMesh(displayAlignment, /terreno natural|natural ground|existing ground/i, CONFIG.vertExag, origin);
  if (naturalMesh && !hasImportedSurface) {
    setTerrain(naturalMesh, createSurfaceSampler(naturalMesh), false);
  } else if (naturalMesh) {
    naturalMesh.geometry.dispose();
    naturalMesh.material.dispose();
  } else if (terrainMesh?.userData.placeholder) {
    clearTerrain();
  }

  clearRoadsideTrees();
  activeAlignment = alignment;
  if ($('chkShowAlign')) $('chkShowAlign').checked = true;
  updateTrafficSpeedControls();
  const path = alignmentToPoints(alignment, CONFIG.vertExag, origin);
  activePath = path;
  rebuildAlignmentLabels(path);
  updateManualRoadMarkingStationRange();
  drive.setPoints(path);
  applyAlignmentStyleToActive();
  if (drive.line) {
    drive.line.userData.source = 'Alineamiento horizontal';
    drive.line.userData.properties = entityProperties({
      Nombre: activeAlignment.name,
      'Progresiva inicial': activeAlignment.stationStart,
      'Longitud': activeAlignment.length,
      'Puntos de geometría': activeAlignment.points?.length,
      'Secciones transversales': activeAlignment.crossSections?.length
    });
  }
  if (drive.line && !scene.children.includes(drive.line)) scene.add(drive.line);
  corridorFrequencySourceSurface = null;
  buildCorridor([], parseFloat($('corrWidth').value));
  rebuildAlignmentCorridorComponents(displayAlignment, origin);

  const importedCorridorSurface = getImportedCorridorSurface();
  const hasImportedCorridorSurface = Boolean(importedCorridorSurface);
  const hasImportedTopData = (displayAlignment.crossSections || []).some(section =>
    section.surfaces.some(surface =>
      /corredor general|^top$/i.test(String(surface.name || ''))
    )
  );
  trimBenchComponentsAtIntersections(alignment, origin);
  const hasAppliedFrequency = Number.isFinite(displayAlignment.corridorDisplayFrequency);
  const corridorSurface = hasImportedCorridorSurface && !hasAppliedFrequency
    ? null
    : crossSectionSurfaceToMesh(displayAlignment, /corredor general/i, CONFIG.vertExag, origin)
      || crossSectionSurfaceToMesh(displayAlignment, /^top$/i, CONFIG.vertExag, origin);
  const frequencyCorridorSurface = hasAppliedFrequency && !corridorSurface
    ? createFrequencyCorridorSurface(corridorComponents, alignment)
    : null;
  if (corridorSurface) {
    if (hasImportedCorridorSurface && hasAppliedFrequency) {
      corridorFrequencySourceSurface = importedCorridorSurface;
    }
    corridorMesh = corridorSurface;
    corridorMesh.visible = $('chkCorridor').checked;
    scene.add(corridorMesh);
    window.corridorMesh = corridorMesh;
  } else if (frequencyCorridorSurface) {
    if (hasImportedCorridorSurface) corridorFrequencySourceSurface = importedCorridorSurface;
    corridorMesh = frequencyCorridorSurface;
    corridorMesh.visible = $('chkCorridor').checked;
    scene.add(corridorMesh);
    window.corridorMesh = corridorMesh;
  } else if (hasImportedCorridorSurface) {
    corridorMesh = importedCorridorSurface;
    corridorMesh.visible = $('chkCorridor').checked;
    window.corridorMesh = corridorMesh;
  } else if (corridorComponents.length === 0 && !hasImportedTopData) {
    buildCorridor(path, parseFloat($('corrWidth').value), true);
  }

  if (corridorComponents.some(component => component.key === 'asphalt')) {
    markingMesh = crossSectionRoadMarkings(displayAlignment, CONFIG.vertExag, origin, currentRoadMarkingOptions());
    if (markingMesh) scene.add(markingMesh);
  }
  rebuildManualRoadMarkings();
  updateCorridorVisibility();
  createTraffic(path);
  rebuildGuardrails(path);
  rebuildRoadsideAssets(path);
  const bounds = corridorFocusBounds();
  if (!bounds.isEmpty()) {
    updateLightingForBox(bounds);
    fitCameraToBox(bounds);
    if (drive.follow && !orbitControls.enabled) drive.updateCamera(0);
  }

  const sectionTypes = new Set(corridorComponents.map(component => component.key));
  const hasNaturalData = (displayAlignment.crossSections || []).some(section =>
    section.surfaces.some(surface => /terreno natural|natural ground|existing ground/i.test(surface.name))
  );
  const sourceSections = alignment.crossSectionsSourceCount ?? alignment.crossSections?.length ?? 0;
  const sectionSummary = hasAppliedFrequency
    ? `${displayAlignment.crossSections.length} secciones 3D a ${displayAlignment.corridorDisplayFrequency.toFixed(2)} m ` +
      `(muestreadas desde ${sourceSections} secciones importadas)`
    : sourceSections > (alignment.crossSections?.length || 0)
      ? `${alignment.crossSections.length} de ${sourceSections} secciones transversales válidas`
      : `${alignment.crossSections?.length || 0} secciones transversales`;
  return {
    points: path.length,
    sections: displayAlignment.crossSections?.length || 0,
    sectionSummary,
    sectionTypes: sectionTypes.size,
    hasNaturalData
  };
}

function clearAlignmentLabels() {
  if (!alignmentLabelRoot) return;
  alignmentLabelRoot.children.forEach(label => {
    label.material?.map?.dispose();
    label.material?.dispose();
  });
  alignmentLabelRoot.clear();
  alignmentLabelRoot.removeFromParent();
  alignmentLabelRoot = null;
}

function createAlignmentLabelTexture(text, color = '#111111') {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 96;
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.font = '700 46px Segoe UI, sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = color;
  context.fillText(text, canvas.width / 2, canvas.height / 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function pointOnPathAtProgress(path, progress) {
  if (!path?.length) return null;
  if (path.length === 1) return path[0].clone();
  const cumulative = [0];
  for (let index = 1; index < path.length; index += 1) {
    cumulative.push(cumulative[index - 1] + path[index].distanceTo(path[index - 1]));
  }
  const total = cumulative[cumulative.length - 1];
  if (total <= 0) return path[0].clone();
  const target = THREE.MathUtils.clamp(progress, 0, 1) * total;
  for (let index = 1; index < path.length; index += 1) {
    if (target > cumulative[index]) continue;
    const span = cumulative[index] - cumulative[index - 1];
    const fraction = span > 0
      ? THREE.MathUtils.clamp((target - cumulative[index - 1]) / span, 0, 1)
      : 0;
    return path[index - 1].clone().lerp(path[index], fraction);
  }
  return path[path.length - 1].clone();
}

function normalizeAlignmentLabelStyle(style = {}) {
  const interval = Number(style.interval);
  const offset = Number(style.offset);
  return {
    interval: Number.isFinite(interval)
      ? THREE.MathUtils.clamp(interval, 1, 1000)
      : DEFAULT_ALIGNMENT_LABEL_STYLE.interval,
    offset: Number.isFinite(offset)
      ? THREE.MathUtils.clamp(offset, 0, 1000)
      : DEFAULT_ALIGNMENT_LABEL_STYLE.offset,
    color: typeof style.color === 'string' && /^#[0-9a-f]{6}$/i.test(style.color)
      ? style.color
      : DEFAULT_ALIGNMENT_LABEL_STYLE.color,
    visible: style.visible !== false
  };
}

function alignmentLabelStyleForKey(key) {
  return normalizeAlignmentLabelStyle(
    alignmentLabelSettings.get(key) || alignmentLabelSettings.get('alignment:all')
  );
}

function rebuildAlignmentLabels(path) {
  clearAlignmentLabels();
  if (!path || path.length < 2 ||
      !path.every(point => Number.isFinite(point.station))) return;
  const startStation = path[0].station;
  const endStation = path[path.length - 1].station;
  if (!Number.isFinite(startStation) || !Number.isFinite(endStation) ||
      endStation <= startStation) return;
  const key = getAlignmentToolspaceKey(activeAlignment);
  const labelStyle = alignmentLabelStyleForKey(key);
  if (!labelStyle.visible) return;
  const interval = labelStyle.interval;
  const firstStation = Math.ceil(
    (startStation - labelStyle.offset) / interval
  ) * interval + labelStyle.offset;
  const labelRoot = new THREE.Group();
  labelRoot.name = 'Etiquetas de alineamiento';
  labelRoot.userData.toolspaceKey = getAlignmentToolspaceKey(activeAlignment);
  let count = 0;
  for (let station = firstStation;
    station <= endStation && count < 500;
    station += interval) {
    const progress = pathProgressAtStation(path, station);
    if (!progress) continue;
    const point = pointOnPathAtProgress(path, progress.progress);
    if (!point) continue;
    const texture = createAlignmentLabelTexture(
      formatStationValue(station),
      labelStyle.color
    );
    const label = new THREE.Sprite(new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      depthTest: false
    }));
    label.position.copy(point);
    label.position.y += 0.55;
    label.scale.set(3.2, 0.96, 1);
    label.center.set(0.5, 0.5);
    label.renderOrder = 11;
    labelRoot.add(label);
    count += 1;
  }
  labelRoot.visible = !isToolspaceEntryHidden(labelRoot.userData.toolspaceKey);
  scene.add(labelRoot);
  alignmentLabelRoot = labelRoot;
}

async function rebuildCorridorFrequencyPresentation(baseline) {
  const displayAlignment = corridorDisplayAlignment(baseline.alignment);
  if (baseline.alignment === activeAlignment) {
    buildAlignmentVisualization(baseline.alignment);
  }
  if (corridorBaselines.length > 1) await rebuildAdditionalBaselineComponents();
  const frequency = displayAlignment.corridorDisplayFrequency;
  setStatus(frequency
    ? `Corredor actualizado en 3D a ${frequency.toFixed(2)} m; ` +
      `${displayAlignment.crossSections.length} secciones interpoladas. ` +
      'Guarda el proyecto para conservar el cambio.'
    : 'Se restauró la geometría con las secciones importadas. Guarda el proyecto para conservar el cambio.');
}

async function applyCorridorBaselineProfileSelection(baseline, profileName) {
  const { alignment } = baseline;
  const key = baseline.key || corridorBaselineKey(alignment, '', 0);
  if (profileName) {
    const profile = alignment.profiles?.find(candidate =>
      candidate.name === profileName && candidate.points?.length >= 2
    );
    if (!profile) throw new Error(`El perfil "${profileName}" no pertenece a ${alignment.name}.`);
    alignment.corridorReferenceProfile = profile;
  } else {
    delete alignment.corridorReferenceProfile;
  }

  baseline.path = alignmentToPoints(
    alignment,
    CONFIG.vertExag,
    modelOrigin || baseline.origin || alignmentModelOrigin(alignment)
  );
  if (profileName) corridorReferenceProfileOverrides.set(key, profileName);
  else corridorReferenceProfileOverrides.delete(key);

  if (alignment === activeAlignment) buildAlignmentVisualization(alignment);
  if (corridorBaselines.length > 1) await rebuildAdditionalBaselineComponents();
  renderToolspace();
  setStatus(
    `Perfil vertical ${profileName ? `"${profileName}"` : 'automático'} aplicado a ` +
    `${alignment.name}. Guarda el proyecto para conservar el ajuste.`
  );
}

// ---------- Controles manuales ----------
const manualControls = new PointerLockControls(camera, renderer.domElement);
scene.add(manualControls.getObject());
const velocity = new THREE.Vector3();
const direction = new THREE.Vector3();
const keys = {};
function isTextEntryTarget(target) {
  return target instanceof HTMLElement &&
    (target.isContentEditable || target.matches('input, textarea, select'));
}
document.addEventListener('keydown', event => {
  if (!isTextEntryTarget(event.target) && !event.ctrlKey && !event.metaKey && !event.altKey) {
    keys[event.code] = true;
  }
});
document.addEventListener('keyup', event => { keys[event.code] = false; });
renderer.domElement.addEventListener('click', () => {
  if (!drive.follow && !drive.playing && !orbitControls.enabled) manualControls.lock();
});

// ---------- Orbit controls (Model Viewer) ----------
const orbitControls = new OrbitControls(camera, renderer.domElement);
orbitControls.enableDamping = true;
orbitControls.dampingFactor = 0.18;
orbitControls.panSpeed = 2;
orbitControls.screenSpacePanning = true;
orbitControls.minDistance = 1;
orbitControls.maxDistance = 5000;
orbitControls.enabled = false;
orbitControls.target.set(0, 0, 0);
orbitControls.enableZoom = true;
orbitControls.zoomToCursor = true;
orbitControls.zoomSpeed = 3;
orbitControls.mouseButtons = {
  LEFT: THREE.MOUSE.ROTATE,
  MIDDLE: THREE.MOUSE.PAN,
  RIGHT: THREE.MOUSE.PAN
};
orbitControls.touches = {
  ONE: THREE.TOUCH.ROTATE,
  TWO: THREE.TOUCH.DOLLY_PAN
};
orbitControls.addEventListener('start', () => {
  activeCameraView = 'Custom';
  updateViewportViewLabel();
  beginCameraHistoryAction('navegación Orbit');
});
orbitControls.addEventListener('end', finishCameraHistoryAction);

$('chkOrbit').addEventListener('change', e => {
  orbitControls.enabled = e.target.checked;
  if (e.target.checked) {
    manualControls.unlock();
    setActiveMode('orbit');
    orbitControls.update();
  } else {
    // volver a walkthrough
    setActiveMode('walk');
  }
});
const drive = new DriveController(camera, []);
scene.add(drive.line || new THREE.Group());

// ---------- UI refs ----------
const statusEl = $('status');
const materialsPanel = $('materialsPanel');
const materialsSummary = $('materialsSummary');
const crossSectionPanel = $('crossSectionPanel');
const crossSectionInfo = $('crossSectionInfo');
function setStatus(msg) { statusEl.textContent = msg; }

let pendingCameraHistory = null;
let previousZoomState = null;
let zoomInteraction = null;
let zoomWindowOverlay = null;
const zoomRaycaster = new THREE.Raycaster();
function captureCameraHistoryState() {
  const mode = trafficCameraMode !== 'none' ? 'vehicle'
    : orbitControls.enabled ? 'orbit'
    : drive.follow || drive.playing ? 'drive'
      : 'walk';
  return {
    position: camera.position.clone(),
    quaternion: camera.quaternion.clone(),
    up: camera.up.clone(),
    target: orbitControls.target.clone(),
    far: camera.far,
    projection: projectionMode,
    fov: camera.isPerspectiveCamera ? camera.fov : null,
    zoom: camera.zoom,
    viewLabel: activeCameraView,
    frustum: camera.isOrthographicCamera
      ? { left: camera.left, right: camera.right, top: camera.top, bottom: camera.bottom }
      : null,
    orbitEnabled: orbitControls.enabled,
    driveFollow: drive.follow,
    drivePlaying: drive.playing,
    driveProgress: drive.t,
    vehicleCameraMode: trafficCameraMode,
    vehicleCameraTargetId: getTrafficCameraTargetId(),
    mode
  };
}

function cameraHistoryStateChanged(before, after) {
  return before.position.distanceToSquared(after.position) > 1e-8 ||
    1 - Math.abs(before.quaternion.dot(after.quaternion)) > 1e-8 ||
    before.projection !== after.projection ||
    before.fov !== after.fov ||
    before.zoom !== after.zoom ||
    before.viewLabel !== after.viewLabel ||
    (before.frustum && after.frustum &&
      ['left', 'right', 'top', 'bottom'].some(key => before.frustum[key] !== after.frustum[key])) ||
    before.target.distanceToSquared(after.target) > 1e-8 ||
    before.far !== after.far ||
    before.orbitEnabled !== after.orbitEnabled ||
    before.driveFollow !== after.driveFollow ||
    before.drivePlaying !== after.drivePlaying ||
    before.vehicleCameraMode !== after.vehicleCameraMode ||
    before.vehicleCameraTargetId !== after.vehicleCameraTargetId ||
    Math.abs(before.driveProgress - after.driveProgress) > 1e-8;
}

function restoreCameraHistoryState(state) {
  pendingCameraHistory = null;
  setCameraProjection(state.projection || 'perspective', false);
  if (state.orbitEnabled && manualControls.isLocked) manualControls.unlock();
  orbitControls.enabled = state.orbitEnabled;
  $('chkOrbit').checked = state.orbitEnabled;
  $('chkFollow').checked = state.driveFollow;
  drive.follow = state.driveFollow;
  drive.playing = state.drivePlaying;
  drive.t = state.driveProgress;
  trafficCameraMode = state.vehicleCameraMode || 'none';
  $('vehicleCameraMode').value = trafficCameraMode;
  trafficCameraTargetId = state.vehicleCameraTargetId || '';
  renderTrafficCameraTargets();
  trafficCameraInitialized = false;
  camera.position.copy(state.position);
  camera.quaternion.copy(state.quaternion);
  if (state.up) camera.up.copy(state.up);
  camera.far = state.far;
  if (camera.isPerspectiveCamera && Number.isFinite(state.fov)) camera.fov = state.fov;
  if (camera.isOrthographicCamera && state.frustum) Object.assign(camera, state.frustum);
  camera.zoom = Number.isFinite(state.zoom) ? state.zoom : 1;
  activeCameraView = state.viewLabel || 'Custom';
  camera.updateProjectionMatrix();
  orbitControls.target.copy(state.target);
  setActiveMode(state.mode);
  orbitControls.update();
  updateViewportViewLabel();
}

function beginCameraHistoryAction(label) {
  if (!pendingCameraHistory) {
    pendingCameraHistory = { label, before: captureCameraHistoryState() };
  }
}

function finishCameraHistoryAction() {
  if (!pendingCameraHistory) return;
  const { label, before } = pendingCameraHistory;
  pendingCameraHistory = null;
  const after = captureCameraHistoryState();
  if (!cameraHistoryStateChanged(before, after)) return;
  pushUndoAction({
    label,
    undo: () => restoreCameraHistoryState(before),
    redo: () => restoreCameraHistoryState(after)
  });
}

function recordCameraHistoryAction(label, before) {
  const after = captureCameraHistoryState();
  if (!cameraHistoryStateChanged(before, after)) return;
  pushUndoAction({
    label,
    undo: () => restoreCameraHistoryState(before),
    redo: () => restoreCameraHistoryState(after)
  });
}

// InfraWorks-style materials summary
function updateMaterialsSummary(surfaceData) {
  if (!materialsPanel || !materialsSummary) return;
  
  if (!surfaceData || !surfaceData.surfaces) {
    materialsPanel.style.display = 'none';
    materialsSummary.textContent = 'Carga un alineamiento para ver el resumen de materiales.';
    return;
  }
  
  materialsPanel.style.display = 'block';
  
  // Count materials by type using corridorComponentStyles patterns
  const materialCounts = {};
  const materialLabels = {};
  const materialColors = {};
  
  Object.entries(surfaceData.surfaces).forEach(([layerName, faces]) => {
    if (!faces || faces.length === 0) return;
    
    const surfaceName = layerName.toLowerCase();
    let matchedMaterial = null;
    
    // Check against known material patterns from corridorComponentStyles
    // Patterns are already defined in landxml.js corridorComponentStyles array
    // We need to check each pattern
    const knownMaterials = [
      'asphalt', 'water', 'subbase', 'base', 'gutter', 'wall-footing', 
      'wall-fill', 'wall-coping', 'wall-toe', 'wall', 'subgrade', 
      'own-material', 'borrow-material', 'cut-slope', 'fill-slope',
      'ground-removed', 'ground-fill', 'solado', 'concrete', 
      'shoulder-edge', 'bench'
    ];
    
    for (const matKey of knownMaterials) {
      const style = corridorComponentStyles.find(s => s.key === matKey);
      if (style && style.pattern.test(layerName)) {
        matchedMaterial = matKey;
        break;
      }
    }
    
    if (!matchedMaterial) {
      // Fallback: check if layer name contains any material keyword
      for (const matKey of knownMaterials) {
        const style = corridorComponentStyles.find(s => s.key === matKey);
        if (style) {
          const lowerPattern = style.pattern.source.toLowerCase();
          if (surfaceName.match(new RegExp(lowerPattern.replace('/', '').replace('/', ''), 'i'))) {
            matchedMaterial = matKey;
            break;
          }
        }
      }
    }
    
    if (matchedMaterial) {
      if (!materialCounts[matchedMaterial]) {
        materialCounts[matchedMaterial] = 0;
        const styleDef = corridorComponentStyles.find(s => s.key === matchedMaterial);
        materialLabels[matchedMaterial] = styleDef?.label || matchedMaterial;
        materialColors[matchedMaterial] = styleDef?.infraworksColor || styleDef?.color || '#fff';
      }
      materialCounts[matchedMaterial] += faces.length;
    }
  });
  
  // Special detection for water flow in canals/cunetas using the existing pattern from landxml.js
  const waterFlowCount = (function() {
    let count = 0;
    Object.entries(surfaceData.surfaces || {}).forEach(([layerName, faces]) => {
      if (!faces || faces.length === 0) return;
      if (waterSurfacePattern.test(layerName)) {
        count += faces.length;
      }
    });
    return count;
  })();
  
  // Add water flow to material counts if detected
  if (waterFlowCount > 0 && !materialCounts['water']) {
    materialCounts['water'] = waterFlowCount;
    materialLabels['water'] = 'Agua / Flujo';
    materialColors['water'] = '#168c9b';
  }
  
  // Build summary HTML
  let html = `<strong>Resumen de Materiales</strong><br>`;
  let total = 0;
  
  // Define order for display (critical materials first)
  const displayOrder = [
    'asphalt', 'concrete', 'subbase', 'base', 'cut-slope', 'fill-slope',
    'ground-removed', 'ground-fill', 'shoulder-edge', 'bench', 
    'wall', 'subgrade', 'own-material', 'borrow-material'
  ];
  
  // Sort by display order, then alphabetically
  const sortedMaterials = Object.keys(materialCounts).sort((a, b) => {
    const aIdx = displayOrder.indexOf(a);
    const bIdx = displayOrder.indexOf(b);
    if (aIdx >= 0 && bIdx >= 0) return aIdx - bIdx;
    if (aIdx >= 0) return -1;
    if (bIdx >= 0) return 1;
    return a.localeCompare(b);
  });
  
  for (const matKey of sortedMaterials) {
    const count = materialCounts[matKey];
    const label = materialLabels[matKey] || matKey;
    const color = materialColors[matKey] || '#fff';
    
    html += `&nbsp;&nbsp;<span style="color: ${color}; font-weight: bold;">${label}: ${count}</span> caras<br>`;
    total += count;
  }
  
  html += `<br><strong>Total:</strong> ${total} caras`;
  materialsSummary.innerHTML = html;
}

// Cross-section profile info
function updateCrossSectionInfo(station) {
  if (!crossSectionPanel || !crossSectionInfo) return;
  
  if (station === undefined || station === null) {
    crossSectionPanel.style.display = 'none';
    crossSectionInfo.textContent = 'Selecciona una progresiva';
    return;
  }
  
  crossSectionPanel.style.display = 'block';
  crossSectionInfo.textContent = `Progresiva: ${station.toFixed(2)} m - Ver perfil transversal`;
}

// ---------- Model Viewer: modos y seleccion ----------
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let selectionHelper = null;
let hoverHelper = null;
let hoveredObject = null;
let selectedObject = null;
let pendingHoverEvent = null;
let hoverFrame = 0;
let selectionPointerDown = null;
let suppressSceneClick = false;
const cameraKeys = [];
let cameraPathPlaying = false;
let cameraPathIndex = 0;
let cameraPathProgress = 0;

function trafficVehicleSelectionFor(object) {
  for (let current = object; current; current = current.parent) {
    if (current.userData?.trafficVehicle) return current;
  }
  return null;
}

function updateSelectedVehicleProperties(
  vehicle,
  syncColorSelect = false,
  syncPlacementInputs = false
) {
  $('selectedVehicleModel').textContent = vehicle.userData.trafficModelLabel || 'Vehículo';
  const dimensions = vehicle.userData.dimensions;
  $('selectedVehicleDimensions').textContent = dimensions
    ? `${dimensions.width.toFixed(2)} × ${dimensions.length.toFixed(2)} × ${dimensions.height.toFixed(2)} m`
    : 'No disponibles';
  const station = drive.stationAt(vehicle.userData.progress);
  $('selectedVehicleStation').textContent = Number.isFinite(station)
    ? `${station.toFixed(2)} m`
    : `${Number(vehicle.userData.configuredStation || 0).toFixed(2)} m`;
  $('selectedVehicleSpeed').textContent = `${Number(vehicle.userData.realSpeedKmh || 0).toFixed(1)} km/h`;
  $('selectedVehicleLane').textContent = `${Number(vehicle.userData.lane || 0).toFixed(2)} m`;
  if (syncPlacementInputs) {
    $('selectedVehicleHeightOffset').value =
      Number(vehicle.userData.heightOffset || 0).toFixed(2);
    $('selectedVehicleLaneOffset').value =
      Number(vehicle.userData.lane || 0).toFixed(2);
  }
  const color = Number(vehicle.userData.trafficColor || 0).toString(16).padStart(6, '0');
  $('selectedVehicleColor').textContent = `#${color}`;
  $('selectedVehicleColor').style.color = `#${color}`;
  if (syncColorSelect) {
    const colorSelect = $('selectedVehicleColorSelect');
    const colorValue = `#${color}`;
    colorSelect.querySelectorAll('option[data-current-color]').forEach(option => option.remove());
    const matchingOption = Array.from(colorSelect.options)
      .find(option => option.value.toLowerCase() === colorValue);
    if (matchingOption) {
      colorSelect.value = matchingOption.value;
    } else {
      const currentColorOption = document.createElement('option');
      currentColorOption.value = colorValue;
      currentColorOption.textContent = `Color actual (${colorValue})`;
      currentColorOption.dataset.currentColor = 'true';
      colorSelect.append(currentColorOption);
      colorSelect.value = colorValue;
    }
  }
}

function materialColorInputValue(value, fallback = 0x8b949e) {
  if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) {
    return value.toLowerCase();
  }
  const hex = value?.isColor ? value.getHex() : value;
  const normalized = Number.isFinite(hex) ? Math.floor(hex) : fallback;
  return `#${normalized.toString(16).padStart(6, '0').slice(-6)}`;
}

function firstObjectMaterialColor(meshes) {
  for (const mesh of meshes) {
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
      const color = material?.color?.isColor
        ? material.color
        : material?.uniforms?.color?.value;
      if (color?.isColor) return color.getHex();
    }
  }
  return undefined;
}

function selectedObjectMaterialColorInputValue(component, meshes, materialKey) {
  const override = component
    ? corridorMaterialColorOverrides.get(component.key)
    : meshes.map(mesh => mesh.userData?.materialColorOverride)
      .find(color => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color));
  if (override) return materialColorInputValue(override);

  const preset = corridorMaterialPresets.find(item => item.key === materialKey);
  if (materialKey !== 'original' && preset) return materialColorInputValue(preset.color);
  return materialColorInputValue(component?.color ?? firstObjectMaterialColor(meshes));
}

function renderSelectedObjectProperties(object) {
  const vehicle = trafficVehicleSelectionFor(object);
  $('selectedVehicleProperties').hidden = !vehicle;
  $('selectedObjectProperties').hidden = Boolean(vehicle);
  const materialSelect = $('selectedObjectMaterial');
  const materialColorInput = $('selectedObjectMaterialColor');
  const materialField = $('selectedObjectMaterialField') ||
    materialSelect?.closest('.netlify-select-field') ||
    materialSelect?.closest('label');
  if (materialSelect && !vehicle) {
    materialField.hidden = false;
    materialSelect.replaceChildren();
    const renderedKeys = new Set();
    const renderedLabels = new Set();
    corridorMaterialPresets.forEach(preset => {
      const normalizedLabel = preset.label
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLocaleLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (renderedKeys.has(preset.key) || renderedLabels.has(normalizedLabel)) return;
      renderedKeys.add(preset.key);
      renderedLabels.add(normalizedLabel);
      const option = document.createElement('option');
      option.value = preset.key;
      option.textContent = preset.label;
      materialSelect.append(option);
    });
    let component = null;
    for (let current = object; current; current = current.parent) {
      const key = current.userData?.componentKey;
      if (key) {
        component = corridorComponents.find(item => item.key === key) ||
          corridorComponents.find(item => item.mesh === current);
        if (component) break;
      }
    }
    const assignedKey = component ? corridorMaterialAssignments.get(component.key) : null;
    const currentPreset = object.userData?.materialPreset || assignedKey || 'original';
    materialSelect.value = corridorMaterialPresets.some(preset => preset.key === currentPreset)
      ? currentPreset
      : 'original';
    materialSelect.dataset.componentKey = component?.key || '';
    const materialMeshes = objectMeshesForMaterial(object);
    materialColorInput.value = selectedObjectMaterialColorInputValue(
      component,
      materialMeshes,
      materialSelect.value
    );
    materialSelect.onchange = () => {
      materialColorInput.value = selectedObjectMaterialColorInputValue(
        component,
        materialMeshes,
        materialSelect.value
      );
    };
  } else if (materialSelect) {
    materialField.hidden = true;
  }
  if (vehicle) updateSelectedVehicleProperties(vehicle, true, true);
  const propertyContainer = $('selectedElementProperties');
  const propertyRows = $('selectedElementPropertyRows');
  propertyRows.replaceChildren();
  const properties = object?.userData?.properties;
  const propertyEntries = properties && typeof properties === 'object' && !Array.isArray(properties)
    ? Object.entries(properties)
    : [];
  const source = object?.userData?.source;
  if (source && !propertyEntries.some(([key]) => key === 'Fuente')) {
    propertyEntries.unshift(['Fuente', source]);
  }
  propertyEntries.forEach(([label, value]) => {
    if (value === undefined || value === null || value === '') return;
    const row = document.createElement('div');
    row.className = 'selected-element-property-row';
    const key = document.createElement('span');
    key.textContent = label;
    const detail = document.createElement('span');
    detail.textContent = typeof value === 'object'
      ? JSON.stringify(value)
      : String(value);
    row.append(key, detail);
    propertyRows.append(row);
  });
  propertyContainer.hidden = propertyRows.childElementCount === 0;
  const position = object.position;
  const rotation = object.rotation;
  const scale = object.scale;
  const positionValues = [position.x, position.y, position.z];
  const rotationValues = [rotation.x, rotation.y, rotation.z];
  const scaleValues = [scale.x, scale.y, scale.z];
  ['X', 'Y', 'Z'].forEach((axis, index) => {
    $(`selectedPosition${axis}`).value = positionValues[index].toFixed(3);
    $(`selectedRotation${axis}`).value = THREE.MathUtils.radToDeg(rotationValues[index]).toFixed(1);
    $(`selectedScale${axis}`).value = scaleValues[index].toFixed(3);
  });
  (vehicle ? $('selectedVehicleProperties') : $('selectedObjectProperties'))
    .scrollIntoView({ block: 'nearest' });
}

function updateViewportProjectionMenu() {
  document.querySelectorAll('[data-camera-projection]').forEach(button => {
    button.setAttribute('aria-checked', String(button.dataset.cameraProjection === projectionMode));
  });
}

function setCameraProjection(mode, recordHistory = true) {
  if (!['parallel', 'perspective'].includes(mode)) {
    throw new Error(`Proyección de cámara no válida: ${mode}`);
  }
  if (mode === projectionMode) {
    updateViewportProjectionMenu();
    return false;
  }

  if (recordHistory) finishCameraHistoryAction();
  const before = recordHistory ? captureCameraHistoryState() : null;
  const target = orbitControls.target.clone();
  const offset = camera.position.clone().sub(target);
  const distance = Math.max(offset.length(), 0.1);
  const direction = offset.normalize();
  const viewUp = camera.up.clone();
  const aspect = Math.max(window.innerWidth / Math.max(window.innerHeight, 1), 0.01);
  const viewHeight = camera.isPerspectiveCamera
    ? 2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
    : (camera.top - camera.bottom) / camera.zoom;

  if (mode === 'parallel') {
    camera = parallelCamera;
    camera.position.copy(target).addScaledVector(direction, distance);
    camera.up.copy(viewUp);
    camera.left = -viewHeight * aspect / 2;
    camera.right = viewHeight * aspect / 2;
    camera.top = viewHeight / 2;
    camera.bottom = -viewHeight / 2;
    camera.zoom = 1;
    camera.far = Math.max(perspectiveCamera.far, 5000);
    camera.lookAt(target);
  } else {
    const perspectiveDistance = viewHeight /
      (2 * Math.tan(THREE.MathUtils.degToRad(perspectiveCamera.fov / 2)));
    camera = perspectiveCamera;
    camera.position.copy(target).addScaledVector(direction, perspectiveDistance);
    camera.up.copy(viewUp);
    camera.far = Math.max(camera.far, 5000);
    camera.lookAt(target);
    camera.aspect = aspect;
  }

  projectionMode = mode;
  camera.updateProjectionMatrix();
  orbitControls.object = camera;
  orbitControls.update();
  updateViewportProjectionMenu();
  if (recordHistory) recordCameraHistoryAction(`Proyección ${mode}`, before);
  return true;
}

let activeCameraView = 'Custom';
let trafficCameraInitialized = false;
const trafficCameraLookTarget = new THREE.Vector3();
const trafficCameraLabels = {
  chase: 'Trasera 3/4',
  side: 'Lateral - ruedas',
  wheel: 'Rueda delantera'
};
function updateViewportViewLabel() {
  const label = $('viewportViewLabel');
  if (label) label.textContent = activeCameraView;
  const currentView = Object.entries(standardCameraViews)
    .find(([, view]) => view.label === activeCameraView)?.[0] || 'custom';
  $('viewportViewCube')?.setAttribute('data-view', currentView);
  document.querySelectorAll('[data-camera-view]').forEach(button => {
    const view = standardCameraViews[button.dataset.cameraView];
    button.setAttribute('aria-checked', String(view?.label === activeCameraView));
  });
  document.querySelectorAll('#viewportViewCube [data-camera-view]').forEach(button => {
    const view = standardCameraViews[button.dataset.cameraView];
    button.classList.toggle('is-current', view?.label === activeCameraView);
    button.setAttribute('aria-pressed', String(view?.label === activeCameraView));
  });
  const compassIndicator = $('viewcubeCompassIndicator');
  if (compassIndicator) {
    const offset = camera.position.clone().sub(orbitControls.target);
    const bearing = THREE.MathUtils.radToDeg(Math.atan2(offset.x, -offset.z));
    compassIndicator.style.setProperty('--compass-bearing', `${bearing}deg`);
  }
}

function setTrafficCameraMode(mode, recordHistory = true) {
  if (!Object.prototype.hasOwnProperty.call(trafficCameraLabels, mode) && mode !== 'none') {
    throw new Error(`Modo de cámara de vehículo desconocido: ${mode}`);
  }
  const previousMode = trafficCameraMode;
  if (mode === previousMode) return;
  if (mode !== 'none' && !trafficVehicles.length) {
    $('vehicleCameraMode').value = 'none';
    setStatus('Agrega un vehículo para activar sus cámaras de seguimiento.');
    return;
  }

  finishCameraHistoryAction();
  const before = recordHistory ? captureCameraHistoryState() : null;
  trafficCameraMode = mode;
  $('vehicleCameraMode').value = mode;
  trafficCameraInitialized = false;

  if (mode === 'none') {
    if (previousMode !== 'none') {
      if (manualControls.isLocked) manualControls.unlock();
      orbitControls.enabled = true;
      $('chkOrbit').checked = true;
      orbitControls.target.copy(trafficCameraLookTarget);
      orbitControls.update();
      setActiveMode('orbit');
      activeCameraView = 'Custom';
    }
    if (recordHistory && before) {
      recordCameraHistoryAction('Cámara libre del vehículo', before);
    }
    updateViewportViewLabel();
    return;
  }

  drive.pause();
  drive.follow = false;
  $('chkFollow').checked = false;
  orbitControls.enabled = false;
  $('chkOrbit').checked = false;
  if (manualControls.isLocked) manualControls.unlock();
  setActiveMode('vehicle');
  activeCameraView = trafficCameraLabels[mode];
  if (recordHistory && before) {
    recordCameraHistoryAction(`Cámara ${trafficCameraLabels[mode]}`, before);
  }
  updateViewportViewLabel();
  if (drive.totalLength() > 0) {
    startDrivePlayback();
  } else {
    setStatus(`Cámara ${trafficCameraLabels[mode]}: siguiendo a ${getTrafficCameraVehicle().name}.`);
  }
}

function setActiveMode(mode) {
  if (mode !== 'vehicle' && trafficCameraMode !== 'none') {
    trafficCameraMode = 'none';
    $('vehicleCameraMode').value = 'none';
    trafficCameraInitialized = false;
  }
  if (mode !== 'orbit' && projectionMode !== 'perspective') {
    setCameraProjection('perspective', false);
  }
  $('btnOrbit').classList.toggle('active', mode === 'orbit');
  $('btnWalk').classList.toggle('active', mode === 'walk');
  $('btnDrive').classList.toggle('active', mode === 'drive');
  setToolbarButtonState('hudOrbit', mode === 'orbit');
  setToolbarButtonState('hudWalk', mode === 'walk');
  setToolbarButtonState('hudDrive', mode === 'drive');
  syncDriveSpeedControl();
}

function syncDriveSpeedControl() {
  const speedInput = $('speed');
  const speedControl = speedInput.closest('.toolbar-speed-control');
  const speedGroup = speedInput.closest('.toolbar-group');
  const isVehicleTracking = trafficCameraMode !== 'none';
  speedInput.disabled = isVehicleTracking;
  $('speedLabel').textContent = isVehicleTracking ? 'Velocidad vehículo' : 'Velocidad Drive';
  speedGroup.setAttribute(
    'aria-label',
    isVehicleTracking ? 'Velocidad del vehículo seguido' : 'Velocidad de Drive'
  );
  if (!isVehicleTracking) {
    speedInput.value = String(drive.speed);
    $('speedVal').textContent = drive.speed.toFixed(0);
  } else {
    updateFollowedVehicleSpeedDisplay();
  }
  const helpText = isVehicleTracking
    ? 'Muestra la velocidad real del vehículo seguido; se controla en Tráfico.'
    : 'Velocidad de avance de la vista Drive.';
  speedInput.title = helpText;
  speedControl.title = helpText;
  speedControl.classList.toggle('is-locked', isVehicleTracking);
}

function updateFollowedVehicleSpeedDisplay() {
  if (trafficCameraMode === 'none') return;
  const group = getTrafficCameraVehicle();
  const speedKmh = group?.userData.realSpeedKmh;
  if (!Number.isFinite(speedKmh)) return;
  const input = $('speed');
  input.value = String(THREE.MathUtils.clamp(Math.round(speedKmh), 1, 180));
  $('speedVal').textContent = speedKmh.toFixed(1);
}

function enableOrbitMode(enabled) {
  $('chkOrbit').checked = enabled;
  orbitControls.enabled = enabled;
  if (!enabled) clearHoverSelection();
  if (enabled) {
    manualControls.unlock();
    setActiveMode('orbit');
    const dir = new THREE.Vector3();
    camera.getWorldDirection(dir);
    orbitControls.target.copy(camera.position).add(dir.multiplyScalar(50));
    orbitControls.update();
  }
}

function fitCameraToObject(object) {
  if (!object) return;
  const box = object.userData?.mainBox
    ? object.userData.mainBox.clone()
    : new THREE.Box3().setFromObject(object);
  if (box.isEmpty()) return;
  fitCameraToBox(box, 20);
}

function corridorFocusBounds() {
  const bounds = new THREE.Box3();
  const objects = [
    corridorMesh &&
      (corridorMesh !== terrainMesh ||
        (corridorMesh.userData?.source === 'LandXML TIN' &&
          (/corredor|corridor/i.test(corridorMesh.name || '') ||
            /^top$/i.test(corridorMesh.name || ''))))
      ? corridorMesh
      : null,
    ...corridorComponents.map(component => component.mesh)
  ].filter(Boolean);
  if (objects.length) {
    objects.forEach(object => bounds.expandByObject(object));
  } else if (terrainMesh?.userData?.mainBox) {
    bounds.copy(terrainMesh.userData.mainBox);
  } else if (corridorMesh || terrainMesh) {
    bounds.expandByObject(corridorMesh || terrainMesh);
  }
  return bounds;
}

function fitCameraToBox(box, minimumDistance = 20, preserveView = false) {
  if (box.isEmpty()) return;
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const radius = Math.max(box.getBoundingSphere(new THREE.Sphere()).radius, 1);
  const viewportRect = renderer.domElement.getBoundingClientRect();
  const aspect = Math.max(
    viewportRect.width / Math.max(viewportRect.height, 1),
    0.01
  );
  const viewFromX = size.z >= size.x;
  const viewDirection = preserveView
    ? camera.position.clone().sub(orbitControls.target).normalize()
    : new THREE.Vector3(
      viewFromX ? 0.75 : 0.35,
      0.9,
      viewFromX ? 0.35 : 0.75
    ).normalize();
  if (viewDirection.lengthSq() < 1e-8) viewDirection.set(0.75, 0.9, 0.35).normalize();
  if (camera.isPerspectiveCamera) {
    camera.aspect = aspect;
  }
  const verticalHalfFov = camera.isPerspectiveCamera
    ? THREE.MathUtils.degToRad(camera.fov * 0.5)
    : null;
  const limitingHalfFov = camera.isPerspectiveCamera
    ? Math.atan(Math.min(
      Math.tan(verticalHalfFov),
      Math.tan(verticalHalfFov) * aspect
    ))
    : null;
  const distance = camera.isPerspectiveCamera
    ? Math.max(radius / Math.sin(limitingHalfFov) * 1.12, minimumDistance)
    : Math.max(radius * 3, minimumDistance);
  camera.position.copy(center).addScaledVector(viewDirection, distance);
  camera.lookAt(center);
  orbitControls.target.copy(center);
  orbitControls.maxDistance = Math.max(orbitControls.maxDistance, distance * 1.1);
  camera.far = Math.max(2000, distance * 5);
  if (camera.isOrthographicCamera) {
    const viewHeight = Math.max(radius * 2.5, radius * 2.5 / aspect, 1);
    camera.left = -viewHeight * aspect / 2;
    camera.right = viewHeight * aspect / 2;
    camera.top = viewHeight / 2;
    camera.bottom = -viewHeight / 2;
    camera.zoom = 1;
  }
  camera.updateProjectionMatrix();
  updateSkyForBox(box);
  orbitControls.update();
}

function visibleSceneBounds() {
  const bounds = new THREE.Box3();
  const includeFarAreas = $('chkFarAreas')?.checked ?? false;
  scene.updateMatrixWorld(true);
  scene.traverse(object => {
    if ((!object.isMesh && !object.isLine && !object.isPoints) ||
      object === sky || object === selectionHelper || object === hoverHelper) return;
    for (let parent = object; parent && parent !== scene; parent = parent.parent) {
      if (!parent.visible) return;
    }
    const mainBox = object.userData.mainBox;
    const objectBounds = mainBox && !includeFarAreas
      ? mainBox.clone().applyMatrix4(object.matrixWorld)
      : new THREE.Box3().setFromObject(object);
    bounds.union(objectBounds);
  });
  return bounds;
}

function zoomToBounds(bounds, label) {
  if (!bounds || bounds.isEmpty()) {
    setStatus('No hay geometría visible para encuadrar.');
    return false;
  }
  finishCameraHistoryAction();
  const before = captureCameraHistoryState();
  if (!orbitControls.enabled) enableOrbitMode(true);
  previousZoomState = before;
  fitCameraToBox(bounds, 20, true);
  recordCameraHistoryAction(label, before);
  setStatus(`${label} completado.`);
  return true;
}

function closeViewportMenus() {
  [
    ['viewportViewMenu', 'viewportViewButton'],
    ['viewportStyleMenu', 'viewportStyleButton']
  ].forEach(([menuId, buttonId]) => {
    $(menuId).hidden = true;
    $(buttonId).setAttribute('aria-expanded', 'false');
  });
  $('viewportCustomViewsMenu').hidden = true;
  $('viewportCustomViewsButton').setAttribute('aria-expanded', 'false');
}

function toggleViewportMenu(menuId, buttonId) {
  const menu = $(menuId);
  const open = menu.hidden;
  closeViewportMenus();
  menu.hidden = !open;
  $(buttonId).setAttribute('aria-expanded', String(!menu.hidden));
}

function applyNamedCameraView(view, label) {
  finishCameraHistoryAction();
  const before = captureCameraHistoryState();
  if (!orbitControls.enabled) enableOrbitMode(true);
  drive.pause();
  drive.follow = false;
  $('chkFollow').checked = false;

  const target = orbitControls.target.clone();
  const distance = Math.max(camera.position.distanceTo(target), 20);
  const direction = view.direction.clone().normalize();
  camera.up.copy(view.up);
  camera.position.copy(target).addScaledVector(direction, distance);
  camera.lookAt(target);
  orbitControls.update();
  activeCameraView = label;
  updateViewportViewLabel();
  recordCameraHistoryAction(`Vista ${label}`, before);
  setStatus(`Vista ${label} aplicada.`);
}

const standardCameraViews = {
  top: { label: 'Top', direction: new THREE.Vector3(0, 1, 0), up: new THREE.Vector3(0, 0, 1) },
  bottom: { label: 'Bottom', direction: new THREE.Vector3(0, -1, 0), up: new THREE.Vector3(0, 0, 1) },
  left: { label: 'Left', direction: new THREE.Vector3(-1, 0, 0), up: new THREE.Vector3(0, 1, 0) },
  right: { label: 'Right', direction: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0) },
  front: { label: 'Front', direction: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0) },
  back: { label: 'Back', direction: new THREE.Vector3(0, 0, -1), up: new THREE.Vector3(0, 1, 0) },
  'sw-isometric': { label: 'SW Isometric', direction: new THREE.Vector3(-1, 1, 1), up: new THREE.Vector3(0, 1, 0) },
  'se-isometric': { label: 'SE Isometric', direction: new THREE.Vector3(1, 1, 1), up: new THREE.Vector3(0, 1, 0) },
  'ne-isometric': { label: 'NE Isometric', direction: new THREE.Vector3(1, 1, -1), up: new THREE.Vector3(0, 1, 0) },
  'nw-isometric': { label: 'NW Isometric', direction: new THREE.Vector3(-1, 1, -1), up: new THREE.Vector3(0, 1, 0) }
};

function refreshSavedCameraViews() {
  const container = $('viewportSavedViews');
  container.replaceChildren();
  $('viewportSavedViewsEmpty').hidden = cameraKeys.length > 0;
  cameraKeys.forEach((view, index) => {
    const row = document.createElement('div');
    row.className = 'viewport-saved-view-row';
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'viewport-menu-item';
    open.setAttribute('role', 'menuitemradio');
    open.textContent = view.name || `View ${index + 1}`;
    open.addEventListener('click', () => {
      finishCameraHistoryAction();
      const before = captureCameraHistoryState();
      if (!orbitControls.enabled) enableOrbitMode(true);
      if (view.projection && view.projection !== projectionMode) {
        setCameraProjection(view.projection, false);
      }
      camera.position.copy(view.position);
      camera.quaternion.copy(view.quaternion);
      if (view.up) camera.up.copy(view.up);
      if (camera.isPerspectiveCamera && Number.isFinite(view.fov)) camera.fov = view.fov;
      camera.zoom = view.zoom || 1;
      if (view.frustum && camera.isOrthographicCamera) Object.assign(camera, view.frustum);
      camera.updateProjectionMatrix();
      orbitControls.target.copy(view.target);
      orbitControls.update();
      activeCameraView = view.name || `View ${index + 1}`;
      updateViewportViewLabel();
      recordCameraHistoryAction(`Vista ${activeCameraView}`, before);
      closeViewportMenus();
      setStatus(`Vista ${activeCameraView} restaurada.`);
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'viewport-saved-view-remove';
    remove.textContent = '×';
    remove.setAttribute('aria-label', `Eliminar ${view.name || `View ${index + 1}`}`);
    remove.addEventListener('click', event => {
      event.stopPropagation();
      const [removed] = cameraKeys.splice(index, 1);
      if (activeCameraView === removed?.name) {
        activeCameraView = 'Custom';
        updateViewportViewLabel();
      }
      refreshSavedCameraViews();
      updateCameraKeyInfo();
    });
    row.append(open, remove);
    container.append(row);
  });
}

const visualMaterialBaselines = new WeakMap();
const visualEdgeOverlays = new Set();
let activeVisualStyle = 'Realistic';
const viewportBackgroundStorageKey = 'miu-viewport-background-color';

function setViewportBackgroundColor(value) {
  if (!/^#[\da-f]{6}$/i.test(value)) throw new Error('Elige un color hexadecimal válido.');
  const color = new THREE.Color(value);
  scene.background.copy(color);
  scene.fog.color.copy(color);
  skyMat.uniforms.topColor.value.copy(color);
  skyMat.uniforms.bottomColor.value.copy(color);
  $('viewportBackgroundColor').value = value.toLowerCase();
}

function restoreDefaultViewportBackground() {
  scene.background.setHex(defaultViewportBackground.clear);
  scene.fog.color.setHex(defaultViewportBackground.fog);
  skyMat.uniforms.topColor.value.setHex(defaultViewportBackground.skyTop);
  skyMat.uniforms.bottomColor.value.setHex(defaultViewportBackground.skyBottom);
  $('viewportBackgroundColor').value = `#${defaultViewportBackground.skyBottom.toString(16).padStart(6, '0')}`;
}

try {
  const savedBackground = window.localStorage.getItem(viewportBackgroundStorageKey);
  if (savedBackground) setViewportBackgroundColor(savedBackground);
} catch (error) {
  setStatus(`No se pudo recuperar el color de fondo guardado: ${error.message}`);
}

function removeVisualEdgeOverlays() {
  visualEdgeOverlays.forEach(overlay => {
    overlay.parent?.remove(overlay);
    overlay.geometry.dispose();
    overlay.material.dispose();
  });
  visualEdgeOverlays.clear();
}

function setViewportVisualStyle(style) {
  const supportedStyles = [
    '2D Wireframe', 'Conceptual', 'Hidden', 'Realistic', 'Shaded',
    'Shaded with edges', 'Shades of Gray', 'Sketchy', 'Wireframe', 'X-ray'
  ];
  if (!supportedStyles.includes(style)) throw new Error(`Estilo visual no válido: ${style}`);
  activeVisualStyle = style;
  removeVisualEdgeOverlays();

  const wireframe = style === '2D Wireframe' || style === 'Hidden' || style === 'Wireframe';
  const xray = style === 'X-ray';
  scene.traverse(object => {
    if (!object.isMesh || object.userData.viewportStyleOverlay) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    materials.filter(Boolean).forEach(material => {
      if (!visualMaterialBaselines.has(material)) {
        const surfaceBaseline = object.userData.source === 'LandXML TIN'
          ? surfaceMaterialStyleBaselines.get(material)
          : null;
        visualMaterialBaselines.set(material, {
          wireframe: surfaceBaseline?.wireframe ?? material.wireframe,
          transparent: material.transparent,
          opacity: material.opacity,
          depthWrite: material.depthWrite,
          color: surfaceBaseline?.color?.clone() || material.color?.clone() || null
        });
      }
      const baseline = visualMaterialBaselines.get(material);
      const entryStyle = toolspaceStyleOverrides.get(object.userData.toolspaceKey);
      const hasEntryStyle =
        ['realistic', 'elevation', 'triangles', 'contours'].includes(entryStyle);
      const effectiveSurfaceStyle = hasEntryStyle ? entryStyle : activeSurfaceStyle;
      const surfaceWireframe = object.userData.source === 'LandXML TIN' &&
        (effectiveSurfaceStyle === 'triangles' ||
          (!hasEntryStyle && $('chkWireframe')?.checked));
      material.wireframe = baseline.wireframe || wireframe || surfaceWireframe;
      material.transparent = baseline.transparent || xray;
      material.opacity = xray ? baseline.opacity * 0.32 : baseline.opacity;
      material.depthWrite = xray ? false : baseline.depthWrite;
      if (baseline.color) {
        material.color.copy(baseline.color);
        if (style === 'Shades of Gray') {
          const luminance = baseline.color.r * 0.2126 + baseline.color.g * 0.7152 + baseline.color.b * 0.0722;
          material.color.setRGB(luminance, luminance, luminance);
        } else if (style === 'Conceptual') {
          material.color.lerp(new THREE.Color(0x71a4c7), 0.12);
        }
      }
      material.needsUpdate = true;
    });
  });

  if (style === 'Shaded with edges') {
    scene.traverse(object => {
      if (!object.isMesh || object.userData.viewportStyleOverlay ||
        !object.geometry?.attributes?.position ||
        object.geometry.attributes.position.count > 120000) return;
      const geometry = new THREE.EdgesGeometry(object.geometry, 28);
      if (!geometry.attributes.position?.count) {
        geometry.dispose();
        return;
      }
      const edges = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
        color: 0x273440, transparent: true, opacity: 0.62, depthWrite: false
      }));
      edges.userData.viewportStyleOverlay = true;
      edges.raycast = () => {};
      object.add(edges);
      visualEdgeOverlays.add(edges);
    });
  }

  renderer.domElement.style.filter = style === 'Sketchy'
    ? 'grayscale(.12) saturate(.8) contrast(1.04)'
    : style === 'Hidden'
      ? 'grayscale(.8) contrast(1.12)'
      : '';
  $('viewportStyleLabel').textContent = style;
  document.querySelectorAll('[data-visual-style]').forEach(button => {
    button.setAttribute('aria-checked', String(button.dataset.visualStyle === style));
  });
}

$('viewportViewButton').addEventListener('click', () =>
  toggleViewportMenu('viewportViewMenu', 'viewportViewButton'));
$('viewportStyleButton').addEventListener('click', () =>
  toggleViewportMenu('viewportStyleMenu', 'viewportStyleButton'));
$('viewportCustomViewsButton').addEventListener('click', () => {
  const submenu = $('viewportCustomViewsMenu');
  submenu.hidden = !submenu.hidden;
  $('viewportCustomViewsButton').setAttribute('aria-expanded', String(!submenu.hidden));
});
$('viewportViewManagerButton').addEventListener('click', () => {
  $('viewportCustomViewsMenu').hidden = false;
  $('viewportCustomViewsButton').setAttribute('aria-expanded', 'true');
});
document.querySelectorAll('[data-camera-view]').forEach(button => {
  button.addEventListener('click', () => {
    const view = standardCameraViews[button.dataset.cameraView];
    applyNamedCameraView(view, view.label);
    closeViewportMenus();
  });
});

const viewcubeCompass = $('viewcubeCompass');
if (viewcubeCompass) {
  let compassDrag = null;
  const pointerAngle = event => {
    const bounds = viewcubeCompass.getBoundingClientRect();
    return Math.atan2(
      event.clientY - (bounds.top + bounds.height / 2),
      event.clientX - (bounds.left + bounds.width / 2)
    );
  };
  viewcubeCompass.addEventListener('pointerdown', event => {
    if (event.target.closest('button')) return;
    event.preventDefault();
    finishCameraHistoryAction();
    const before = captureCameraHistoryState();
    const target = orbitControls.target.clone();
    if (!orbitControls.enabled) {
      enableOrbitMode(true);
      orbitControls.target.copy(target);
      orbitControls.update();
    }
    drive.pause();
    drive.follow = false;
    $('chkFollow').checked = false;
    $('vehicleCameraMode').value = 'none';
    trafficCameraMode = 'none';
    compassDrag = {
      pointerId: event.pointerId,
      lastAngle: pointerAngle(event),
      before
    };
    viewcubeCompass.classList.add('is-dragging');
    viewcubeCompass.setPointerCapture(event.pointerId);
  });
  viewcubeCompass.addEventListener('pointermove', event => {
    if (!compassDrag || compassDrag.pointerId !== event.pointerId) return;
    const angle = pointerAngle(event);
    let delta = angle - compassDrag.lastAngle;
    if (delta > Math.PI) delta -= Math.PI * 2;
    if (delta < -Math.PI) delta += Math.PI * 2;
    compassDrag.lastAngle = angle;
    const offset = camera.position.clone().sub(orbitControls.target);
    const spherical = new THREE.Spherical().setFromVector3(offset);
    spherical.theta -= delta;
    camera.position.copy(new THREE.Vector3().setFromSpherical(spherical).add(orbitControls.target));
    camera.lookAt(orbitControls.target);
    orbitControls.update();
    activeCameraView = 'Custom';
    updateViewportViewLabel();
  });
  const finishCompassDrag = event => {
    if (!compassDrag || (event && compassDrag.pointerId !== event.pointerId)) return;
    const before = compassDrag.before;
    compassDrag = null;
    viewcubeCompass.classList.remove('is-dragging');
    if (event && viewcubeCompass.hasPointerCapture(event.pointerId)) {
      viewcubeCompass.releasePointerCapture(event.pointerId);
    }
    recordCameraHistoryAction('Giro de cámara 360°', before);
  };
  viewcubeCompass.addEventListener('pointerup', finishCompassDrag);
  viewcubeCompass.addEventListener('pointercancel', finishCompassDrag);
  viewcubeCompass.addEventListener('lostpointercapture', finishCompassDrag);
}

document.querySelectorAll('[data-camera-projection]').forEach(button => {
  button.addEventListener('click', () => {
    finishCameraHistoryAction();
    const before = captureCameraHistoryState();
    if (!orbitControls.enabled) enableOrbitMode(true);
    drive.pause();
    drive.follow = false;
    $('chkFollow').checked = false;
    setCameraProjection(button.dataset.cameraProjection, false);
    recordCameraHistoryAction(`Proyección ${button.dataset.cameraProjection}`, before);
    closeViewportMenus();
  });
});
document.querySelectorAll('[data-visual-style]').forEach(button => {
  button.addEventListener('click', () => {
    setViewportVisualStyle(button.dataset.visualStyle);
    closeViewportMenus();
  });
});
$('viewportBackgroundColor').addEventListener('input', event => {
  try {
    setViewportBackgroundColor(event.target.value);
  } catch (error) {
    setStatus(`No se pudo aplicar el color de fondo: ${error.message}`);
  }
});
$('viewportBackgroundColor').addEventListener('change', event => {
  try {
    window.localStorage.setItem(viewportBackgroundStorageKey, event.target.value);
    setStatus(`Color de fondo ${event.target.value} aplicado.`);
  } catch (error) {
    setStatus(`No se pudo guardar el color de fondo: ${error.message}`);
  }
});
$('viewportBackgroundReset').addEventListener('click', () => {
  restoreDefaultViewportBackground();
  try {
    window.localStorage.removeItem(viewportBackgroundStorageKey);
    setStatus('Fondo de cielo original restaurado.');
  } catch (error) {
    setStatus(`No se pudo guardar el fondo original: ${error.message}`);
  }
});
document.addEventListener('pointerdown', event => {
  if (!event.target.closest('#viewport-controls')) closeViewportMenus();
}, true);
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !$('viewportViewMenu').hidden) closeViewportMenus();
}, true);
refreshSavedCameraViews();
updateViewportViewLabel();
updateViewportProjectionMenu();
setViewportVisualStyle(activeVisualStyle);

function finishZoomWindow() {
  if (!zoomInteraction) return null;
  const interaction = zoomInteraction;
  if (interaction.pointerId !== null &&
    renderer.domElement.hasPointerCapture(interaction.pointerId)) {
    renderer.domElement.releasePointerCapture(interaction.pointerId);
  }
  zoomInteraction = null;
  document.body.classList.remove('zoom-window-active');
  renderer.domElement.style.cursor = '';
  zoomWindowOverlay?.remove();
  zoomWindowOverlay = null;
  return interaction;
}

function cancelZoomWindow(message = 'Zoom por ventana cancelado.') {
  const interaction = finishZoomWindow();
  if (!interaction) return;
  restoreCameraHistoryState(interaction.before);
  setStatus(message);
}

function startZoomWindow(operation = 'WINDOW') {
  finishCameraHistoryAction();
  if (zoomInteraction) finishZoomWindow();
  const before = captureCameraHistoryState();
  if (!orbitControls.enabled) enableOrbitMode(true);
  drive.pause();
  drive.follow = false;
  $('chkFollow').checked = false;
  zoomInteraction = { operation, before, start: null, pointerId: null, rect: null };
  zoomWindowOverlay = document.createElement('div');
  zoomWindowOverlay.className = 'zoom-window-overlay';
  document.body.append(zoomWindowOverlay);
  document.body.classList.add('zoom-window-active');
  renderer.domElement.style.cursor = 'crosshair';
  setStatus(`${operation === 'DYNAMIC' ? 'Zoom Dynamic' : 'Zoom Window'}: arrastra un rectángulo; pulsa Esc para cancelar.`);
}

function startZoomCommand() {
  startZoomWindow('WINDOW');
}

function updateZoomWindowPointer(event) {
  if (!zoomInteraction) return;
  if (!zoomInteraction.start) {
    if (event.type !== 'pointerdown' || event.button !== 0) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const rect = renderer.domElement.getBoundingClientRect();
    const x = THREE.MathUtils.clamp(event.clientX, rect.left, rect.right);
    const y = THREE.MathUtils.clamp(event.clientY, rect.top, rect.bottom);
    zoomInteraction.start = { x, y };
    zoomInteraction.pointerId = event.pointerId;
    zoomInteraction.rect = rect;
    renderer.domElement.setPointerCapture(event.pointerId);
  } else if (event.pointerId !== zoomInteraction.pointerId) {
    return;
  }

  if (event.type === 'pointermove' || event.type === 'pointerup') {
    event.preventDefault();
    event.stopImmediatePropagation();
    const rect = zoomInteraction.rect;
    const x = THREE.MathUtils.clamp(event.clientX, rect.left, rect.right);
    const y = THREE.MathUtils.clamp(event.clientY, rect.top, rect.bottom);
    const left = Math.min(zoomInteraction.start.x, x);
    const top = Math.min(zoomInteraction.start.y, y);
    zoomWindowOverlay.style.left = `${left}px`;
    zoomWindowOverlay.style.top = `${top}px`;
    zoomWindowOverlay.style.width = `${Math.abs(x - zoomInteraction.start.x)}px`;
    zoomWindowOverlay.style.height = `${Math.abs(y - zoomInteraction.start.y)}px`;
    if (event.type === 'pointerup') {
      const selection = {
        left,
        top,
        width: Math.abs(x - zoomInteraction.start.x),
        height: Math.abs(y - zoomInteraction.start.y)
      };
      const interaction = finishZoomWindow();
      if (selection.width < 8 || selection.height < 8) {
        restoreCameraHistoryState(interaction.before);
        setStatus('El rectángulo debe medir al menos 8 × 8 píxeles.');
        return;
      }

      const canvasRect = renderer.domElement.getBoundingClientRect();
      const scale = Math.max(
        selection.width / canvasRect.width,
        selection.height / canvasRect.height
      );
      camera.updateMatrixWorld(true);
      const centerX = selection.left + selection.width / 2;
      const centerY = selection.top + selection.height / 2;
      const ndc = new THREE.Vector2(
        ((centerX - canvasRect.left) / canvasRect.width) * 2 - 1,
        -((centerY - canvasRect.top) / canvasRect.height) * 2 + 1
      );
      zoomRaycaster.setFromCamera(ndc, camera);
      const target = orbitControls.target.clone();
      const viewDirection = camera.getWorldDirection(new THREE.Vector3());
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(viewDirection, target);
      const center = zoomRaycaster.ray.intersectPlane(plane, new THREE.Vector3()) || target;
      const offset = camera.position.clone().sub(target);
      if (camera.isPerspectiveCamera) {
        const distance = THREE.MathUtils.clamp(
          offset.length() * scale,
          orbitControls.minDistance,
          orbitControls.maxDistance
        );
        camera.position.copy(center).addScaledVector(offset.normalize(), distance);
      } else {
        camera.position.add(center.clone().sub(target));
        camera.zoom = THREE.MathUtils.clamp(camera.zoom / scale, 0.05, 100);
        camera.updateProjectionMatrix();
      }
      orbitControls.target.copy(center);
      camera.lookAt(center);
      camera.updateProjectionMatrix();
      orbitControls.update();
      previousZoomState = interaction.before;
      recordCameraHistoryAction('Zoom Window', interaction.before);
      activeCameraView = 'Custom';
      updateViewportViewLabel();
      setStatus('Zoom por ventana completado.');
    }
  }
}

renderer.domElement.addEventListener('pointerdown', updateZoomWindowPointer, true);
window.addEventListener('pointermove', updateZoomWindowPointer, true);
window.addEventListener('pointerup', updateZoomWindowPointer, true);
window.addEventListener('pointercancel', event => {
  if (zoomInteraction && event.pointerId === zoomInteraction.pointerId) {
    cancelZoomWindow();
  }
}, true);
window.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !zoomInteraction) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  cancelZoomWindow();
}, true);

function executeZoomCommand(commandName, argument) {
  const directOperations = {
    ZE: 'EXTENTS',
    ZA: 'EXTENTS',
    ZOOMEXTENTS: 'EXTENTS',
    ZOOMEXTEND: 'EXTENTS',
    ZOOMALL: 'EXTENTS',
    ZP: 'PREVIOUS',
    ZOOMPREVIOUS: 'PREVIOUS',
    ZI: 'IN',
    ZOOMWINDOW: 'WINDOW',
    ZW: 'WINDOW',
    ZOOMDYNAMIC: 'DYNAMIC',
    ZD: 'DYNAMIC',
    ZOOMCENTER: 'CENTER',
    ZC: 'CENTER',
    ZOOMSCALE: 'SCALE',
    ZS: 'SCALE',
    ZOOMREALTIME: 'REALTIME',
    ZR: 'REALTIME',
    ZOOMIN: 'IN',
    ZO: 'OUT',
    ZOOMOUT: 'OUT',
    ZOOMOBJECT: 'OBJECT'
  };
  const operationAliases = {
    E: 'EXTENTS',
    EXTENT: 'EXTENTS',
    EXTEND: 'EXTENTS',
    ALL: 'EXTENTS',
    A: 'EXTENTS',
    P: 'PREVIOUS',
    PREV: 'PREVIOUS',
    I: 'IN',
    O: 'OUT',
    W: 'WINDOW',
    D: 'DYNAMIC',
    C: 'CENTER',
    S: 'SCALE',
    R: 'REALTIME',
    RT: 'REALTIME'
  };
  if ((commandName === 'ZOOM' || commandName === 'Z') && !argument) {
    startZoomCommand();
    return;
  }
  const requestedOperation = commandName === 'ZOOM'
    ? argument.toUpperCase().replace(/\s+/g, '')
    : commandName === 'Z'
      ? argument.toUpperCase().replace(/\s+/g, '')
    : directOperations[commandName];
  const operation = operationAliases[requestedOperation] || requestedOperation;

  if (operation === 'WINDOW' || operation === 'DYNAMIC') {
    startZoomWindow(operation);
    return;
  }
  if (operation === 'REALTIME') {
    startRealtimeZoom();
    return;
  }
  if (operation === 'CENTER') {
    startZoomCenter();
    return;
  }
  if (operation === 'SCALE') {
    setZoomPrompt('scale', 'ZOOM SCALE: escribe el factor (por ejemplo, 2X o 0.5X).');
    return;
  }
  if (operation === 'EXTENTS') {
    zoomToBounds(visibleSceneBounds(), 'Zoom Extents');
    return;
  }
  if (operation === 'PREVIOUS') {
    if (!previousZoomState) {
      setStatus('No hay una vista de zoom anterior.');
      return;
    }
    finishCameraHistoryAction();
    const before = captureCameraHistoryState();
    const previous = previousZoomState;
    previousZoomState = before;
    restoreCameraHistoryState(previous);
    recordCameraHistoryAction('Zoom Previous', before);
    setStatus('Vista de zoom anterior restaurada.');
    return;
  }
  if (operation === 'OBJECT') {
    if (!selectedObject) {
      setStatus('Selecciona un objeto antes de usar ZOOM OBJECT.');
      return;
    }
    const bounds = selectedObject.userData?.mainBox
      ? selectedObject.userData.mainBox.clone()
      : new THREE.Box3().setFromObject(selectedObject);
    zoomToBounds(bounds, 'Zoom Object');
    return;
  }

  let scale;
  if (operation === 'IN') scale = 2;
  else if (operation === 'OUT') scale = 0.5;
  else {
    const scaleMatch = operation.match(/^(\d+(?:\.\d*)?|\.\d+)X?$/);
    scale = scaleMatch ? Number(scaleMatch[1]) : NaN;
  }
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new Error('Usa ZOOM EXTENTS, PREVIOUS, IN, OUT, OBJECT o ZOOM <escala>X.');
  }

  finishCameraHistoryAction();
  const before = captureCameraHistoryState();
  if (!orbitControls.enabled) enableOrbitMode(true);
  const offset = camera.position.clone().sub(orbitControls.target);
  const distance = offset.length();
  if (!Number.isFinite(distance) || distance <= 0) {
    throw new Error('No se pudo calcular la distancia de cámara para el zoom.');
  }
  previousZoomState = before;
  if (camera.isOrthographicCamera) {
    camera.zoom = THREE.MathUtils.clamp(camera.zoom * scale, 0.05, 100);
  } else {
    const nextDistance = THREE.MathUtils.clamp(
      distance / scale,
      orbitControls.minDistance,
      orbitControls.maxDistance
    );
    camera.position.copy(orbitControls.target)
      .addScaledVector(offset.normalize(), nextDistance);
    camera.far = Math.max(2000, nextDistance * 5);
  }
  camera.updateProjectionMatrix();
  orbitControls.update();
  recordCameraHistoryAction(`Zoom ${operation}`, before);
  setStatus(`Zoom ${operation} aplicado.`);
}

function corridorExplorerSelectionId(category, label) {
  return `${category}\u0000${normalizeCorridorMaterialName(label)}`;
}

function updateCorridorComponentSelectionButtons() {
  document.querySelectorAll('.corridor-component-select').forEach(button => {
    button.setAttribute('aria-pressed', String(
      button.dataset.selectionId === selectedCorridorComponentId
    ));
  });
}

function clearCorridorComponentSelection() {
  if (selectionHelper?.userData.corridorComponentSelection) {
    scene.remove(selectionHelper);
    selectionHelper.geometry?.dispose();
    selectionHelper.material?.dispose();
    selectionHelper = null;
    if (surveyPointSelectionMesh) surveyPointSelectionMesh.visible = false;
  }
  selectedCorridorComponentId = null;
  selectedCorridorComponentKeys = new Set();
  updateCorridorComponentSelectionButtons();
}

function refreshCorridorComponentSelection() {
  if (!selectedCorridorComponentId) return;
  const visibleComponents = corridorComponents.filter(component =>
    selectedCorridorComponentKeys.has(component.key) &&
    isEffectivelyVisible(component.mesh)
  );
  const bounds = new THREE.Box3();
  visibleComponents.forEach(component => bounds.expandByObject(component.mesh));
  if (bounds.isEmpty()) {
    clearCorridorComponentSelection();
    return;
  }
  if (selectionHelper?.userData.corridorComponentSelection) {
    scene.remove(selectionHelper);
    selectionHelper.geometry?.dispose();
    selectionHelper.material?.dispose();
  }
  selectionHelper = new THREE.Box3Helper(bounds, 0xffc857);
  selectionHelper.userData.selection = true;
  selectionHelper.userData.corridorComponentSelection = true;
  scene.add(selectionHelper);
}

function focusCorridorComponentGroup(component, category, selectionId) {
  const matches = corridorComponents.filter(item => component.keys.has(item.key));
  const visible = matches.filter(item => isEffectivelyVisible(item.mesh));
  if (!visible.length) {
    setStatus('El elemento está oculto. Activa su casilla para enfocarlo en la vista 3D.');
    return;
  }
  const bounds = new THREE.Box3();
  visible.forEach(item => bounds.expandByObject(item.mesh));
  if (bounds.isEmpty()) {
    setStatus('No se pudo calcular el encuadre de este componente.');
    return;
  }
  clearSelection();
  selectedCorridorComponentId = selectionId;
  selectedCorridorComponentKeys = new Set(matches.map(item => item.key));
  enableOrbitMode(true);
  refreshCorridorComponentSelection();
  updateCorridorComponentSelectionButtons();
  fitCameraToBox(bounds, 8);
  setStatus(`${category}: ${component.label} enfocado (${visible.length} tramos visibles).`);
}

function updateLightingForBox(box) {
  if (!dirLight || box.isEmpty()) return;
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const extent = Math.max(size.x, size.z, 1) * 0.65;
  dirLight.target.position.copy(center);
  dirLight.position.set(center.x + extent * 0.65, center.y + extent, center.z + extent * 0.65);
  const shadowCamera = dirLight.shadow.camera;
  shadowCamera.left = -extent;
  shadowCamera.right = extent;
  shadowCamera.top = extent;
  shadowCamera.bottom = -extent;
  shadowCamera.near = 0.1;
  shadowCamera.far = Math.max(500, extent * 3 + size.y);
  shadowCamera.updateProjectionMatrix();
  dirLight.shadow.needsUpdate = true;
}

function updateSkyForBox(box) {
  if (!sky || box.isEmpty()) return;
  const center = box.getCenter(new THREE.Vector3());
  const radius = box.getBoundingSphere(new THREE.Sphere()).radius;
  const cameraDistance = camera.position.distanceTo(center);
  const skyRadius = Math.max(800, radius * 3, cameraDistance * 2);
  sky.position.copy(center);
  sky.scale.setScalar(skyRadius / 800);
}

function clearSelection() {
  closeSelectionCandidates();
  clearHoverSelection();
  clearCorridorComponentSelection();
  if (selectionHelper) {
    scene.remove(selectionHelper);
    selectionHelper.geometry?.dispose();
    selectionHelper.material?.dispose();
  }
  selectionHelper = null;
  selectedObject = null;
  $('selectionInfo').textContent = 'Ninguno.';
  $('selectedObjectProperties').hidden = true;
  $('selectedVehicleProperties').hidden = true;
  $('selectedRoadMarkingProperties').hidden = true;
  $('selectedRoadsideAssetProperties').hidden = true;
  $('btnUpdateRoadsideAsset').hidden = true;
  $('panel').hidden = true;
  $('panel').classList.remove('minimized', 'maximized');
  $('panelRestore').hidden = true;
  $('panelRestore').setAttribute('aria-expanded', 'false');
  updatePanelWindowControls();
}

function deleteSelectedObject() {
  if (!selectedObject) {
    setStatus('Selecciona un objeto antes de presionar Suprimir.');
    return;
  }
  if (selectedObject.userData?.surveyPointSelection) {
    setStatus('Selecciona el grupo de puntos y usa Editar puntos para modificar este punto.');
    return;
  }
  if (isToolspaceObjectLocked(selectedObject)) {
    setStatus('El elemento está bloqueado. Desbloquéalo desde Toolspace para eliminarlo.');
    return;
  }

  let root = selectedObject;
  for (let current = selectedObject; current && current !== scene; current = current.parent) {
    if (current.userData?.trafficVehicle ||
      current.userData?.roadsideAssetId !== undefined ||
      current.userData?.toolspaceKey ||
      guardrailGroups.includes(current) ||
      roadsideTrees.includes(current)) {
      root = current;
    }
  }

  const manualMarkingId = root.userData?.manualRoadMarkingId;
  if (manualMarkingId !== undefined) {
    const before = manualRoadMarkingConfigs.map(config => ({ ...config }));
    manualRoadMarkingConfigs = manualRoadMarkingConfigs.filter(config =>
      config.id !== manualMarkingId
    );
    clearSelection();
    rebuildManualRoadMarkings();
    pushSnapshotUndo(
      'eliminar marcación vial',
      before,
      manualRoadMarkingConfigs,
      restoreManualRoadMarkings
    );
    setStatus('Marcación vial eliminada.');
    return;
  }

  const vehicle = trafficVehicleSelectionFor(root);
  if (vehicle) {
    const entryIndex = trafficVehicles.findIndex(({ group }) => group === vehicle);
    if (entryIndex >= 0) trafficVehicles.splice(entryIndex, 1);
    scene.remove(vehicle);
    clearSelection();
    pushUndoAction({
      label: 'eliminar vehículo',
      undo: () => {
        scene.add(vehicle);
        if (entryIndex >= 0) trafficVehicles.splice(entryIndex, 0, { group: vehicle });
      },
      redo: () => {
        const index = trafficVehicles.findIndex(({ group }) => group === vehicle);
        if (index >= 0) trafficVehicles.splice(index, 1);
        scene.remove(vehicle);
      }
    });
    setStatus(`Vehículo "${vehicle.userData.trafficModelLabel || 'seleccionado'}" eliminado.`);
    return;
  }

  const roadsideAssetId = root.userData?.roadsideAssetId;
  if (roadsideAssetId !== undefined) {
    const before = roadsideAssetConfigs.map(item => ({ ...item }));
    roadsideAssetConfigs = roadsideAssetConfigs.filter(item => item.id !== roadsideAssetId);
    clearSelection();
    renderRoadsideAssetConfigList();
    rebuildRoadsideAssets(activePath);
    pushSnapshotUndo('eliminar elemento de vía', before, roadsideAssetConfigs, snapshot => {
      roadsideAssetConfigs = snapshot;
      renderRoadsideAssetConfigList();
      rebuildRoadsideAssets(activePath);
    });
    setStatus('Elemento de vía eliminado.');
    return;
  }

  const placed = placedSceneModels.find(model =>
    model.object === root || model.object.getObjectById(root.id) === root
  );
  if (placed) {
    placedSceneModels.splice(placedSceneModels.indexOf(placed), 1);
    scene.remove(placed.object);
    toolspaceStyleOverrides.delete(placed.key);
    toolspaceLockedEntries.delete(placed.key);
    clearSelection();
    renderToolspace();
    pushUndoAction({
      label: 'eliminar modelo 3D',
      undo: () => {
        placedSceneModels.push(placed);
        scene.add(placed.object);
        renderToolspace();
      },
      redo: () => {
        const index = placedSceneModels.indexOf(placed);
        if (index >= 0) placedSceneModels.splice(index, 1);
        scene.remove(placed.object);
        renderToolspace();
      }
    });
    setStatus(`Modelo 3D "${placed.asset?.label || placed.object.name || 'seleccionado'}" eliminado.`);
    return;
  }

  const treeIndex = roadsideTrees.findIndex(tree =>
    tree === root || tree.getObjectById(root.id) === root
  );
  if (treeIndex >= 0) {
    const tree = roadsideTrees[treeIndex];
    roadsideTrees.splice(treeIndex, 1);
    scene.remove(tree);
    clearSelection();
    pushUndoAction({
      label: 'eliminar árbol',
      undo: () => {
        roadsideTrees.splice(treeIndex, 0, tree);
        addRoadsideTreeToScene(tree);
      },
      redo: () => {
        const index = roadsideTrees.indexOf(tree);
        if (index >= 0) roadsideTrees.splice(index, 1);
        scene.remove(tree);
      }
    });
    setStatus('Árbol eliminado.');
    return;
  }

  const guardrailIndex = guardrailGroups.findIndex(group =>
    group === root || group.getObjectById(root.id) === root
  );
  if (guardrailIndex >= 0) {
    const guardrail = guardrailGroups[guardrailIndex];
    guardrailGroups.splice(guardrailIndex, 1);
    scene.remove(guardrail);
    clearSelection();
    pushUndoAction({
      label: 'eliminar guardavía',
      undo: () => {
        guardrailGroups.splice(guardrailIndex, 0, guardrail);
        scene.add(guardrail);
      },
      redo: () => {
        const index = guardrailGroups.indexOf(guardrail);
        if (index >= 0) guardrailGroups.splice(index, 1);
        scene.remove(guardrail);
      }
    });
    setStatus('Guardavía eliminada.');
    return;
  }

  if (root?.parent) {
    const parent = root.parent;
    scene.remove(root);
    clearSelection();
    pushUndoAction({
      label: 'eliminar objeto',
      undo: () => parent.add(root),
      redo: () => parent.remove(root)
    });
    setStatus(`"${selectionObjectLabel(root)}" eliminado.`);
  }
}

function selectObject(object, refreshProperties = true) {
  if (!object) {
    clearSelection();
    return;
  }
  if (isToolspaceObjectLocked(object)) {
    setStatus('El elemento está bloqueado. Desbloquéalo desde Toolspace para seleccionarlo.');
    return;
  }
  closeSelectionCandidates();
  clearHoverSelection();
  clearCorridorComponentSelection();
  if (surveyPointSelectionMesh && !object.userData?.surveyPointSelection) {
    surveyPointSelectionMesh.visible = false;
  }
  selectedObject = object;
  $('panel').hidden = false;
  $('panel').classList.remove('minimized');
  $('panelRestore').hidden = true;
  $('panelRestore').setAttribute('aria-expanded', 'true');
  updatePanelWindowControls();
  if (selectionHelper) {
    scene.remove(selectionHelper);
    selectionHelper.geometry?.dispose();
    selectionHelper.material?.dispose();
  }
  const box = new THREE.Box3().setFromObject(object);
  if (!box.isEmpty()) {
    selectionHelper = new THREE.Box3Helper(box, 0x00ffff);
    selectionHelper.userData.selection = true;
    scene.add(selectionHelper);
  }
  const triangles = object.geometry?.attributes?.position
    ? (object.geometry.index ? object.geometry.index.count / 3 : object.geometry.attributes.position.count / 3)
    : null;
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const real = realModelCenter(center);
  const name = object.name || object.userData.name || object.type || 'Objeto';
  const safeName = name.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[character]));
  $('selectionInfo').innerHTML =
    `<b>${safeName}</b><br>` +
    `Coord. reales E/N/Z: ${real.easting.toFixed(3)}, ${real.northing.toFixed(3)}, ${real.elevation.toFixed(3)}<br>` +
    `Dimensiones reales: ${size.x.toFixed(1)} x ${(size.y / CONFIG.vertExag).toFixed(1)} x ${size.z.toFixed(1)} m<br>` +
    (triangles ? `Triangulos: ${Math.round(triangles)}<br>` : '') +
    `<button id="btnFitSelection" type="button">Enfocar objeto</button>`;
  if (refreshProperties) renderSelectedObjectProperties(object);
  const roadsideAssetId = object.userData?.roadsideAssetId;
  const roadsideConfig = roadsideAssetConfigs.find(config => config.id === roadsideAssetId);
  $('btnUpdateRoadsideAsset').hidden = !roadsideConfig;
  $('selectedRoadsideAssetProperties').hidden = !roadsideConfig;
  if (roadsideConfig) {
    loadRoadsideAssetEditor(roadsideConfig);
    $('selectedRoadsideAssetProperties').scrollIntoView({ block: 'nearest' });
  }
  const roadMarking = object.userData?.roadMarkingId
    ? object
    : object.children?.find(child => child.userData?.roadMarkingId);
  const roadMarkingProperties = $('selectedRoadMarkingProperties');
  if (roadMarkingProperties) {
    roadMarkingProperties.hidden = !roadMarking;
    if (roadMarking) {
      loadSelectedRoadMarkingProperties(roadMarking);
      roadMarkingProperties.scrollIntoView({ block: 'nearest' });
    }
  }
  $('btnFitSelection').addEventListener('click', () => {
    enableOrbitMode(true);
    fitCameraToObject(selectedObject);
  });
}

function selectionObjectLabel(object) {
  return String(object?.name || object?.userData?.name || object?.type || 'Objeto');
}

function disposeHelper(helper) {
  if (!helper) return;
  scene.remove(helper);
  helper.geometry?.dispose();
  helper.material?.dispose();
}

function clearHoverSelection() {
  disposeHelper(hoverHelper);
  hoverHelper = null;
  hoveredObject = null;
  const preview = $('selectionPreview');
  if (preview) preview.hidden = true;
  if (renderer?.domElement) renderer.domElement.style.cursor = '';
}

function updateHoverSelection(target, event) {
  if (target !== hoveredObject) {
    disposeHelper(hoverHelper);
    hoverHelper = null;
    hoveredObject = target;
    if (target && target !== selectedObject) {
      const bounds = target.userData?.mainBox
        ? target.userData.mainBox.clone()
        : new THREE.Box3().setFromObject(target);
      if (!bounds.isEmpty()) {
        hoverHelper = new THREE.Box3Helper(bounds, 0xffc857);
        hoverHelper.userData.selection = true;
        scene.add(hoverHelper);
      }
    }
  }
  const preview = $('selectionPreview');
  if (!target || !event || $('selectionCandidates').hidden === false) {
    preview.hidden = true;
    renderer.domElement.style.cursor = '';
    return;
  }
  preview.textContent = `${target === selectedObject ? 'Seleccionado' : 'Previsualizar'}: ${selectionObjectLabel(target)}`;
  preview.style.left = `${Math.max(8, Math.min(event.clientX + 14, window.innerWidth - 300))}px`;
  preview.style.top = `${Math.max(8, Math.min(event.clientY + 14, window.innerHeight - 60))}px`;
  preview.hidden = false;
  renderer.domElement.style.cursor = 'pointer';
}

function getSceneSelectionTargets(event) {
  if (!orbitControls.enabled) return { targets: [], ambiguityDistance: 0 };
  const rect = renderer.domElement.getBoundingClientRect();
  if (!rect.width || !rect.height) return { targets: [], ambiguityDistance: 0 };
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  const worldPerPixel = camera.isPerspectiveCamera
    ? 2 * camera.position.distanceTo(orbitControls.target) *
      Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / Math.max(rect.height, 1)
    : (camera.top - camera.bottom) / (camera.zoom * Math.max(rect.height, 1));
  const pickThreshold = THREE.MathUtils.clamp(worldPerPixel * 7, 0.05, 3.5);
  raycaster.params.Line.threshold = pickThreshold;
  raycaster.params.Points.threshold = pickThreshold;
  raycaster.setFromCamera(pointer, camera);
  const targetDistances = new Map();
  raycaster.intersectObjects(scene.children, true).forEach(hit => {
    if (!isEffectivelyVisible(hit.object)) return;
    let target = hit.object;
    if (hit.object.userData?.surveyPointSelection) {
      target = hit.object;
    } else if (hit.object.userData?.surveyPointGroupKey &&
        Number.isInteger(hit.object.userData?.surveyPointIndex)) {
      target = getSurveyPointSelectionTarget(
        hit.object.userData.surveyPointIndex,
        hit.object.userData.surveyPointGroupKey
      ) || hit.object;
    } else {
      const pointGroup = surveyPointGroups.find(group => group.object === hit.object);
      if (pointGroup && Number.isInteger(hit.index)) {
        target = getSurveyPointSelectionTarget(hit.index, pointGroup.key) || hit.object;
      }
    }
    if (target?.userData?.surveyPointSelection) {
      const previousDistance = targetDistances.get(target);
      if (previousDistance === undefined || hit.distance < previousDistance) {
        targetDistances.set(target, hit.distance);
      }
      return;
    }
    for (let current = hit.object; current && current !== scene; current = current.parent) {
      if (current === sky || current === selectionHelper || current === hoverHelper ||
        current.userData.selection || current.userData.contourOverlay) return;
    }
    target = hit.object;
    if (!target.userData?.properties ||
        !/^LandXML (Pipe|Structure)/i.test(String(target.userData?.source || ''))) {
      while (target.parent && target.parent !== scene &&
        !target.userData?.roadMarkingId) target = target.parent;
    }
    if (!target.isGroup) target = hit.object;
    if (isToolspaceObjectLocked(target)) return;
    const previousDistance = targetDistances.get(target);
    if (previousDistance === undefined || hit.distance < previousDistance) {
      targetDistances.set(target, hit.distance);
    }
  });
  const targets = Array.from(targetDistances, ([object, distance]) => ({ object, distance }))
    .sort((a, b) => a.distance - b.distance);
  return {
    targets,
    ambiguityDistance: THREE.MathUtils.clamp(worldPerPixel * 6, 0.2, 1.5)
  };
}

function closeSelectionCandidates(restoreFocus = false) {
  const dialog = $('selectionCandidates');
  if (!dialog || dialog.hidden) return;
  dialog.hidden = true;
  $('selectionCandidateList').replaceChildren();
  if (restoreFocus) renderer.domElement.focus();
}

function showSelectionCandidates(targets, ambiguityDistance, event) {
  const nearestDistance = targets[0].distance;
  const candidates = targets.filter(target =>
    target.distance <= nearestDistance + ambiguityDistance
  );
  if (candidates.length < 2) return false;
  const list = $('selectionCandidateList');
  list.replaceChildren();
  candidates.forEach(({ object, distance }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-pressed', String(object === selectedObject));
    button.setAttribute('aria-label', `Seleccionar ${selectionObjectLabel(object)}`);
    const name = document.createElement('span');
    name.className = 'selection-candidate-name';
    name.textContent = selectionObjectLabel(object);
    const type = object.userData?.codeType || object.type || 'Objeto';
    const bounds = new THREE.Box3().setFromObject(object);
    const size = bounds.getSize(new THREE.Vector3());
    const details = document.createElement('span');
    details.className = 'selection-candidate-details';
    details.textContent = `${type} · ${size.x.toFixed(1)} × ${(size.y / CONFIG.vertExag).toFixed(1)} × ${size.z.toFixed(1)} m · ${distance.toFixed(1)} m`;
    button.append(name, details);
    button.addEventListener('click', () => selectObject(object));
    list.append(button);
  });
  const dialog = $('selectionCandidates');
  dialog.style.left = `${Math.max(10, Math.min(event.clientX + 12, window.innerWidth - 320))}px`;
  dialog.style.top = `${Math.max(10, Math.min(event.clientY + 12, window.innerHeight - 370))}px`;
  dialog.hidden = false;
  $('selectionPreview').hidden = true;
  list.querySelector('button')?.focus();
  return true;
}

function objectMeshesForMaterial(object) {
  const meshes = [];
  object.traverse?.(current => {
    if (current.isMesh || current.isLine || current.isLineSegments || current.isPoints) {
      meshes.push(current);
    }
  });
  if (!meshes.length &&
    (object.isMesh || object.isLine || object.isLineSegments || object.isPoints)) {
    meshes.push(object);
  }
  return meshes;
}

function captureObjectMaterialPresets(meshes) {
  return new Map(meshes.map(mesh => [mesh, mesh.userData.materialPreset || 'original']));
}

function captureObjectMaterialColorOverrides(meshes) {
  return new Map(meshes.map(mesh => [mesh, mesh.userData.materialColorOverride]));
}

function applyObjectMaterialPresetAndColor(mesh, materialKey, colorOverride) {
  applyCorridorMaterialPreset(mesh, materialKey);
  if (!colorOverride) return;

  if (materialKey === 'original') {
    const material = mesh.material;
    mesh.material = Array.isArray(material)
      ? material.map(item => item?.clone?.() || item)
      : material?.clone?.() || material;
  }
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  materials.forEach(material => {
    const color = material?.color?.isColor
      ? material.color
      : material?.uniforms?.color?.value;
    if (color?.isColor) color.set(colorOverride);
  });
}

function restoreObjectMaterialPresets(snapshot) {
  snapshot.forEach((materialKey, mesh) => {
    applyObjectMaterialPresetAndColor(
      mesh,
      materialKey,
      mesh.userData.materialColorOverride
    );
  });
}

function restoreObjectMaterialColorOverrides(snapshot) {
  snapshot.forEach((color, mesh) => {
    if (color === undefined) delete mesh.userData.materialColorOverride;
    else mesh.userData.materialColorOverride = color;
    applyObjectMaterialPresetAndColor(
      mesh,
      mesh.userData.materialPreset || 'original',
      color
    );
  });
}

function applySelectedObjectProperties() {
  if (selectedObject?.userData?.surveyPointSelection) {
    setStatus('Este es un punto individual. Usa Editar puntos desde el menú contextual de Puntos.');
    return;
  }
  if (isToolspaceObjectLocked(selectedObject)) {
    setStatus('El elemento está bloqueado. Desbloquéalo desde Toolspace para editarlo.');
    return;
  }
  if (!selectedObject) {
    setStatus('Selecciona un objeto antes de editar sus propiedades.');
    return;
  }
  const object = selectedObject;
  const materialKey = $('selectedObjectMaterial')?.value || 'original';
  const materialColor = $('selectedObjectMaterialColor')?.value?.toLowerCase();
  const componentKey = $('selectedObjectMaterial')?.dataset.componentKey || '';
  const meshes = componentKey ? [] : objectMeshesForMaterial(object);
  const beforeMaterials = componentKey
    ? captureCorridorMaterialAssignments(new Set([componentKey]))
    : captureObjectMaterialPresets(meshes);
  const beforeColors = componentKey
    ? captureCorridorMaterialColorOverrides(new Set([componentKey]))
    : captureObjectMaterialColorOverrides(meshes);
  const before = {
    position: object.position.clone(),
    rotation: object.rotation.clone(),
    scale: object.scale.clone()
  };
  const values = [
    'selectedPositionX', 'selectedPositionY', 'selectedPositionZ',
    'selectedRotationX', 'selectedRotationY', 'selectedRotationZ',
    'selectedScaleX', 'selectedScaleY', 'selectedScaleZ'
  ].map(id => Number.parseFloat($(id).value));
  if (values.some(value => !Number.isFinite(value))) {
    setStatus('Completa todos los valores de posición, rotación y escala.');
    return;
  }
  if (!/^#[0-9a-f]{6}$/i.test(materialColor || '')) {
    setStatus('Selecciona un color válido para el material.');
    return;
  }
  const [x, y, z, rx, ry, rz, sx, sy, sz] = values;
  if (sx < 0.01 || sy < 0.01 || sz < 0.01) {
    setStatus('La escala de cada eje debe ser igual o mayor que 0.01.');
    return;
  }
  selectedObject.position.set(x, y, z);
  selectedObject.rotation.set(
    THREE.MathUtils.degToRad(rx),
    THREE.MathUtils.degToRad(ry),
    THREE.MathUtils.degToRad(rz)
  );
  selectedObject.scale.set(sx, sy, sz);
  if (componentKey) {
    corridorMaterialAssignments.set(componentKey, materialKey);
    corridorMaterialColorOverrides.set(componentKey, materialColor);
    corridorComponents
      .filter(item => item.key === componentKey)
      .forEach(item => applyCorridorComponentMaterial(item, materialKey));
  } else {
    meshes.forEach(mesh => {
      mesh.userData.materialColorOverride = materialColor;
      applyObjectMaterialPresetAndColor(mesh, materialKey, materialColor);
    });
  }
  selectedObject.updateMatrixWorld(true);
  selectObject(selectedObject);
  const after = {
    position: object.position.clone(),
    rotation: object.rotation.clone(),
    scale: object.scale.clone()
  };
  const afterMaterials = componentKey
    ? captureCorridorMaterialAssignments(new Set([componentKey]))
    : captureObjectMaterialPresets(meshes);
  const afterColors = componentKey
    ? captureCorridorMaterialColorOverrides(new Set([componentKey]))
    : captureObjectMaterialColorOverrides(meshes);
  const transformChanged = objectTransformChanged(before, after);
  const materialChanged = !materialSnapshotsMatch(beforeMaterials, afterMaterials);
  const colorChanged = !materialSnapshotsMatch(beforeColors, afterColors);
  if (transformChanged || materialChanged || colorChanged) {
    const restoreProperties = (transform, materials, colors) => {
      if (transformChanged) restoreObjectTransform(object, transform);
      if (componentKey) {
        restoreCorridorMaterialAssignments(materials);
        restoreCorridorMaterialColorOverrides(colors);
      } else {
        restoreObjectMaterialPresets(materials);
        restoreObjectMaterialColorOverrides(colors);
      }
      if (selectedObject === object) selectObject(object);
    };
    pushUndoAction({
      label: materialChanged || colorChanged
        ? 'editar material, color y propiedades del objeto'
        : 'editar transformación del objeto',
      undo: () => restoreProperties(before, beforeMaterials, beforeColors),
      redo: () => restoreProperties(after, afterMaterials, afterColors)
    });
  }
  setStatus('Propiedades del objeto actualizadas.');
}

function applySelectedVehicleColor() {
  const vehicle = trafficVehicleSelectionFor(selectedObject);
  const colorSelect = $('selectedVehicleColorSelect');
  if (!vehicle || !colorSelect || !/^#[0-9a-f]{6}$/i.test(colorSelect.value)) {
    setStatus('Selecciona un vehículo y un color de la lista.');
    return;
  }
  const config = trafficConfigs[vehicle.userData.trafficConfigIndex];
  const vehicleIndex = vehicle.userData.trafficVehicleIndex;
  if (!config || !Number.isInteger(vehicleIndex)) {
    setStatus('No se pudo encontrar la configuración del vehículo seleccionado.');
    return;
  }
  const color = Number.parseInt(colorSelect.value.slice(1), 16);
  const previousColor = vehicle.userData.trafficColor;
  const previousOverrides = { ...(config.colorOverrides || {}) };
  if (previousColor === color && previousOverrides[vehicleIndex] === color) return;

  try {
    setTrafficVehicleColor(vehicle, color);
  } catch (error) {
    setStatus(`No se pudo cambiar el color del vehículo: ${error.message}`);
    return;
  }

  const before = trafficConfigs.map(item => ({
    ...item,
    colorOverrides: item.colorOverrides ? { ...item.colorOverrides } : undefined
  }));
  config.colorOverrides = { ...previousOverrides, [vehicleIndex]: color };
  const after = trafficConfigs.map(item => ({
    ...item,
    colorOverrides: item.colorOverrides ? { ...item.colorOverrides } : undefined
  }));
  pushSnapshotUndo('cambiar color del vehículo', before, after, snapshot => {
    trafficConfigs = snapshot;
    renderTrafficConfigList();
    createTraffic(activePath);
  });
  updateSelectedVehicleProperties(vehicle, true);
  setStatus(`Color de ${vehicle.userData.trafficModelLabel} actualizado.`);
}

function applySelectedVehiclePlacement() {
  const vehicle = trafficVehicleSelectionFor(selectedObject);
  if (!vehicle) {
    setStatus('Selecciona un vehículo antes de ajustar su posición.');
    return;
  }

  const heightOffset = Number.parseFloat($('selectedVehicleHeightOffset').value);
  const laneOffset = Number.parseFloat($('selectedVehicleLaneOffset').value);
  if (!Number.isFinite(heightOffset) || heightOffset < -20 || heightOffset > 20 ||
    !Number.isFinite(laneOffset) || laneOffset < -50 || laneOffset > 50) {
    setStatus('La altura debe estar entre -20 y 20 m y el desplazamiento lateral entre -50 y 50 m.');
    return;
  }

  const config = trafficConfigs[vehicle.userData.trafficConfigIndex];
  const vehicleIndex = vehicle.userData.trafficVehicleIndex;
  if (!config || !Number.isInteger(vehicleIndex) || vehicleIndex < 0) {
    setStatus('No se pudo encontrar la configuración del vehículo seleccionado.');
    return;
  }

  const before = copyElementConfigs(trafficConfigs);
  const previousHeightOffset = vehicle.userData.heightOffset || 0;
  const previousLaneOffset = vehicle.userData.lane || 0;
  config.heightOffsets = { ...(config.heightOffsets || {}), [vehicleIndex]: heightOffset };
  config.laneOffsets = { ...(config.laneOffsets || {}), [vehicleIndex]: laneOffset };
  vehicle.userData.heightOffset = heightOffset;
  vehicle.userData.lane = laneOffset;
  if (!updateTrafficVehiclePosition(vehicle)) {
    trafficConfigs = before;
    vehicle.userData.heightOffset = previousHeightOffset;
    vehicle.userData.lane = previousLaneOffset;
    setStatus('No se pudo actualizar la posición del vehículo en la vía.');
    return;
  }

  const after = copyElementConfigs(trafficConfigs);
  const restorePlacement = snapshot => {
    trafficConfigs = copyElementConfigs(snapshot);
    trafficVehicles.forEach(({ group }) => {
      const currentConfig = trafficConfigs[group.userData.trafficConfigIndex];
      const currentIndex = group.userData.trafficVehicleIndex;
      group.userData.heightOffset =
        Number.isFinite(currentConfig?.heightOffsets?.[currentIndex])
          ? currentConfig.heightOffsets[currentIndex]
          : 0;
      group.userData.lane = Number.isFinite(currentConfig?.laneOffsets?.[currentIndex])
        ? currentConfig.laneOffsets[currentIndex]
        : 0;
      updateTrafficVehiclePosition(group);
    });
    renderTrafficConfigList();
    if (trafficVehicleSelectionFor(selectedObject)) {
      updateSelectedVehicleProperties(trafficVehicleSelectionFor(selectedObject), true, true);
    }
  };
  pushSnapshotUndo('ajustar posición del vehículo', before, after, restorePlacement);
  updateSelectedVehicleProperties(vehicle, false, true);
  setStatus(`Posición de ${vehicle.userData.trafficModelLabel} actualizada.`);
}

function isEffectivelyVisible(object) {
  for (let current = object; current; current = current.parent) {
    if (!current.visible) return false;
  }
  return true;
}

function updateCameraKeyInfo() {
  $('cameraKeyInfo').textContent = `${cameraKeys.length} vistas guardadas.`;
  refreshSavedCameraViews();
}

function updateCameraPath(delta) {
  if (!cameraPathPlaying || cameraKeys.length < 2) return;
  const duration = THREE.MathUtils.clamp(parseFloat($('cameraKeyDuration').value) || 3, 1, 60);
  cameraPathProgress += delta / duration;
  while (cameraPathProgress >= 1 && cameraPathIndex < cameraKeys.length - 2) {
    cameraPathProgress -= 1;
    cameraPathIndex++;
  }
  if (cameraPathIndex >= cameraKeys.length - 2 && cameraPathProgress >= 1) {
    const last = cameraKeys[cameraKeys.length - 1];
    camera.position.copy(last.position);
    camera.quaternion.copy(last.quaternion);
    orbitControls.target.copy(last.target);
    cameraPathPlaying = false;
    $('btnPlayKeys').textContent = '▶ Reproducir vistas';
    return;
  }
  const a = cameraKeys[cameraPathIndex];
  const b = cameraKeys[cameraPathIndex + 1];
  const t = THREE.MathUtils.clamp(cameraPathProgress, 0, 1);
  const eased = t * t * (3 - 2 * t);
  camera.position.lerpVectors(a.position, b.position, eased);
  camera.quaternion.slerpQuaternions(a.quaternion, b.quaternion, eased);
  orbitControls.target.lerpVectors(a.target, b.target, eased);
  if (orbitControls.enabled) orbitControls.update();
}

function handleSceneSelection(event) {
  if (!orbitControls.enabled) return;
  if (suppressSceneClick) {
    suppressSceneClick = false;
    return;
  }
  const { targets, ambiguityDistance } = getSceneSelectionTargets(event);
  if (!targets.length) {
    clearSelection();
    return;
  }
  if (event.shiftKey) {
    const selectedIndex = targets.findIndex(target => target.object === selectedObject);
    const nextTarget = selectedIndex >= 0
      ? targets[(selectedIndex + 1) % targets.length]
      : targets[0];
    selectObject(nextTarget.object);
    return;
  }
  if (showSelectionCandidates(targets, ambiguityDistance, event)) return;
  selectObject(targets[0].object);
}

function scheduleSceneSelectionPreview(event) {
  if (!orbitControls.enabled || event.pointerType === 'touch' ||
    $('selectionCandidates').hidden === false) {
    clearHoverSelection();
    return;
  }
  pendingHoverEvent = { clientX: event.clientX, clientY: event.clientY };
  if (hoverFrame) return;
  hoverFrame = requestAnimationFrame(() => {
    hoverFrame = 0;
    const position = pendingHoverEvent;
    if (!position || !orbitControls.enabled) {
      clearHoverSelection();
      return;
    }
    const { targets } = getSceneSelectionTargets(position);
    updateHoverSelection(targets[0]?.object || null, position);
  });
}

$('selectionCandidatesClose').addEventListener('click', () => closeSelectionCandidates(true));
let lastEscapePressAt = 0;
$('vehicleCameraTarget').addEventListener('change', event => {
  finishCameraHistoryAction();
  const before = captureCameraHistoryState();
  trafficCameraTargetId = event.target.value;
  trafficCameraInitialized = false;
  const group = getTrafficCameraVehicle();
  if (group) {
    updateActiveVehicleInfo(group);
    syncDriveProgressToFollowedVehicle();
    setStatus(`Vehículo objetivo de cámara: ${group.name}.`);
  }
  recordCameraHistoryAction('seleccionar vehículo para cámara', before);
});
$('vehicleCameraMode').addEventListener('change', event => {
  setTrafficCameraMode(event.target.value);
});
window.addEventListener('keydown', event => {
  if ((event.key === 'Delete' || event.key === 'Backspace') &&
    !event.repeat &&
    !(event.target instanceof HTMLInputElement) &&
    !(event.target instanceof HTMLTextAreaElement) &&
    !(event.target instanceof HTMLSelectElement) &&
    !event.target.isContentEditable &&
    ($('selectionCandidates')?.hidden !== false)) {
    event.preventDefault();
    event.stopPropagation();
    deleteSelectedObject();
    return;
  }
  if (event.key !== 'Escape' || event.repeat) return;
  const now = performance.now();
  if (now - lastEscapePressAt <= 650) {
    lastEscapePressAt = 0;
    event.preventDefault();
    event.stopPropagation();
    $('btnOrbit').click();
    return;
  }
  lastEscapePressAt = now;
  if ($('selectionCandidates').hidden) return;
  event.preventDefault();
  event.stopPropagation();
  closeSelectionCandidates(true);
}, true);

$('btnOrbit').addEventListener('click', () => {
  finishCameraHistoryAction();
  const before = captureCameraHistoryState();
  enableOrbitMode(true);
  recordCameraHistoryAction('cambiar a Orbit', before);
  setStatus('Modo Orbit: arrastra para girar, clic derecho para desplazar y rueda para acercar.');
});
$('btnWalk').addEventListener('click', () => {
  finishCameraHistoryAction();
  const before = captureCameraHistoryState();
  enableOrbitMode(false);
  drive.pause();
  drive.follow = false;
  $('chkFollow').checked = false;
  setActiveMode('walk');
  recordCameraHistoryAction('cambiar a Walk', before);
  setStatus('Modo Walk: haz clic en la ventana y usa WASD.');
});
$('btnDrive').addEventListener('click', () => {
  finishCameraHistoryAction();
  const before = captureCameraHistoryState();
  activateDriveView();
  if (drive.points.length < 2) {
    setStatus('Modo Drive seleccionado. Carga un alineamiento primero.');
    recordCameraHistoryAction('cambiar a Drive', before);
  } else {
    recordCameraHistoryAction('cambiar a Drive', before);
    beginCameraHistoryAction('recorrido Drive');
    drive.play();
    setStatus('Modo Drive: recorrido automatico activo.');
  }
});

renderer.domElement.addEventListener('pointermove', scheduleSceneSelectionPreview);
renderer.domElement.addEventListener('pointerleave', clearHoverSelection);
renderer.domElement.addEventListener('pointerdown', event => {
  if (event.button !== 0) return;
  suppressSceneClick = false;
  selectionPointerDown = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
});
renderer.domElement.addEventListener('pointerup', event => {
  if (!selectionPointerDown || event.pointerId !== selectionPointerDown.pointerId) return;
  suppressSceneClick = Math.hypot(
    event.clientX - selectionPointerDown.x,
    event.clientY - selectionPointerDown.y
  ) > 5;
  selectionPointerDown = null;
});
renderer.domElement.addEventListener('pointercancel', () => {
  selectionPointerDown = null;
  suppressSceneClick = false;
});
renderer.domElement.addEventListener('click', handleSceneSelection);

renderer.domElement.addEventListener('wheel', event => {
  if (orbitControls.enabled) return;
  event.preventDefault();
  const factor = event.deltaY > 0 ? 1.08 : 0.92;
  camera.fov = THREE.MathUtils.clamp(camera.fov * factor, 30, 90);
  camera.updateProjectionMatrix();
}, { passive: false });

$('btnAddKey').addEventListener('click', () => {
  const target = orbitControls.target.clone();
  if (!orbitControls.enabled) {
    target.copy(camera.position).add(camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(50));
  }
  cameraKeys.push({
    name: `View ${cameraKeys.length + 1}`,
    position: camera.position.clone(),
    quaternion: camera.quaternion.clone(),
    up: camera.up.clone(),
    target,
    projection: projectionMode,
    fov: camera.isPerspectiveCamera ? camera.fov : null,
    zoom: camera.zoom,
    frustum: camera.isOrthographicCamera
      ? { left: camera.left, right: camera.right, top: camera.top, bottom: camera.bottom }
      : null
  });
  updateCameraKeyInfo();
  setStatus(`Vista ${cameraKeys.length} añadida a la ruta de cámara.`);
});
$('btnPlayKeys').addEventListener('click', () => {
  if (cameraPathPlaying) {
    cameraPathPlaying = false;
    $('btnPlayKeys').textContent = '▶ Reproducir vistas';
    return;
  }
  if (cameraKeys.length < 2) {
    setStatus('Guarda al menos dos vistas para reproducir una ruta de cámara.');
    return;
  }
  cameraPathIndex = 0;
  cameraPathProgress = 0;
  cameraPathPlaying = true;
  $('btnPlayKeys').textContent = '⏹ Detener vistas';
  camera.position.copy(cameraKeys[0].position);
  camera.quaternion.copy(cameraKeys[0].quaternion);
});
$('btnClearKeys').addEventListener('click', () => {
  cameraKeys.length = 0;
  cameraPathPlaying = false;
  $('btnPlayKeys').textContent = '▶ Reproducir vistas';
  updateCameraKeyInfo();
});

$('btnApplyTransform').addEventListener('click', () => {
  if (!selectedObject) {
    setStatus('Selecciona un objeto antes de aplicar una transformación.');
    return;
  }
  const object = selectedObject;
  const before = {
    position: object.position.clone(),
    rotation: object.rotation.clone(),
    scale: object.scale.clone()
  };
  const values = ['transformX', 'transformY', 'transformZ'].map(id => {
    const value = parseFloat($(id).value);
    return Number.isFinite(value) ? value : 0;
  });
  const [x, y, z] = values;
  if ($('transformMode').value === 'translate') {
    selectedObject.position.add(new THREE.Vector3(x, y, z));
  } else if ($('transformMode').value === 'rotate') {
    const radians = Math.PI / 180;
    selectedObject.rotation.x += x * radians;
    selectedObject.rotation.y += y * radians;
    selectedObject.rotation.z += z * radians;
  } else {
    selectedObject.scale.multiply(new THREE.Vector3(
      Math.max(0.01, 1 + x / 100),
      Math.max(0.01, 1 + y / 100),
      Math.max(0.01, 1 + z / 100)
    ));
  }
  selectedObject.updateMatrixWorld(true);
  selectObject(selectedObject);
  const after = {
    position: object.position.clone(),
    rotation: object.rotation.clone(),
    scale: object.scale.clone()
  };
  if (objectTransformChanged(before, after)) {
    pushUndoAction({
      label: 'transformar objeto',
      undo: () => restoreObjectTransform(object, before),
      redo: () => restoreObjectTransform(object, after)
    });
  }
});
$('btnResetTransform').addEventListener('click', () => {
  if (!selectedObject) {
    setStatus('Selecciona un objeto antes de restablecer su transformación.');
    return;
  }
  const object = selectedObject;
  const before = {
    position: object.position.clone(),
    rotation: object.rotation.clone(),
    scale: object.scale.clone()
  };
  object.position.set(0, 0, 0);
  object.rotation.set(0, 0, 0);
  object.scale.set(1, 1, 1);
  object.updateMatrixWorld(true);
  selectObject(object);
  const after = {
    position: object.position.clone(),
    rotation: object.rotation.clone(),
    scale: object.scale.clone()
  };
  if (objectTransformChanged(before, after)) {
    pushUndoAction({
      label: 'restablecer transformación',
      undo: () => restoreObjectTransform(object, before),
      redo: () => restoreObjectTransform(object, after)
    });
  }
});

function objectTransformChanged(before, after) {
  return before.position.distanceToSquared(after.position) > 1e-10 ||
    before.scale.distanceToSquared(after.scale) > 1e-10 ||
    before.rotation.x !== after.rotation.x ||
    before.rotation.y !== after.rotation.y ||
    before.rotation.z !== after.rotation.z;
}

function restoreObjectTransform(object, transform) {
  if (scene.getObjectById(object.id) !== object) {
    throw new Error('El objeto transformado ya no está en la escena.');
  }
  object.position.copy(transform.position);
  object.rotation.copy(transform.rotation);
  object.scale.copy(transform.scale);
  object.updateMatrixWorld(true);
  if (selectedObject === object) selectObject(object);
}

// ---------- File loading ----------
const ribbonLoadFileIds = ['fileLandXML', 'fileTerrain', 'filePoints', 'fileAlign', 'fileProfile', 'fileCorridor', 'fileModel'];
const ribbonUploadCategories = [
  ['fileLandXML', 'LandXML / proyecto completo / DWG, DXF, JSON'],
  ['fileTerrain', 'Superficie TIN'],
  ['filePoints', 'Puntos topográficos TXT / CSV'],
  ['fileAlign', 'Alineamiento'],
  ['fileProfile', 'Perfil / rasante'],
  ['fileCorridor', 'Corredor'],
  ['fileModel', 'Modelo 3D GLB/GLTF']
];
const ribbonUploadFiles = [];
const ribbonMultiFilePicker = $('ribbonMultiFilePicker');
const ribbonUploadZone = $('ribbonUploadZone');
const ribbonUploadList = $('ribbonUploadList');

async function categoryForUploadFile(file) {
  const name = file.name.toLowerCase();
  const extension = name.split('.').pop();
  if (['dwg', 'dxf', 'json'].includes(extension)) return 'fileLandXML';
  if (['glb', 'gltf'].includes(extension)) return 'fileModel';
  if (extension === 'xml' || extension === 'landxml') return 'fileLandXML';
  if (/perfil|rasante|profile|vertical/i.test(name)) return 'fileProfile';
  if (/alineamiento|alignment|eje|axis/i.test(name)) return 'fileAlign';
  if (/puntos?|points?|survey|levantamiento|topograf|pnezd|penzd/i.test(name)) return 'filePoints';
  if (/superficie|surface|terreno|terrain|tin/i.test(name)) return 'fileTerrain';
  if (/corredor|corridor/i.test(name)) return 'fileCorridor';
  if (extension === 'csv' || extension === 'txt') {
    const sample = (await file.slice(0, 4096).text()).toLowerCase();
    if (/perfil|rasante|profile|vertical|elevaci[oó]n\s*(?:de\s*)?dise[nñ]o/.test(sample)) return 'fileProfile';
    if (/northing|easting|(?:^|[,;\t])(?:norte|este|elevacion|elevation|cota|altitude)(?:$|[,;\t])/m.test(sample) ||
        /(?:^|[\r\n])\s*(?:point|number|p|id)\s*[,;\t]\s*(?:x|e|east|easting|n|north|northing)\s*[,;\t]\s*(?:x|e|east|easting|n|north|northing)\s*[,;\t]\s*(?:z|elevation|elev)/m.test(sample) ||
        /(?:^|[\r\n])\s*x\s*[,;\t]\s*y\s*[,;\t]\s*z(?:$|[,;\t])/m.test(sample)) {
      return 'filePoints';
    }
    return 'fileAlign';
  }
  return '';
}

function syncRibbonUploadInputs() {
  ribbonLoadFileIds.forEach(id => {
    const input = $(id);
    if (!input) return;
    const assigned = ribbonUploadFiles.filter(item => item.category === id);
    const transfer = new DataTransfer();
    assigned.forEach(item => transfer.items.add(item.file));
    input.files = transfer.files;
  });
}

function renderRibbonUploadFiles() {
  if (!ribbonUploadList) return;
  ribbonUploadList.replaceChildren();
  ribbonUploadFiles.forEach((item, index) => {
    const row = document.createElement('div');
    row.className = 'ribbon-upload-row';
    const name = document.createElement('span');
    name.className = 'ribbon-upload-file-name';
    name.textContent = item.file.name;
    name.title = item.file.name;
    const picker = document.createElement('div');
    picker.className = 'ribbon-category-picker';
    const selectedLabel = ribbonUploadCategories.find(([value]) => value === item.category)?.[1] || 'Elegir categoría…';
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'ribbon-upload-category';
    trigger.setAttribute('aria-label', `Categoría para ${item.file.name}`);
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.textContent = selectedLabel;
    const menu = document.createElement('div');
    menu.className = 'ribbon-category-menu';
    menu.setAttribute('role', 'listbox');
    menu.hidden = true;
    trigger.addEventListener('click', () => {
      menu.hidden = !menu.hidden;
      trigger.setAttribute('aria-expanded', String(!menu.hidden));
      row.classList.toggle('is-category-open', !menu.hidden);
    });
    trigger.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        menu.hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
        row.classList.remove('is-category-open');
      }
    });
    const unsetOption = document.createElement('button');
    unsetOption.type = 'button';
    unsetOption.className = 'ribbon-category-option';
    unsetOption.setAttribute('role', 'option');
    unsetOption.setAttribute('aria-selected', String(!item.category));
    unsetOption.textContent = 'Elegir categoría…';
    unsetOption.addEventListener('click', () => {
      item.category = '';
      syncRibbonUploadInputs();
      renderRibbonUploadFiles();
    });
    menu.append(unsetOption);
    ribbonUploadCategories.forEach(([value, label]) => {
      const option = document.createElement('button');
      option.type = 'button';
      option.className = 'ribbon-category-option';
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(item.category === value));
      option.textContent = label;
      option.addEventListener('click', () => {
        item.category = value;
        syncRibbonUploadInputs();
        renderRibbonUploadFiles();
      });
      menu.append(option);
    });
    picker.append(trigger, menu);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'ribbon-upload-remove';
    remove.setAttribute('aria-label', `Quitar ${item.file.name}`);
    remove.textContent = '×';
    remove.addEventListener('click', () => {
      ribbonUploadFiles.splice(index, 1);
      syncRibbonUploadInputs();
      renderRibbonUploadFiles();
    });
    row.append(name, picker, remove);
    ribbonUploadList.append(row);
  });
  syncRibbonUploadInputs();
}

async function addRibbonUploadFiles(files) {
  const incoming = Array.from(files);
  const detected = await Promise.all(incoming.map(async file => ({
    file,
    category: await categoryForUploadFile(file)
  })));
  ribbonUploadFiles.push(...detected);
  renderRibbonUploadFiles();
}

if (ribbonMultiFilePicker) {
  ribbonMultiFilePicker.addEventListener('change', () => {
    void addRibbonUploadFiles(ribbonMultiFilePicker.files || []);
    ribbonMultiFilePicker.value = '';
  });
}
if (ribbonUploadZone) {
  ['dragenter', 'dragover'].forEach(type => ribbonUploadZone.addEventListener(type, event => {
    event.preventDefault();
    ribbonUploadZone.classList.add('is-dragging');
  }));
  ['dragleave', 'drop'].forEach(type => ribbonUploadZone.addEventListener(type, event => {
    event.preventDefault();
    ribbonUploadZone.classList.remove('is-dragging');
  }));
  ribbonUploadZone.addEventListener('drop', event => void addRibbonUploadFiles(event.dataTransfer?.files || []));
}

function validateRibbonLoadFiles() {
  const selected = ribbonLoadFileIds
    .map(id => ({
      input: $(id),
      files: Array.from($(id)?.files || [])
    }))
    .flatMap(({ input, files }) => files.map(file => ({ input, file })));
  if (!selected.length) {
    return { valid: false, message: 'Selecciona al menos un archivo antes de cargar los datos.' };
  }

  const errors = [];
  selected.forEach(({ input, file }) => {
    const allowedExtensions = (input.accept || '')
      .split(',')
      .map(value => value.trim().toLowerCase())
      .filter(value => value.startsWith('.'));
    const fileName = file.name.toLowerCase();
    if (allowedExtensions.length && !allowedExtensions.some(extension => fileName.endsWith(extension))) {
      errors.push(`${input.labels?.[0]?.textContent.trim() || input.id}: formato no admitido (${file.name}).`);
    } else if (file.size === 0) {
      errors.push(`${file.name} está vacío.`);
    }
  });

  return errors.length
    ? { valid: false, message: errors.join(' ') }
    : { valid: true, message: '' };
}
async function handleLoad(options = null) {
  const overrides = options?.files && typeof options.files === 'object' ? options.files : null;
  const fileFields = ['fileLandXML', 'fileTerrain', 'filePoints', 'fileAlign', 'fileProfile', 'fileCorridor', 'fileModel'];
  const filesForLoad = Object.fromEntries(fileFields.map(id => [
    id,
    projectFiles(overrides ? overrides[id] : $(id).files)
  ]));
  const hasSelectedFiles = Object.values(filesForLoad).some(files => files.length > 0);
  if (hasSelectedFiles || options?.projectSettings) resetApplicationHistory();
  if (options?.replaceProjectFiles && !options?.projectSettings) {
    corridorElementConfigurations.clear();
    activeElementBaselineKey = null;
    savedActiveElementBaselineKey = null;
    toolspaceStyleOverrides.clear();
    toolspaceLockedEntries.clear();
    selectedToolspaceKey = null;
  }
  if (options?.replaceProjectFiles) {
    if (selectedObject?.userData?.manualRoadMarkingId !== undefined) clearSelection();
    disposeManualRoadMarkingMesh();
    if (!options?.projectSettings) {
      manualRoadMarkingConfigs = [];
      nextManualRoadMarkingId = 1;
    }
    clearImportedBaselineComponents();
    clearImportedAlignmentLines();
    clearImportedLandXMLEntities();
    clearSurveyPointGroups();
    corridorBaselines = [];
    corridorFrequencyProposals.clear();
    corridorReferenceProfileOverrides.clear();
    corridorMaterialAssignments.clear();
    corridorMaterialColorOverrides.clear();
    corridorComponentVisibility.clear();
    preserveLoadedCorridorPresentation = false;
    currentRoadwayName = '';
    importedCorridorProfiles = [];
  }
  if (options?.projectSettings) applyProjectInputSettings(options.projectSettings);
  if (overrides && options.replaceProjectFiles) {
    currentProjectFiles = mergeProjectFileMaps({}, filesForLoad, true);
    currentProjectId = options.projectId || null;
    currentProjectName = options.projectName || '';
  } else {
    const selectedFiles = Object.fromEntries(
      Object.entries(filesForLoad).filter(([, files]) => files.length)
    );
    currentProjectFiles = mergeProjectFileMaps(currentProjectFiles, selectedFiles);
    currentProjectId = null;
    currentProjectName = '';
  }
  const landFiles = filesForLoad.fileLandXML;
  const terrainFiles = filesForLoad.fileTerrain;
  const pointFiles = filesForLoad.filePoints;
  const alignFiles = filesForLoad.fileAlign;
  const profileFiles = filesForLoad.fileProfile;
  const corridorFiles = filesForLoad.fileCorridor;
  const modelFiles = filesForLoad.fileModel;
  let separateTerrainLoaded = false;
  let importedSurfaceLoaded = Boolean(terrainMesh && !terrainMesh.userData?.placeholder);
  let alignmentNeedsRefresh = false;
  const profilesToActivate = [];
  const csvAlignmentPaths = [];
  const loadErrors = [];
  let redundantTinSurfacesSkipped = 0;

  // 1. Superficie
  for (const terrainFile of terrainFiles) {
    try {
      setStatus(`Cargando superficie XML: ${terrainFile.name}...`);
      const data = await parseLandXMLAsync(terrainFile);
      if (data.surfaces.length > 0) {
        const origin = originForData(data);
        const loadedSurfaces = loadLandXMLSurfaces(data.surfaces, origin, importedSurfaceLoaded);
        separateTerrainLoaded = true;
        importedSurfaceLoaded = true;
        fitCameraToBox(visibleSceneBounds());
        setStatus(`${loadedSurfaces.map(({ surface, mesh }) =>
          surfaceLoadSummary(surface, mesh)
        ).join(' · ')} cargada${loadedSurfaces.length === 1 ? '' : 's'}.`);
      } else {
        setStatus('El XML no contiene superficie.');
      }
    } catch (e) {
      loadErrors.push(`${terrainFile.name}: ${e.message}`);
      setStatus(`Error superficie XML (${terrainFile.name}): ${e.message}`);
    }
  }

  // 2. Alineamiento
  for (const alignFile of alignFiles) {
    try {
      const name = alignFile.name.toLowerCase();
      if (name.endsWith('.xml') || name.endsWith('.landxml')) {
        setStatus(`Cargando alineamiento XML: ${alignFile.name}...`);
        const data = await parseLandXMLAsync(alignFile);
        if (data.alignments.length > 0) {
          const origin = originForData(data);
          setImportedCorridorData(data, origin, alignFile.name);
          profilesToActivate.push(...data.profiles);
          if (data.surfaces.length) {
            loadLandXMLSurfaces(data.surfaces, origin, separateTerrainLoaded || importedSurfaceLoaded);
            importedSurfaceLoaded = true;
          }
          alignmentNeedsRefresh = true;
          setStatus(`Alineamiento "${alignFile.name}" leído.`);
        } else {
          profilesToActivate.push(...data.profiles);
          importedCorridorProfiles.push(...data.profiles);
          setStatus('El XML no contiene alineamiento.');
        }
      } else {
        setStatus(`Cargando alineamiento CSV: ${alignFile.name}...`);
        const loaded = await loadAlignmentCSV(alignFile, modelOrigin);
        const origin = useModelOrigin(loaded.origin);
        if (!origin) throw new Error('No se pudo determinar el origen del alineamiento.');
        csvAlignmentPaths.push({ name: alignFile.name, points: loaded.points });
        setStatus(`Alineamiento "${alignFile.name}" leído (${loaded.points.length} puntos).`);
      }
    } catch (e) {
      loadErrors.push(`${alignFile.name}: ${e.message}`);
      setStatus(`Error alineamiento (${alignFile.name}): ${e.message}`);
    }
  }

  // 3. Perfil / Rasante
  for (const profileFile of profileFiles) {
    try {
      const name = profileFile.name.toLowerCase();
      if (name.endsWith('.xml') || name.endsWith('.landxml')) {
        setStatus(`Cargando perfil XML: ${profileFile.name}...`);
        const data = await parseLandXMLAsync(profileFile);
        if (data.profiles.length > 0) {
          importedCorridorProfiles.push(...data.profiles);
          profilesToActivate.push(...data.profiles);
          const profile = selectDesignProfile(data.profiles);
          setStatus(`Perfil "${profile.name}" leído (${profile.points.length} PVI).`);
        } else {
          setStatus('El XML no contiene perfil.');
        }
      } else {
        setStatus(`Cargando perfil CSV: ${profileFile.name}...`);
        const text = await profileFile.text();
        const lines = text.trim().split(/\r?\n/);
        const pts = [];
        lines.forEach(line => {
          if (!line.trim() || line.startsWith('#')) return;
          const parts = line.split(/[;,\t]/).map(s => s.trim());
          if (parts.length < 2) return;
          const st = parseFloat(parts[0]);
          const el = parseFloat(parts[1]);
          if (isNaN(st) || isNaN(el)) return;
          pts.push({ station: st, elev: el });
        });
        if (pts.length >= 2) {
          const profile = { name: profileFile.name, points: pts };
          importedCorridorProfiles.push(profile);
          profilesToActivate.push(profile);
          setStatus(`Perfil "${profile.name}" leído (${profile.points.length} puntos).`);
        } else {
          setStatus('Perfil inválido.');
        }
      }
    } catch (e) {
      loadErrors.push(`${profileFile.name}: ${e.message}`);
      setStatus(`Error perfil (${profileFile.name}): ${e.message}`);
    }
  }

  // 4. Corredor (XML opcional)
  for (const corridorFile of corridorFiles) {
    try {
      setStatus(`Leyendo e interpretando corredor XML (${(corridorFile.size / 1e6).toFixed(1)} MB)...`);
      await new Promise(resolve => setTimeout(resolve, 0));
      const data = await parseLandXMLAsync(corridorFile);
      const origin = originForData(data);
      if (data.surfaces.length > 0) {
        setStatus('Construyendo superficie del corredor...');
        await new Promise(resolve => setTimeout(resolve, 0));
        const loadedSurfaces = loadLandXMLSurfaces(
          data.surfaces,
          origin,
          separateTerrainLoaded || importedSurfaceLoaded
        );
        importedSurfaceLoaded = true;
        if (loadedSurfaces.length > 1) {
          setStatus(`${loadedSurfaces.length} superficies del LandXML cargadas.`);
        }
      }
      if (data.alignments.length > 0) {
        setImportedCorridorData(data, origin, corridorFile.name);
        profilesToActivate.push(...data.profiles);
        alignmentNeedsRefresh = true;
        setStatus(`Corredor "${corridorFile.name}" leído.`);
      } else if (data.surfaces.length > 0) {
        importedCorridorProfiles.push(...data.profiles);
        profilesToActivate.push(...data.profiles);
        fitCameraToBox(visibleSceneBounds());
        setStatus(separateTerrainLoaded
          ? `Corredor sin eje; se conserva la superficie "${terrainMesh?.name || 'seleccionada'}".`
          : `Superficie de corredor "${data.surfaces[0].name}" cargada; el XML no contiene eje.`);
      } else {
        importedCorridorProfiles.push(...data.profiles);
        profilesToActivate.push(...data.profiles);
        setStatus('El LandXML no contiene superficies, alineamientos ni secciones transversales reconocibles.');
      }
    } catch (e) {
      loadErrors.push(`${corridorFile.name}: ${e.message}`);
      setStatus(`Error corredor XML (${corridorFile.name}): ${e.message}`);
    }
  }

  // Todo en uno (DWG/DXF/LandXML)
  for (const landFile of landFiles) {
    const name = landFile.name.toLowerCase();
    if (name.endsWith('.dwg')) {
      setStatus('Archivo .dwg detectado. Conviértelo a DXF con ODA File Converter (gratis: https://www.opendesign.com/guestfiles/oda_file_converter) y selecciona el .dxf resultante.');
    } else if (name.endsWith('.json')) {
      try {
        setStatus('Parseando JSON...');
        const text = await landFile.text();
        const data = JSON.parse(text);
        const origin = originForData(data);
        let msg = [];
        if (data.surfaces && data.surfaces.length > 0) {
          const loadedSurfaces = loadLandXMLSurfaces(
            data.surfaces,
            origin,
            separateTerrainLoaded || importedSurfaceLoaded
          );
          importedSurfaceLoaded = true;
          fitCameraToBox(visibleSceneBounds());
          msg.push(loadedSurfaces.map(({ surface, mesh }) =>
            surfaceLoadSummary(surface, mesh)
          ).join(' · '));
        }
        if (data.alignments && data.alignments.length > 0) {
          setImportedCorridorData(
            data,
            origin,
            landFile.name
          );
          alignmentNeedsRefresh = true;
          msg.push(`${data.alignments.length} alineamientos leídos`);
        }
        if (data.profiles && data.profiles.length > 0) {
          if (!data.alignments?.length) importedCorridorProfiles.push(...data.profiles);
          profilesToActivate.push(...data.profiles);
          const profile = selectDesignProfile(data.profiles, data.alignments?.[0]);
          msg.push(`Perfil "${profile.name}" (${profile.points.length} PVI)`);
        }
        setStatus(msg.join(' | ') || 'JSON cargado sin elementos reconocidos.');
      } catch (e) {
        loadErrors.push(`${landFile.name}: ${e.message}`);
        setStatus(`Error JSON (${landFile.name}): ${e.message}`);
      }
    } else if (name.endsWith('.dxf')) {
      try {
        setStatus('Parseando DXF...');
        const text = await landFile.text();
        const data = parseDXF(text);
        const [dx, dy, dz] = data.center;
        const origin = useModelOrigin({ x: dx, y: dy, elevation: dz });
        showDiag(data);
        let msg = [];
        const surfaces = dxfToSurfaces(data, CONFIG.vertExag, origin);
        const colors = [0x3a7d44, 0x8b7355, 0x696969, 0x2f4f4f, 0x8b4513];
        surfaces.forEach((surface, index) => {
          surface.mesh.userData.isGradingSurface = isGradingSurfaceName(surface.layer);
          surface.mesh.material.color.setHex(colors[index % colors.length]);
          if (index === 0 && !separateTerrainLoaded && !importedSurfaceLoaded) {
            setTerrain(surface.mesh, createSurfaceSampler(surface.mesh));
            importedSurfaceLoaded = true;
          } else {
            addRetainedTerrainMesh(surface.mesh);
          }
          surface.mesh.material.needsUpdate = true;
          msg.push(`Superficie "${surface.layer}" (${surface.mesh.geometry.attributes.position.count} pts)`);
        });
        if (surfaces.length) importedSurfaceLoaded = true;
        if (surfaces.length > 0) {
          showBBox(surfaces[0].mesh);
          fitCameraToBox(visibleSceneBounds());
        }
        const alignments = dxfToAlignments(data, CONFIG.vertExag, origin);
        alignments.forEach(alignment => csvAlignmentPaths.push({
          name: alignment.layer,
          points: alignment.points
        }));
        if (alignments.length) msg.push(`${alignments.length} alineamientos leídos`);
        setStatus(msg.join(' | ') || 'DXF cargado sin elementos reconocidos.');
      } catch (e) {
        loadErrors.push(`${landFile.name}: ${e.message}`);
        setStatus(`Error DXF (${landFile.name}): ${e.message}`);
      }
    } else {
      try {
        setStatus(`Leyendo e interpretando LandXML (${(landFile.size / 1e6).toFixed(1)} MB)...`);
        await new Promise(resolve => setTimeout(resolve, 0));
        const t0 = performance.now();
        const data = await parseLandXMLAsync(landFile);
        const t1 = performance.now();
        const origin = originForData(data);
        let msg = [];
        if (data.surfaces.length > 0) {
          const hasCrossSections = data.alignments.some(alignment =>
            alignment.crossSections?.length
          );
          if (landFiles.length > 1 && importedSurfaceLoaded && hasCrossSections) {
            redundantTinSurfacesSkipped += data.surfaces.length;
          } else {
            setStatus(`Construyendo superficie LandXML: ${landFile.name}...`);
            await new Promise(resolve => setTimeout(resolve, 0));
            const loadedSurfaces = loadLandXMLSurfaces(
              data.surfaces,
              origin,
              separateTerrainLoaded || importedSurfaceLoaded
            );
            importedSurfaceLoaded = true;
            msg.push(loadedSurfaces.map(({ surface, mesh }) =>
              surfaceLoadSummary(surface, mesh)
            ).join(' · '));
          }
        }
        const entities = loadLandXMLEntities(data, origin);
        if (entities.featureLines.length) {
          msg.push(`${entities.featureLines.length} feature lines`);
        }
        if (entities.solids.length) {
          msg.push(`${entities.solids.length} sólidos`);
        }
        if (entities.pipeNetworks.length) {
          const pipes = entities.pipeNetworks.reduce(
            (total, network) => total + (network.userData.properties['Numero de tuberias'] || 0),
            0
          );
          const structures = entities.pipeNetworks.reduce(
            (total, network) => total + (network.userData.properties['Numero de estructuras'] || 0),
            0
          );
          msg.push(`${entities.pipeNetworks.length} redes · ${pipes} tuberias · ${structures} estructuras`);
        }
        if (data.alignments.length > 0) {
          setImportedCorridorData(data, origin, landFile.name);
          alignmentNeedsRefresh = true;
          msg.push(`${data.alignments.length} alineamientos leídos`);
        }
        if (data.profiles.length > 0) {
          if (!data.alignments.length) importedCorridorProfiles.push(...data.profiles);
          profilesToActivate.push(...data.profiles);
          const profile = selectDesignProfile(data.profiles, data.alignments?.[0]);
          msg.push(`Perfil "${profile.name}" (${profile.points.length} PVI)`);
        }
        if (data.surfaces.length > 0 && data.alignments.length === 0) {
          fitCameraToBox(visibleSceneBounds());
        }
        setStatus((msg.join(' | ') || 'LandXML cargado sin elementos reconocidos.') + ' (' + (t1-t0).toFixed(0) + ' ms)');
      } catch (e) {
        loadErrors.push(`${landFile.name}: ${e.message}`);
        setStatus(`Error LandXML (${landFile.name}): ${e.message}`);
      }
    }
  }

  if (profilesToActivate.length) {
    const profile = selectDesignProfile(
      profilesToActivate,
      corridorBaselines[0]?.alignment || activeAlignment
    );
    if (profile) {
      try {
        setCurrentProfile(profile, alignmentNeedsRefresh);
      } catch (error) {
        setStatus(`Error al cargar perfil "${profile.name}": ${error.message}`);
      }
    }
  }
  let alignmentVisualizationFailed = false;
  if (alignmentNeedsRefresh && corridorBaselines.length) {
    setStatus(`Generando ${corridorBaselines.length} alineamientos y sus secciones...`);
    await new Promise(resolve => setTimeout(resolve, 0));
    try {
      const alignment = corridorBaselines.find(record => record.alignment)?.alignment;
      if (alignment) {
        const result = buildAlignmentVisualization(alignment);
        setStatus(`Corredor "${currentRoadwayName || alignment.name}": ` +
          `${corridorBaselines.length} baselines; ${result.sectionSummary}; ` +
          `${result.sectionTypes} capas detectadas.`);
      }
    } catch (error) {
      alignmentVisualizationFailed = true;
      const message = error instanceof Error ? error.message : String(error);
      loadErrors.push(`Visualización 3D del corredor: ${message}`);
      setStatus(`Error al generar la visualización 3D del corredor: ${message}`);
    }
  }
  if (csvAlignmentPaths.length) {
    csvAlignmentPaths.forEach(alignment => {
      alignment.points = applyCurrentProfile(alignment.points);
    });
    const canGenerateCorridor = !alignmentNeedsRefresh &&
      corridorBaselines.length === 0 &&
      !activeAlignment &&
      !corridorMesh;
    if (canGenerateCorridor) {
      const [first, ...additional] = csvAlignmentPaths;
      $('corridorComponentSearch').value = '';
      clearRoadsideTrees();
      activeAlignment = null;
      updateTrafficSpeedControls();
      activePath = first.points;
      drive.setPoints(activePath);
      if (drive.line && !scene.children.includes(drive.line)) scene.add(drive.line);
      buildCorridor(activePath, parseFloat($('corrWidth').value));
      rebuildAppliedSubassemblyComponents();
      additional.forEach(alignment => addImportedAlignmentLine(alignment.points, alignment.name));
      setStatus(`Alineamiento "${first.name}" cargado; ${additional.length} alineamientos adicionales cargados.`);
    } else {
      csvAlignmentPaths.forEach(alignment =>
        addImportedAlignmentLine(alignment.points, alignment.name)
      );
      setStatus(`${csvAlignmentPaths.length} alineamientos adicionales cargados.`);
    }
  }

  let loadedModelCount = 0;
  for (const modelFile of modelFiles) {
    try {
      setStatus(`Cargando modelo: ${modelFile.name}...`);
      const model = await loadGLTFFile(modelFile);
      const placement = sceneModelPlacement(
        Number.parseFloat($('sceneModelStation').value) || 0,
        Number.parseFloat($('sceneModelOffset').value) || 0,
        $('sceneModelSide').value
      );
      model.position.copy(placement.position);
      model.position.y += Number.parseFloat($('sceneModelVerticalOffset').value) || 0;
      model.rotation.y = placement.heading;
      model.name = modelFile.name;
      model.userData.sceneModelCategory = 'custom';
      const modelId = nextSceneModelId++;
      model.userData.toolspaceKey = `scene-model:${modelId}`;
      scene.add(model);
      registerPlacedSceneModel({
        id: `custom-${modelId}`,
        label: modelFile.name,
        category: 'custom'
      }, model);
      loadedModelCount++;
    } catch (e) {
      loadErrors.push(`${modelFile.name}: ${e.message}`);
      setStatus(`Error modelo (${modelFile.name}): ${e.message}`);
    }
  }
  if (loadedModelCount) {
    setStatus(loadedModelCount === 1
      ? 'Modelo añadido a la escena.'
      : `Se añadieron ${loadedModelCount} modelos a la escena.`);
  }

  for (const pointFile of pointFiles) {
    try {
      setStatus(`Importando puntos topográficos: ${pointFile.name}...`);
      const parsed = await parseSurveyPointFileAsync(
        pointFile,
        $('surveyPointFormat').value
      );
      const group = addSurveyPointGroup(parsed, pointFile);
      const issueSummary = parsed.issues.length
        ? ` Se omitieron ${parsed.skippedRows} filas; ` +
          `revisa línea${parsed.issues.length === 1 ? '' : 's'} ` +
          `${parsed.issues.slice(0, 5).map(issue => issue.line).join(', ')}` +
          `${parsed.issues.length > 5 ? ', entre otras' : ''}.`
        : '';
      setStatus(`Grupo "${group.name}" importado: ${group.points.length} puntos${parsed.hasHeader ? ' (encabezados detectados)' : ''}.${issueSummary}`);
    } catch (error) {
      loadErrors.push(`${pointFile.name}: ${error.message}`);
      setStatus(`Error al importar puntos (${pointFile.name}): ${error.message}`);
    }
  }

  if (corridorBaselines.length > 1 && !alignmentVisualizationFailed) {
    try {
      await rebuildAdditionalBaselineComponents();
    } catch (error) {
      loadErrors.push(`Baselines adicionales: ${error.message}`);
      setStatus(`Error al generar los baselines adicionales: ${error.message}`);
    }
  }

  if (corridorBaselines.length && !alignmentVisualizationFailed) {
    const selectedBaseline = corridorBaselines.find(record =>
      record.key === savedActiveElementBaselineKey
    ) || corridorBaselines.find(record => record.alignment === activeAlignment) ||
      corridorBaselines[0];
    selectCorridorBaseline(selectedBaseline, { announce: false, force: true });
  }
  savedActiveElementBaselineKey = null;

  if (options?.projectSettings) applyProjectDisplaySettings(options.projectSettings);
  if (loadErrors.length) {
    setStatus(`${$('status').textContent} Errores: ${loadErrors.join(' · ')}`);
  }
  if (redundantTinSurfacesSkipped) {
    setStatus(`${$('status').textContent} Se omitieron ${redundantTinSurfacesSkipped} TIN adicionales para evitar duplicar mallas grandes.`);
  }
  const hasFilesToLoad = Object.values(filesForLoad).some(files => files.length > 0);
  if (!hasFilesToLoad) setStatus('Selecciona al menos un archivo.');
  if (hasFilesToLoad) {
    try {
      await storeCurrentProjectAsRecent();
      await refreshRecentProjects();
    } catch (error) {
      setFileMenuStatus(`No se pudo actualizar Recientes: ${error.message}`);
    }
  }
  if (hasFilesToLoad && retainedTerrainMeshes.size) {
    const count = retainedTerrainMeshes.size;
    setStatus(`${$('status').textContent} Se conserva${count === 1 ? '' : 'n'} ${count} superficie${count === 1 ? '' : 's'} previamente cargada${count === 1 ? '' : 's'}.`);
  }
  if (!overrides) {
    fileFields.forEach(id => {
      if (filesForLoad[id].length) $(id).value = '';
    });
  }
  renderToolspace();
}

// ---------- Dibujo de perfil ----------
function drawProfile(points) {
  const canvas = $('profileCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  if (!points || points.length < 2) return;
  let minSt = points[0].station, maxSt = points[points.length-1].station;
  let minEl = Math.min(...points.map(p=>p.elev)), maxEl = Math.max(...points.map(p=>p.elev));
  const pad = 10;
  const sx = st => pad + (st - minSt) / (maxSt - minSt) * (w - 2*pad);
  const sy = el => h - pad - (el - minEl) / (maxEl - minEl) * (h - 2*pad);
  ctx.strokeStyle = '#4a90d9';
  ctx.lineWidth = 2;
  ctx.beginPath();
  points.forEach((p, i) => {
    const x = sx(p.station), y = sy(p.elev);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.fillStyle = '#ff4444';
  points.forEach(p => {
    ctx.beginPath();
    ctx.arc(sx(p.station), sy(p.elev), 3, 0, Math.PI*2);
    ctx.fill();
  });
  ctx.fillStyle = '#aaa';
  ctx.font = '10px sans-serif';
  ctx.fillText(minSt.toFixed(0), pad, h-2);
  ctx.fillText(maxSt.toFixed(0), w-pad-30, h-2);
}

function setCurrentProfile(profile, deferSceneUpdate = false) {
  const points = (profile.points || [])
    .filter(point => Number.isFinite(point.station) && Number.isFinite(point.elev))
    .map(point => ({ station: point.station, elev: point.elev }))
    .sort((a, b) => a.station - b.station);
  if (points.length < 2) {
    throw new Error('El perfil debe contener al menos dos puntos válidos con estación y elevación.');
  }
  const curves = (profile.curves || [])
    .filter(curve =>
      Number.isFinite(curve.station) &&
      Number.isFinite(curve.elev) &&
      Number.isFinite(curve.length) &&
      curve.length > 0
    )
    .map(curve => ({ station: curve.station, elev: curve.elev, length: curve.length }))
    .sort((a, b) => a.station - b.station);
  currentProfile = { name: profile.name || 'Rasante', points, curves };
  drawProfile(profileToPoints(currentProfile));

  if (deferSceneUpdate) return;
  if (activeAlignment) {
    activeAlignment.externalProfile = currentProfile;
    buildAlignmentVisualization(activeAlignment);
  } else if (activePath.length >= 2) {
    clearRoadsideTrees();
    activePath = applyCurrentProfile(activePath);
    drive.setPoints(activePath);
    if (drive.line && !scene.children.includes(drive.line)) scene.add(drive.line);
    buildCorridor(activePath, parseFloat($('corrWidth').value));
  }
}

function makeProjectId() {
  return window.crypto?.randomUUID
    ? window.crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function getProjectSettings() {
  saveActiveElementConfiguration();
  return {
    workType: $('workType').value,
    surveyPointFormat: $('surveyPointFormat').value,
    corridorWidth: Number($('corrWidth').value),
    verticalExaggeration: Number($('vertExag').value),
    showCorridor: $('chkCorridor').checked,
    showRoadMarkings: $('chkRoadMarkings').checked,
    showComponents: $('chkComponents').checked,
    interpolateSlopeGaps: $('chkInterpolateSlopeGaps').checked,
    showFarAreas: $('chkFarAreas').checked,
    wireframe: $('chkWireframe').checked,
    surfaceStyle: activeSurfaceStyle,
    surfaceDetailLevel,
    surfaceContourInterval,
    surfaceContourIntervals: Object.fromEntries(surfaceContourIntervals),
    corridorFrequencyProposals: Object.fromEntries(corridorFrequencyProposals),
    corridorReferenceProfileOverrides: Object.fromEntries(corridorReferenceProfileOverrides),
    activeElementBaselineKey,
    corridorElementConfigurations: Object.fromEntries(
      Array.from(corridorElementConfigurations, ([key, configuration]) => [key, {
        trafficConfigs: copyElementConfigs(configuration.trafficConfigs),
        guardrailConfigs: copyElementConfigs(configuration.guardrailConfigs),
        roadsideAssetConfigs: copyElementConfigs(configuration.roadsideAssetConfigs),
        treeSpecies: configuration.treeSpecies || null
      }])
    ),
    corridorMaterialAssignments: Object.fromEntries(corridorMaterialAssignments),
    corridorMaterialColorOverrides: Object.fromEntries(corridorMaterialColorOverrides),
    corridorComponentVisibility: Object.fromEntries(corridorComponentVisibility),
    toolspaceStyles: Object.fromEntries(toolspaceStyleOverrides),
    toolspaceLockedEntries: Array.from(toolspaceLockedEntries.keys()),
    surveyPointStyles: Object.fromEntries(surveyPointStyleSettings),
    alignmentStyles: Object.fromEntries(alignmentStyleSettings),
    alignmentLabelStyles: Object.fromEntries(alignmentLabelSettings),
    showAlignment: $('chkShowAlign').checked,
    markingRoadClass: $('markingRoadClass').value,
    markingCenterType: $('markingCenterType').value,
    markingZone: $('markingZone').value,
    markingHorizontalOffsetCenter: legacyRoadMarkingOffsets.center,
    markingHorizontalOffsetLeft: legacyRoadMarkingOffsets.left,
    markingHorizontalOffsetRight: legacyRoadMarkingOffsets.right,
    roadMarkingOffsets: { ...roadMarkingOffsets },
    manualRoadMarkings: manualRoadMarkingConfigs.map(config => ({ ...config })),
    markingHeightAboveProfile: Number.parseFloat($('markingHeightAboveProfile').value) || 0.025,
    satellite: {
      enabled: $('chkSatelliteImagery').checked,
      coordinateSystem: $('satelliteCoordinateSystem').value,
      utmZone: $('satelliteUtmZone').value,
      hemisphere: $('satelliteUtmHemisphere').value,
      zoom: $('satelliteZoom').value
    },
    subassemblies: subassemblyDefinitions.map(definition => ({
      ...definition,
      points: definition.points.map(point => ({ ...point })),
      links: definition.links.map(link => ({ ...link })),
      shapes: definition.shapes.map(shape => ({ ...shape, linkIds: [...shape.linkIds] }))
    }))
  };
}

function getVehicleMonitorSnapshot() {
  return {
    type: 'scene-init',
    files: Object.fromEntries(Object.entries(currentProjectFiles)
      .map(([key, files]) => [key, projectFiles(files)])),
    settings: getProjectSettings(),
    trafficConfigs: trafficConfigs.map(config => ({ ...config })),
    projectName: currentProjectName || 'Proyecto en vivo'
  };
}

function publishVehicleMonitorState(now = performance.now()) {
  if (vehicleMonitorMode || !vehicleMonitorChannels.size || now - vehicleMonitorLastBroadcast < 90) return;
  vehicleMonitorLastBroadcast = now;
  const vehicles = trafficVehicles.map(({ group }) => ({
    id: group.userData.trafficCameraId,
    progress: group.userData.progress,
    direction: group.userData.direction,
    lane: group.userData.lane,
    speedKmh: group.userData.realSpeedKmh,
    wheelRollAngles: (group.userData.trafficWheels || []).map(wheel => wheel.rollAngle || 0),
    paused: trafficPaused
  }));
  vehicleMonitorChannels.forEach(channel => {
    channel.postMessage({
      type: 'vehicle-state',
      vehicles,
      trafficConfigs: trafficConfigs.map(config => ({ ...config }))
    });
  });
}

if (vehicleMonitorMode) {
  const monitorStatus = document.createElement('div');
  monitorStatus.id = 'vehicleMonitorStatus';
  monitorStatus.textContent = 'Conectando a la simulación…';
  document.body.append(monitorStatus);
  vehicleMonitorChannel.addEventListener('message', async event => {
    const message = event.data;
    if (message?.type === 'scene-init') {
      monitorStatus.textContent = `Cargando ${message.projectName || 'proyecto'}…`;
      try {
        await handleLoad({
          files: message.files || {},
          replaceProjectFiles: true,
          projectName: message.projectName,
          projectSettings: message.settings
        });
        trafficConfigs = Array.isArray(message.trafficConfigs)
          ? message.trafficConfigs.map(config => ({ ...config }))
          : [];
        renderTrafficConfigList();
        await createTraffic(activePath);
        trafficPaused = true;
        drive.pause();
        vehicleMonitorSceneReady = true;
        monitorStatus.textContent = 'Observación en vivo · Solo lectura';
      } catch (error) {
        monitorStatus.textContent = `No se pudo cargar la vista: ${error.message}`;
      }
      return;
    }
    if (message?.type !== 'vehicle-state' || !vehicleMonitorSceneReady) return;
    const nextTrafficConfigs = Array.isArray(message.trafficConfigs)
      ? message.trafficConfigs.map(config => ({ ...config }))
      : [];
    if (JSON.stringify(nextTrafficConfigs) !== JSON.stringify(trafficConfigs)) {
      trafficConfigs = nextTrafficConfigs;
      renderTrafficConfigList();
      await createTraffic(activePath);
      trafficPaused = true;
    }
    const states = new Map((message.vehicles || []).map(vehicle => [vehicle.id, vehicle]));
    trafficVehicles.forEach(({ group }) => {
      const state = states.get(group.userData.trafficCameraId);
      if (!state) return;
      group.userData.progress = state.progress;
      group.userData.direction = state.direction;
      group.userData.lane = state.lane;
      group.userData.realSpeedKmh = state.speedKmh;
      group.userData.speed = 0;
      (group.userData.trafficWheels || []).forEach((wheel, index) => {
        if (!Number.isFinite(state.wheelRollAngles?.[index])) return;
        wheel.rollAngle = state.wheelRollAngles[index];
        applyWheelRoll(wheel, wheel.rollAngle % (Math.PI * 2));
      });
      updateTrafficVehiclePosition(group);
    });
    monitorStatus.textContent = `Observación en vivo · ${states.size} vehículo(s) · Solo lectura`;
  });
  vehicleMonitorChannel.postMessage({ type: 'monitor-ready' });
  window.addEventListener('beforeunload', () => {
    vehicleMonitorChannel.postMessage({ type: 'monitor-close' });
    vehicleMonitorChannel.close();
  });
}

function setProjectSelect(id, value) {
  const element = $(id);
  if (typeof value !== 'string' || !Array.from(element.options).some(option => option.value === value)) return;
  element.value = value;
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

function applyProjectInputSettings(settings) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return;
  corridorElementConfigurations.clear();
  surfaceContourIntervals.clear();
  alignmentStyleSettings.clear();
  alignmentLabelSettings.clear();
  surfaceContourInterval = Number.isFinite(settings.surfaceContourInterval)
    ? THREE.MathUtils.clamp(settings.surfaceContourInterval, 0.1, 1000)
    : 1;
  surveyPointStyleSettings.clear();
  activeElementBaselineKey = null;
  savedActiveElementBaselineKey =
    typeof settings.activeElementBaselineKey === 'string' &&
    settings.activeElementBaselineKey.length <= 320
      ? settings.activeElementBaselineKey
      : null;
  if (settings.corridorElementConfigurations &&
      typeof settings.corridorElementConfigurations === 'object' &&
      !Array.isArray(settings.corridorElementConfigurations)) {
    Object.entries(settings.corridorElementConfigurations).forEach(([key, configuration]) => {
      if (!key || key.length > 320 || !configuration ||
          typeof configuration !== 'object' || Array.isArray(configuration)) return;
      corridorElementConfigurations.set(key, {
        trafficConfigs: copyElementConfigs(configuration.trafficConfigs),
        guardrailConfigs: copyElementConfigs(configuration.guardrailConfigs),
        roadsideAssetConfigs: copyElementConfigs(configuration.roadsideAssetConfigs),
        treeSpecies: typeof configuration.treeSpecies === 'string'
          ? configuration.treeSpecies
          : null
      });
    });
    const savedAssetIds = Array.from(corridorElementConfigurations.values())
      .flatMap(configuration => configuration.roadsideAssetConfigs)
      .map(configuration => configuration.id)
      .filter(id => Number.isInteger(id) && id > 0);
    if (savedAssetIds.length) {
      nextRoadsideAssetId = savedAssetIds.reduce((maximum, id) => Math.max(maximum, id), 0) + 1;
    }
  }
  corridorFrequencyProposals.clear();
  corridorReferenceProfileOverrides.clear();
  corridorMaterialAssignments.clear();
  corridorMaterialColorOverrides.clear();
  corridorComponentVisibility.clear();
  let hasSavedCorridorPresentation = false;
  if (settings.corridorFrequencyProposals &&
      typeof settings.corridorFrequencyProposals === 'object' &&
      !Array.isArray(settings.corridorFrequencyProposals)) {
    Object.entries(settings.corridorFrequencyProposals).forEach(([key, value]) => {
      if (key.length <= 320 && Number.isFinite(value) && value >= 0.01 && value <= 1000) {
        corridorFrequencyProposals.set(key, value);
      }
    });
  }
  if (settings.corridorReferenceProfileOverrides &&
      typeof settings.corridorReferenceProfileOverrides === 'object' &&
      !Array.isArray(settings.corridorReferenceProfileOverrides)) {
    Object.entries(settings.corridorReferenceProfileOverrides).forEach(([key, profileName]) => {
      if (key.length <= 320 && typeof profileName === 'string' &&
          profileName.length > 0 && profileName.length <= 320) {
        corridorReferenceProfileOverrides.set(key, profileName);
      }
    });
  }
  if (settings.corridorMaterialAssignments &&
      typeof settings.corridorMaterialAssignments === 'object' &&
      !Array.isArray(settings.corridorMaterialAssignments)) {
    Object.entries(settings.corridorMaterialAssignments).forEach(([key, value]) => {
      if (key.length > 0 && key.length <= 320 &&
          (value === 'original' || corridorMaterialPresets.some(preset => preset.key === value))) {
        corridorMaterialAssignments.set(key, value);
      }
    });
    hasSavedCorridorPresentation = true;
  }
  if (settings.corridorMaterialColorOverrides &&
      typeof settings.corridorMaterialColorOverrides === 'object' &&
      !Array.isArray(settings.corridorMaterialColorOverrides)) {
    Object.entries(settings.corridorMaterialColorOverrides).forEach(([key, color]) => {
      if (key.length > 0 && key.length <= 320 &&
          typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)) {
        corridorMaterialColorOverrides.set(key, color.toLowerCase());
      }
    });
    hasSavedCorridorPresentation = true;
  }
  if (settings.corridorComponentVisibility &&
      typeof settings.corridorComponentVisibility === 'object' &&
      !Array.isArray(settings.corridorComponentVisibility)) {
    Object.entries(settings.corridorComponentVisibility).forEach(([key, value]) => {
      if (key.length > 0 && key.length <= 320 && typeof value === 'boolean') {
        corridorComponentVisibility.set(key, value);
      }
    });
    hasSavedCorridorPresentation = true;
  }
  preserveLoadedCorridorPresentation = hasSavedCorridorPresentation;
  toolspaceStyleOverrides.clear();
  toolspaceLockedEntries.clear();
  selectedToolspaceKey = null;
  if (settings.alignmentStyles && typeof settings.alignmentStyles === 'object' &&
      !Array.isArray(settings.alignmentStyles)) {
    Object.entries(settings.alignmentStyles).forEach(([key, style]) => {
      if (key.length <= 320 && style && typeof style === 'object' &&
          !Array.isArray(style)) {
        alignmentStyleSettings.set(key, normalizeAlignmentStyle(style));
      }
      if (settings.alignmentLabelStyles &&
          typeof settings.alignmentLabelStyles === 'object' &&
          !Array.isArray(settings.alignmentLabelStyles)) {
        Object.entries(settings.alignmentLabelStyles).forEach(([key, style]) => {
          if (key.length <= 320 && style && typeof style === 'object' &&
              !Array.isArray(style)) {
            alignmentLabelSettings.set(key, normalizeAlignmentLabelStyle(style));
          }
        });
      }
    });
  }
  if (settings.surfaceContourIntervals &&
      typeof settings.surfaceContourIntervals === 'object' &&
      !Array.isArray(settings.surfaceContourIntervals)) {
    Object.entries(settings.surfaceContourIntervals).forEach(([key, interval]) => {
      if (key.length <= 320 && Number.isFinite(interval) &&
          interval >= 0.1 && interval <= 1000) {
        surfaceContourIntervals.set(key, interval);
      }
    });
  }
  if (settings.surveyPointStyles && typeof settings.surveyPointStyles === 'object' &&
      !Array.isArray(settings.surveyPointStyles)) {
    Object.entries(settings.surveyPointStyles).forEach(([key, style]) => {
      if (key.length <= 320 && style && typeof style === 'object' &&
          !Array.isArray(style)) {
        surveyPointStyleSettings.set(key, normalizeSurveyPointStyle(style));
      }
    });
  }
  const allowedToolspaceStyles = new Set([
    'none', 'realistic', 'elevation', 'triangles', 'contours'
  ]);
  if (settings.toolspaceStyles && typeof settings.toolspaceStyles === 'object' &&
      !Array.isArray(settings.toolspaceStyles)) {
    Object.entries(settings.toolspaceStyles).forEach(([key, style]) => {
      if (key.length <= 320 && allowedToolspaceStyles.has(style)) {
        toolspaceStyleOverrides.set(key, style);
      }
    });
  }
  if (Array.isArray(settings.toolspaceLockedEntries)) {
    settings.toolspaceLockedEntries.forEach(key => {
      if (typeof key === 'string' && key.length > 0 && key.length <= 320) {
        toolspaceLockedEntries.set(key, null);
      }
    });
  }
  subassemblyHistorySnapshots.clear();
  try {
    subassemblyDefinitions = validateSubassemblyDefinitions(settings.subassemblies || []);
    selectedSubassemblyId = subassemblyDefinitions[0]?.id || null;
    renderSubassemblyComposer();
  } catch (error) {
    subassemblyDefinitions = [];
    selectedSubassemblyId = null;
    renderSubassemblyComposer();
    setSubassemblyStatus(`No se pudieron cargar las definiciones de subensamblaje: ${error.message}`);
  }
  setProjectSelect('workType', settings.workType);
  setProjectSelect('surveyPointFormat', settings.surveyPointFormat);
  setProjectSelect('markingRoadClass', settings.markingRoadClass);
  setProjectSelect('markingCenterType', settings.markingCenterType);
  setProjectSelect('markingZone', settings.markingZone);
  setProjectSelect(
    'surfaceDisplayStyle',
    typeof settings.surfaceStyle === 'string' ? settings.surfaceStyle : 'realistic'
  );
  if (['realistic', 'elevation', 'triangles', 'contours'].includes(settings.surfaceStyle)) {
    activeSurfaceStyle = settings.surfaceStyle;
  }
  setProjectSelect(
    'surfaceDetailLevel',
    typeof settings.surfaceDetailLevel === 'string' ? settings.surfaceDetailLevel : 'auto'
  );
  if (['auto', 'high', 'balanced', 'fluid'].includes(settings.surfaceDetailLevel)) {
    surfaceDetailLevel = settings.surfaceDetailLevel;
  }
  const legacyMarkingOffset = Number.isFinite(settings.markingHorizontalOffset)
    ? THREE.MathUtils.clamp(settings.markingHorizontalOffset, -10, 10)
    : 0;
  legacyRoadMarkingOffsets = {
    center: Number.isFinite(settings.markingHorizontalOffsetCenter)
      ? THREE.MathUtils.clamp(settings.markingHorizontalOffsetCenter, -10, 10)
      : legacyMarkingOffset,
    left: Number.isFinite(settings.markingHorizontalOffsetLeft)
      ? THREE.MathUtils.clamp(settings.markingHorizontalOffsetLeft, -10, 10)
      : legacyMarkingOffset,
    right: Number.isFinite(settings.markingHorizontalOffsetRight)
      ? THREE.MathUtils.clamp(settings.markingHorizontalOffsetRight, -10, 10)
      : legacyMarkingOffset
  };
  roadMarkingOffsets = {};
  if (settings.roadMarkingOffsets && typeof settings.roadMarkingOffsets === 'object' &&
      !Array.isArray(settings.roadMarkingOffsets)) {
    Object.entries(settings.roadMarkingOffsets).forEach(([id, value]) => {
      if (/^(center-\d+|edge-left|edge-right)$/.test(id) &&
          Number.isFinite(value) && value >= -10 && value <= 10) {
        roadMarkingOffsets[id] = value;
      }
    });
  }
  const manualMarkingIds = new Set();
  manualRoadMarkingConfigs = (Array.isArray(settings.manualRoadMarkings)
    ? settings.manualRoadMarkings
    : []
  ).slice(0, 1000).filter(config => {
    const definition = config && MANUAL_ROAD_MARKING_TYPES.find(item => item.id === config.type);
    const minimumLength = definition?.layout === 'crossing' ? 2 : 0.1;
    const maximumLength = definition?.layout === 'crossing' ? 20 : 40;
    const validMarkingWidth = config && (
      config.markingWidth === undefined ||
      (Number.isFinite(config.markingWidth) &&
       config.markingWidth >= 0.1 && config.markingWidth <= 40)
    );
    if (!config || !Number.isInteger(config.id) || config.id < 1 ||
        manualMarkingIds.has(config.id) ||
        !definition ||
        !Number.isFinite(config.station) ||
        !Number.isFinite(config.offset) || config.offset < -20 || config.offset > 20 ||
        !Number.isFinite(config.roadWidth) || config.roadWidth < 1 || config.roadWidth > 40 ||
        !Number.isFinite(config.length) ||
        config.length < minimumLength || config.length > maximumLength ||
        !validMarkingWidth ||
        !Number.isFinite(config.rotation) || config.rotation < -180 || config.rotation > 180 ||
        !Number.isFinite(config.height) || config.height < -1 || config.height > 5) return false;
    manualMarkingIds.add(config.id);
    return true;
  }).map(config => {
    const definition = MANUAL_ROAD_MARKING_TYPES.find(item => item.id === config.type);
    const stripeWidth = Number.isFinite(config.stripeWidth)
      ? THREE.MathUtils.clamp(config.stripeWidth, 0.30, 0.50)
      : 0.40;
    const stripeGap = Number.isFinite(config.stripeGap)
      ? THREE.MathUtils.clamp(config.stripeGap, 0.10, 1.50)
      : 0.40;
    const maximumStripeCount = definition?.layout === 'crossing'
      ? Math.max(1, Math.floor((20 + stripeGap) / (stripeWidth + stripeGap)))
      : 40;
    const stripeCount = Number.isInteger(config.stripeCount)
      ? THREE.MathUtils.clamp(config.stripeCount, 0, maximumStripeCount)
      : 0;
    const speedValue = Number.isInteger(config.speedValue) &&
      config.speedValue >= 10 && config.speedValue <= 130 && config.speedValue % 10 === 0
      ? config.speedValue
      : 50;
    const length = definition?.layout === 'crossing' && stripeCount > 0
      ? Math.max(
        config.length,
        pedestrianCrossingDepthForStripeCount(stripeCount, stripeWidth, stripeGap)
      )
      : config.length;
    return {
      ...config,
      length,
      markingWidth: Number.isFinite(config.markingWidth)
        ? THREE.MathUtils.clamp(config.markingWidth, 0.1, 40)
        : (definition?.width ?? 1),
      stripeWidth,
      stripeGap,
      stripeCount,
      speedValue
    };
  });
  nextManualRoadMarkingId = manualRoadMarkingConfigs.reduce(
    (maximum, config) => Math.max(maximum, config.id),
    0
  ) + 1;
  if (Number.isFinite(settings.markingHeightAboveProfile)) {
    $('markingHeightAboveProfile').value = String(settings.markingHeightAboveProfile);
  }
  setProjectSelect('satelliteCoordinateSystem', settings.satellite?.coordinateSystem);
  setProjectSelect('satelliteUtmHemisphere', settings.satellite?.hemisphere);
  setProjectSelect('satelliteZoom', settings.satellite?.zoom);

  [
    ['corrWidth', settings.corridorWidth],
    ['vertExag', settings.verticalExaggeration]
  ].forEach(([id, value]) => {
    const element = $(id);
    if (!Number.isFinite(value)) return;
    const minimum = Number(element.min);
    const maximum = Number(element.max);
    element.value = String(Math.min(maximum, Math.max(minimum, value)));
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });

  const zone = Number(settings.satellite?.utmZone);
  if (Number.isInteger(zone) && zone >= 1 && zone <= 60) $('satelliteUtmZone').value = String(zone);
}

function applyProjectDisplaySettings(settings) {
  if (!settings || typeof settings !== 'object') return;
  const checkboxSettings = [
    ['chkCorridor', settings.showCorridor],
    ['chkRoadMarkings', settings.showRoadMarkings],
    ['chkComponents', settings.showComponents],
    ['chkInterpolateSlopeGaps', settings.interpolateSlopeGaps],
    ['chkFarAreas', settings.showFarAreas],
    ['chkWireframe', settings.wireframe],
    ['chkShowAlign', settings.showAlignment],
    ['chkSatelliteImagery', settings.satellite?.enabled]
  ];
  checkboxSettings.forEach(([id, value]) => {
    if (typeof value !== 'boolean') return;
    const checkbox = $(id);
    checkbox.checked = value;
    checkbox.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function setFileMenuStatus(message) {
  const status = $('fileMenuStatus');
  if (status) status.textContent = message;
  showNoticeToast('Archivo', message);
}

function getCurrentProjectRecord() {
  const files = projectFileMapToList(currentProjectFiles);
  if (files.length === 0) throw new Error('Primero carga o importa datos para guardar un proyecto.');
  if (!currentProjectId) currentProjectId = makeProjectId();
  if (!currentProjectName) {
    const mainFile = projectFiles(currentProjectFiles.fileLandXML)[0] || files[0].file;
    currentProjectName = mainFile.name.replace(/\.[^.]+$/, '') || 'Proyecto MIU';
  }
  return {
    id: currentProjectId,
    name: currentProjectName,
    updatedAt: Date.now(),
    settings: getProjectSettings(),
    files
  };
}

async function storeCurrentProjectAsRecent() {
  const project = getCurrentProjectRecord();
  await saveRecentProject(project);
  currentProjectId = project.id;
  currentProjectName = project.name;
}

async function refreshRecentProjects() {
  const recent = $('recentProjects');
  recent.replaceChildren();
  try {
    const projects = await listRecentProjects();
    $('recentProjectsEmpty').hidden = projects.length > 0;
    projects.forEach(project => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'recent-project-button';
      button.setAttribute('role', 'listitem');
      const name = document.createElement('strong');
      name.textContent = project.name;
      const date = document.createElement('small');
      date.textContent = Number.isFinite(project.updatedAt)
        ? new Date(project.updatedAt).toLocaleString('es')
        : 'Fecha no disponible';
      button.append(name, date);
      button.addEventListener('click', () => openRecentProject(project.id));
      recent.append(button);
    });
  } catch (error) {
    $('recentProjectsEmpty').hidden = false;
    $('recentProjectsEmpty').textContent = `No se pudieron leer los recientes: ${error.message}`;
  }
}

async function openRecentProject(id) {
  try {
    const project = await getRecentProject(id);
    await handleLoad({
      files: projectFilesToMap(project.files),
      replaceProjectFiles: true,
      projectId: project.id,
      projectName: project.name,
      projectSettings: project.settings
    });
    const loadStatus = $('status').textContent;
    closeFileMenu();
    const message = loadStatus.includes('Errores:')
      ? `Proyecto "${project.name}" abierto con errores de carga. ${loadStatus}`
      : `Proyecto "${project.name}" abierto.`;
    setStatus(message);
    setFileMenuStatus(message);
  } catch (error) {
    setFileMenuStatus(`No se pudo abrir el proyecto: ${error.message}`);
  }
}

function closeFileMenu() {
  $('appFileMenu').hidden = true;
  $('appFileMenuButton').setAttribute('aria-expanded', 'false');
  $('appFileMenuButton').classList.remove('is-current');
}

function setTitlebarCurrentButton(buttonId) {
  document.querySelectorAll('#ribbon-titlebar .app-file-menu-button').forEach(button => {
    button.classList.toggle('is-current', button.id === buttonId);
  });
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function saveProjectAs() {
  let project;
  try {
    project = getCurrentProjectRecord();
  } catch (error) {
    setFileMenuStatus(error.message);
    return;
  }
  const requestedName = window.prompt('Nombre del proyecto:', project.name);
  if (requestedName === null) return;
  const name = requestedName.trim().replace(/\.miu\.json$/i, '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-');
  if (!name) {
    setFileMenuStatus('Escribe un nombre válido para el proyecto.');
    return;
  }

  project.id = makeProjectId();
  project.name = name;
  project.updatedAt = Date.now();
  project.settings = getProjectSettings();
  try {
    const document = await exportProjectDocument(project);
    try {
      await saveRecentProject(project);
    } catch (storageError) {
      downloadBlob(document, `${name}.miu.json`);
      setFileMenuStatus(`Proyecto exportado; no se pudo guardar en Recientes: ${storageError.message}`);
      return;
    }
    downloadBlob(document, `${name}.miu.json`);
    currentProjectId = project.id;
    currentProjectName = name;
    await refreshRecentProjects();
    renderToolspace();
    setFileMenuStatus(`Proyecto exportado como "${name}.miu.json".`);
  } catch (error) {
    setFileMenuStatus(`No se pudo exportar el proyecto: ${error.message}`);
  }
}

async function saveProject() {
  try {
    const project = getCurrentProjectRecord();
    project.updatedAt = Date.now();
    project.settings = getProjectSettings();
    await saveRecentProject(project);
    currentProjectId = project.id;
    currentProjectName = project.name;
    await refreshRecentProjects();
    renderToolspace();
    setFileMenuStatus(`"${project.name}" guardado en los recientes de este navegador.`);
  } catch (error) {
    setFileMenuStatus(`No se pudo guardar el proyecto: ${error.message}`);
  }
}

async function openProjectFile(file) {
  try {
    const project = await importProjectDocument(file);
    await handleLoad({
      files: projectFilesToMap(project.files),
      replaceProjectFiles: true,
      projectName: project.name,
      projectSettings: project.settings
    });
    const loadStatus = $('status').textContent;
    closeFileMenu();
    const message = loadStatus.includes('Errores:')
      ? `Proyecto "${project.name}" abierto con errores de carga. ${loadStatus}`
      : `Proyecto "${project.name}" abierto.`;
    setStatus(message);
    setFileMenuStatus(message);
  } catch (error) {
    setFileMenuStatus(`No se pudo abrir el proyecto: ${error.message}`);
  }
}

function exportViewportImage() {
  try {
    renderer.domElement.toBlob(blob => {
      if (!blob) {
        setFileMenuStatus('No se pudo generar la imagen PNG de la vista.');
        return;
      }
      downloadBlob(blob, 'recorrido-virtual-miu.png');
      setFileMenuStatus('Imagen PNG exportada.');
    }, 'image/png');
  } catch (error) {
    setFileMenuStatus(`No se pudo exportar la imagen: ${error.message}`);
  }
}

$('appFileMenuButton').addEventListener('click', () => {
  const menu = $('appFileMenu');
  const isCurrent = $('appFileMenuButton').classList.contains('is-current');
  if (!isCurrent) {
    setCommandBarOpen(false);
    setToolspaceOpen(false);
  }
  menu.hidden = isCurrent ? !menu.hidden : false;
  $('appFileMenuButton').setAttribute('aria-expanded', String(!menu.hidden));
  setTitlebarCurrentButton(menu.hidden ? null : 'appFileMenuButton');
  if (!menu.hidden) refreshRecentProjects();
});
$('toolspaceToggle').addEventListener('click', () => {
  const isCurrent = $('toolspaceToggle').classList.contains('is-current');
  const open = isCurrent ? $('toolspacePanel').hidden : true;
  if (open) {
    closeFileMenu();
    setCommandBarOpen(false);
  }
  setToolspaceOpen(open);
  setTitlebarCurrentButton(open ? 'toolspaceToggle' : null);
});
$('toolspaceClose').addEventListener('click', () => setToolspaceOpen(false));
$('toolspaceSearch').addEventListener('input', renderToolspace);
$('toolspaceRefresh').addEventListener('click', renderToolspace);
$('filePoints').addEventListener('change', async () => {
  const files = Array.from($('filePoints').files || []);
  $('filePoints').value = '';
  if (!files.length) return;
  try {
    await handleLoad({ files: { filePoints: files } });
  } catch (error) {
    setStatus(`No se pudieron importar los puntos: ${error.message}`);
  }
});
$('surveyPointEditorClose').addEventListener('click', () =>
  $('surveyPointEditorDialog').close()
);
$('surveyPointEditorCancel').addEventListener('click', () =>
  $('surveyPointEditorDialog').close()
);
$('surveyPointEditorGroup').addEventListener('change', () => {
  storeSurveyPointEditorPage();
  surveyPointEditorPage = 0;
  renderSurveyPointEditorPage(false);
});
$('surveyPointEditorSearch').addEventListener('input', () => {
  storeSurveyPointEditorPage();
  surveyPointEditorSearch = $('surveyPointEditorSearch').value;
  surveyPointEditorPage = 0;
  renderSurveyPointEditorPage(false);
});
$('surveyPointEditorPrevious').addEventListener('click', () => {
  storeSurveyPointEditorPage();
  surveyPointEditorPage = Math.max(0, surveyPointEditorPage - 1);
  renderSurveyPointEditorPage(false);
});
$('surveyPointEditorNext').addEventListener('click', () => {
  storeSurveyPointEditorPage();
  surveyPointEditorPage += 1;
  renderSurveyPointEditorPage(false);
});
$('surveyPointEditorSave').addEventListener('click', () => {
  saveSurveyPointEditorChanges().catch(error => {
    $('surveyPointEditorStatus').textContent = `No se pudieron guardar los cambios: ${error.message}`;
    setStatus(`No se pudieron guardar los puntos: ${error.message}`);
  });
});
$('surveyPointEditorDialog').addEventListener('click', event => {
  if (event.target === $('surveyPointEditorDialog')) $('surveyPointEditorDialog').close();
});
$('surveyPointEditorDialog').addEventListener('close', () => {
  surveyPointEditorDrafts.clear();
  surveyPointEditorRenderedGroupKey = null;
});
$('surveyPointStyleClose').addEventListener('click', () =>
  $('surveyPointStyleDialog').close()
);
$('surveyPointStyleCancel').addEventListener('click', () =>
  $('surveyPointStyleDialog').close()
);
$('surveyPointStyleScope').addEventListener('change', syncSurveyPointStyleDialog);
$('surveyPointStyleApply').addEventListener('click', applySurveyPointStyleDialog);
$('surveyPointStyleDialog').addEventListener('click', event => {
  if (event.target === $('surveyPointStyleDialog')) $('surveyPointStyleDialog').close();
});
$('alignmentStyleClose').addEventListener('click', () =>
  $('alignmentStyleDialog').close()
);
$('alignmentStyleCancel').addEventListener('click', () =>
  $('alignmentStyleDialog').close()
);
$('alignmentStyleApply').addEventListener('click', applyAlignmentStyleDialog);
$('alignmentStyleDialog').addEventListener('click', event => {
  if (event.target === $('alignmentStyleDialog')) $('alignmentStyleDialog').close();
});
$('surfacePropertiesClose').addEventListener('click', closeSurfaceProperties);
$('surfacePropertiesCancel').addEventListener('click', closeSurfaceProperties);
$('surfacePropertiesDialog').addEventListener('click', event => {
  if (event.target === $('surfacePropertiesDialog')) closeSurfaceProperties();
});
$('surfacePropertiesDialog').addEventListener('close', () => {
  const entry = activeSurfacePropertiesEntry;
  activeSurfacePropertiesEntry = null;
  const row = entry && Array.from($('toolspaceTree').querySelectorAll('.toolspace-node'))
    .find(node => node.dataset.toolspaceKey === entry.key);
  row?.focus();
});
$('corridorPropertiesClose').addEventListener('click', closeCorridorProperties);
$('corridorPropertiesDone').addEventListener('click', closeCorridorProperties);
$('corridorPropertiesEdit3d').addEventListener('click', openCorridorPresentationControls);
$('corridorPropertiesSave').addEventListener('click', saveProject);
$('corridorPropertiesDialog').addEventListener('click', event => {
  if (event.target === $('corridorPropertiesDialog')) closeCorridorProperties();
});
$('corridorPropertiesDialog').addEventListener('close', () => {
  const entry = activeCorridorPropertiesEntry;
  activeCorridorPropertiesEntry = null;
  const row = entry && Array.from($('toolspaceTree').querySelectorAll('.toolspace-node'))
    .find(node => node.dataset.toolspaceKey === entry.key);
  row?.focus();
});
$('surfacePropertiesApply').addEventListener('click', () => {
  if (!activeSurfacePropertiesEntry) return;
  const interval = Number($('surfacePropertiesContourInterval').value);
  if (!Number.isFinite(interval) || interval < 0.1 || interval > 1000) {
    setStatus('El intervalo de curvas de nivel debe estar entre 0.1 y 1000 m.');
    return;
  }
  surfaceContourIntervals.set(activeSurfacePropertiesEntry.key, interval);
  disposeSurfaceContourOverlay(activeSurfacePropertiesEntry.object);
  setToolspaceEntryStyle(activeSurfacePropertiesEntry, $('surfacePropertiesStyle').value);
  closeSurfaceProperties();
});
populateNaturalTerrainMaterialOptions();
document.addEventListener('pointerdown', event => {
  const menu = $('toolspaceContextMenu');
  if (!menu?.hidden && event.button === 0 && !menu.contains(event.target)) {
    closeToolspaceContextMenu();
  }
});
$('toolspaceSave').addEventListener('click', async () => {
  await saveProject();
  $('toolspaceProjectStatus').textContent = $('fileMenuStatus').textContent;
});
function showConfirmToast({ title, message, confirmLabel, onConfirm }) {
  const region = $('toastRegion');
  if (!region) return;
  window.clearTimeout(noticeToastTimer);
  region.replaceChildren();

  const toast = document.createElement('section');
  toast.className = 'app-toast';
  toast.setAttribute('role', 'alertdialog');
  toast.setAttribute('aria-modal', 'false');
  toast.setAttribute('aria-labelledby', 'appToastTitle');
  toast.setAttribute('aria-describedby', 'appToastMessage');

  const heading = document.createElement('h2');
  heading.className = 'app-toast-heading';
  heading.id = 'appToastTitle';
  const icon = document.createElement('span');
  icon.className = 'app-toast-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = '↻';
  heading.append(icon, document.createTextNode(title));

  const description = document.createElement('p');
  description.className = 'app-toast-message';
  description.id = 'appToastMessage';
  description.textContent = message;

  const actions = document.createElement('div');
  actions.className = 'app-toast-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = 'Cancelar';
  cancel.addEventListener('click', () => region.replaceChildren());
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = 'app-toast-confirm';
  confirm.textContent = confirmLabel;
  confirm.addEventListener('click', onConfirm);
  actions.append(cancel, confirm);
  toast.append(heading, description, actions);
  region.append(toast);
  cancel.focus();
  toast.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      region.replaceChildren();
      $('fileMenuNew').focus();
    }
  });
}
let noticeToastTimer = 0;
function showNoticeToast(title, message) {
  const region = $('toastRegion');
  if (!region) return;
  window.clearTimeout(noticeToastTimer);
  region.replaceChildren();
  const toast = document.createElement('section');
  toast.className = 'app-toast app-toast-notice';
  toast.setAttribute('role', 'status');
  const heading = document.createElement('h2');
  heading.className = 'app-toast-heading';
  const icon = document.createElement('span');
  icon.className = 'app-toast-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = '✓';
  heading.append(icon, document.createTextNode(title));
  const description = document.createElement('p');
  description.className = 'app-toast-message';
  description.textContent = message;
  toast.append(heading, description);
  region.append(toast);
  noticeToastTimer = window.setTimeout(() => {
    if (region.firstElementChild === toast) region.replaceChildren();
  }, 5000);
}
$('fileMenuNew').addEventListener('click', () => {
  showConfirmToast({
    title: 'Crear un proyecto nuevo',
    message: 'La vista actual se reiniciará. Guarda los cambios que quieras conservar antes de continuar.',
    confirmLabel: 'Crear proyecto',
    onConfirm: () => window.location.reload()
  });
});
$('fileMenuOpen').addEventListener('click', () => {
  closeFileMenu();
  setFileMenuStatus('Selecciona un archivo de proyecto MIU para abrir.');
  $('fileOpenProject').click();
});
$('fileMenuSave').addEventListener('click', saveProject);
$('fileMenuSaveAs').addEventListener('click', saveProjectAs);
$('fileMenuExport').addEventListener('click', saveProjectAs);
$('fileMenuExportImage').addEventListener('click', exportViewportImage);
$('fileOpenProject').addEventListener('change', event => {
  const file = event.target.files[0];
  if (file) openProjectFile(file);
  event.target.value = '';
});
$('fileMenuImport').addEventListener('click', () => {
  closeFileMenu();
  setFileMenuStatus('Selecciona los archivos de datos que quieres importar.');
  $('fileMenuImportInput').click();
});
$('fileMenuImportInput').addEventListener('change', async event => {
  const files = Array.from(event.target.files || []);
  event.target.value = '';
  if (!files.length) return;
  const groupedFiles = {};
  for (const file of files) {
    const category = await categoryForUploadFile(file);
    if (!category) continue;
    if (!groupedFiles[category]) groupedFiles[category] = [];
    groupedFiles[category].push(file);
  }
  if (!Object.keys(groupedFiles).length) {
    setFileMenuStatus('No se encontraron archivos con formatos compatibles.');
    return;
  }
  await handleLoad({ files: groupedFiles });
  showNoticeToast('Importación', $('status').textContent || 'Datos importados.');
});
document.addEventListener('pointerdown', event => {
  if (!$('appFileMenu').hidden && !$('appFileMenu').contains(event.target) && event.target !== $('appFileMenuButton')) {
    closeFileMenu();
  }
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !$('toolspaceContextMenu').hidden) {
    closeToolspaceContextMenu();
    return;
  }
  if (event.key === 'Escape' && !$('appFileMenu').hidden) {
    closeFileMenu();
    $('appFileMenuButton').focus();
  }
  if (event.key === 'Escape' && !$('toolspacePanel').hidden) {
    setToolspaceOpen(false);
    $('toolspaceToggle').focus();
  }
});
setToolspaceOpen(true);
setTitlebarCurrentButton('toolspaceToggle');
refreshRecentProjects();

$('btnLoad').addEventListener('click', async () => {
  const validation = validateRibbonLoadFiles();
  if (!validation.valid) {
    setStatus(validation.message);
    showNoticeToast('Revisa los archivos', validation.message);
    return;
  }
  await handleLoad();
  showNoticeToast('Carga de datos', $('status').textContent || 'Proceso de carga finalizado.');
});
$('activeBaselineSelect').addEventListener('change', event => {
  const record = corridorBaselines.find(item => item.key === event.target.value);
  if (!record || !selectCorridorBaseline(record)) {
    setStatus('No se pudo seleccionar ese alineamiento para configurar sus elementos.');
  }
});
$('btnAddTraffic').addEventListener('click', addTrafficConfig);
$('vehicleCount').addEventListener('input', renderVehiclePlacementOffsetInputs);
$('vehicleCount').addEventListener('change', renderVehiclePlacementOffsetInputs);
renderVehiclePlacementOffsetInputs();
$('btnAddGuardrail').addEventListener('click', addGuardrailConfig);
$('btnAddRoadsideAsset').addEventListener('click', addRoadsideAssetConfig);
$('btnUpdateRoadsideAsset').addEventListener('click', updateSelectedRoadsideAssetConfig);
$('btnApplySelectedRoadsideAsset').addEventListener('click', applySelectedRoadsideAssetProperties);
$('btnApplyRoadMarkingOffset').addEventListener('click', applySelectedRoadMarkingOffset);
$('btnAddManualRoadMarking').addEventListener('click', addManualRoadMarking);
$('btnApplySelectedManualRoadMarking').addEventListener(
  'click',
  applySelectedManualRoadMarkingProperties
);
$('btnDeleteSelectedManualRoadMarking').addEventListener('click', deleteSelectedObject);
$('manualRoadMarkingType').addEventListener('change', event =>
  updateManualRoadMarkingEditor(event.target.value, 'manualRoadMarking', true)
);
$('selectedManualRoadMarkingType').addEventListener('change', event =>
  updateManualRoadMarkingEditor(event.target.value, 'selectedManualRoadMarking', true)
);
[
  ['manualRoadMarking', 'manualRoadMarkingType'],
  ['selectedManualRoadMarking', 'selectedManualRoadMarkingType']
].forEach(([prefix, typeId]) => {
  [`${prefix}SymbolWidth`, `${prefix}Length`].forEach(inputId => {
    $(inputId).addEventListener('input', () =>
      updateManualRoadMarkingEditor($(typeId).value, prefix)
    );
  });
});
$('manualRoadMarkingType').dispatchEvent(new Event('change'));
$('selectedMarkingCenterType').addEventListener('change', syncRoadMarkingControlState);
$('btnApplySelectedObjectProperties').addEventListener('click', applySelectedObjectProperties);
$('btnApplySelectedVehicleColor').addEventListener('click', applySelectedVehicleColor);
$('btnApplySelectedVehiclePlacement').addEventListener('click', applySelectedVehiclePlacement);
$('roadsideAssetType').addEventListener('change', updateRoadsideAssetHeight);
$('roadsideProjectType').addEventListener('change', () => {
  renderRoadsideAssetTypeOptions();
  updateRoadsideAssetHeight();
});
$('roadsideAssetFamily').addEventListener('change', () => {
  renderRoadsideAssetTypeOptions();
  updateRoadsideAssetHeight();
});
$('roadsideDirectionFilter').addEventListener('change', updateRoadsideAssetDirectionVisibility);
$('selectedRoadsideAssetType').addEventListener('change', event => {
  selectRoadsideAssetType(event.target.value);
  updateRoadsideAssetHeight();
  $('selectedRoadsideAssetHeight').min = $('roadsideAssetHeight').min;
  $('selectedRoadsideAssetHeight').max = $('roadsideAssetHeight').max;
  $('selectedRoadsideAssetHeight').value = $('roadsideAssetHeight').value;
});
$('selectedRoadsideAssetDirection').addEventListener('change', event => {
  $('roadsideAssetDirection').value = event.target.value;
});
$('roadsideAssetStation').addEventListener('input', event => {
  event.target.dataset.userSet = 'true';
  syncKilometerMarkerValue();
});
$('roadsideAssetValue').addEventListener('input', event => {
  event.target.dataset.userSet = 'true';
});
$('roadsideAssetOffsetHorizontal').addEventListener('input', event => {
  event.target.dataset.userSet = 'true';
});
$('guardrailStart').addEventListener('input', event => {
  event.target.dataset.userSet = 'true';
});
$('guardrailEnd').addEventListener('input', event => {
  event.target.dataset.userSet = 'true';
});
$('guardrailOffsetHorizontal').addEventListener('input', event => {
  event.target.dataset.userSet = 'true';
});
$('guardrailReference').addEventListener('change', updateGuardrailOffsetDefault);
renderRoadsideAssetTypeOptions();
updateRoadsideAssetHeight();
populateVegetationTreeSpecies();
$('btnAddTrees').addEventListener('click', async () => {
  if (activePath.length < 2) {
    setStatus('Carga un alineamiento antes de agregar árboles.');
    return;
  }
  const before = roadsideTrees.slice();
  try {
    const result = await addRoadsideTrees(activePath, $('roadsideTreeSpecies').value);
    if (result.added > 0) roadsideTreeSpecies = $('roadsideTreeSpecies').value;
    pushRoadsideTreeHistory('agregar árboles', before, roadsideTrees);
    const omittedNote = result.omittedWithoutGround
      ? ` Se omitieron ${result.omittedWithoutGround} fuera de la cobertura del terreno.`
      : '';
    setStatus(`${result.added} árboles agregados junto a la vía.${omittedNote}`);
  } catch (error) {
    setStatus(`No se pudieron cargar los árboles realistas: ${error.message}`);
  }
});
$('btnClearTrees').addEventListener('click', () => {
  const before = roadsideTrees.slice();
  clearRoadsideTrees();
  roadsideTreeSpecies = null;
  pushRoadsideTreeHistory('quitar árboles', before, roadsideTrees);
  setStatus('Se quitaron los árboles de la escena.');
});
$('vehicleType').addEventListener('change', event => {
  const minimumSpacing = trafficVehicleSpecs[event.target.value]?.minimumSpacing || 1;
  $('vehicleSpacing').min = String(minimumSpacing);
});

function enhanceNetlifySelect(select) {
  if (select.classList.contains('netlify-select-native')) return;
  if (!select.id) select.id = `netlifySelect${document.querySelectorAll('.netlify-select').length + 1}`;
  const label = select.closest('label');
  const labelCopy = label?.cloneNode(true);
  labelCopy?.querySelectorAll('select').forEach(control => control.remove());
  const visibleLabelText = labelCopy?.textContent.trim() || '';
  const labelText = select.getAttribute('aria-label') || visibleLabelText || select.id || 'Seleccionar';
  const field = document.createElement('div');
  field.className = 'netlify-select-field';
  const wrapper = document.createElement('div');
  wrapper.className = 'netlify-select';
  if (select.id === 'vehicleType') wrapper.classList.add('netlify-select-vehicle-type');
  if (label) {
    label.htmlFor = select.id;
    label.before(field);
    field.append(label, wrapper);
    field.hidden = label.hidden;
    const labelObserver = new MutationObserver(() => { field.hidden = label.hidden; });
    labelObserver.observe(label, { attributes: true, attributeFilter: ['hidden'] });
  } else {
    select.before(wrapper);
  }
  wrapper.append(select);
  select.classList.add('netlify-select-native');
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');

  const trigger = document.createElement('button');
  trigger.className = 'netlify-select-trigger';
  trigger.type = 'button';
  trigger.setAttribute('role', 'combobox');
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-label', labelText);
  wrapper.append(trigger);

  const listbox = document.createElement('div');
  listbox.className = 'netlify-select-listbox';
  if (select.id === 'vehicleType') listbox.classList.add('netlify-select-vehicle-options');
  listbox.id = `${select.id}Options`;
  listbox.dataset.ownerSelectId = select.id;
  listbox.setAttribute('role', 'listbox');
  listbox.setAttribute('aria-label', labelText);
  listbox.hidden = true;
  document.body.append(listbox);
  trigger.setAttribute('aria-controls', listbox.id);

  const optionRows = [];
  let activeIndex = Math.max(0, select.selectedIndex);
  let typeahead = '';
  let typeaheadTimer;

  const syncSelection = () => {
    const selected = select.options[select.selectedIndex];
    trigger.textContent = selected?.textContent.trim() || 'Seleccionar vehículo';
    optionRows.forEach(({ option, row }, index) => {
      const isSelected = option.value === select.value;
      row.setAttribute('aria-selected', String(isSelected));
      row.classList.toggle('is-selected', isSelected);
      if (isSelected) activeIndex = index;
    });
  };

  const setActive = index => {
    if (!optionRows.length) return;
    activeIndex = (index + optionRows.length) % optionRows.length;
    optionRows.forEach(({ row }, rowIndex) => row.classList.toggle('is-active', rowIndex === activeIndex));
    const activeRow = optionRows[activeIndex]?.row;
    if (activeRow) {
      trigger.setAttribute('aria-activedescendant', activeRow.id);
      activeRow.scrollIntoView({ block: 'nearest' });
    }
  };

  const positionListbox = () => {
    const bounds = trigger.getBoundingClientRect();
    const roomBelow = window.innerHeight - bounds.bottom - 12;
    const roomAbove = bounds.top - 12;
    const openAbove = roomBelow < Math.min(220, roomAbove) && roomAbove > roomBelow;
    const available = Math.max(120, Math.min(320, openAbove ? roomAbove : roomBelow));
    listbox.style.left = `${Math.max(8, Math.min(bounds.left, window.innerWidth - bounds.width - 8))}px`;
    listbox.style.width = `${bounds.width}px`;
    listbox.style.maxHeight = `${available}px`;
    listbox.style.top = openAbove ? 'auto' : `${bounds.bottom + 5}px`;
    listbox.style.bottom = openAbove ? `${window.innerHeight - bounds.top + 5}px` : 'auto';
  };

  const close = (restoreFocus = false) => {
    listbox.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    trigger.removeAttribute('aria-activedescendant');
    wrapper.classList.remove('is-open');
    if (restoreFocus) trigger.focus();
  };

  const open = () => {
    if (!listbox.hidden) return;
    listbox.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    wrapper.classList.add('is-open');
    syncSelection();
    positionListbox();
    setActive(activeIndex);
  };

  const choose = index => {
    const item = optionRows[index];
    if (!item || item.option.disabled || item.option.parentElement.disabled) return;
    select.value = item.option.value;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
    syncSelection();
    close(true);
  };

  let rowIndex = 0;
  const appendOption = option => {
    const row = document.createElement('div');
    row.className = 'netlify-select-option';
    row.id = `${listbox.id}-option-${rowIndex++}`;
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', 'false');
    row.textContent = option.textContent.trim();
    row.classList.toggle('is-disabled', option.disabled || option.parentElement.disabled);
    row.addEventListener('pointerenter', () => {
      const index = optionRows.findIndex(item => item.row === row);
      if (index >= 0) setActive(index);
    });
    row.addEventListener('click', () => choose(optionRows.findIndex(item => item.row === row)));
    listbox.append(row);
    optionRows.push({ option, row });
  };

  const renderOptions = () => {
    listbox.replaceChildren();
    optionRows.length = 0;
    rowIndex = 0;
    Array.from(select.children).forEach(child => {
      if (child instanceof HTMLOptGroupElement) {
        const groupLabel = document.createElement('div');
        groupLabel.className = 'netlify-select-group-label';
        groupLabel.textContent = child.label;
        listbox.append(groupLabel);
        Array.from(child.children).forEach(appendOption);
      } else if (child instanceof HTMLOptionElement) {
        appendOption(child);
      }
    });
    activeIndex = Math.max(0, select.selectedIndex);
    syncSelection();
    if (!listbox.hidden) setActive(activeIndex);
  };

  trigger.addEventListener('click', () => listbox.hidden ? open() : close());
  trigger.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (listbox.hidden) open();
      setActive(activeIndex + (event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Home' && !listbox.hidden) {
      event.preventDefault();
      setActive(0);
    } else if (event.key === 'End' && !listbox.hidden) {
      event.preventDefault();
      setActive(optionRows.length - 1);
    } else if ((event.key === 'Enter' || event.key === ' ') && !listbox.hidden) {
      event.preventDefault();
      choose(activeIndex);
    } else if (event.key === 'Escape' && !listbox.hidden) {
      event.preventDefault();
      close(true);
    } else if (event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) {
      typeahead += event.key.toLocaleLowerCase();
      window.clearTimeout(typeaheadTimer);
      typeaheadTimer = window.setTimeout(() => { typeahead = ''; }, 650);
      const match = optionRows.findIndex(({ option }) => option.textContent.trim().toLocaleLowerCase().startsWith(typeahead));
      if (match >= 0) {
        if (listbox.hidden) open();
        setActive(match);
      }
    }
  });
  select.addEventListener('change', syncSelection);
  const optionObserver = new MutationObserver(renderOptions);
  optionObserver.observe(select, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['disabled', 'label', 'value', 'selected']
  });
  document.addEventListener('pointerdown', event => {
    if (!wrapper.contains(event.target) && !listbox.contains(event.target)) close();
  });
  window.addEventListener('resize', () => { if (!listbox.hidden) positionListbox(); });
  window.addEventListener('scroll', event => {
    if (listbox.hidden) return;
    if (event.target === listbox) {
      positionListbox();
      return;
    }
    close();
  }, true);
  renderOptions();
}

const enhanceSelectsIn = root => {
  root.querySelectorAll('select:not(.netlify-select-native)').forEach(enhanceNetlifySelect);
};
const observeSelectsIn = root => {
  if (!root) return;
  enhanceSelectsIn(root);
  const observer = new MutationObserver(records => {
    records.forEach(record => record.addedNodes.forEach(node => {
      if (!(node instanceof Element)) return;
      if (node.matches('select')) enhanceNetlifySelect(node);
      enhanceSelectsIn(node);
    }));
  });
  observer.observe(root, { childList: true, subtree: true });
};
observeSelectsIn($('panel'));
observeSelectsIn($('ribbonToolsFlyout'));
observeSelectsIn($('max-toolbar'));
$('vehiclePlacement').addEventListener('change', event => {
  $('vehicleStationRow').hidden = event.target.value !== 'custom';
});
$('vehicleSpeedMode').addEventListener('change', updateTrafficSpeedControls);
$('vehicleSpeed').addEventListener('input', event => {
  event.target.dataset.userSet = 'true';
});
$('vehicleStation').addEventListener('input', event => {
  event.target.dataset.userSet = 'true';
});
updateTrafficSpeedControls();
renderTrafficCameraTargets();

$('btnOpenVehicleMonitor').addEventListener('click', () => {
  if (!('BroadcastChannel' in window)) {
    setStatus('Este navegador no admite la sincronización entre pestañas.');
    return;
  }
  if (!activePath || activePath.length < 2) {
    setStatus('Carga primero un recorrido para abrir la vista de observación.');
    return;
  }
  const token = window.crypto?.randomUUID
    ? window.crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const channel = new BroadcastChannel(`kamino360-vehicle-monitor:${token}`);
  channel.addEventListener('message', event => {
    if (event.data?.type === 'monitor-ready') {
      channel.postMessage(getVehicleMonitorSnapshot());
      publishVehicleMonitorState(performance.now() - 1000);
    } else if (event.data?.type === 'monitor-close') {
      channel.close();
      vehicleMonitorChannels.delete(token);
    }
  });
  vehicleMonitorChannels.set(token, channel);
  const monitorUrl = new URL(window.location.href);
  monitorUrl.searchParams.set('vehicleMonitor', token);
  const monitorWindow = window.open(monitorUrl.href, '_blank');
  if (!monitorWindow) {
    channel.close();
    vehicleMonitorChannels.delete(token);
    setStatus('El navegador bloqueó la pestaña. Permite ventanas emergentes para abrir la observación.');
    return;
  }
  setStatus('Abriendo observación sincronizada en otra pestaña.');
});

// ---------- Drive controls ----------
$('btnPlay').addEventListener('click', () => {
  startDrivePlayback();
});
$('btnPause').addEventListener('click', () => {
  pauseDrivePlayback();
});
$('btnStop').addEventListener('click', () => {
  trafficPaused = true;
  drive.stop();
  resetTraffic();
  finishCameraHistoryAction();
  syncRouteScrubber();
  setStatus('Detenido.');
});
$('longitudinalProfilePlayPause').addEventListener('click', () => {
  if (drive.playing) pauseDrivePlayback();
  else startDrivePlayback();
});

function startDrivePlayback() {
  if (drive.totalLength() <= 0) {
    setStatus('Carga un alineamiento antes de reproducir el recorrido.');
    return;
  }
  finishCameraHistoryAction();
  const before = captureCameraHistoryState();
  const keepVehicleCamera = trafficCameraMode !== 'none';
  if (!keepVehicleCamera) activateDriveView();
  recordCameraHistoryAction(
    keepVehicleCamera ? 'reproducir recorrido con cámara vehicular' : 'cambiar a Drive',
    before
  );
  beginCameraHistoryAction('recorrido Drive');
  trafficPaused = false;
  drive.play();
  setStatus(keepVehicleCamera
    ? 'Reproduciendo el tráfico; la cámara sigue al vehículo seleccionado.'
    : `Reproduciendo a ${drive.speed.toFixed(0)} km/h.`);
}

function pauseDrivePlayback() {
  trafficPaused = true;
  drive.pause();
  finishCameraHistoryAction();
  setStatus('Pausado.');
}

function activateDriveView() {
  if (manualControls.isLocked) manualControls.unlock();
  orbitControls.enabled = false;
  $('chkOrbit').checked = false;
  drive.follow = true;
  $('chkFollow').checked = true;
  setActiveMode('drive');
}

function syncRouteScrubber() {
  const scrubber = $('route-scrubber');
  const progress = $('routeProgress');
  if (!scrubber || !progress) return;
  const hasRoute = drive.totalLength() > 0;
  const currentStation = drive.stationAt(drive.t);
  updateRouteStationOverlay(currentStation);
  if (longitudinalProfileDialog.open) {
    longitudinalProfileView.setCurrentStation(currentStation, drive.playing);
  }
  const profilePlayPause = $('longitudinalProfilePlayPause');
  if (profilePlayPause) {
    const playing = drive.playing;
    profilePlayPause.disabled = !hasRoute;
    profilePlayPause.textContent = playing ? 'Ⅱ Pausar' : '▶ Reproducir';
    profilePlayPause.title = playing ? 'Pausar recorrido' : 'Iniciar recorrido';
    profilePlayPause.setAttribute('aria-label', playing ? 'Pausar recorrido' : 'Iniciar recorrido');
    profilePlayPause.setAttribute('aria-pressed', String(playing));
  }
  progress.disabled = !hasRoute;
  scrubber.classList.toggle('is-empty', !hasRoute);
  if (!hasRoute) {
    if ($('routeStartStation')) $('routeStartStation').textContent = 'Km --';
    if ($('routeCurrentStation')) $('routeCurrentStation').textContent = '--';
    if ($('routeEndStation')) $('routeEndStation').textContent = 'Km --';
    return;
  }

  const maximum = Number(progress.max);
  if (!routeSeekActionActive && document.activeElement !== progress &&
      Number.isFinite(maximum) && maximum > 0) {
    const value = String(Math.round(drive.t * maximum));
    if (progress.value !== value) progress.value = value;
  }
  const stations = [
    ['routeStartStation', drive.stationAt(0)],
    ['routeCurrentStation', currentStation],
    ['routeEndStation', drive.stationAt(1)]
  ];
  stations.forEach(([id, station]) => {
    const label = $(id);
    const value = station === null ? '--' : formatStation(station);
    if (label && label.textContent !== value) label.textContent = value;
  });
}

let naturalTerrainProfileCache = null;
let naturalTerrainProfileCacheAlignment = null;
let naturalTerrainProfileCacheMeshes = [];
let naturalTerrainProfileCacheBucket = null;
let naturalTerrainProfileCacheExtent = null;

function sampleNaturalTerrainProfile(alignment, station, referenceSurfaces = []) {
  if (alignment !== activeAlignment || activePath.length < 2) return null;
  const terrainCandidates = [terrainMesh, ...Array.from(retainedTerrainMeshes).reverse()]
    .filter(mesh => mesh?.geometry && !mesh.userData.placeholder &&
      !/corredor|corridor/i.test(mesh.name || ''))
    .map(mesh => ({
      mesh,
      sampler: terrainSamplers.get(mesh) ||
        (mesh === terrainMesh ? getTerrainHeight : null)
    }))
    .filter(candidate => typeof candidate.sampler?.sampleNullable === 'function');
  if (!terrainCandidates.length) return null;
  const terrainMeshes = terrainCandidates.map(candidate => candidate.mesh);

  let maximumOffset = 0;
  referenceSurfaces.forEach(surface => {
    (surface.points || []).forEach(point => {
      if (Number.isFinite(point.offset)) {
        maximumOffset = Math.max(maximumOffset, Math.abs(point.offset));
      }
    });
  });
  const offsetExtent = Math.min(60, Math.max(10, Math.ceil(maximumOffset + 0.5)));
  const bucket = Math.round(station);
  if (naturalTerrainProfileCache &&
    naturalTerrainProfileCacheAlignment === alignment &&
    naturalTerrainProfileCacheMeshes.length === terrainMeshes.length &&
    naturalTerrainProfileCacheMeshes.every((mesh, index) => mesh === terrainMeshes[index]) &&
    naturalTerrainProfileCacheBucket === bucket &&
    naturalTerrainProfileCacheExtent === offsetExtent) {
    return naturalTerrainProfileCache;
  }

  let low = 0;
  let high = activePath.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (activePath[middle].station < station) low = middle + 1;
    else high = middle;
  }
  const upperIndex = Math.max(1, Math.min(low, activePath.length - 1));
  const before = activePath[upperIndex - 1];
  const after = activePath[upperIndex];
  const stationSpan = after.station - before.station;
  const fraction = stationSpan > 0
    ? THREE.MathUtils.clamp((station - before.station) / stationSpan, 0, 1)
    : 0;
  const x = THREE.MathUtils.lerp(before.x, after.x, fraction);
  const z = THREE.MathUtils.lerp(before.z, after.z, fraction);
  const tangentX = after.x - before.x;
  const tangentZ = after.z - before.z;
  const tangentLength = Math.hypot(tangentX, tangentZ);
  if (tangentLength < 1e-8) return null;

  const origin = modelOrigin || alignmentModelOrigin(alignment);
  const xIsNorthing = typeof origin?.xIsNorthing === 'boolean'
    ? origin.xIsNorthing
    : Math.abs(origin?.x || 0) > 1000000 && Math.abs(origin?.y || 0) < 1000000;
  const handedness = xIsNorthing ? -1 : 1;
  const rightX = tangentZ / tangentLength * handedness;
  const rightZ = -tangentX / tangentLength * handedness;
  const elevationOrigin = Number.isFinite(origin?.elevation) ? origin.elevation : 0;
  const verticalScale = CONFIG.vertExag || 1;
  let points = [];
  for (const candidate of terrainCandidates) {
    const sampledPoints = [];
    for (let offset = -offsetExtent; offset <= offsetExtent; offset += 0.5) {
      const terrainHeight = candidate.sampler.sampleNullable(x + rightX * offset, z + rightZ * offset);
      if (!Number.isFinite(terrainHeight)) continue;
      sampledPoints.push({
        offset,
        elevation: elevationOrigin + terrainHeight / verticalScale
      });
    }
    if (sampledPoints.length > points.length) points = sampledPoints;
    if (points.length >= offsetExtent * 4 + 1) break;
  }
  if (points.length < 2) return null;

  naturalTerrainProfileCache = {
    name: 'Terreno Natural',
    trackName: 'Terreno Natural',
    points,
    relative: false,
    closedArea: false
  };
  naturalTerrainProfileCacheAlignment = alignment;
  naturalTerrainProfileCacheMeshes = terrainMeshes;
  naturalTerrainProfileCacheBucket = bucket;
  naturalTerrainProfileCacheExtent = offsetExtent;
  return naturalTerrainProfileCache;
}

function createLongitudinalTerrainSampler(alignment) {
  const path = activePath
    .filter(point => Number.isFinite(point.station) &&
      Number.isFinite(point.x) && Number.isFinite(point.z))
    .slice()
    .sort((first, second) => first.station - second.station);
  const candidates = [terrainMesh, ...Array.from(retainedTerrainMeshes).reverse()]
    .filter(mesh => mesh?.geometry && !mesh.userData.placeholder &&
      !/corredor|corridor/i.test(mesh.name || ''))
    .map(mesh => ({
      mesh,
      sampler: terrainSamplers.get(mesh) ||
        (mesh === terrainMesh ? getTerrainHeight : null)
    }))
    .filter(candidate => typeof candidate.sampler?.sampleNullable === 'function')
    .sort((first, second) => {
      const naturalPattern = /terreno|natural|existing|superficie original|tn|eg/i;
      return Number(naturalPattern.test(second.mesh.name || '')) -
        Number(naturalPattern.test(first.mesh.name || ''));
    });
  if (path.length < 2 || !candidates.length) return () => null;
  const origin = modelOrigin || alignmentModelOrigin(alignment);
  const elevationOrigin = Number.isFinite(origin?.elevation) ? origin.elevation : 0;
  const verticalScale = CONFIG.vertExag || 1;
  const lateralOffsets = [0];
  for (let offset = 2; offset <= 12; offset += 2) {
    lateralOffsets.push(offset, -offset);
  }

  return station => {
    let low = 0;
    let high = path.length - 1;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (path[middle].station < station) low = middle + 1;
      else high = middle;
    }
    const upperIndex = Math.max(1, Math.min(low, path.length - 1));
    const before = path[upperIndex - 1];
    const after = path[upperIndex];
    const span = after.station - before.station;
    const fraction = span > 0
      ? THREE.MathUtils.clamp((station - before.station) / span, 0, 1)
      : 0;
    const x = THREE.MathUtils.lerp(before.x, after.x, fraction);
    const z = THREE.MathUtils.lerp(before.z, after.z, fraction);
    const tangentX = after.x - before.x;
    const tangentZ = after.z - before.z;
    const tangentLength = Math.hypot(tangentX, tangentZ);
    if (tangentLength < 1e-8) return null;
    const normalX = -tangentZ / tangentLength;
    const normalZ = tangentX / tangentLength;
    for (const candidate of candidates) {
      for (const offset of lateralOffsets) {
        const elevation = candidate.sampler.sampleNullable(
          x + normalX * offset,
          z + normalZ * offset
        );
        if (Number.isFinite(elevation)) return elevationOrigin + elevation / verticalScale;
      }
    }
    return null;
  };
}

const routeSectionView = new RouteSectionView({
  canvas: $('routeCrossSectionCanvas'),
  table: $('routeCrossSectionQuantities'),
  tableTitle: $('routeCrossSectionTableTitle'),
  tableBody: $('routeCrossSectionMaterialRows'),
  emptyMessage: $('routeCrossSectionStatus'),
  materialMessage: $('routeCrossSectionMaterialMessage'),
  levels: $('routeCrossSectionLevels'),
  naturalElevation: $('routeCrossSectionNaturalElevation'),
  designElevation: $('routeCrossSectionDesignElevation'),
  subgradeElevation: $('routeCrossSectionSubgradeElevation'),
  volumeNote: $('routeCrossSectionVolumeNote'),
  exaggerationControl: $('routeCrossSectionExaggerationControl'),
  verticalExaggeration: $('routeCrossSectionVerticalExaggeration'),
  verticalExaggerationValue: $('routeCrossSectionVerticalExaggerationValue'),
  profileElevationAt,
  sampleNaturalTerrain: sampleNaturalTerrainProfile
});
const longitudinalProfileDialog = $('longitudinalProfileDialog');
const longitudinalProfileToggle = $('btnOpenLongitudinalProfile');
const longitudinalProfileView = new LongitudinalProfileView({
  dialog: longitudinalProfileDialog,
  title: $('longitudinalProfileAlignment'),
  status: $('longitudinalProfileStatus'),
  summaryRange: $('longitudinalProfileRange'),
  summaryLength: $('longitudinalProfileLength'),
  summaryStation: $('longitudinalProfileStationSummary'),
  summaryGround: $('longitudinalProfileGroundSummary'),
  summaryDesign: $('longitudinalProfileDesignSummary'),
  summarySubgrade: $('longitudinalProfileSubgradeSummary'),
  summaryArea: $('longitudinalProfileAreaSummary'),
  summaryEarthwork: $('longitudinalProfileEarthworkSummary'),
  getMaterialAreaAtStation: (alignment, station) =>
    routeSectionView.materialAreaAtStation(alignment, station),
  canvas: $('longitudinalProfileCanvas'),
  currentMarker: $('longitudinalProfileCurrentMarker'),
  currentTooltip: $('longitudinalProfileCurrentTooltip'),
  segmentPrevious: $('longitudinalProfilePreviousSegment'),
  segmentNext: $('longitudinalProfileNextSegment'),
  segmentLabel: $('longitudinalProfileSegmentLabel'),
  tableHead: $('longitudinalProfileTableHead'),
  tableBody: $('longitudinalProfileTableBody'),
  showGround: $('longitudinalShowGround'),
  showDesign: $('longitudinalShowDesign'),
  showSubgrade: $('longitudinalShowSubgrade'),
  showEarthwork: $('longitudinalShowEarthwork'),
  earthworkReference: $('longitudinalEarthworkReference'),
  earthworkSummaryLabel: $('longitudinalProfileEarthworkLabel'),
  bandSelect: $('longitudinalProfileBandSelect'),
  addBandButton: $('longitudinalProfileAddBand'),
  moveBandUpButton: $('longitudinalProfileMoveBandUp'),
  moveBandDownButton: $('longitudinalProfileMoveBandDown'),
  removeBandsButton: $('longitudinalProfileRemoveBands'),
  showCurveLabels: $('longitudinalShowCurveLabels'),
  showSlopeLabels: $('longitudinalShowSlopeLabels'),
  verticalExaggeration: $('longitudinalVerticalExaggeration'),
  verticalExaggerationValue: $('longitudinalVerticalExaggerationValue'),
  fitButton: $('fitLongitudinalProfile'),
  closeButton: $('closeLongitudinalProfile'),
  formatStation
});
let lastRouteSectionAlignment = null;
let lastRouteSectionStationKey = null;
let lastRouteSectionRenderTime = 0;

function updateRouteStationOverlay(station, forceRender = false) {
  const overlay = $('routeStationOverlay');
  if (!overlay || overlay.hidden) return;
  const value = $('routeStationOverlayValue');
  if (!value) return;
  const stationValue = Number.isFinite(station) ? `${formatStationValue(station)} m` : '--';
  if (value.textContent !== stationValue) value.textContent = stationValue;
  const stationKey = Number.isFinite(station) ? Math.floor(station * 2) : null;
  const now = performance.now();
  const shouldRender = forceRender ||
    lastRouteSectionAlignment !== activeAlignment ||
    stationKey !== lastRouteSectionStationKey ||
    (stationKey !== null && now - lastRouteSectionRenderTime >= 120);
  if (!shouldRender) return;
  routeSectionView.render(activeAlignment, station);
  lastRouteSectionAlignment = activeAlignment;
  lastRouteSectionStationKey = stationKey;
  lastRouteSectionRenderTime = now;
}

let routeSeekActionActive = false;
const routeProgress = $('routeProgress');
const routeStationOverlay = $('routeStationOverlay');
const routeStationOverlayToggle = $('btnToggleStationOverlay');
longitudinalProfileToggle.addEventListener('click', () => {
  const alignment = activeAlignment || {
    name: 'Alineamiento activo',
    points: activePath,
    crossSections: [],
    externalProfile: currentProfile,
    profiles: currentProfile ? [currentProfile] : []
  };
  const hasDesignProfile = Boolean(
    alignment.externalProfile?.points?.length ||
    alignment.profiles?.some(profile => profile.points?.length)
  );
  longitudinalProfileToggle.setAttribute('aria-pressed', 'true');
  longitudinalProfileView.open({
    alignment,
    path: activePath,
    sampleTerrainAtStation: createLongitudinalTerrainSampler(alignment),
    getDesignElevation: station => hasDesignProfile
      ? profileElevationAt(alignment, station)
      : null,
    hasDesignProfile,
    currentStation: drive.stationAt(drive.t)
  }).catch(error => {
    console.error('Error generando el perfil longitudinal:', error);
    $('longitudinalProfileStatus').textContent =
      `No se pudo generar el perfil longitudinal: ${error.message}`;
  });
});
longitudinalProfileDialog.addEventListener('close', () => {
  longitudinalProfileToggle.setAttribute('aria-pressed', 'false');
});
routeStationOverlayToggle.addEventListener('click', () => {
  routeStationOverlay.hidden = !routeStationOverlay.hidden;
  routeStationOverlayToggle.setAttribute('aria-pressed', String(!routeStationOverlay.hidden));
  updateRouteStationOverlay(drive.stationAt(drive.t), true);
});
routeProgress.addEventListener('input', () => {
  if (drive.totalLength() <= 0) return;
  const maximum = Number(routeProgress.max);
  if (!Number.isFinite(maximum) || maximum <= 0) return;
  if (!routeSeekActionActive) {
    finishCameraHistoryAction();
    beginCameraHistoryAction('ajustar progresiva');
    routeSeekActionActive = true;
  }
  trafficPaused = true;
  drive.pause();
  activateDriveView();
  drive.t = THREE.MathUtils.clamp(Number(routeProgress.value) / maximum, 0, 1);
  drive.updateCamera(drive.t);
  syncRouteScrubber();
});
function finishRouteSeek() {
  if (!routeSeekActionActive) return;
  routeSeekActionActive = false;
  finishCameraHistoryAction();
  const station = drive.stationAt(drive.t);
  if (station !== null) setStatus(`Recorrido ubicado en ${formatStation(station)}.`);
}
routeProgress.addEventListener('change', finishRouteSeek);
routeProgress.addEventListener('pointerup', finishRouteSeek);
routeProgress.addEventListener('blur', finishRouteSeek);

function makePanelMovable(panel, handle, preserveHeight = false) {
  let dragState = null;
  let resizeState = null;
  let savedPosition = null;

  function applyPosition(left, top, width = null, height = null) {
    const bounds = panel.getBoundingClientRect();
    const handleBounds = handle.getBoundingClientRect();
    const requestedWidth = width ?? savedPosition?.width ?? bounds.width;
    const boundedWidth = THREE.MathUtils.clamp(
      requestedWidth,
      Math.min(220, window.innerWidth),
      window.innerWidth
    );
    const boundedLeft = THREE.MathUtils.clamp(left, 0, Math.max(0, window.innerWidth - boundedWidth));
    const requestedHeight = height ?? savedPosition?.height ?? (preserveHeight ? bounds.height : null);
    const movableHeight = preserveHeight ? handleBounds.height : (requestedHeight ?? bounds.height);
    const maxTop = Math.max(0, window.innerHeight - Math.min(movableHeight, window.innerHeight));
    const boundedTop = THREE.MathUtils.clamp(top, 0, maxTop);
    const availableHeight = Math.max(0, window.innerHeight - boundedTop);
    const minHeight = Math.min(Math.max(120, handleBounds.height), availableHeight);
    const boundedHeight = requestedHeight === null
      ? null
      : THREE.MathUtils.clamp(requestedHeight, minHeight, availableHeight);
    panel.style.position = 'fixed';
    panel.style.left = `${boundedLeft}px`;
    panel.style.top = `${boundedTop}px`;
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
    panel.style.width = `${boundedWidth}px`;
    panel.style.maxHeight = 'none';
    if (boundedHeight !== null) panel.style.height = `${boundedHeight}px`;
    savedPosition = {
      left: boundedLeft,
      top: boundedTop,
      width: requestedWidth,
      height: requestedHeight
    };
  }

  function clearInlinePosition() {
    panel.style.position = '';
    panel.style.left = '';
    panel.style.top = '';
    panel.style.right = '';
    panel.style.bottom = '';
    panel.style.width = '';
    panel.style.height = '';
    panel.style.maxHeight = '';
  }

  function suspendPosition() {
    clearInlinePosition();
  }

  function suspendSize() {
    if (preserveHeight) panel.style.height = '';
  }

  function restorePosition() {
    if (savedPosition) {
      applyPosition(savedPosition.left, savedPosition.top, savedPosition.width, savedPosition.height);
    }
  }

  function resizePanel(state, clientX, clientY) {
    const deltaX = clientX - state.startX;
    const deltaY = clientY - state.startY;
    let left = state.left;
    let top = state.top;
    let width = state.width;
    let height = state.height;
    if (state.edge === 'west') {
      left += deltaX;
      width -= deltaX;
      width = THREE.MathUtils.clamp(width, Math.min(220, window.innerWidth), window.innerWidth);
      left = state.left + state.width - width;
    } else if (state.edge === 'east') {
      width += deltaX;
    } else if (state.edge === 'north') {
      top += deltaY;
      height -= deltaY;
    } else {
      height += deltaY;
    }
    applyPosition(left, top, width, height);
  }

  function finishDrag(event) {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    dragState = null;
    panel.classList.remove('is-dragging');
  }

  function finishResize(event) {
    if (!resizeState || event.pointerId !== resizeState.pointerId) return;
    resizeState = null;
    panel.classList.remove('is-resizing');
  }

  handle.addEventListener('pointerdown', event => {
    if (event.button !== 0 || panel.classList.contains('maximized') ||
        event.target.closest('button, input, select, textarea, a, summary')) return;
    event.preventDefault();
    const bounds = panel.getBoundingClientRect();
    dragState = {
      pointerId: event.pointerId,
      offsetX: event.clientX - bounds.left,
      offsetY: event.clientY - bounds.top,
      startX: event.clientX,
      startY: event.clientY,
      startLeft: bounds.left,
      startTop: bounds.top,
      width: bounds.width,
      height: bounds.height,
      moved: false
    };
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener('pointermove', event => {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    if (!dragState.moved &&
        Math.hypot(event.clientX - dragState.startX, event.clientY - dragState.startY) < 3) return;
    dragState.moved = true;
    panel.classList.add('is-dragging');
    applyPosition(
      event.clientX - dragState.offsetX,
      event.clientY - dragState.offsetY,
      dragState.width,
      dragState.height
    );
  });
  handle.addEventListener('pointerup', finishDrag);
  handle.addEventListener('pointercancel', finishDrag);
  handle.addEventListener('keydown', event => {
    if (event.target !== handle || panel.classList.contains('maximized')) return;
    const directions = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1]
    };
    const direction = directions[event.key];
    if (!direction) return;
    event.preventDefault();
    const bounds = panel.getBoundingClientRect();
    const step = event.shiftKey ? 1 : 10;
    applyPosition(
      bounds.left + direction[0] * step,
      bounds.top + direction[1] * step,
      savedPosition?.width ?? bounds.width,
      savedPosition?.height ?? bounds.height
    );
  });

  ['north', 'east', 'west', 'south'].forEach(edge => {
    const resizeHandle = document.createElement('div');
    resizeHandle.className = `panel-resize-handle panel-resize-${edge}`;
    resizeHandle.tabIndex = 0;
    resizeHandle.setAttribute('role', 'separator');
    resizeHandle.setAttribute('aria-orientation', ['north', 'south'].includes(edge) ? 'horizontal' : 'vertical');
    resizeHandle.setAttribute(
      'aria-label',
      ['north', 'south'].includes(edge) ? 'Cambiar alto del panel' : 'Cambiar ancho del panel'
    );
    resizeHandle.title = ['north', 'south'].includes(edge)
      ? 'Arrastra para cambiar el alto'
      : 'Arrastra para cambiar el ancho';
    panel.append(resizeHandle);
    resizeHandle.addEventListener('pointerdown', event => {
      if (event.button !== 0 || panel.classList.contains('maximized')) return;
      event.preventDefault();
      event.stopPropagation();
      const bounds = panel.getBoundingClientRect();
      resizeState = {
        pointerId: event.pointerId,
        edge,
        startX: event.clientX,
        startY: event.clientY,
        left: bounds.left,
        top: bounds.top,
        width: bounds.width,
        height: bounds.height
      };
      panel.classList.add('is-resizing');
      resizeHandle.setPointerCapture(event.pointerId);
    });
    resizeHandle.addEventListener('pointermove', event => {
      if (!resizeState || event.pointerId !== resizeState.pointerId) return;
      resizePanel(resizeState, event.clientX, event.clientY);
    });
    resizeHandle.addEventListener('pointerup', finishResize);
    resizeHandle.addEventListener('pointercancel', finishResize);
    resizeHandle.addEventListener('keydown', event => {
      const directions = edge === 'west'
        ? { ArrowLeft: [-1, 0], ArrowRight: [1, 0] }
        : edge === 'east'
          ? { ArrowLeft: [-1, 0], ArrowRight: [1, 0] }
          : edge === 'north'
            ? { ArrowUp: [0, -1], ArrowDown: [0, 1] }
            : { ArrowUp: [0, -1], ArrowDown: [0, 1] };
      const direction = directions[event.key];
      if (!direction || panel.classList.contains('maximized')) return;
      event.preventDefault();
      const bounds = panel.getBoundingClientRect();
      const step = event.shiftKey ? 1 : 10;
      if (edge === 'west') {
        const delta = direction[0] * step;
        applyPosition(bounds.left + delta, bounds.top, bounds.width - delta, bounds.height);
      } else if (edge === 'east') {
        applyPosition(bounds.left, bounds.top, bounds.width + direction[0] * step, bounds.height);
      } else if (edge === 'north') {
        applyPosition(bounds.left, bounds.top + direction[1] * step, bounds.width,
          bounds.height - direction[1] * step);
      } else {
        applyPosition(bounds.left, bounds.top, bounds.width, bounds.height + direction[1] * step);
      }
    });
  });

  return {
    suspendPosition,
    suspendSize,
    restorePosition,
    constrainPosition() {
      if (!savedPosition || panel.classList.contains('maximized')) return;
      if (panel.classList.contains('minimized')) {
        const bounds = panel.getBoundingClientRect();
        const handleBounds = handle.getBoundingClientRect();
        const left = THREE.MathUtils.clamp(
          savedPosition.left,
          0,
          Math.max(0, window.innerWidth - Math.min(bounds.width, window.innerWidth))
        );
        const top = THREE.MathUtils.clamp(
          savedPosition.top,
          0,
          Math.max(0, window.innerHeight - Math.min(handleBounds.height, window.innerHeight))
        );
        panel.style.left = `${left}px`;
        panel.style.top = `${top}px`;
        savedPosition.left = left;
        savedPosition.top = top;
        return;
      }
      restorePosition();
    },
    getPosition() {
      return savedPosition;
    }
  };
}

const propertyPanelMovement = makePanelMovable($('panel'), $('panel').querySelector('.panel-titlebar'));
const toolSidebarMovement = makePanelMovable($('ribbonToolsFlyout'), $('ribbonToolsFlyout').querySelector('.ribbon-flyout-header'), true);

function positionPanelRestoreButton() {
  const position = propertyPanelMovement.getPosition();
  const restore = $('panelRestore');
  if (!position) {
    restore.style.position = '';
    restore.style.left = '';
    restore.style.top = '';
    restore.style.right = '';
    restore.style.bottom = '';
    return;
  }
  restore.style.position = 'fixed';
  restore.style.left = `${position.left}px`;
  restore.style.top = `${position.top}px`;
  restore.style.right = 'auto';
  restore.style.bottom = 'auto';
}

window.addEventListener('resize', () => {
  propertyPanelMovement.constrainPosition();
  toolSidebarMovement.constrainPosition();
  positionPanelRestoreButton();
});

function updatePanelWindowControls() {
  const panel = $('panel');
  const minimized = panel.classList.contains('minimized');
  const maximized = panel.classList.contains('maximized');
  const minimize = $('panelMinimize');
  const maximize = $('panelMaximize');
  minimize.setAttribute('aria-expanded', String(!minimized));
  minimize.setAttribute('aria-label', minimized ? 'Restaurar panel' : 'Minimizar panel');
  minimize.title = minimized ? 'Restaurar' : 'Minimizar';
  minimize.textContent = minimized ? '□' : '−';
  maximize.setAttribute('aria-pressed', String(maximized));
  maximize.setAttribute('aria-label', maximized ? 'Restaurar tamaño del panel' : 'Maximizar panel');
  maximize.title = maximized ? 'Restaurar tamaño' : 'Maximizar';
  maximize.textContent = maximized ? '❐' : '□';
}

$('panelMinimize').addEventListener('click', () => {
  const panel = $('panel');
  const minimized = panel.classList.toggle('minimized');
  if (minimized && panel.classList.contains('maximized')) {
    panel.classList.remove('maximized');
    propertyPanelMovement.restorePosition();
  }
  updatePanelWindowControls();
});
$('panelMaximize').addEventListener('click', () => {
  const panel = $('panel');
  const maximized = !panel.classList.contains('maximized');
  if (maximized) propertyPanelMovement.suspendPosition();
  panel.classList.toggle('maximized', maximized);
  panel.classList.remove('minimized');
  if (!maximized) propertyPanelMovement.restorePosition();
  updatePanelWindowControls();
  if (maximized) $('panelContent').scrollTop = 0;
});
$('panelClose').addEventListener('click', () => {
  $('panel').hidden = true;
  $('panelRestore').hidden = false;
  $('panelRestore').setAttribute('aria-expanded', 'false');
  positionPanelRestoreButton();
});
$('panelRestore').addEventListener('click', () => {
  $('panel').hidden = false;
  $('panelRestore').hidden = true;
  $('panelRestore').setAttribute('aria-expanded', 'true');
  $('panelMinimize').focus();
});
updatePanelWindowControls();

function bindToolbarButton(id, action) {
  const element = $(id);
  if (element) element.addEventListener('click', action);
}
function setToolbarButtonState(id, pressed) {
  const button = $(id);
  if (!button) return;
  button.classList.toggle('active', pressed);
  button.setAttribute('aria-pressed', String(pressed));
}
function toggleToolbarCheckbox(checkboxId) {
  const checkbox = $(checkboxId);
  setControlWithHistory(checkbox, String(!checkbox.checked));
}
const ribbonFlyoutControls = [
  { flyoutId: 'ribbonDataFlyout', buttonId: 'hudLoad' },
  { flyoutId: 'ribbonRouteFlyout', buttonId: 'hudRouteSettings' }
];
function closeRibbonFlyouts() {
  ribbonFlyoutControls.forEach(({ flyoutId, buttonId }) => {
    $(flyoutId).hidden = true;
    $(buttonId).setAttribute('aria-expanded', 'false');
  });
}
function setToolspaceOpen(open) {
  $('toolspacePanel').hidden = !open;
  $('toolspaceToggle').setAttribute('aria-expanded', String(open));
  if (!open) $('toolspaceToggle').classList.remove('is-current');
  document.body.classList.toggle('toolspace-open', open);
  if (open) renderToolspace();
  else $('toolspaceToggle').focus();
}

function toolspaceToken(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80) || 'elemento';
}

function getSurfaceToolspaceKey(mesh) {
  if (!mesh?.geometry) return 'surface:unknown';
  if (mesh.userData.toolspaceKey) return mesh.userData.toolspaceKey;
  const position = mesh.geometry.attributes.position;
  let hash = 2166136261;
  if (position?.count) {
    const sampleCount = Math.min(64, position.count);
    for (let sample = 0; sample < sampleCount; sample++) {
      const index = Math.floor(sample * (position.count - 1) / Math.max(1, sampleCount - 1));
      [position.getX(index), position.getY(index), position.getZ(index)].forEach(value => {
        const encoded = Math.round(value * 100);
        hash = Math.imul(hash ^ encoded, 16777619);
      });
    }
  }
  const baseKey = `surface:v2:${toolspaceToken(mesh.name)}:` +
    `${position?.count || 0}:${(hash >>> 0).toString(36)}`;
  const occupiedKeys = new Set(
    [terrainMesh, ...retainedTerrainMeshes]
      .filter(other => other && other !== mesh)
      .map(other => other.userData?.toolspaceKey)
      .filter(Boolean)
  );
  let key = baseKey;
  let suffix = 2;
  while (occupiedKeys.has(key)) key = `${baseKey}:${suffix++}`;
  mesh.userData.toolspaceKey = key;
  return key;
}

function getAlignmentToolspaceKey(alignment = activeAlignment) {
  return `alignment:${toolspaceToken(alignment?.name || 'Alineamiento activo')}`;
}

function renderActiveBaselineSelector() {
  const control = $('activeBaselineControl');
  const select = $('activeBaselineSelect');
  if (!control || !select) return;
  const records = corridorBaselines.filter(record => record.alignment);
  control.hidden = records.length === 0;
  select.replaceChildren();
  records.forEach((record, index) => {
    const option = document.createElement('option');
    option.value = record.key;
    option.textContent = record.alignment.name || `Alineamiento ${index + 1}`;
    select.append(option);
  });
  select.value = activeElementBaselineKey || records[0]?.key || '';
}

function getProfileToolspaceKey(profile) {
  if (!profile || typeof profile !== 'object') return 'profile:unknown';
  if (toolspaceProfileKeys.has(profile)) return toolspaceProfileKeys.get(profile);
  let hash = 2166136261;
  (profile.points || []).forEach(point => {
    [point.station, point.elev].forEach(value => {
      const encoded = Math.round((Number(value) || 0) * 100);
      hash = Math.imul(hash ^ encoded, 16777619);
    });
  });
  const key = `profile:${toolspaceToken(profile.name || 'Perfil')}:` +
    `${profile.points?.length || 0}:${(hash >>> 0).toString(36)}`;
  toolspaceProfileKeys.set(profile, key);
  return key;
}

function corridorComponentToolspaceKey(componentKey, label) {
  const cleanLabel = String(label || 'Componente')
    .replace(/^(?:Link|Point|Shape):\s*/i, '').trim();
  return `corridor-component:${toolspaceToken(componentKey)}:${toolspaceToken(cleanLabel)}`;
}

function isToolspaceEntryHidden(key) {
  return Boolean(key && toolspaceStyleOverrides.get(key) === 'none');
}

function getToolspaceStyleLabel(style) {
  const labels = {
    default: 'estilo del dibujo',
    realistic: 'Realista',
    elevation: 'Colores por elevación',
    triangles: 'Malla / Wireframe',
    contours: 'Curvas de nivel'
  };
  return labels[style] || naturalTerrainMaterialStyles.get(style)?.label || '';
}

function populateNaturalTerrainMaterialOptions() {
  const options = $('surfaceNaturalMaterialOptions');
  if (!options) return;
  naturalTerrainMaterialStyles.forEach((preset, value) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = preset.label;
    options.append(option);
  });
}

function applyToolspaceVisibilityOverrides(updateCorridor = true) {
  [terrainMesh, ...retainedTerrainMeshes].filter(Boolean).forEach(mesh => {
    getSurfaceToolspaceKey(mesh);
    if (mesh !== corridorMesh) mesh.visible = !isToolspaceEntryHidden(mesh.userData.toolspaceKey);
  });
  surveyPointsRoot.visible = !isToolspaceEntryHidden('survey-points:all');
  surveyPointGroups.forEach(group => {
    group.object.visible = !isToolspaceEntryHidden(group.key);
    if (group.labelRoot) group.labelRoot.visible = !isToolspaceEntryHidden(group.key);
  });
  if (surveyPointSelectionMesh?.userData?.surveyPointGroupKey) {
    surveyPointSelectionMesh.visible =
      !isToolspaceEntryHidden(surveyPointSelectionMesh.userData.surveyPointGroupKey);
  }
  if ($('chkShowAlign')) {
    importedAlignmentLines.forEach(line => {
      line.visible = $('chkShowAlign').checked;
    });
    drive.setShowLine(
      $('chkShowAlign').checked && !isToolspaceEntryHidden(getAlignmentToolspaceKey())
    );
  }
  if (alignmentLabelRoot) {
    alignmentLabelRoot.visible =
      Boolean($('chkShowAlign')?.checked) &&
      !isToolspaceEntryHidden(getAlignmentToolspaceKey());
  }
  const profileCanvas = $('profileCanvas');
  if (profileCanvas) {
    profileCanvas.hidden = Boolean(
      currentProfile && isToolspaceEntryHidden(getProfileToolspaceKey(currentProfile))
    );
  }
  placedSceneModels.forEach(({ object, key }) => {
    object.visible = !isToolspaceEntryHidden(key);
  });
  if (corridorFrequencySourceSurface) corridorFrequencySourceSurface.visible = false;
  if (updateCorridor) updateCorridorVisibility(false);
}

function setToolspaceEntryStyle(entry, style) {
  const isSurfaceStyle = entry.kind === 'surface' &&
    ['realistic', 'elevation', 'triangles', 'contours'].includes(style);
  const isNaturalMaterialStyle = entry.kind === 'surface' &&
    naturalTerrainMaterialStyles.has(style);
  if (style !== 'default' && style !== 'none' && !isSurfaceStyle && !isNaturalMaterialStyle) {
    throw new Error(`Estilo de Toolspace no válido: ${style}`);
  }
  if (style === 'default') toolspaceStyleOverrides.delete(entry.key);
  else toolspaceStyleOverrides.set(entry.key, style);

  if (entry.kind === 'surface') {
    if (satelliteOverlay?.mesh === entry.object) restoreSatelliteOverlay();
    applySurfaceRenderingSettings();
    setViewportVisualStyle(activeVisualStyle);
  }
  applyToolspaceVisibilityOverrides();
  renderToolspace();
  setStatus(style === 'none'
    ? `"${entry.label}" oculto con Sin Estilo.`
    : style === 'default'
      ? `Se restauró el ${getToolspaceStyleLabel(style)} para "${entry.label}".`
      : `Se aplicó ${getToolspaceStyleLabel(style)} a "${entry.label}".`);
}

function removeToolspaceSurface(entry) {
  const mesh = entry.object;
  const isActiveSurface = mesh === terrainMesh;
  if (entry.kind !== 'surface' || !mesh ||
    (!isActiveSurface && !retainedTerrainMeshes.has(mesh))) {
    setStatus('No se pudo eliminar: la superficie ya no está cargada.');
    return;
  }
  if (!window.confirm(`¿Eliminar la superficie "${entry.label}" de la escena?`)) return;

  if (satelliteOverlay?.mesh === mesh) {
    satelliteRequestId++;
    restoreSatelliteOverlay();
  }
  if (isActiveSurface) disposeCorridorGapUnderlay();
  if (selectedObject === mesh) clearSelection();

  const grid = mesh.userData.toolspaceGrid;
  if (grid) {
    scene.remove(grid);
    grid.geometry?.dispose();
    if (Array.isArray(grid.material)) grid.material.forEach(material => material.dispose());
    else grid.material?.dispose();
    retainedTerrainGrids.delete(grid);
    if (terrainGrid === grid) terrainGrid = null;
    delete mesh.userData.toolspaceGrid;
  }

  if (mesh === corridorMesh) {
    (mesh.userData.lines || []).forEach(line => {
      scene.remove(line);
      line.geometry?.dispose();
      if (Array.isArray(line.material)) line.material.forEach(material => material.dispose());
      else line.material?.dispose();
    });
    corridorMesh = null;
    window.corridorMesh = null;
  }

  scene.remove(mesh);
  if (mesh.userData.untrimmedGeometry &&
    mesh.userData.untrimmedGeometry !== mesh.geometry) {
    mesh.userData.untrimmedGeometry.dispose();
  }
  mesh.geometry?.dispose();
  if (Array.isArray(mesh.material)) mesh.material.forEach(material => material.dispose());
  else mesh.material?.dispose();
  retainedTerrainMeshes.delete(mesh);
  terrainSamplers.delete(mesh);
  toolspaceStyleOverrides.delete(entry.key);
  toolspaceLockedEntries.delete(entry.key);
  if (selectedToolspaceKey === entry.key) selectedToolspaceKey = null;

  if (isActiveSurface) {
    const fallback = Array.from(retainedTerrainMeshes).pop() || null;
    terrainMesh = fallback;
    if (fallback) {
      retainedTerrainMeshes.delete(fallback);
      terrainGrid = fallback.userData.toolspaceGrid || null;
      if (terrainGrid) {
        retainedTerrainGrids.delete(terrainGrid);
        terrainGrid.visible = !fallback.userData.source &&
          !/corredor|corridor/i.test(fallback.name || '');
      }
      hasImportedSurface = Boolean(fallback.userData.toolspaceImported);
      getTerrainHeight = terrainSamplers.get(fallback) || (() => 0);
    } else {
      terrainGrid = null;
      hasImportedSurface = false;
      getTerrainHeight = () => 0;
    }
  }

  applySurfaceRenderingSettings();
  setViewportVisualStyle(activeVisualStyle);
  applyToolspaceVisibilityOverrides();
  renderToolspace();
  setStatus(`Superficie "${entry.label}" eliminada.`);
}

function removeToolspaceSceneModel(entry) {
  const index = placedSceneModels.findIndex(model => model.key === entry.key);
  if (index < 0) {
    setStatus(`No se pudo quitar "${entry.label}": el modelo ya no está en la escena.`);
    return;
  }
  const [placed] = placedSceneModels.splice(index, 1);
  if (selectedObject === placed.object ||
    placed.object.getObjectById(selectedObject?.id) === selectedObject) {
    clearSelection();
  }
  scene.remove(placed.object);
  toolspaceStyleOverrides.delete(entry.key);
  toolspaceLockedEntries.delete(entry.key);
  if (selectedToolspaceKey === entry.key) selectedToolspaceKey = null;
  renderToolspace();
  setStatus(`"${entry.label}" quitado de la escena.`);
}

function regionFrequencySummary(region) {
  const stations = Array.isArray(region.stations) ? region.stations : [];
  const intervals = stations
    .slice(1)
    .map((station, index) => station - stations[index])
    .filter(interval => Number.isFinite(interval) && interval > 1e-4)
    .sort((a, b) => a - b);
  if (!intervals.length) return 'No calculable';
  const middle = Math.floor(intervals.length / 2);
  const median = intervals.length % 2
    ? intervals[middle]
    : (intervals[middle - 1] + intervals[middle]) / 2;
  const minimum = intervals[0];
  const maximum = intervals[intervals.length - 1];
  if (maximum - minimum <= 0.01) return `Cada ${median.toFixed(2)} m`;
  return `Mediana ${median.toFixed(2)} m · rango ${minimum.toFixed(2)}–${maximum.toFixed(2)} m`;
}

function openCorridorPresentationControls() {
  closeCorridorProperties();
  if ($('ribbonRouteFlyout').hidden) $('hudRouteSettings').click();
  const componentDetails = $('corridorComponentDetails');
  if (componentDetails) componentDetails.open = true;
  const search = $('corridorComponentSearch');
  search?.focus();
  search?.scrollIntoView({ block: 'nearest' });
}

function openCorridorProperties(entry) {
  if (entry.kind !== 'corridor') return;
  activeCorridorPropertiesEntry = entry;
  $('corridorPropertiesName').textContent = entry.label;
  const rows = $('corridorPropertiesRows');
  const metrics = $('corridorPropertiesMetrics');
  const profileControls = $('corridorBaselineProfileControls');
  rows.replaceChildren();
  metrics.replaceChildren();
  profileControls.replaceChildren();

  const baselineRecords = (entry.baselines || []).filter(record => record.alignment);
  const allRegions = baselineRecords.flatMap(record => record.regions || []);
  const surfaceNames = new Set(allRegions.flatMap(region => region.surfaceNames || []));
  const pointCodes = new Set(allRegions.flatMap(region => region.pointCodes || []));
  const startStation = allRegions.reduce(
    (minimum, region) => Math.min(minimum, region.startStation),
    Infinity
  );
  const endStation = allRegions.reduce(
    (maximum, region) => Math.max(maximum, region.endStation),
    -Infinity
  );
  const metricValues = [
    { label: 'Baselines', value: baselineRecords.length },
    {
      label: 'Secciones importadas',
      value: allRegions.reduce((count, region) => count + region.sectionCount, 0)
    },
    { label: 'Componentes identificados', value: surfaceNames.size + pointCodes.size },
    {
      label: 'PK disponible',
      value: Number.isFinite(startStation) && Number.isFinite(endStation)
        ? `${formatStationValue(startStation)}–${formatStationValue(endStation)}`
        : 'No disponible'
    }
  ];
  metricValues.forEach(metric => {
    const card = document.createElement('div');
    card.className = 'corridor-properties-metric';
    const value = document.createElement('strong');
    value.textContent = String(metric.value);
    const label = document.createElement('span');
    label.textContent = metric.label;
    card.append(value, label);
    metrics.append(card);
  });

  baselineRecords.forEach((baseline, baselineIndex) => {
    const { alignment, regions } = baseline;
    const baselineKey = baseline.key || corridorBaselineKey(alignment, '', baselineIndex);
    const profileRow = document.createElement('div');
    profileRow.className = 'corridor-baseline-profile-row';
    const profileLabel = document.createElement('label');
    profileLabel.textContent = alignment.name || `Baseline ${baselineIndex + 1}`;
    const profileSelect = document.createElement('select');
    profileSelect.setAttribute(
      'aria-label',
      `Perfil vertical de referencia para ${alignment.name || `baseline ${baselineIndex + 1}`}`
    );
    const automaticOption = document.createElement('option');
    automaticOption.value = '';
    automaticOption.textContent = 'Automático (criterio actual del visor)';
    profileSelect.append(automaticOption);
    const profiles = (alignment.profiles || []).filter(profile =>
      typeof profile.name === 'string' && profile.name && profile.points?.length >= 2
    );
    profiles.forEach(profile => {
      const option = document.createElement('option');
      option.value = profile.name;
      option.textContent = profile.name;
      profileSelect.append(option);
    });
    const selectedProfileName = corridorReferenceProfileOverrides.get(baselineKey);
    profileSelect.value = profiles.some(profile => profile.name === selectedProfileName)
      ? selectedProfileName
      : '';
    profileSelect.disabled = profiles.length === 0;
    profileSelect.addEventListener('change', () => {
      profileSelect.disabled = true;
      applyCorridorBaselineProfileSelection(baseline, profileSelect.value).catch(error => {
        console.error('No se pudo aplicar el perfil vertical del baseline.', error);
        setStatus(`No se pudo aplicar el perfil de ${alignment.name}: ${error.message}`);
      }).finally(() => {
        profileSelect.disabled = profiles.length === 0;
      });
    });
    profileRow.append(profileLabel, profileSelect);
    profileControls.append(profileRow);

    (regions || []).forEach(region => {
      const row = document.createElement('tr');
      const componentCell = document.createElement('td');
      const componentDetails = document.createElement('details');
      componentDetails.className = 'corridor-properties-components';
      const componentSummary = document.createElement('summary');
      const regionSurfaces = region.surfaceNames || [];
      const regionCodes = region.pointCodes || [];
      componentSummary.textContent =
        `${regionSurfaces.length} superficies · ${regionCodes.length} códigos`;
      componentDetails.append(componentSummary);
      [
        { label: 'Superficies', values: regionSurfaces },
        { label: 'Códigos de puntos', values: regionCodes }
      ].forEach(group => {
        if (!group.values.length) return;
        const groupRow = document.createElement('div');
        groupRow.className = 'corridor-properties-component-group';
        const groupLabel = document.createElement('strong');
        groupLabel.textContent = group.label;
        const chips = document.createElement('div');
        chips.className = 'corridor-properties-component-chips';
        group.values.forEach(item => {
          const chip = document.createElement('span');
          chip.className = 'corridor-properties-component-chip';
          chip.textContent = item;
          chips.append(chip);
        });
        groupRow.append(groupLabel, chips);
        componentDetails.append(groupRow);
      });
      componentCell.append(componentDetails);

      const targetNames = Array.isArray(alignment.targets) && alignment.targets.length
        ? alignment.targets.map(target => String(target)).join(', ')
        : 'No exportados en LandXML';
      const values = [
        alignment.name || 'Baseline',
        region.label,
        formatStationValue(region.startStation),
        formatStationValue(region.endStation),
        region.sectionCount,
        regionFrequencySummary(region),
        targetNames
      ];
      values.forEach((value, index) => {
        const cell = document.createElement('td');
        cell.textContent = value;
        row.append(cell);
      });
      row.insertBefore(componentCell, row.children[2]);

      const proposalCell = document.createElement('td');
      const proposalField = document.createElement('label');
      proposalField.className = 'corridor-frequency-proposal';
      const proposalInput = document.createElement('input');
      proposalInput.type = 'number';
      proposalInput.min = '0.01';
      proposalInput.max = '1000';
      proposalInput.step = '0.01';
      proposalInput.placeholder = 'Sin definir';
      proposalInput.value = corridorFrequencyProposals.has(baselineKey)
        ? String(corridorFrequencyProposals.get(baselineKey))
        : '';
      proposalInput.setAttribute(
        'aria-label',
        `Frecuencia 3D para ${alignment.name || 'Baseline'} en metros`
      );
      proposalInput.addEventListener('input', () => proposalInput.setCustomValidity(''));
      proposalInput.addEventListener('change', () => {
        const oldValue = corridorFrequencyProposals.get(baselineKey);
        if (!proposalInput.value.trim()) {
          if (!Number.isFinite(oldValue)) return;
          corridorFrequencyProposals.delete(baselineKey);
          corridorFrequencyRenderCache.delete(alignment);
          rebuildCorridorFrequencyPresentation(baseline).catch(error => {
            console.error('No se pudo restaurar la geometría del corredor.', error);
            setStatus(`No se pudo restaurar el corredor: ${error.message}`);
          });
          return;
        }
        const value = proposalInput.valueAsNumber;
        if (!proposalInput.checkValidity() || !Number.isFinite(value) ||
            value < 0.01 || value > 1000) {
          proposalInput.setCustomValidity('Ingresa una frecuencia entre 0,01 y 1000 m.');
          proposalInput.reportValidity();
          proposalInput.value = Number.isFinite(oldValue) ? String(oldValue) : '';
          proposalInput.setCustomValidity('');
          return;
        }
        if (value === oldValue) return;
        corridorFrequencyProposals.set(baselineKey, value);
        corridorFrequencyRenderCache.delete(alignment);
        try {
          corridorDisplayAlignment(alignment);
        } catch (error) {
          if (Number.isFinite(oldValue)) corridorFrequencyProposals.set(baselineKey, oldValue);
          else corridorFrequencyProposals.delete(baselineKey);
          corridorFrequencyRenderCache.delete(alignment);
          if (!(error instanceof RangeError)) throw error;
          proposalInput.setCustomValidity(error.message);
          proposalInput.reportValidity();
          proposalInput.value = Number.isFinite(oldValue) ? String(oldValue) : '';
          proposalInput.setCustomValidity('');
          return;
        }
        rebuildCorridorFrequencyPresentation(baseline).catch(error => {
          console.error('No se pudo regenerar la geometría del corredor.', error);
          setStatus(`No se pudo regenerar el corredor: ${error.message}`);
        });
      });
      const unit = document.createElement('span');
      unit.textContent = 'm';
      proposalField.append(proposalInput, unit);
      proposalCell.append(proposalField);
      row.insertBefore(proposalCell, row.lastElementChild);
      rows.append(row);
    });
  });

  if (!rows.childElementCount) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 9;
    cell.className = 'corridor-properties-empty';
    cell.textContent = 'No hay secciones transversales suficientes para calcular el tramo y la frecuencia.';
    row.append(cell);
    rows.append(row);
  }
  $('corridorPropertiesSummary').textContent =
    `${baselineRecords.length} baselines · vista inicial con todas las secciones importadas; frecuencia 3D opcional`;
  $('corridorPropertiesDialog').showModal();
  $('corridorPropertiesClose').focus();
}

function closeCorridorProperties() {
  const dialog = $('corridorPropertiesDialog');
  if (dialog.open) dialog.close();
}

function openSurfaceProperties(entry) {
  if (entry.kind !== 'surface' || !entry.isTin) return;
  activeSurfacePropertiesEntry = entry;
  $('surfacePropertiesName').textContent = entry.label;
  $('surfacePropertiesStyle').value = toolspaceStyleOverrides.has(entry.key)
    ? toolspaceStyleOverrides.get(entry.key)
    : 'default';
  $('surfacePropertiesContourInterval').value = String(
    surfaceContourIntervals.get(entry.key) || surfaceContourInterval
  );
  $('surfacePropertiesDialog').showModal();
  $('surfacePropertiesStyle').focus();
}

function closeSurfaceProperties() {
  const dialog = $('surfacePropertiesDialog');
  if (dialog.open) dialog.close();
}

function closeToolspaceContextMenu() {
  const menu = $('toolspaceContextMenu');
  if (menu) menu.hidden = true;
}

function isToolspaceEntryLocked(entry) {
  return Boolean(entry?.key && toolspaceLockedEntries.has(entry.key));
}

function getToolspaceEntryLockTarget(entry) {
  if (entry.object) return entry.object;
  return entry.kind === 'alignment' &&
    entry.key === getAlignmentToolspaceKey(activeAlignment)
    ? drive.line
    : null;
}

function isToolspaceObjectLocked(object) {
  if (!object) return false;
  for (let current = object; current; current = current.parent) {
    const ownerKey = current.userData?.toolspaceOwnerKey;
    if (ownerKey && toolspaceLockedEntries.has(ownerKey)) return true;
  }
  for (const lockedObject of toolspaceLockedEntries.values()) {
    if (!lockedObject) continue;
    if (lockedObject === object ||
      lockedObject.getObjectById(object.id) === object ||
      object.getObjectById(lockedObject.id) === lockedObject) return true;
  }
  return false;
}

function setToolspaceEntryLocked(entry, locked) {
  if (!entry.key) {
    setStatus('No se puede cambiar el bloqueo de este elemento.');
    return;
  }
  if (locked) {
    toolspaceLockedEntries.set(entry.key, getToolspaceEntryLockTarget(entry));
    if (isToolspaceObjectLocked(selectedObject)) clearSelection();
    if (selectedToolspaceKey === entry.key) selectedToolspaceKey = null;
  } else {
    toolspaceLockedEntries.delete(entry.key);
  }
  renderToolspace();
  setStatus(`"${entry.label}" ${locked ? 'bloqueado' : 'desbloqueado'}.`);
}

function getToolspaceEntryBounds(entry) {
  if (entry.object) {
    const bounds = new THREE.Box3().setFromObject(entry.object);
    return bounds.isEmpty() ? null : bounds;
  }
  if (entry.kind === 'alignment' && entry.path?.length > 1) {
    const bounds = new THREE.Box3();
    entry.path.forEach(point => bounds.expandByPoint(
      new THREE.Vector3(point.x, point.y, point.z)
    ));
    return bounds.isEmpty() ? null : bounds;
  }
  return null;
}

function selectToolspaceEntry(entry) {
  if (isToolspaceEntryLocked(entry)) {
    setStatus(`"${entry.label}" está bloqueado. Desbloquéalo para seleccionarlo.`);
    return;
  }
  selectedToolspaceKey = entry.key || null;
  if (entry.kind === 'alignment' && entry.baseline?.key) {
    selectCorridorBaseline(entry.baseline);
    return;
  }
  const selectionObject = getToolspaceEntryLockTarget(entry);
  if (selectionObject) {
    enableOrbitMode(true);
    selectObject(selectionObject);
    renderToolspace();
    setStatus(`"${entry.label}" seleccionado.`);
    return;
  }
  if (entry.kind === 'profile') {
    $('profileCanvas')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  setStatus(`"${entry.label}" seleccionado en Toolspace.`);
  renderToolspace();
}

function zoomToToolspaceEntry(entry) {
  finishCameraHistoryAction();
  const before = captureCameraHistoryState();
  previousZoomState = before;
  if (entry.object) {
    enableOrbitMode(true);
    fitCameraToObject(entry.object);
    recordCameraHistoryAction(`Zoom a ${entry.label}`, before);
    setStatus(`Zoom a "${entry.label}".`);
    return;
  }
  const bounds = getToolspaceEntryBounds(entry);
  if (bounds) {
    enableOrbitMode(true);
    fitCameraToBox(bounds);
    recordCameraHistoryAction(`Zoom a ${entry.label}`, before);
    setStatus(`Zoom a "${entry.label}".`);
  }
}

function panToToolspaceEntry(entry) {
  const bounds = getToolspaceEntryBounds(entry);
  if (!bounds) return;
  finishCameraHistoryAction();
  const before = captureCameraHistoryState();
  const target = bounds.getCenter(new THREE.Vector3());
  enableOrbitMode(true);
  camera.position.add(target.clone().sub(orbitControls.target));
  orbitControls.target.copy(target);
  orbitControls.update();
  recordCameraHistoryAction(`Desplazar a ${entry.label}`, before);
  setStatus(`Desplazado a "${entry.label}".`);
}

function showToolspaceContextMenu(event, entry) {
  event.preventDefault();
  const menu = $('toolspaceContextMenu');
  if (!menu) return;
  menu.replaceChildren();
  const locked = isToolspaceEntryLocked(entry);
  const canZoomOrPan = Boolean(entry.object) ||
    (entry.kind === 'alignment' && entry.path?.length > 1);

  const addItem = (label, action, options = {}) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', options.radio ? 'menuitemradio' : 'menuitem');
    if (options.radio) button.setAttribute('aria-checked', String(Boolean(options.checked)));
    if (options.danger) button.classList.add('is-danger');
    button.disabled = Boolean(options.disabled);
    button.textContent = label;
    button.addEventListener('click', () => {
      closeToolspaceContextMenu();
      action();
    });
    menu.append(button);
    return button;
  };
  const addSeparator = () => {
    const separator = document.createElement('div');
    separator.className = 'toolspace-context-separator';
    separator.setAttribute('role', 'separator');
    menu.append(separator);
  };
  const addHeading = text => {
    const heading = document.createElement('div');
    heading.className = 'toolspace-context-heading';
    heading.textContent = text;
    menu.append(heading);
  };

  if (entry.kind === 'point-category') {
    addItem('Importar puntos...', importSurveyPointsFromToolspace, { disabled: locked });
    addItem('Estilos de puntos...', () => openSurveyPointStyleDialog(null, true), {
      disabled: !surveyPointGroups.length || locked
    });
    addItem('Exportar todos los puntos...', () => exportSurveyPointGroups(), {
      disabled: !surveyPointGroups.length
    });
    addItem('Editar puntos...', () => openSurveyPointEditor(), {
      disabled: !surveyPointGroups.length || locked
    });
    addSeparator();
  } else if (entry.kind === 'point-group') {
    addItem('Crear superficie TIN desde este grupo', () =>
      createSurveyTinFromPointGroups([entry.group]), { disabled: locked });
    addItem('Importar puntos...', importSurveyPointsFromToolspace, { disabled: locked });
    addItem('Estilos de puntos...', () => openSurveyPointStyleDialog(entry.group), {
      disabled: !entry.group?.points.length || locked
    });
    addItem('Exportar este grupo...', () => exportSurveyPointGroups([entry.group]), {
      disabled: !entry.group?.points.length
    });
    addItem('Editar este grupo...', () => openSurveyPointEditor(entry.group), {
      disabled: !entry.group?.points.length || locked
    });
    addSeparator();
  } else if (entry.kind === 'point-summary') {
    addItem('Crear superficie TIN desde todos los grupos', () =>
      createSurveyTinFromPointGroups(), { disabled: locked });
    addItem('Importar puntos...', importSurveyPointsFromToolspace, { disabled: locked });
    addItem('Estilos de puntos...', () => openSurveyPointStyleDialog(null, true), {
      disabled: !surveyPointGroups.length || locked
    });
    addItem('Exportar todos los puntos...', () => exportSurveyPointGroups(), {
      disabled: !surveyPointGroups.length
    });
    addItem('Editar puntos...', () => openSurveyPointEditor(), {
      disabled: !surveyPointGroups.length || locked
    });
    addSeparator();
  }
  if (entry.kind === 'alignment') {
    addItem('Estilos de alineamiento...', () => openAlignmentStyleDialog(entry.key), {
      disabled: locked
    });
    addSeparator();
  }
  if (entry.kind === 'corridor') {
    addItem('Propiedades del corredor', () => openCorridorProperties(entry), { disabled: locked });
    addSeparator();
  }
  addItem('Seleccionar', () => selectToolspaceEntry(entry), { disabled: locked });
  addItem('Zoom a', () => zoomToToolspaceEntry(entry), { disabled: !canZoomOrPan });
  addItem('Desplazar a', () => panToToolspaceEntry(entry), { disabled: !canZoomOrPan });
  addSeparator();
  addItem('Bloquear', () => setToolspaceEntryLocked(entry, true), { disabled: locked });
  addItem('Desbloquear', () => setToolspaceEntryLocked(entry, false), { disabled: !locked });
  addSeparator();
  if (entry.kind === 'surface' && entry.isTin) {
    addItem('Propiedades de Superficie', () => openSurfaceProperties(entry), { disabled: locked });
    addSeparator();
    const labels = {
      realistic: 'Realista',
      elevation: 'Colores por elevación',
      triangles: 'Malla / Wireframe',
      contours: 'Curvas de nivel'
    };
    const selectedStyle = toolspaceStyleOverrides.get(entry.key) || activeSurfaceStyle;
    addHeading('Estilo de superficie');
    Object.entries(labels).forEach(([style, label]) => {
      addItem(label, () => setToolspaceEntryStyle(entry, style), {
        radio: true,
        checked: selectedStyle === style,
        disabled: locked
      });
    });
    addSeparator();
  }
  addItem('Sin Estilo', () => setToolspaceEntryStyle(entry, 'none'), {
    disabled: locked || isToolspaceEntryHidden(entry.key)
  });
  addItem('Restaurar estilo', () => setToolspaceEntryStyle(entry, 'default'), {
    disabled: locked || !toolspaceStyleOverrides.has(entry.key)
  });
  if (entry.kind === 'surface') {
    addSeparator();
    addItem('Eliminar', () => removeToolspaceSurface(entry), { danger: true, disabled: locked });
  }
  if (entry.kind === 'scene-model') {
    addSeparator();
    addItem('Quitar de la escena', () => removeToolspaceSceneModel(entry), {
      danger: true,
      disabled: locked
    });
  }

  menu.hidden = false;
  const left = Math.max(8, Math.min(event.clientX, window.innerWidth - menu.offsetWidth - 8));
  const top = Math.max(8, Math.min(event.clientY, window.innerHeight - menu.offsetHeight - 8));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  menu.querySelector('button:not(:disabled)')?.focus();
}

function focusToolspaceEntry(entry) {
  if (isToolspaceEntryLocked(entry)) {
    setStatus(`"${entry.label}" está bloqueado. Desbloquéalo desde Toolspace para seleccionarlo.`);
    return;
  }
  if (entry.kind === 'alignment' && entry.baseline?.key) {
    selectCorridorBaseline(entry.baseline);
  }
  if (entry.object) {
    enableOrbitMode(true);
    selectObject(entry.object);
    fitCameraToObject(entry.object);
    setStatus(`Enfocando "${entry.label}".`);
    return;
  }
  if (entry.kind === 'alignment' && entry.path?.length > 1) {
    const bounds = new THREE.Box3();
    entry.path.forEach(point => bounds.expandByPoint(
      new THREE.Vector3(point.x, point.y, point.z)
    ));
    if (!bounds.isEmpty()) {
      enableOrbitMode(true);
      fitCameraToBox(bounds);
      setStatus(`Enfocando alineamiento "${entry.label}".`);
    }
    return;
  }
  if (entry.kind === 'profile') {
    $('profileCanvas')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setStatus(`Perfil "${entry.label}" seleccionado en Toolspace.`);
    return;
  }
  if (entry.kind === 'subassembly') {
    selectedSubassemblyId = entry.id;
    activateRibbonTab($('ribbonTabAssemblies'));
    renderSubassemblyComposer();
  }
}

function renderToolspace() {
  const tree = $('toolspaceTree');
  if (!tree) return;
  renderActiveBaselineSelector();
  const previousOpenState = new Map(
    Array.from(tree.querySelectorAll('.toolspace-category')).map(category => [
      category.dataset.category,
      category.open
    ])
  );
  const surfaces = [terrainMesh, ...Array.from(retainedTerrainMeshes).reverse()]
    .filter((mesh, index, meshes) => mesh && meshes.indexOf(mesh) === index)
    .map(mesh => ({
      label: mesh.name || 'Superficie sin nombre',
      meta: mesh.userData?.pointsOutOfDate
        ? 'TIN desactualizada · recrea la superficie'
        : mesh === terrainMesh ? 'Activa' : 'Conservada',
      icon: '▱',
      kind: 'surface',
      key: getSurfaceToolspaceKey(mesh),
      isTin: /TIN/i.test(String(mesh.userData?.source || '')),
      object: mesh
    }));
  const totalSurveyPoints = surveyPointGroups.reduce(
    (total, group) => total + group.points.length,
    0
  );
  const pointEntries = totalSurveyPoints
    ? [{
      label: 'Puntos topográficos importados',
      meta: `${totalSurveyPoints} puntos · ${surveyPointGroups.length} grupos`,
      icon: '·',
      kind: 'point-summary',
      key: 'survey-points:all',
      object: surveyPointsRoot
    }]
    : [];
  const pointGroupEntries = surveyPointGroups.map(group => ({
    label: group.name,
    meta: `${group.points.length} puntos`,
    icon: '·',
    kind: 'point-group',
    key: group.key,
    object: group.object,
    group
  }));
  const gradingSurfaces = surfaces.filter(surface =>
    surface.object.userData?.isGradingSurface ||
    isGradingSurface({ name: surface.label })
  );
  const baselineRecords = corridorBaselines.length
    ? corridorBaselines
    : activeAlignment
      ? [{
        alignment: activeAlignment,
        path: activePath,
        regions: inferAlignmentRegions(activeAlignment)
      }]
      : activePath.length > 1
        ? [{
          alignment: null,
          path: activePath,
          regions: []
        }]
        : [];
  const alignments = baselineRecords.map((record, index) => {
    const { alignment, path, regions } = record;
    const sectionCount = alignment?.crossSectionsSourceCount ??
      alignment?.crossSections?.length ?? 0;
    const regionSummary = regions.length === 1
      ? '1 tramo LandXML'
      : `${regions.length} tramos LandXML`;
    const sectionSummary = `${sectionCount} ${sectionCount === 1 ? 'sección' : 'secciones'}`;
    const isActive = record.key === activeElementBaselineKey;
    return {
      label: alignment?.name || 'Alineamiento activo',
      meta: `${isActive ? 'Para configurar · ' : ''}${regionSummary} · ${sectionSummary}`,
      kind: 'alignment',
      key: getAlignmentToolspaceKey(alignment || activeAlignment),
      icon: '⌁',
      path,
      regions,
      baseline: record,
      baselineIndex: index,
      isActive
    };
  });
  const profileMap = new Map();
  const addProfileEntry = (profile, label = profile?.name || 'Perfil') => {
    if (!profile?.points?.length) return;
    const key = getProfileToolspaceKey(profile);
    if (profileMap.has(key)) return;
    profileMap.set(key, {
      label,
      meta: `${profile.points.length} puntos`,
      icon: '∿',
      kind: 'profile',
      key,
      profile
    });
  };
  addProfileEntry(currentProfile);
  addProfileEntry(activeAlignment?.externalProfile);
  importedCorridorProfiles.forEach(profile => addProfileEntry(profile));
  corridorBaselines.forEach(({ alignment }) => {
    (alignment.profiles || []).forEach(profile =>
      addProfileEntry(profile, `${alignment.name} · ${profile.name || 'Perfil'}`)
    );
  });
  const corridorFocusMesh = corridorMesh ||
    corridorComponents.find(component => component.mesh?.visible)?.mesh ||
    corridorComponents[0]?.mesh;
  const corridorEntries = corridorMesh || corridorComponents.length
    ? [{
      label: currentRoadwayName || corridorMesh?.name || activeAlignment?.name || 'Corredor general',
      meta: corridorComponents.length
        ? `${corridorBaselines.length || 1} baselines · ${corridorComponents.length} componentes`
        : 'Superficie de corredor',
      icon: '▰',
      kind: 'corridor',
      key: 'corridor:general',
      object: corridorFocusMesh,
      baselines: baselineRecords.filter(record => record.alignment)
    }]
    : [];
  const sourceKindLabels = {
    fileLandXML: 'LandXML',
    fileTerrain: 'Superficie',
    filePoints: 'Puntos topográficos',
    fileAlign: 'Alineamiento',
    fileProfile: 'Perfil',
    fileCorridor: 'Corredor',
    fileModel: 'Modelo 3D'
  };
  const sourceEntries = projectFileMapToList(currentProjectFiles)
    .map(({ key, file }) => ({
      label: file.name || 'Archivo de proyecto',
      meta: sourceKindLabels[key] || 'Fuente'
    }));
  const featureLineEntries = importedFeatureLines.map(line => ({
    label: line.name,
    meta: `${line.userData.properties?.['Numero de vertices'] || 0} vertices`,
    icon: '⌁',
    kind: 'feature-line',
    key: line.userData.toolspaceKey,
    object: line
  }));
  const solidEntries = importedSolids.map(mesh => ({
    label: mesh.name,
    meta: `${mesh.userData.properties?.['Numero de caras'] || 0} caras`,
    icon: '◇',
    kind: 'solid',
    key: mesh.userData.toolspaceKey,
    object: mesh
  }));
  const pipeNetworkEntries = importedPipeNetworks.map(network => ({
    label: network.name,
    meta:
      `${network.userData.properties?.['Numero de tuberias'] || 0} tuberias · ` +
      `${network.userData.properties?.['Numero de estructuras'] || 0} estructuras`,
    icon: '◉',
    kind: 'pipe-network',
    key: network.userData.toolspaceKey,
    object: network
  }));
  const assemblyEntries = subassemblyDefinitions
    .filter(definition => definition.applied)
    .map(definition => ({
      label: definition.name,
      meta: 'Aplicado al corredor',
      kind: 'subassembly',
      key: `subassembly:${toolspaceToken(definition.id)}`,
      id: definition.id,
      icon: '▦'
    }));
  const subassemblyEntries = subassemblyDefinitions.map(definition => ({
    label: definition.name,
    meta: definition.applied ? 'Aplicado' : 'Definición',
    kind: 'subassembly',
    key: `subassembly:${toolspaceToken(definition.id)}`,
    id: definition.id,
    icon: '▦'
  }));
  const sceneModelCategoriesWithEntries = Object.keys(sceneModelCategories)
    .map(key => ({
      key,
      label: sceneModelCategories[key],
      entries: placedSceneModels
        .filter(model => model.asset.category === key)
        .map(model => ({
          label: model.asset.label,
          meta: model.asset.id.startsWith('custom-') ? 'Importado' : 'Biblioteca',
          kind: 'scene-model',
          key: model.key,
          object: model.object,
          icon: key === 'vehicles' ? '▰'
            : key === 'people' ? '♙'
              : key === 'animals' ? '♞'
                : key === 'plants' ? '♧'
                  : '▤'
        }))
    }))
    .filter(category => category.entries.length);
  const categories = [
    { key: 'surfaces', label: 'Superficies', icon: '▱', entries: surfaces, empty: 'No hay superficies cargadas.' },
    { key: 'gradingSurfaces', label: 'Grupos de explanación', icon: '▱', entries: gradingSurfaces, empty: 'No se detectaron explanaciones por nombre en las superficies importadas.' },
    { key: 'points', label: 'Puntos', icon: '·', entries: pointEntries, empty: 'No hay puntos topográficos importados.' },
    { key: 'pointGroups', label: 'Grupos de puntos', icon: '·', entries: pointGroupEntries, empty: 'No hay grupos de puntos cargados.' },
    { key: 'alignments', label: 'Alineamientos', icon: '⌁', entries: alignments, empty: 'No hay alineamientos cargados.' },
    { key: 'featureLines', label: 'Feature Lines', icon: '⌁', entries: featureLineEntries, empty: 'No hay feature lines importadas.' },
    { key: 'solids', label: 'Sólidos', icon: '◇', entries: solidEntries, empty: 'No hay sólidos importados.' },
    { key: 'pipeNetworks', label: 'Pipe Networks', icon: '◉', entries: pipeNetworkEntries, empty: 'No hay redes de tuberías importadas.' },
    { key: 'profiles', label: 'Perfiles', icon: '∿', entries: Array.from(profileMap.values()), empty: 'No hay perfiles cargados.' },
    { key: 'corridors', label: 'Corredores', icon: '▰', entries: corridorEntries, empty: 'No hay componentes de corredor.' },
    ...sceneModelCategoriesWithEntries,
    { key: 'assemblies', label: 'Ensamblajes', icon: '▦', entries: assemblyEntries, empty: 'No hay ensamblajes aplicados.' },
    { key: 'subassemblies', label: 'Subensamblajes', icon: '▦', entries: subassemblyEntries, empty: 'No hay definiciones de subensamblaje.' },
    { key: 'sources', label: 'Archivos fuente', icon: '▤', entries: sourceEntries, empty: 'Carga datos para iniciar el proyecto.' }
  ];
  const searchTerm = $('toolspaceSearch').value.trim().toLocaleLowerCase();
  tree.replaceChildren();
  const root = document.createElement('details');
  root.className = 'toolspace-root';
  root.open = true;
  const rootSummary = document.createElement('summary');
  rootSummary.textContent = currentProjectName || 'Dibujo1';
  const sourceCount = sourceEntries.length;
  const rootCount = document.createElement('span');
  rootCount.className = 'toolspace-count';
  rootCount.textContent = `${sourceCount} fuente${sourceCount === 1 ? '' : 's'}`;
  rootSummary.append(rootCount);
  root.append(rootSummary);

  let visibleEntryCount = 0;
  categories.forEach(category => {
    const matchingEntries = category.entries.filter(entry =>
      `${entry.label} ${entry.meta || ''}`.toLocaleLowerCase().includes(searchTerm)
    );
    if (searchTerm && !category.label.toLocaleLowerCase().includes(searchTerm) &&
      !matchingEntries.length) return;
    const entries = searchTerm && !category.label.toLocaleLowerCase().includes(searchTerm)
      ? matchingEntries
      : category.entries;
    visibleEntryCount += entries.reduce(
      (total, entry) => total + 1 + (entry.regions?.length || 0),
      0
    );
    const node = document.createElement('details');
    node.className = 'toolspace-category';
    node.dataset.category = category.key;
    node.open = searchTerm
      ? true
      : previousOpenState.has(category.key)
        ? previousOpenState.get(category.key)
        : entries.length > 0;
    const summary = document.createElement('summary');
    const label = document.createElement('span');
    label.textContent = category.label;
    const count = document.createElement('span');
    count.className = 'toolspace-count';
    count.textContent = String(category.entries.length);
    summary.append(label, count);
    if (category.key === 'points') {
      const pointsEntry = {
        label: category.label,
        kind: 'point-category',
        key: 'survey-points:all',
        object: surveyPointsRoot
      };
      summary.addEventListener('contextmenu', event =>
        showToolspaceContextMenu(event, pointsEntry)
      );
      summary.addEventListener('keydown', event => {
        if (event.key !== 'ContextMenu' && event.key !== 'Apps' &&
            !(event.shiftKey && event.key === 'F10')) return;
        const bounds = summary.getBoundingClientRect();
        showToolspaceContextMenu({
          preventDefault: () => event.preventDefault(),
          clientX: bounds.left,
          clientY: bounds.bottom
        }, pointsEntry);
      });
    }
    node.append(summary);
    const items = document.createElement('div');
    items.className = 'toolspace-items';
    if (!entries.length) {
      const empty = document.createElement('div');
      empty.className = 'toolspace-empty';
      empty.textContent = category.empty;
      items.append(empty);
    } else {
      entries.forEach(entry => {
        if (category.key === 'sources') {
          const row = document.createElement('div');
          row.className = 'toolspace-source-row';
          const kind = document.createElement('span');
          kind.className = 'toolspace-source-kind';
          kind.textContent = entry.meta;
          const name = document.createElement('span');
          name.className = 'toolspace-source-name';
          name.textContent = entry.label;
          name.title = entry.label;
          row.append(kind, name);
          items.append(row);
          return;
        }
        const locked = isToolspaceEntryLocked(entry);
        if (locked) {
          toolspaceLockedEntries.set(entry.key, getToolspaceEntryLockTarget(entry));
        }
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'toolspace-node';
        row.dataset.toolspaceKey = entry.key || '';
        row.title = locked
          ? `${entry.label} está bloqueado. Usa el menú contextual para desbloquearlo.`
          : entry.kind === 'alignment'
            ? `Seleccionar ${entry.label} para configurar elementos viales`
            : entry.object || entry.kind ? `Enfocar ${entry.label}` : entry.label;
        const override = toolspaceStyleOverrides.get(entry.key);
        const hiddenBySharedCorridor = entry.kind === 'surface' &&
          entry.object === corridorMesh && isToolspaceEntryHidden('corridor:general');
        const shownMeta = override === 'none' || hiddenBySharedCorridor
          ? 'Sin Estilo'
          : getToolspaceStyleLabel(override) || entry.meta || '';
        row.classList.toggle('is-no-style', override === 'none' || hiddenBySharedCorridor);
        row.classList.toggle('is-locked', locked);
        row.classList.toggle('is-selected', selectedToolspaceKey === entry.key);
        const accessibleMeta = locked ? 'Bloqueado' : shownMeta;
        row.setAttribute('aria-label', accessibleMeta
          ? `${entry.label}, ${accessibleMeta}`
          : entry.label);
        const icon = document.createElement('span');
        icon.className = 'toolspace-node-icon';
        icon.textContent = entry.icon || category.icon;
        const name = document.createElement('span');
        name.className = 'toolspace-node-label';
        name.textContent = entry.label;
        const meta = document.createElement('span');
        meta.className = 'toolspace-node-meta';
        meta.textContent = locked ? 'Bloqueado' : shownMeta;
        row.append(icon, name, meta);
        row.disabled = !entry.key && !entry.object && !entry.kind;
        if (!row.disabled) {
          row.addEventListener('click', () => focusToolspaceEntry(entry));
          row.addEventListener('contextmenu', event => showToolspaceContextMenu(event, entry));
          row.addEventListener('keydown', event => {
            if (event.key !== 'ContextMenu' && event.key !== 'Apps' &&
                !(event.shiftKey && event.key === 'F10')) return;
            const bounds = row.getBoundingClientRect();
            showToolspaceContextMenu({
              preventDefault: () => event.preventDefault(),
              clientX: bounds.left,
              clientY: bounds.bottom
            }, entry);
          });
        }
        items.append(row);
        if (entry.regions?.length) {
          const regionList = document.createElement('div');
          regionList.className = 'toolspace-region-list';
          regionList.title = 'LandXML no incluye los límites originales de las regiones Civil 3D.';
          const note = document.createElement('div');
          note.className = 'toolspace-region-note';
          note.textContent = 'Tramos importados · regiones Civil 3D no exportadas';
          regionList.append(note);
          entry.regions.forEach(region => {
            const regionRow = document.createElement('div');
            regionRow.className = 'toolspace-region';
            const name = document.createElement('span');
            name.textContent = region.label;
            const details = document.createElement('span');
            details.textContent = `PK ${formatStationValue(region.startStation)}–${formatStationValue(region.endStation)} · ${region.sectionCount} ${region.sectionCount === 1 ? 'sección' : 'secciones'}`;
            details.title = region.surfaceNames.join(', ');
            regionRow.append(name, details);
            regionList.append(regionRow);
          });
          items.append(regionList);
        }
      });
    }
    node.append(items);
    root.append(node);
  });
  tree.append(root);
  $('toolspaceDrawingName').textContent = currentProjectName || 'Dibujo1';
  $('toolspaceProjectStatus').textContent = sourceCount
    ? `${visibleEntryCount} elementos · Usa Guardar para conservar sus fuentes.`
    : 'Carga datos para empezar un dibujo.';
  $('toolspaceSave').disabled = sourceCount === 0;
  applyToolspaceVisibilityOverrides(false);
}

function setToolSidebarIcon(iconId, symbolId) {
  $(`${iconId}Icon`).setAttribute('href', `assets/icons/tabler-ribbon.svg?v=20261211-6#${symbolId}`);
}
function setToolSidebarOpen(open) {
  const sidebar = $('ribbonToolsFlyout');
  sidebar.hidden = !open;
  sidebar.classList.remove('minimized', 'maximized');
  if (open) toolSidebarMovement.restorePosition();
  document.body.classList.toggle('tool-sidebar-open', open);
  document.body.classList.remove('tool-sidebar-maximized');
  $('toolSidebarMinimize').setAttribute('aria-expanded', String(open));
  $('toolSidebarMinimize').setAttribute('aria-label', open ? 'Minimizar herramientas' : 'Mostrar herramientas');
  $('toolSidebarMinimize').title = open ? 'Minimizar' : 'Mostrar';
  setToolSidebarIcon('toolSidebarMinimize', open ? 'tabler-minus' : 'tabler-layout-sidebar-left-expand');
  $('toolSidebarMaximize').setAttribute('aria-pressed', 'false');
  $('toolSidebarMaximize').setAttribute('aria-label', 'Ampliar panel de herramientas');
  $('toolSidebarMaximize').title = 'Ampliar';
  setToolSidebarIcon('toolSidebarMaximize', 'tabler-arrows-maximize');
  syncCreateToolButtonStates();
}
function toggleToolSidebarMinimized() {
  const sidebar = $('ribbonToolsFlyout');
  const wasMinimized = sidebar.classList.contains('minimized');
  const wasMaximized = sidebar.classList.contains('maximized');
  const minimized = !wasMinimized;
  sidebar.classList.toggle('minimized', minimized);
  sidebar.classList.remove('maximized');
  if (wasMinimized || wasMaximized) toolSidebarMovement.restorePosition();
  if (minimized) toolSidebarMovement.suspendSize();
  document.body.classList.remove('tool-sidebar-maximized');
  $('toolSidebarMinimize').setAttribute('aria-expanded', String(!minimized));
  $('toolSidebarMinimize').setAttribute('aria-label', minimized ? 'Mostrar herramientas' : 'Minimizar herramientas');
  $('toolSidebarMinimize').title = minimized ? 'Mostrar' : 'Minimizar';
  setToolSidebarIcon('toolSidebarMinimize', minimized ? 'tabler-layout-sidebar-left-expand' : 'tabler-minus');
  $('toolSidebarMaximize').setAttribute('aria-pressed', 'false');
  $('toolSidebarMaximize').setAttribute('aria-label', 'Ampliar panel de herramientas');
  $('toolSidebarMaximize').title = 'Ampliar';
}
function toggleToolSidebarMaximized() {
  const sidebar = $('ribbonToolsFlyout');
  const maximized = !sidebar.classList.contains('maximized');
  if (maximized) toolSidebarMovement.suspendPosition();
  sidebar.classList.toggle('maximized', maximized);
  sidebar.classList.remove('minimized');
  if (!maximized) toolSidebarMovement.restorePosition();
  document.body.classList.toggle('tool-sidebar-maximized', maximized);
  $('toolSidebarMinimize').setAttribute('aria-expanded', 'true');
  $('toolSidebarMinimize').setAttribute('aria-label', 'Minimizar herramientas');
  $('toolSidebarMinimize').title = 'Minimizar';
  setToolSidebarIcon('toolSidebarMinimize', 'tabler-minus');
  $('toolSidebarMaximize').setAttribute('aria-pressed', String(maximized));
  $('toolSidebarMaximize').setAttribute('aria-label', maximized ? 'Restaurar ancho del panel de herramientas' : 'Ampliar panel de herramientas');
  $('toolSidebarMaximize').title = maximized ? 'Restaurar ancho' : 'Ampliar';
  setToolSidebarIcon('toolSidebarMaximize', maximized ? 'tabler-arrows-minimize' : 'tabler-arrows-maximize');
}
function toggleRibbonFlyout(flyoutId, buttonId) {
  const shouldOpen = $(flyoutId).hidden;
  closeRibbonFlyouts();
  setToolSidebarOpen(false);
  if (shouldOpen) {
    $(flyoutId).hidden = false;
    $(buttonId).setAttribute('aria-expanded', 'true');
  }
}
const ribbonTabs = Array.from(document.querySelectorAll('#ribbon-tabbar [role="tab"]'));
const workspaceByRibbonTab = {
  ribbonTabCreate: {
    pageId: 'toolPageCreate',
    title: 'Crear · Elementos del modelo',
    description: 'Agrega vegetación, tráfico, elementos de vía, modelos 3D y marcas de vía.'
  },
  ribbonTabAssemblies: {
    pageId: 'toolPageAssemblies',
    title: 'Crear ensamblajes · Subassembly Composer',
    description: 'Crea subensamblajes paramétricos con Points, Links y Shapes.'
  },
  ribbonTabAnalyze: {
    pageId: 'toolPageTerrain',
    title: 'Analizar · Terreno, capas y materiales',
    description: 'Administra la superficie, visualización, componentes y datos del modelo.'
  },
  ribbonTabPresent: {
    pageId: 'toolPageView',
    title: 'Presentar / compartir · Vista y recorrido',
    description: 'Configura los modos de cámara y la ruta para presentar el proyecto.'
  }
};
const createToolDetailsByButton = {
  ribbonOpenVegetation: 'vegetationDetails',
  ribbonOpenTraffic: 'trafficDetails',
  ribbonOpenGuardrail: 'guardrailDetails',
  ribbonOpenRoadside: 'roadsideAssetDetails',
  ribbonOpenModel: 'modelAssetDetails',
  ribbonAddMarkings: 'roadMarkingDetails',
  ribbonOpenSubassembly: 'subassemblyComposerDetails',
  ribbonAddSubassemblyPoint: 'subassemblyComposerDetails',
  ribbonAddSubassemblyLink: 'subassemblyComposerDetails',
  ribbonAddSubassemblyShape: 'subassemblyComposerDetails'
};
let activeCreateToolButtonId = null;
function syncCreateToolButtonStates() {
  const sidebarOpen = !$('ribbonToolsFlyout').hidden;
  const createTabActive = $('ribbonTabCreate').getAttribute('aria-selected') === 'true';
  Object.keys(createToolDetailsByButton).forEach(buttonId => {
    $(buttonId).setAttribute('aria-pressed', String(
      sidebarOpen && createTabActive && activeCreateToolButtonId === buttonId
    ));
  });
}
Object.entries(createToolDetailsByButton).forEach(([buttonId, detailId]) => {
  $(detailId).addEventListener('toggle', () => {
    if (activeCreateToolButtonId === buttonId && !$(detailId).open) {
      activeCreateToolButtonId = null;
      syncCreateToolButtonStates();
    }
  });
});
function openCreateTool(buttonId, detailId) {
  const detail = $(detailId);
  if (!detail) throw new Error(`No se encontró la sección de creación "${detailId}".`);
  activeCreateToolButtonId = buttonId;
  const corridorDetails = new Set(['subassemblyComposerDetails', 'corridorComponentDetails']);
  Object.values(createToolDetailsByButton).forEach(id => {
    if (corridorDetails.has(id) && corridorDetails.has(detailId)) {
      if (id === detailId) $(id).open = true;
      return;
    }
    $(id).open = id === detailId;
  });
  setToolSidebarOpen(true);
  syncCreateToolButtonStates();
  detail.scrollIntoView({ block: 'nearest' });
  detail.querySelector('summary')?.focus();
}
function activateRibbonTab(activeTab, focus = false) {
  ribbonTabs.forEach(tab => {
    const active = tab === activeTab;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    $(tab.getAttribute('aria-controls')).hidden = !active;
  });
  if (activeTab.id !== 'ribbonTabCreate') {
    activeCreateToolButtonId = null;
    Object.keys(createToolDetailsByButton).forEach(id => {
      $(id).setAttribute('aria-pressed', 'false');
    });
  }
  const workspace = workspaceByRibbonTab[activeTab.id];
  if (workspace) {
    closeRibbonFlyouts();
    Object.values(workspaceByRibbonTab).forEach(({ pageId }) => {
      $(pageId).hidden = pageId !== workspace.pageId;
    });
    $('ribbonWorkspaceTitle').textContent = workspace.title;
    $('ribbonWorkspaceDescription').textContent = workspace.description;
    setToolSidebarOpen(true);
  } else {
    setToolSidebarOpen(false);
  }
  if (focus) activeTab.focus();
}
ribbonTabs.forEach((tab, index) => {
  tab.addEventListener('click', () => {
    const workspace = workspaceByRibbonTab[tab.id];
    if (tab.getAttribute('aria-selected') === 'true' && workspace && !$('ribbonToolsFlyout').hidden) {
      setToolSidebarOpen(false);
      return;
    }
    activateRibbonTab(tab);
  });
  tab.addEventListener('keydown', event => {
    let nextIndex = index;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % ribbonTabs.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + ribbonTabs.length) % ribbonTabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = ribbonTabs.length - 1;
    else return;
    event.preventDefault();
    activateRibbonTab(ribbonTabs[nextIndex], true);
  });
});
bindToolbarButton('toolSidebarMinimize', toggleToolSidebarMinimized);
bindToolbarButton('toolSidebarMaximize', toggleToolSidebarMaximized);
$('subassemblySelect').addEventListener('change', () => {
  selectedSubassemblyId = $('subassemblySelect').value || null;
  renderSubassemblyComposer();
});
$('newSubassemblyDefinition').addEventListener('click', createSubassemblyDefinition);
$('deleteSubassemblyDefinition').addEventListener('click', deleteCurrentSubassemblyDefinition);
$('subassemblyName').addEventListener('change', () => {
  const definition = currentSubassemblyDefinition();
  if (!definition) return;
  const name = $('subassemblyName').value.trim().slice(0, 64);
  if (!name) {
    $('subassemblyName').value = definition.name;
    setSubassemblyStatus('El nombre del subensamblaje no puede quedar vacío.');
    return;
  }
  definition.name = name;
  finishSubassemblyEdit(definition, `Definición renombrada a "${name}".`);
});
$('addSubassemblyPoint').addEventListener('click', addSubassemblyPoint);
$('addSubassemblyLink').addEventListener('click', addSubassemblyLink);
$('addSubassemblyShape').addEventListener('click', addSubassemblyShape);
$('applySubassemblyToCorridor').addEventListener('click', toggleSubassemblyApplication);
renderSubassemblyComposer();
Object.entries(createToolDetailsByButton).forEach(([buttonId, detailId]) => {
  bindToolbarButton(buttonId, () => {
    openCreateTool(buttonId, detailId);
    const action = {
      ribbonAddSubassemblyPoint: addSubassemblyPoint,
      ribbonAddSubassemblyLink: addSubassemblyLink,
      ribbonAddSubassemblyShape: addSubassemblyShape
    }[buttonId];
    if (action) {
      action();
      if (activeCreateToolButtonId === buttonId) activeCreateToolButtonId = null;
      syncCreateToolButtonStates();
    }
  });
});
bindToolbarButton('hudLoad', () => toggleRibbonFlyout('ribbonDataFlyout', 'hudLoad'));
bindToolbarButton('hudRouteSettings', () => toggleRibbonFlyout('ribbonRouteFlyout', 'hudRouteSettings'));
bindToolbarButton('hudOrbit', () => $('btnOrbit').click());
bindToolbarButton('hudWalk', () => $('btnWalk').click());
bindToolbarButton('hudDrive', () => $('btnDrive').click());
bindToolbarButton('hudSatellite', () => toggleToolbarCheckbox('chkSatelliteImagery'));
bindToolbarButton('hudMarkings', () => toggleToolbarCheckbox('chkRoadMarkings'));
bindToolbarButton('ribbonAddMarkings', () => {
  openCreateTool('ribbonAddMarkings', 'roadMarkingDetails');
  addRoadMarkings();
});
bindToolbarButton('toolAddRoadMarkings', addRoadMarkings);
bindToolbarButton('hudWireframe', () => toggleToolbarCheckbox('chkWireframe'));
bindToolbarButton('ribbonFocusTerrain', () => $('btnFocusTerrain').click());
bindToolbarButton('ribbonCreateTinFromPoints', () => createSurveyTinFromPointGroups());
bindToolbarButton('ribbonToggleFarAreas', () => toggleToolbarCheckbox('chkFarAreas'));
bindToolbarButton('ribbonAddView', () => $('btnAddKey').click());
bindToolbarButton('ribbonPlayViews', () => $('btnPlayKeys').click());
bindToolbarButton('ribbonClearViews', () => $('btnClearKeys').click());
bindToolbarButton('ribbonExportProject', () => saveProjectAs());
bindToolbarButton('ribbonExportImage', exportViewportImage);
const modelFileInput = $('fileModel');
const addModelButton = $('toolAddModelButton');
const modelStatus = $('toolModelStatus');
populateSceneModelCatalog();
const sceneModelSelect = $('sceneModelCatalog');
const sceneModelAddButton = $('sceneModelAdd');
const sceneModelStatus = $('sceneModelStatus');
sceneModelSelect.addEventListener('change', () => {
  sceneModelAddButton.disabled = !sceneModelSelect.value;
  const asset = sceneModelCatalog.find(item => item.id === sceneModelSelect.value);
  sceneModelStatus.textContent = asset
    ? `${sceneModelCategories[asset.category]} · ${asset.label}`
    : 'Los elementos se cargan solo cuando los agregas.';
});
sceneModelAddButton.addEventListener('click', async () => {
  const asset = sceneModelCatalog.find(item => item.id === sceneModelSelect.value);
  if (!asset) {
    sceneModelStatus.textContent = 'Selecciona un elemento de la biblioteca.';
    return;
  }
  sceneModelAddButton.disabled = true;
  sceneModelStatus.textContent = `Cargando ${asset.label}...`;
  try {
    await addSceneModel(asset);
    sceneModelStatus.textContent = `${asset.label} agregado a la escena.`;
  } catch (error) {
    const message = `No se pudo agregar ${asset.label}: ${error.message}`;
    sceneModelStatus.textContent = message;
    setStatus(message);
  } finally {
    sceneModelAddButton.disabled = !sceneModelSelect.value;
  }
});
modelFileInput.addEventListener('change', () => {
  const files = Array.from(modelFileInput.files || []);
  addModelButton.disabled = !files.length;
  modelStatus.textContent = files.length === 1
    ? `${files[0].name} listo para agregar.`
    : files.length
      ? `${files.length} modelos listos para agregar.`
      : 'Selecciona archivos GLB/GLTF.';
});
addModelButton.addEventListener('click', async () => {
  const files = Array.from(modelFileInput.files || []);
  if (!files.length) {
    modelStatus.textContent = 'Selecciona archivos GLB/GLTF antes de continuar.';
    return;
  }
  addModelButton.disabled = true;
  modelStatus.textContent = `Cargando ${files.length} modelo${files.length === 1 ? '' : 's'}...`;
  try {
    await handleLoad({ files: { fileModel: files } });
    const result = $('status').textContent;
    modelStatus.textContent = result;
    if ((result.startsWith('Modelo añadido a la escena.') ||
        result.startsWith('Se añadieron ')) && !result.includes(' Errores:')) {
      modelFileInput.value = '';
    } else {
      addModelButton.disabled = false;
    }
  } catch (error) {
    const message = `No se pudo agregar el modelo: ${error.message}`;
    modelStatus.textContent = message;
    setStatus(message);
    addModelButton.disabled = false;
  }
});
const syncRibbonFarAreasButton = () => {
  setToolbarButtonState('ribbonToggleFarAreas', $('chkFarAreas').checked);
};
syncRibbonFarAreasButton();
$('chkFarAreas').addEventListener('change', syncRibbonFarAreasButton);
$('btnLoad').addEventListener('click', () => {
  if (validateRibbonLoadFiles().valid) closeRibbonFlyouts();
});
document.querySelectorAll('.ribbon-flyout-close').forEach(button => {
  button.addEventListener('click', () => {
    const flyout = button.closest('.ribbon-flyout');
    if (flyout.id === 'ribbonToolsFlyout') {
      setToolSidebarOpen(false);
      document.querySelector('#ribbon-tabbar [aria-selected="true"]')?.focus();
    } else {
      const trigger = $(flyout.getAttribute('aria-labelledby'));
      closeRibbonFlyouts();
      trigger.focus();
    }
  });
});
document.addEventListener('pointerdown', event => {
  const target = event.target;
  const listbox = target instanceof Element
    ? target.closest('.netlify-select-listbox')
    : null;
  const ownerSelect = listbox?.dataset.ownerSelectId
    ? $(listbox.dataset.ownerSelectId)
    : null;
  const insideToolSidebarListbox = Boolean(
    ownerSelect && $('ribbonToolsFlyout').contains(ownerSelect)
  );
  const insideFlyout = insideToolSidebarListbox || ribbonFlyoutControls.some(({ flyoutId, buttonId }) =>
    $(flyoutId).contains(target) || $(buttonId).contains(target));
  if (!insideFlyout) closeRibbonFlyouts();
  if (!$('ribbonToolsFlyout').hidden &&
    !$('ribbonToolsFlyout').contains(target) &&
    !$('app-ribbon').contains(target) &&
    !insideToolSidebarListbox) {
    setToolSidebarOpen(false);
  }
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (!$('ribbonToolsFlyout').hidden) {
    setToolSidebarOpen(false);
    document.querySelector('#ribbon-tabbar [aria-selected="true"]')?.focus();
    return;
  }
  const openFlyout = ribbonFlyoutControls.find(({ flyoutId }) => !$(flyoutId).hidden);
  if (!openFlyout) return;
  closeRibbonFlyouts();
  $(openFlyout.buttonId).focus();
});
[
  ['hudSatellite', 'chkSatelliteImagery'],
  ['hudMarkings', 'chkRoadMarkings'],
  ['hudWireframe', 'chkWireframe']
].forEach(([toolbarId, checkboxId]) => {
  const checkbox = $(checkboxId);
  setToolbarButtonState(toolbarId, checkbox.checked);
  checkbox.addEventListener('change', () => setToolbarButtonState(toolbarId, checkbox.checked));
});
setActiveMode($('chkOrbit').checked ? 'orbit' : 'walk');
bindToolbarButton('toolSelect', () => enableOrbitMode(true));
bindToolbarButton('toolMove', () => {
  const mode = $('transformMode');
  if (mode) mode.value = 'translate';
  enableOrbitMode(true);
});
bindToolbarButton('toolRotate', () => {
  const mode = $('transformMode');
  if (mode) mode.value = 'rotate';
  enableOrbitMode(true);
});
bindToolbarButton('toolScale', () => {
  const mode = $('transformMode');
  if (mode) mode.value = 'scale';
  enableOrbitMode(true);
});

$('speed').addEventListener('input', e => {
  if (trafficCameraMode !== 'none') return;
  drive.speed = parseFloat(e.target.value);
  $('speedVal').textContent = drive.speed.toFixed(0);
});
function refreshDriveCamera() {
  if (trafficCameraMode !== 'none') return;
  if (drive.totalLength() <= 0) {
    setStatus('Carga un alineamiento para ajustar la cámara del recorrido.');
    return;
  }
  activateDriveView();
  drive.updateCamera(drive.t);
}
$('eyeH').addEventListener('input', e => {
  drive.eyeHeight = parseFloat(e.target.value);
  CONFIG.eyeHeight = drive.eyeHeight;
  $('eyeVal').textContent = drive.eyeHeight.toFixed(1);
  if (manualControls.isLocked) {
    const pos = manualControls.getObject().position;
    pos.y = getTerrainHeight(pos.x, pos.z) + CONFIG.eyeHeight;
  } else {
    refreshDriveCamera();
  }
});
$('eyeLookAhead').addEventListener('input', e => {
  drive.eyeLookAhead = parseFloat(e.target.value);
  $('eyeLookAheadVal').textContent = drive.eyeLookAhead.toFixed(0);
  refreshDriveCamera();
});
$('eyeHorizontal').addEventListener('input', e => {
  drive.eyeYaw = parseFloat(e.target.value);
  $('eyeHorizontalVal').textContent = drive.eyeYaw.toFixed(0);
  refreshDriveCamera();
});
$('eyeOffsetX').addEventListener('input', e => {
  drive.eyeOffsetX = parseFloat(e.target.value);
  $('eyeOffsetXVal').textContent = `${drive.eyeOffsetX.toFixed(1)} m`;
  refreshDriveCamera();
});
$('chkFollow').addEventListener('change', e => { drive.follow = e.target.checked; });
$('chkShowAlign').addEventListener('change', e => {
  importedAlignmentLines.forEach(line => {
    line.visible = e.target.checked;
  });
  drive.setShowLine(e.target.checked && !isToolspaceEntryHidden(getAlignmentToolspaceKey()));
  if (alignmentLabelRoot) {
    alignmentLabelRoot.visible =
      e.target.checked && !isToolspaceEntryHidden(getAlignmentToolspaceKey());
  }
});
$('btnFocus').addEventListener('click', () => {
  finishCameraHistoryAction();
  const before = captureCameraHistoryState();
  const bounds = corridorFocusBounds();
  if (!bounds.isEmpty()) {
    enableOrbitMode(true);
    fitCameraToBox(bounds);
    recordCameraHistoryAction('enfocar recorrido', before);
  }
});
if ($('chkWireframe')) {
  $('chkWireframe').addEventListener('change', e => {
    if (e.target.checked) {
      setSurfaceDisplayStyle('triangles');
    } else if (activeSurfaceStyle === 'triangles') {
      setSurfaceDisplayStyle('realistic');
    } else {
      applySurfaceRenderingSettings();
    }
  });
}
$('surfaceDisplayStyle').addEventListener('change', event => {
  setSurfaceDisplayStyle(event.target.value);
});
$('surfaceDetailLevel').addEventListener('change', event => {
  setSurfaceDetailLevel(event.target.value);
});
function updateSatelliteCoordinateControls() {
  $('satelliteUtmOptions').hidden = $('satelliteCoordinateSystem').value !== 'utm';
}
$('satelliteCoordinateSystem').addEventListener('change', () => {
  updateSatelliteCoordinateControls();
  if ($('chkSatelliteImagery').checked) refreshSatelliteOverlay();
});
['satelliteUtmZone', 'satelliteUtmHemisphere', 'satelliteZoom'].forEach(id => {
  $(id).addEventListener('change', () => {
    if ($('chkSatelliteImagery').checked) refreshSatelliteOverlay();
  });
});
$('chkSatelliteImagery').addEventListener('change', event => {
  if (event.target.checked) {
    refreshSatelliteOverlay();
  } else {
    disableSatelliteOverlay();
    setStatus('Imagen satelital desactivada; se restauró la textura original del terreno.');
  }
});
$('btnFocusTerrain').addEventListener('click', () => {
  if (!terrainMesh || terrainMesh.userData.source !== 'LandXML TIN') {
    setStatus('No hay una superficie TIN de LandXML para enfocar; carga una superficie primero.');
    return;
  }
  const bounds = terrainMesh.userData.mainBox
    ? terrainMesh.userData.mainBox.clone()
    : new THREE.Box3().setFromObject(terrainMesh);
  if (bounds.isEmpty()) {
    setStatus('La superficie TIN no tiene geometría visible para enfocar.');
    return;
  }
  finishCameraHistoryAction();
  const before = captureCameraHistoryState();
  fitCameraToBox(bounds);
  recordCameraHistoryAction('enfocar superficie', before);
  setStatus(satelliteOverlay?.mesh === terrainMesh
    ? 'Superficie enfocada; la imagen satelital está aplicada al TIN.'
    : 'Superficie enfocada. Activa el mapa satelital para ver las imágenes sobre el TIN.');
});
updateSatelliteCoordinateControls();
$('corrWidth').addEventListener('input', e => {
  $('corrVal').textContent = e.target.value;
  if (drive.points.length > 1 && !corridorMesh?.userData?.source && corridorComponents.length === 0) {
    buildCorridor(drive.points, parseFloat(e.target.value));
  }
});
$('vertExag').addEventListener('input', e => {
  CONFIG.vertExag = parseFloat(e.target.value);
  $('vertVal').textContent = e.target.value;
});
$('chkCorridor').addEventListener('change', e => {
  updateCorridorVisibility();
});
$('chkRoadMarkings').addEventListener('change', updateCorridorVisibility);
['markingRoadClass', 'markingCenterType', 'markingZone', 'markingHeightAboveProfile'].forEach(id => {
  $(id)?.addEventListener('change', () => {
    syncRoadMarkingControlState();
    scheduleRoadMarkingRebuild(120);
  });
});
$('markingHeightAboveProfile')?.addEventListener('input', () => scheduleRoadMarkingRebuild(180));
syncRoadMarkingControlState();
$('chkComponents').addEventListener('change', updateCorridorVisibility);
$('chkInterpolateSlopeGaps')?.addEventListener('change', () => {
  if (!activeAlignment) return;
  const alignment = activeAlignment;
  const origin = modelOrigin || useModelOrigin(alignmentModelOrigin(alignment));
  clearSelection();
  clearCorridorComponents();
  rebuildAlignmentCorridorComponents(alignment, origin);
  updateCorridorVisibility();
});
$('chkFarAreas')?.addEventListener('change', e => {
  applyFarAreaVisibility(e.target.checked);
  if ($('chkSatelliteImagery')?.checked) refreshSatelliteOverlay();
  if (!terrainMesh?.userData?.totalIndexCount) return;
  if (e.target.checked) {
    fitCameraToBox(new THREE.Box3().setFromObject(terrainMesh));
  } else {
    fitCameraToObject(terrainMesh);
  }
});

$('workType')?.addEventListener('change', e => {
  activeWorkType = e.target.value;
  // Rebuild corridor components with new work type styles
  if (activeAlignment && activePath) {
    rebuildRoadsideAssets(activePath);
    rebuildGuardrails(activePath);
  }
  setStatus(`Tipo de trabajo cambiado a: ${e.target.options[e.target.selectedIndex].text}`);
});

// ---------- Info panel toggle ----------
const infoEl = $('info');
manualControls.addEventListener('lock', () => {
  beginCameraHistoryAction('navegación Walk');
  infoEl.style.display = 'none';
});
manualControls.addEventListener('unlock', () => {
  finishCameraHistoryAction();
  infoEl.style.display = 'block';
});

const commandForm = $('commandBar');
const commandInput = $('commandInput');
const commandBarDragHandle = $('commandBarDragHandle');
const commandBarHint = $('commandBarHint');
const commandEntries = [];
let lastSuccessfulCommand = '';
let commandEntryIndex = 0;
let commandBarPositionLoaded = false;
let commandBarDragState = null;
const commandBarPositionStorageKey = 'miu-command-bar-position';
const commandAliases = {
  ORBIT: 'btnOrbit',
  GIRAR: 'btnOrbit',
  WALK: 'btnWalk',
  CAMINAR: 'btnWalk',
  DRIVE: 'btnDrive',
  CONDUCIR: 'btnDrive',
  PLAY: 'btnPlay',
  REPRODUCIR: 'btnPlay',
  PAUSE: 'btnPause',
  PAUSA: 'btnPause',
  PAUSAR: 'btnPause',
  STOP: 'btnStop',
  DETENER: 'btnStop',
  FOCUS: 'btnFocus',
  ENFOCAR: 'btnFocus',
  FOCUSTERRAIN: 'btnFocusTerrain',
  ENFOCAR_TERRENO: 'btnFocusTerrain',
  SECCION: 'btnToggleStationOverlay',
  SECCIONPK: 'btnToggleStationOverlay',
  CROSSSECTION: 'btnToggleStationOverlay',
  PERFIL: 'btnOpenLongitudinalProfile',
  PERFILLONGITUDINAL: 'btnOpenLongitudinalProfile',
  LONGITUDINALPROFILE: 'btnOpenLongitudinalProfile',
  LOAD: 'hudLoad',
  CARGAR: 'hudLoad',
  OPEN: 'fileMenuOpen',
  ABRIR: 'fileMenuOpen',
  NEW: 'fileMenuNew',
  NUEVO: 'fileMenuNew',
  SAVE: 'fileMenuSave',
  GUARDAR: 'fileMenuSave',
  SAVEAS: 'fileMenuSaveAs',
  GUARDAR_COMO: 'fileMenuSaveAs',
  IMPORT: 'fileMenuImport',
  IMPORTAR: 'fileMenuImport',
  EXPORT: 'fileMenuExport',
  EXPORTAR: 'fileMenuExport',
  EXPORTIMAGE: 'fileMenuExportImage',
  EXPORTAR_IMAGEN: 'fileMenuExportImage',
  UNDO: 'undo',
  DESHACER: 'undo',
  REDO: 'redo',
  REHACER: 'redo',
  HELP: 'help',
  AYUDA: 'help'
};
function normalizeCommandName(value) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/gi, '').toUpperCase();
}

function openCommandAnalyzePanel(detailIds = [], focusId = null) {
  activateRibbonTab($('ribbonTabAnalyze'));
  detailIds.forEach(id => {
    const detail = $(id);
    if (!detail) throw new Error(`No se encontró el panel "${id}".`);
    if (detail instanceof HTMLDetailsElement) detail.open = true;
  });
  const target = focusId ? $(focusId) : detailIds.length ? $(detailIds[detailIds.length - 1]) : $('toolVisibilityCard');
  target?.scrollIntoView({ block: 'nearest' });
  if (target instanceof HTMLDetailsElement) target.querySelector('summary')?.focus();
  else target?.focus();
}

function activateCommandRibbonTab(tabId) {
  const tab = $(tabId);
  if (!tab) throw new Error(`No se encontró la pestaña "${tabId}".`);
  closeRibbonFlyouts();
  activateRibbonTab(tab);
  setStatus(`Pestaña "${tab.textContent.trim()}" activada.`);
}

function openCommandCreatePanel(buttonId) {
  const detailId = createToolDetailsByButton[buttonId];
  if (!detailId) throw new Error(`No se encontró la herramienta "${buttonId}".`);
  activateRibbonTab($('ribbonTabCreate'));
  openCreateTool(buttonId, detailId);
}

function executeAddRoadMarkingsCommand() {
  activateCommandRibbonTab('ribbonTabCreate');
  clickCommandButton('ribbonAddMarkings');
}

const commandPanelActions = {
  ADMINISTRAR: () => activateCommandRibbonTab('ribbonTabManage'),
  MANAGE: () => activateCommandRibbonTab('ribbonTabManage'),
  CREAR: () => activateCommandRibbonTab('ribbonTabCreate'),
  CREATE: () => activateCommandRibbonTab('ribbonTabCreate'),
  ENSAMBLAJES: () => activateCommandRibbonTab('ribbonTabAssemblies'),
  ASSEMBLIES: () => activateCommandRibbonTab('ribbonTabAssemblies'),
  CREARENSAMBLAJES: () => activateCommandRibbonTab('ribbonTabAssemblies'),
  SATELITE: () => openCommandAnalyzePanel(['satelliteImageryDetails']),
  MAPASATELITAL: () => openCommandAnalyzePanel(['satelliteImageryDetails']),
  IMAGENSATELITAL: () => openCommandAnalyzePanel(['satelliteImageryDetails']),
  ANALIZAR: () => openCommandAnalyzePanel(),
  TERRENO: () => openCommandAnalyzePanel([], 'chkCorridor'),
  VISIBILIDAD: () => openCommandAnalyzePanel([], 'chkCorridor'),
  CORREDOR: () => openCommandAnalyzePanel(['corridorComponentDetails']),
  COMPONENTES: () => openCommandAnalyzePanel(['corridorComponentDetails']),
  MATERIALES: () => openCommandAnalyzePanel(['corridorComponentDetails', 'corridorMaterialLibraryDetails']),
  ARBOL: () => openCommandCreatePanel('ribbonOpenVegetation'),
  ARBOLES: () => openCommandCreatePanel('ribbonOpenVegetation'),
  VEGETACION: () => openCommandCreatePanel('ribbonOpenVegetation'),
  VEHICULOS: () => openCommandCreatePanel('ribbonOpenTraffic'),
  TRAFICO: () => openCommandCreatePanel('ribbonOpenTraffic'),
  GUARDAVIA: () => openCommandCreatePanel('ribbonOpenGuardrail'),
  GUARDAVIAS: () => openCommandCreatePanel('ribbonOpenGuardrail'),
  POSTES: () => openCommandCreatePanel('ribbonOpenRoadside'),
  SENALES: () => openCommandCreatePanel('ribbonOpenRoadside'),
  POSTESYSENALES: () => openCommandCreatePanel('ribbonOpenRoadside'),
  MODELO: () => openCommandCreatePanel('ribbonOpenModel'),
  MODELO3D: () => openCommandCreatePanel('ribbonOpenModel'),
  MARCAS: () => openCommandCreatePanel('ribbonAddMarkings'),
  MARCASDEVIA: () => openCommandCreatePanel('ribbonAddMarkings'),
  ANADIR: () => executeAddRoadMarkingsCommand(),
  ANADIRMARCA: () => executeAddRoadMarkingsCommand(),
  ANADIRMARCAR: () => executeAddRoadMarkingsCommand(),
  ANADIRMARCAS: () => executeAddRoadMarkingsCommand(),
  ADDMARKINGS: () => executeAddRoadMarkingsCommand(),
  MARKINGS: () => executeAddRoadMarkingsCommand(),
  SUBENSAMBLAJE: () => openCommandCreatePanel('ribbonOpenSubassembly'),
  PRESENTAR: () => activateRibbonTab($('ribbonTabPresent')),
  COMPARTIR: () => activateCommandRibbonTab('ribbonTabPresent'),
  PRESENTARCOMPARTIR: () => activateCommandRibbonTab('ribbonTabPresent'),
  NAVEGACION: () => activateRibbonTab($('ribbonTabPresent'))
};
const commandHelp = [
  'Pestañas: ADMINISTRAR, CREAR, CREAR ENSAMBLAJES, ANALIZAR y PRESENTAR/COMPARTIR. Administrar: ORBIT/WALK/DRIVE, SECCION/SECCIONPK, PERFIL/PERFILLONGITUDINAL, ZOOM (Z) abre zoom por ventana; ZOOM WINDOW, EXTENTS/PREVIOUS/IN/OUT/OBJECT o ZOOM <escala>X, aliases ZE/ZP/ZI/ZO, PLAY/PAUSE/STOP, FOCUS, LOAD/OPEN/IMPORT, SAVE/SAVEAS, EXPORT/EXPORTIMAGE, UNDO/REDO.',
  'SATÉLITE, CORREDOR, MATERIALES, ÁRBOLES, VEHÍCULOS, GUARDAVÍAS, POSTES, MODELO y MARCAS abren sus paneles; AÑADIR MARCAS ejecuta la acción de añadir.',
  'También puedes usar aliases en español, CLICK <id> para botones, SET <id> <valor> y SHOW/HIDE/TOGGLE <id> para casillas.'
].join(' ');

function setCommandBarOpen(open) {
  commandForm.hidden = !open;
  $('commandBarToggle').setAttribute('aria-expanded', String(open));
  if (!open) $('commandBarToggle').classList.remove('is-current');
  if (open) {
    restoreCommandBarPosition();
    commandInput.focus();
  }
}

function applyCommandBarPosition(left, top) {
  const barRect = commandForm.getBoundingClientRect();
  const hintWidth = commandBarHint.scrollWidth + 14;
  const hintHeight = commandBarHint.offsetHeight + 10;
  const rightExtent = Math.max(barRect.width, hintWidth);
  const maxLeft = Math.max(0, window.innerWidth - rightExtent);
  const minTop = hintHeight;
  const maxTop = Math.max(minTop, window.innerHeight - barRect.height - 8);
  const boundedLeft = Math.min(Math.max(0, left), maxLeft);
  const boundedTop = Math.min(Math.max(minTop, top), maxTop);
  commandForm.style.left = `${boundedLeft}px`;
  commandForm.style.top = `${boundedTop}px`;
  commandForm.style.right = 'auto';
  commandForm.style.bottom = 'auto';
  commandForm.style.transform = 'none';
}

function restoreCommandBarPosition() {
  if (commandBarPositionLoaded) return;
  commandBarPositionLoaded = true;
  let savedPosition;
  try {
    savedPosition = window.localStorage.getItem(commandBarPositionStorageKey);
  } catch (error) {
    setStatus(`No se pudo leer la posición guardada de la barra: ${error.message}`);
    return;
  }
  if (!savedPosition) return;
  const [leftValue, topValue] = savedPosition.split(',').map(Number);
  if (!Number.isFinite(leftValue) || !Number.isFinite(topValue)) {
    setStatus('La posición guardada de la barra no es válida; se usará la posición inicial.');
    return;
  }
  applyCommandBarPosition(leftValue, topValue);
}

function saveCommandBarPosition() {
  const rect = commandForm.getBoundingClientRect();
  try {
    window.localStorage.setItem(commandBarPositionStorageKey, `${Math.round(rect.left)},${Math.round(rect.top)}`);
  } catch (error) {
    setStatus(`No se pudo guardar la posición de la barra: ${error.message}`);
  }
}

function moveCommandBarBy(left, top) {
  applyCommandBarPosition(left, top);
  saveCommandBarPosition();
}

commandBarDragHandle.addEventListener('pointerdown', event => {
  if (event.button !== 0) return;
  event.preventDefault();
  const rect = commandForm.getBoundingClientRect();
  commandBarDragState = {
    pointerId: event.pointerId,
    offsetX: event.clientX - rect.left,
    offsetY: event.clientY - rect.top
  };
  commandForm.classList.add('is-dragging');
  commandBarDragHandle.setPointerCapture(event.pointerId);
});
commandBarDragHandle.addEventListener('pointermove', event => {
  if (!commandBarDragState || event.pointerId !== commandBarDragState.pointerId) return;
  applyCommandBarPosition(
    event.clientX - commandBarDragState.offsetX,
    event.clientY - commandBarDragState.offsetY
  );
});
function finishCommandBarDrag(event) {
  if (!commandBarDragState || event.pointerId !== commandBarDragState.pointerId) return;
  commandBarDragState = null;
  commandForm.classList.remove('is-dragging');
  saveCommandBarPosition();
}
commandBarDragHandle.addEventListener('pointerup', finishCommandBarDrag);
commandBarDragHandle.addEventListener('pointercancel', finishCommandBarDrag);
commandBarDragHandle.addEventListener('keydown', event => {
  const directions = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1]
  };
  const direction = directions[event.key];
  if (!direction) return;
  event.preventDefault();
  const rect = commandForm.getBoundingClientRect();
  const step = event.shiftKey ? 1 : 10;
  moveCommandBarBy(
    rect.left + direction[0] * step,
    rect.top + direction[1] * step
  );
});
window.addEventListener('resize', () => {
  if (!commandBarPositionLoaded || commandForm.hidden || !commandForm.style.left) return;
  const rect = commandForm.getBoundingClientRect();
  applyCommandBarPosition(rect.left, rect.top);
  saveCommandBarPosition();
});

function findCommandControl(id) {
  const normalized = id.replace(/^#/, '').toLowerCase();
  return Array.from(document.querySelectorAll('[id]'))
    .find(element => element.id.toLowerCase() === normalized) || null;
}

function readControlState(element) {
  return element instanceof HTMLInputElement && ['checkbox', 'radio'].includes(element.type)
    ? { checked: element.checked }
    : { value: element.value };
}

function controlStatesMatch(first, second) {
  return first.checked === second.checked && first.value === second.value;
}

function applyControlState(element, state) {
  if (!element.isConnected) throw new Error('El control ya no está disponible.');
  if (Object.prototype.hasOwnProperty.call(state, 'checked')) element.checked = state.checked;
  else element.value = state.value;
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

function setControlWithHistory(element, value) {
  if (!(element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement) ||
      element === commandInput ||
      (element instanceof HTMLInputElement && ['file', 'button', 'submit', 'reset', 'hidden', 'image'].includes(element.type))) {
    throw new Error('Ese control no admite valores desde la línea de comandos.');
  }
  const before = readControlState(element);
  if (Object.prototype.hasOwnProperty.call(before, 'checked')) {
    if (!/^(true|false|on|off|1|0)$/i.test(value)) {
      throw new Error('Para una casilla usa true/false, on/off o 1/0.');
    }
    element.checked = /^(true|on|1)$/i.test(value);
  } else {
    if (element instanceof HTMLInputElement && element.type === 'file') {
      throw new Error('No se puede asignar un archivo desde la línea de comandos.');
    }
    if (element instanceof HTMLSelectElement) {
      const option = Array.from(element.options).find(item =>
        item.value.toLowerCase() === value.toLowerCase() ||
        item.textContent.trim().toLowerCase() === value.toLowerCase()
      );
      if (!option) throw new Error(`Opción no encontrada: ${value}`);
      element.value = option.value;
    } else {
      if (element instanceof HTMLInputElement && ['number', 'range'].includes(element.type)) {
        const numericValue = Number(value);
        if (value.trim() === '' || !Number.isFinite(numericValue) ||
          (element.min !== '' && numericValue < Number(element.min)) ||
          (element.max !== '' && numericValue > Number(element.max))) {
          throw new Error(`Valor fuera del rango permitido para ${element.id}.`);
        }
      }
      element.value = value;
    }
  }
  const after = readControlState(element);
  if (controlStatesMatch(before, after)) return false;
  applyingHistory = true;
  try {
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  } finally {
    applyingHistory = false;
  }
  pushUndoAction({
    label: `cambiar ${element.getAttribute('aria-label') || element.id}`,
    undo: () => applyControlState(element, before),
    redo: () => applyControlState(element, after)
  });
  return true;
}

function clickCommandButton(id) {
  const control = findCommandControl(id);
  if (!(control instanceof HTMLButtonElement)) {
    throw new Error(`No se encontró el botón "${id}". Usa HELP para ver los comandos.`);
  }
  if (control.disabled) throw new Error(`El botón "${id}" está deshabilitado.`);
  control.click();
}

const zoomCommandNames = new Set([
  'ZOOM', 'Z', 'ZE', 'ZA', 'ZP', 'ZI', 'ZO',
  'ZOOMEXTENTS', 'ZOOMEXTEND', 'ZOOMALL', 'ZOOMPREVIOUS',
  'ZOOMIN', 'ZOOMOUT', 'ZOOMOBJECT'
]);

function executeCommand(rawCommand) {
  const [rawName, ...argumentParts] = rawCommand.trim().split(/\s+/);
  if (!rawName) return;
  const name = rawName.toUpperCase();
  const argument = argumentParts.join(' ').trim();
  if (zoomCommandNames.has(name)) {
    executeZoomCommand(name, argument);
    return;
  }
  const panelAction = commandPanelActions[normalizeCommandName(rawCommand)]
    || commandPanelActions[normalizeCommandName(rawName)];
  if (panelAction) {
    panelAction();
    return;
  }
  const buttonId = commandAliases[name];

  if (buttonId === 'undo') return undoApplicationAction();
  if (buttonId === 'redo') return redoApplicationAction();
  if (buttonId === 'help') {
    setStatus(commandHelp);
    return;
  }
  if (['SHOW', 'HIDE', 'TOGGLE'].includes(name)) {
    if (!argument) throw new Error(`Escribe el id de un control. Ejemplo: ${name} chkCorridor.`);
    const control = findCommandControl(argument);
    if (!(control instanceof HTMLInputElement) || control.type !== 'checkbox') {
      throw new Error(`"${argument}" no es una casilla disponible.`);
    }
    const nextValue = name === 'TOGGLE' ? !control.checked : name === 'SHOW';
    setControlWithHistory(control, String(nextValue));
    setStatus(`${control.id}: ${nextValue ? 'activado' : 'desactivado'}.`);
    return;
  }
  if (name === 'SET') {
    const separator = argument.search(/\s/);
    if (separator < 1) throw new Error('Formato: SET <id> <valor>.');
    const controlId = argument.slice(0, separator);
    const value = argument.slice(separator).trim();
    const control = findCommandControl(controlId);
    if (!control || !('value' in control)) throw new Error(`No se encontró el control "${controlId}".`);
    setControlWithHistory(control, value);
    setStatus(`${controlId} actualizado.`);
    return;
  }
  if (name === 'CLICK' || name === 'BUTTON') {
    if (!argument) throw new Error('Formato: CLICK <id-del-botón>.');
    clickCommandButton(argument);
    return;
  }
  if (buttonId) {
    clickCommandButton(buttonId);
    return;
  }
  const directButton = findCommandControl(rawName);
  if (directButton instanceof HTMLButtonElement) {
    clickCommandButton(directButton.id);
    return;
  }
  throw new Error(`Comando desconocido: ${rawName}. Escribe HELP para ver opciones.`);
}

function repeatLastCommand() {
  if (!lastSuccessfulCommand) {
    setStatus('No hay un comando anterior para repetir. Ingresa uno en Comandos.');
    return;
  }
  try {
    executeCommand(lastSuccessfulCommand);
  } catch (error) {
    setStatus(error.message);
  }
}

let commandExecutionFeedbackTimer = 0;
function triggerCommandPixelBurst() {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const button = $('commandExecuteButton');
  const bounds = button.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;

  document.getElementById('commandPixelBurstLayer')?.remove();
  const layer = document.createElement('div');
  layer.id = 'commandPixelBurstLayer';
  layer.setAttribute('aria-hidden', 'true');
  const palette = ['#32e6e2', '#05bdba', '#014847', '#7cfff3'];
  const particleCount = 64;
  for (let index = 0; index < particleCount; index++) {
    const particle = document.createElement('i');
    particle.className = 'command-pixel';
    const originX = bounds.left + bounds.width * (0.18 + Math.random() * 0.64);
    const originY = bounds.top + bounds.height * (0.2 + Math.random() * 0.6);
    const angle = Math.random() * Math.PI * 2;
    const distance = 38 + Math.random() * 142;
    const horizontal = Math.cos(angle) * distance * 1.15;
    const vertical = Math.sin(angle) * distance * 0.8;
    particle.style.left = `${originX}px`;
    particle.style.top = `${originY}px`;
    particle.style.setProperty('--pixel-x', `${horizontal.toFixed(1)}px`);
    particle.style.setProperty('--pixel-y', `${vertical.toFixed(1)}px`);
    particle.style.setProperty('--pixel-size', `${2 + Math.random() * 3}px`);
    particle.style.setProperty('--pixel-duration', `${520 + Math.random() * 420}ms`);
    particle.style.setProperty('--pixel-delay', `${Math.random() * 75}ms`);
    particle.style.setProperty('--pixel-color', palette[Math.floor(Math.random() * palette.length)]);
    layer.append(particle);
  }
  document.body.append(layer);
  window.setTimeout(() => layer.remove(), 1100);
}
commandForm.addEventListener('submit', async event => {
  event.preventDefault();
  const command = commandInput.value.trim();
  if (!command) return;
  if (commandEntries[commandEntries.length - 1] !== command) commandEntries.push(command);
  commandEntryIndex = commandEntries.length;
  const executeButton = $('commandExecuteButton');
  triggerCommandPixelBurst();
  executeButton.disabled = true;
  executeButton.setAttribute('aria-busy', 'true');
  commandForm.classList.remove('is-command-success', 'is-command-error');
  commandForm.classList.add('is-command-running');
  executeButton.classList.remove('is-command-success', 'is-command-error');
  executeButton.classList.add('is-command-running');
  await new Promise(resolve => window.requestAnimationFrame(() => window.setTimeout(resolve, 32)));
  let succeeded = false;
  try {
    executeCommand(command);
    lastSuccessfulCommand = command;
    succeeded = true;
  } catch (error) {
    setStatus(error.message);
  }
  commandForm.classList.remove('is-command-running');
  commandForm.classList.add(succeeded ? 'is-command-success' : 'is-command-error');
  executeButton.classList.remove('is-command-running');
  executeButton.classList.add(succeeded ? 'is-command-success' : 'is-command-error');
  executeButton.disabled = false;
  executeButton.removeAttribute('aria-busy');
  window.clearTimeout(commandExecutionFeedbackTimer);
  commandExecutionFeedbackTimer = window.setTimeout(() => {
    commandForm.classList.remove('is-command-success', 'is-command-error');
    executeButton.classList.remove('is-command-success', 'is-command-error');
  }, 620);
  commandInput.value = '';
  commandInput.focus();
});
$('commandBarToggle').addEventListener('click', () => {
  const isCurrent = $('commandBarToggle').classList.contains('is-current');
  const open = isCurrent ? commandForm.hidden : true;
  if (open) {
    closeFileMenu();
    setToolspaceOpen(false);
  }
  setCommandBarOpen(open);
  setTitlebarCurrentButton(open ? 'commandBarToggle' : null);
});
$('commandBarClose').addEventListener('click', () => setCommandBarOpen(false));
commandInput.addEventListener('keydown', event => {
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    if (commandEntryIndex > 0) commandEntryIndex--;
    commandInput.value = commandEntries[commandEntryIndex] || '';
  } else if (event.key === 'ArrowDown') {
    event.preventDefault();
    if (commandEntryIndex < commandEntries.length) commandEntryIndex++;
    commandInput.value = commandEntries[commandEntryIndex] || '';
  }
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !commandForm.hidden) {
    setCommandBarOpen(false);
    return;
  }
  const isHistoryShortcut = (event.ctrlKey || event.metaKey) &&
    ['z', 'y'].includes(event.key.toLowerCase());
  if (isTextEntryTarget(event.target) &&
    !(event.target instanceof HTMLSelectElement && isHistoryShortcut)) return;

  const isSpaceTarget = event.target instanceof HTMLElement &&
    event.target.closest('button, a, input, textarea, select, summary, [role="button"], [role="tab"], [tabindex]:not([tabindex="-1"])');
  if (event.key === ' ' && !event.repeat && !event.ctrlKey && !event.metaKey &&
      !event.altKey && !isSpaceTarget) {
    event.preventDefault();
    repeatLastCommand();
    return;
  }

  const modifier = event.ctrlKey || event.metaKey;
  if (modifier && event.key.toLowerCase() === 'z') {
    event.preventDefault();
    if (event.shiftKey) redoApplicationAction();
    else undoApplicationAction();
    return;
  }
  if (modifier && event.key.toLowerCase() === 'y') {
    event.preventDefault();
    redoApplicationAction();
    return;
  }
  if (modifier && event.key.toLowerCase() === 's') {
    event.preventDefault();
    clickCommandButton(event.shiftKey ? 'fileMenuSaveAs' : 'fileMenuSave');
    return;
  }
  if (modifier && event.key.toLowerCase() === 'o') {
    event.preventDefault();
    clickCommandButton('fileMenuOpen');
    return;
  }
  if (modifier && event.key.toLowerCase() === 'i') {
    event.preventDefault();
    clickCommandButton('fileMenuImport');
    return;
  }
  if (modifier && event.key === '9') {
    event.preventDefault();
    setCommandBarOpen(commandForm.hidden);
    return;
  }
  const shortcuts = { F1: 'HELP', F6: 'ORBIT', F7: 'WALK', F8: 'DRIVE' };
  if (shortcuts[event.key]) {
    event.preventDefault();
    if (event.key === 'F1') setStatus(commandHelp);
    else clickCommandButton(commandAliases[shortcuts[event.key]]);
  }
});

const controlHistoryBefore = new WeakMap();
function isHistoryControl(element) {
  if (!(element instanceof HTMLElement) || !element.id || element.id === 'commandInput') return false;
  if (element.id === 'selectedObjectMaterial') return false;
  if (element instanceof HTMLInputElement) {
    return ['checkbox', 'radio', 'range', 'number'].includes(element.type);
  }
  return element instanceof HTMLSelectElement;
}
function rememberControlBefore(event) {
  if (isHistoryControl(event.target) && !controlHistoryBefore.has(event.target)) {
    controlHistoryBefore.set(event.target, readControlState(event.target));
  }
}
function commitControlHistory(event) {
  const element = event.target;
  if (!isHistoryControl(element) || applyingHistory) return;
  const before = controlHistoryBefore.get(element);
  controlHistoryBefore.delete(element);
  if (!before) return;
  const after = readControlState(element);
  if (controlStatesMatch(before, after)) return;
  pushUndoAction({
    label: `cambiar ${element.getAttribute('aria-label') || element.id}`,
    undo: () => applyControlState(element, before),
    redo: () => applyControlState(element, after)
  });
}
document.addEventListener('pointerdown', rememberControlBefore, true);
document.addEventListener('focusin', rememberControlBefore, true);
document.addEventListener('keydown', event => {
  if ([' ', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
    rememberControlBefore(event);
  }
}, true);
document.addEventListener('change', commitControlHistory, true);

// ---------- Loop ----------
let prevTime = performance.now();
let lastRenderTime = 0;
let frames = 0;
function animate() {
  requestAnimationFrame(animate);
  const time = performance.now();
  const delta = Math.min((time - prevTime) / 1000, 0.1);
  prevTime = time;
  // Manual movement when not following drive
  if (!drive.follow && !drive.playing && manualControls.isLocked) {
    velocity.x -= velocity.x * CONFIG.damping * delta;
    velocity.z -= velocity.z * CONFIG.damping * delta;
    direction.z = Number(keys['KeyW']) - Number(keys['KeyS']);
    direction.x = Number(keys['KeyD']) - Number(keys['KeyA']);
    direction.normalize();
    if (keys['KeyW'] || keys['KeyS']) velocity.z -= direction.z * CONFIG.moveSpeed * delta;
    if (keys['KeyA'] || keys['KeyD']) velocity.x -= direction.x * CONFIG.moveSpeed * delta;
    manualControls.moveRight(-velocity.x * delta);
    manualControls.moveForward(-velocity.z * delta);
    const pos = manualControls.getObject().position;
    const terrainY = getTerrainHeight(pos.x, pos.z);
    pos.y = terrainY + CONFIG.eyeHeight;
  }

  // Drive update
  const driveWasPlaying = drive.playing;
  if (trafficCameraMode === 'none') {
    drive.update(delta);
    if (driveWasPlaying && !drive.playing) finishCameraHistoryAction();
  }
  updateTraffic(delta);
  publishVehicleMonitorState(time);
  syncDriveProgressToFollowedVehicle();
  updateCameraPath(delta);
  updateTrafficCamera(delta);
  updateRoadsideTreeVisibility();

  const hudMode = $('hudMode');
  if (hudMode) {
    const projectionLabel = projectionMode === 'parallel' ? 'PARALLEL' : 'PERSPECTIVE';
    hudMode.textContent = trafficCameraMode !== 'none'
      ? `VEHÍCULO / ${trafficCameraLabels[trafficCameraMode].toUpperCase()}`
      : orbitControls.enabled ? `ORBIT / ${projectionLabel}`
      : drive.follow && drive.totalLength() > 0
        ? (drive.playing ? `DRIVE / ${projectionLabel}` : 'DRIVE / PAUSED')
      : manualControls.isLocked ? `WALK / ${projectionLabel}`
      : projectionLabel;
  }
  if (window.activeVehicleInfo) {
    const { easting, northing, elevation, speedKmh } = window.activeVehicleInfo;
    if ($('hudVehicleSpeed')) $('hudVehicleSpeed').textContent = `${speedKmh.toFixed(1)} km/h`;
    if ($('hudX')) $('hudX').textContent = easting.toFixed(3);
    if ($('hudY')) $('hudY').textContent = northing.toFixed(3);
    if ($('hudZ')) $('hudZ').textContent = elevation.toFixed(3);
  }
  const station = drive.stationAt(drive.t);
  if ($('hudStation')) $('hudStation').textContent = station === null ? '--' : formatStation(station);
  syncRouteScrubber();

  if (orbitControls.enabled) orbitControls.update();
  updateSurveyPointZoomScale();

  if (time - lastRenderTime >= 1000 / MAX_RENDER_FPS) {
    renderer.render(scene, camera);
    frames++;
    lastRenderTime = time;
  }
}
animate();

// ---------- Resize ----------
window.addEventListener('resize', () => {
  const aspect = window.innerWidth / Math.max(window.innerHeight, 1);
  if (camera.isPerspectiveCamera) {
    camera.aspect = aspect;
  } else {
    const viewHeight = camera.top - camera.bottom;
    camera.left = -viewHeight * aspect / 2;
    camera.right = viewHeight * aspect / 2;
  }
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  drive.setLineResolution(window.innerWidth, window.innerHeight);
  if (!routeStationOverlay.hidden) {
    updateRouteStationOverlay(drive.stationAt(drive.t), true);
  }
});

// ---------- FPS ----------
const fpsEl = document.createElement('div');
fpsEl.style.cssText = 'position:absolute;bottom:10px;right:10px;color:#fff;background:rgba(0,0,0,0.5);padding:4px 8px;border-radius:4px;font-size:12px;z-index:10;';
document.body.appendChild(fpsEl);
let lastFps = performance.now();
function updateFps() {
  const now = performance.now();
  if (now - lastFps >= 1000) {
    fpsEl.textContent = `FPS: ${frames}`;
    frames = 0;
    lastFps = now;
  }
  requestAnimationFrame(updateFps);
}
updateFps();

setStatus('Listo. Selecciona los archivos que desees cargar.');
