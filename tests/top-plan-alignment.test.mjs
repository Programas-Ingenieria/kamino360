import assert from 'node:assert/strict';
import test from 'node:test';
import {
  closestTopPlanSegment,
  createTopPlanAlignmentPath
} from '../js/top-plan-alignment.mjs';

test('creates a circular curve with the requested radius and exact station length', () => {
  const result = createTopPlanAlignmentPath([
    { x: 0, y: 0, z: 0 },
    { x: 20, y: 0, z: 0 },
    { x: 20, y: 0, z: 20 }
  ], 10);

  assert.equal(result.error, null);
  assert.ok(result.points.length > 10);
  assert.ok(Math.abs(result.length - (20 + 5 * Math.PI)) < 1e-9);
  assert.ok(Math.abs(result.points[0].x) < 1e-9);
  assert.ok(Math.abs(result.points.at(-1).z - 20) < 1e-9);
  assert.deepEqual(
    result.geometryPoints.map(point => point.geometryType),
    ['pc', 'pi', 'pt']
  );
  assert.ok(result.geometryPoints[0].station < result.geometryPoints[1].station);
  assert.ok(result.geometryPoints[1].station < result.geometryPoints[2].station);
});

test('rejects a radius that would make adjacent curves overlap', () => {
  const result = createTopPlanAlignmentPath([
    { x: 0, y: 0, z: 0 },
    { x: 10, y: 0, z: 0 },
    { x: 10, y: 0, z: 10 },
    { x: 20, y: 0, z: 10 }
  ], 8);

  assert.match(result.error, /no cabe/i);
});

test('builds a curve for a turn in the opposite direction', () => {
  const result = createTopPlanAlignmentPath([
    { x: 0, y: 0, z: 0 },
    { x: 20, y: 0, z: 0 },
    { x: 20, y: 0, z: -20 }
  ], 10);

  assert.equal(result.error, null);
  assert.ok(Math.abs(result.length - (20 + 5 * Math.PI)) < 1e-9);
  assert.ok(Math.abs(result.points.at(-1).z + 20) < 1e-9);
});

test('allows an independent curve radius at each PI', () => {
  const result = createTopPlanAlignmentPath([
    { x: 0, y: 0, z: 0 },
    { x: 40, y: 0, z: 0 },
    { x: 40, y: 0, z: 40 },
    { x: 80, y: 0, z: 40 }
  ], [0, 5, 10, 0]);

  assert.equal(result.error, null);
  assert.ok(Math.abs(result.length - (120 - (2 - Math.PI / 2) * 15)) < 1e-9);
  assert.deepEqual(
    result.geometryPoints.map(point => point.geometryType),
    ['pc', 'pi', 'pt', 'pc', 'pi', 'pt']
  );
});

test('inserts a clicked vertex on the nearest segment and preserves its order', () => {
  const controls = [
    { x: 0, y: 0, z: 0 },
    { x: 10, y: 2, z: 0 },
    { x: 10, y: 4, z: 10 }
  ];
  const clicked = { x: 10, y: 8, z: 4 };
  const nearest = closestTopPlanSegment(controls, clicked);

  assert.equal(nearest.index, 1);
  assert.ok(Math.abs(nearest.fraction - 0.4) < 1e-9);
  const inserted = {
    x: clicked.x,
    y: controls[1].y + (controls[2].y - controls[1].y) * nearest.fraction,
    z: clicked.z
  };
  controls.splice(nearest.index + 1, 0, inserted);
  assert.deepEqual(controls[2], { x: 10, y: 2.8, z: 4 });
});
