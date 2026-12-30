import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Int16BufferAttribute,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  Uint16BufferAttribute,
  Vector3
} from 'three';
import {
  applyWheelRoll,
  hasWheelAncestorMatching,
  isVehicleTireMesh,
  splitVehicleWheelMeshes,
  splitVehicleWheelMeshesBySpatialCenters
} from '../js/vehicle-wheels.js';

function triangleMesh(name, vertices) {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3));
  geometry.setIndex([0, 1, 2]);
  const mesh = new Mesh(geometry, new MeshBasicMaterial());
  mesh.name = name;
  return mesh;
}

test('matches steerable wheel groups through nested tire meshes', () => {
  const model = new Group();
  const rearWheel = new Group();
  rearWheel.name = 'wheel_BL001';
  const frontWheel = new Group();
  frontWheel.name = 'wheel_FL001';
  const tire = triangleMesh('wheel_FL_tires001', [
    0, 1, 0,
    0, 0, 1,
    0, -1, 0
  ]);
  model.add(rearWheel, frontWheel);
  frontWheel.add(tire);

  const frontMatcher = /^wheel_F[LR][.]?001$/i;
  assert.equal(hasWheelAncestorMatching(tire, frontMatcher), true);
  assert.equal(hasWheelAncestorMatching(rearWheel, frontMatcher), false);
  assert.equal(hasWheelAncestorMatching(
    rearWheel,
    /^wheel_(?:BL|BR|FL|FR)[.]?001$/i
  ), true);
  assert.equal(/^wheel_(?:BL|BR|FL|FR)[.]?001$/i.test('wheel_FR.001'), true);
});

test('excludes a spare tire by its ancestor name but keeps road tires', () => {
  const spareMount = new Group();
  spareMount.name = 'wheel_spare_tire';
  const spareTire = new Mesh(new BufferGeometry(), new MeshBasicMaterial());
  spareTire.material.name = 'Rubber_Tire_R0.7.000';
  spareMount.add(spareTire);

  const rearWheel = new Group();
  rearWheel.name = 'Tire_Empty_Rear_Left';
  const roadTire = new Mesh(new BufferGeometry(), new MeshBasicMaterial());
  roadTire.name = 'Tire_Rear_Left';
  rearWheel.add(roadTire);

  assert.equal(isVehicleTireMesh(spareTire), false);
  assert.equal(isVehicleTireMesh(roadTire), true);
});

test('spatial wheel pivots keep lug meshes on the configured axle as they roll', () => {
  const model = new Group();
  const rim = triangleMesh('rim', [
    0, 1, 0,
    0, 0, 1,
    0, -1, 0
  ]);
  const lugBolts = triangleMesh('lugBolts', [
    0, 0.7, 0.7,
    0, 0.8, 0.6,
    0, 0.6, 0.8
  ]);
  model.add(rim, lugBolts);

  const [wheelPivot] = splitVehicleWheelMeshesBySpatialCenters(model, {
    meshes: ['rim', 'lugBolts'],
    wheelCenters: [{ x: 0, y: 0, z: 0 }],
    wheelAxleDirection: [1, 0, 0]
  });

  assert.deepEqual(wheelPivot.userData.trafficWheelAxleDirection, [1, 0, 0]);
  const boltPart = wheelPivot.children.find(part => part.name.startsWith('lugBolts'));
  assert.ok(boltPart);
  const boltVertex = new Vector3().fromBufferAttribute(boltPart.geometry.attributes.position, 0);
  const pointBefore = boltPart.localToWorld(boltVertex.clone());

  applyWheelRoll({
    object: wheelPivot,
    baseQuaternion: new Quaternion()
  }, Math.PI / 2);
  wheelPivot.updateMatrixWorld(true);
  const pointAfter = boltPart.localToWorld(boltVertex.clone());

  assert.ok(pointAfter.distanceTo(pointBefore) > 0.5);
});

test('spatial wheel splitting keeps tire tread rotating and distant details stationary', () => {
  const model = new Group();
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([
    0, 0.5, 0.5,
    0, 0.6, 0.4,
    0, 0.4, 0.6,
    0, 1.05, 0.4,
    0, 1.15, 0.4,
    0, 1.1, 0.5,
    0, 0, 3,
    0, 0.1, 3,
    0, -0.1, 3
  ], 3));
  geometry.setIndex([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  const mesh = new Mesh(geometry, new MeshBasicMaterial());
  mesh.name = 'wheelAndDistantDetail';
  model.add(mesh);

  const [wheelPivot] = splitVehicleWheelMeshesBySpatialCenters(model, {
    meshes: ['wheelAndDistantDetail'],
    wheelCenters: [{ x: 0, y: 0, z: 0 }],
    maxWheelDistance: 1.45
  });

  assert.equal(wheelPivot.children.length, 1);
  assert.equal(wheelPivot.children[0].geometry.index.count, 6);
  assert.equal(model.getObjectByName('wheelAndDistantDetail').geometry.index.count, 3);
});

test('wheel splitting keeps quantized positions and normalized UVs intact', () => {
  const model = new Group();
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Int16BufferAttribute([
    16384, 0, 0,
    16384, 16384, 0,
    16384, 0, 16384
  ], 3, true));
  geometry.setAttribute('uv', new Uint16BufferAttribute([
    0, 0,
    32768, 0,
    0, 65535
  ], 2, true));
  geometry.setIndex([0, 1, 2]);
  const wheel = new Mesh(geometry, new MeshBasicMaterial());
  wheel.name = 'wheel';
  model.add(wheel);

  const [pivot] = splitVehicleWheelMeshes(model, {
    anchor: 'wheel',
    meshes: ['wheel'],
    wheelCount: 1
  });
  const splitGeometry = pivot.children[0].geometry;
  const position = splitGeometry.attributes.position;
  const uv = splitGeometry.attributes.uv;

  assert.ok(position.array instanceof Float32Array);
  assert.equal(position.normalized, false);
  assert.ok(Math.max(...position.array.map(Math.abs)) > 0.2);
  assert.ok(uv.normalized);
  assert.equal(uv.array[2], 32768);
  assert.equal(uv.array[5], 65535);
});
