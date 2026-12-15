import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BoxGeometry,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  Vector3
} from 'three';
import {
  advanceTrackBeltAnimation,
  getTrackSupportContacts,
  prepareTrackBeltAnimation
} from '../js/vehicle-tracks.js';

test('track support contacts use actual low vertices on each side and axle', () => {
  const group = new Group();
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([
    -1, 0, -2,
    -1, 0.1, 2,
    1, 0.2, -2,
    1, 0.3, 2,
    -1, 1, 0,
    1, 1, 0
  ], 3));
  const track = new Mesh(geometry, new MeshBasicMaterial());
  track.name = 'track';
  group.add(track);

  const contacts = getTrackSupportContacts(group, ['track']);

  assert.deepEqual(contacts.map(contact => [
    Math.sign(contact.x),
    contact.axleIndex,
    Number(contact.centerY.toFixed(2))
  ]), [
    [-1, 0, 0],
    [-1, 1, 0.1],
    [1, 0, 0.2],
    [1, 1, 0.3]
  ]);
});

test('track belt components move around the loop while non-belt geometry stays put', () => {
  const group = new Group();
  const material = new MeshBasicMaterial();
  const pathMesh = new Mesh(new BoxGeometry(4, 2, 2), material);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([
    0, 0.8, 0.95,
    0.1, 0.8, 0.95,
    0, 0.8, 1,
    0, 0.8, 0,
    0.1, 0.8, 0,
    0, 0.8, 0.1
  ], 3));
  geometry.setIndex([0, 1, 2, 3, 4, 5]);
  geometry.computeVertexNormals();
  const beltMesh = new Mesh(geometry, material);
  group.add(pathMesh, beltMesh);
  group.updateMatrixWorld(true);

  const animation = prepareTrackBeltAnimation(beltMesh, pathMesh, group, {
    direction: 1,
    maxComponentDistance: 0.2,
    minSideDistance: 0.6,
    maxComponentSpan: 0.5
  });
  const positions = animation.positionAttribute;
  const beltBefore = new Vector3().fromBufferAttribute(positions, 0);
  const stationaryBefore = new Vector3().fromBufferAttribute(positions, 3);

  advanceTrackBeltAnimation(animation, 1);

  const beltAfter = new Vector3().fromBufferAttribute(positions, 0);
  const stationaryAfter = new Vector3().fromBufferAttribute(positions, 3);
  assert.equal(animation.componentCount, 1);
  assert.ok(beltAfter.distanceTo(beltBefore) > 0.5);
  assert.ok(stationaryAfter.distanceTo(stationaryBefore) < 1e-6);
});
