import assert from 'node:assert/strict';
import test from 'node:test';
import {
  alignmentModelOrigin,
  alignmentToPoints,
  crossSectionSurfaceToMesh,
  horizontalToScene,
  surfaceModelOrigin,
  surfaceToMesh
} from '../js/landxml.js';

test('maps Civil 3D northing-first coordinates to East-right and North-up in Top view', () => {
  const alignment = {
    points: [
      { x: 1000000, y: 500000, z: 10, station: 0 },
      { x: 1000100, y: 500200, z: 10, station: 100 }
    ]
  };
  const origin = alignmentModelOrigin(alignment);
  const points = alignmentToPoints(alignment, 1, origin);

  assert.equal(origin.xIsNorthing, true);
  assert.deepEqual(
    points.map(point => [point.x, point.z]),
    [[-100, 50], [100, -50]]
  );
});

test('uses the same East-right and North-up axes for a northing-first surface', () => {
  const surface = {
    name: 'Civil surface',
    points: [
      { x: 1000000, y: 500000, z: 10 },
      { x: 1000100, y: 500200, z: 10 },
      { x: 1000200, y: 500100, z: 10 }
    ],
    faces: [[0, 1, 2]]
  };
  const origin = surfaceModelOrigin(surface);
  const mesh = surfaceToMesh(surface, 1, origin);
  const position = mesh.geometry.getAttribute('position');

  assert.equal(origin.xIsNorthing, true);
  assert.deepEqual(
    [position.getX(0), position.getZ(0)],
    [-100, 100]
  );
});

test('keeps corridor cross sections aligned with a northing-first baseline', () => {
  const alignment = {
    points: [
      { x: 1000000, y: 500000, z: 10, station: 0 },
      { x: 1000100, y: 500000, z: 10, station: 100 }
    ],
    crossSections: [0, 100].map(station => ({
      station,
      surfaces: [{
        name: 'Terreno natural',
        relative: false,
        points: [
          { offset: -5, elevation: 9 },
          { offset: 5, elevation: 9 }
        ]
      }]
    }))
  };
  const origin = alignmentModelOrigin(alignment);
  const mesh = crossSectionSurfaceToMesh(alignment, /terreno natural/i, 1, origin);

  assert.ok(mesh);
  const position = mesh.geometry.getAttribute('position');
  assert.deepEqual(
    [[position.getX(0), position.getZ(0)], [position.getX(64), position.getZ(64)]],
    [[-5, 50], [-5, -50]]
  );
  mesh.geometry.dispose();
  mesh.material.dispose();
});

test('maps easting-first coordinates to East-right and North-up scene coordinates', () => {
  assert.deepEqual(
    horizontalToScene(
      { x: 500010, y: 1000020 },
      { x: 500000, y: 1000000, xIsNorthing: false }
    ),
    { x: 10, z: -20 }
  );
});
