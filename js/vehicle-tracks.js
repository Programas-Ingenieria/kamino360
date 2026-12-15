import * as THREE from 'three';
import { connectedGeometryComponents } from './vehicle-wheels.js?v=20261214-18';

const TWO_PI = Math.PI * 2;

function positiveModulo(value, length) {
  return ((value % length) + length) % length;
}

export function getTrackSupportContacts(group, meshNames) {
  if (!group?.isObject3D || !Array.isArray(meshNames) || !meshNames.length) {
    throw new TypeError('La configuración de contactos de oruga no es válida.');
  }

  const requiredNames = new Set(meshNames);
  const meshes = [];
  group.updateMatrixWorld(true);
  const groupInverse = group.matrixWorld.clone().invert();
  group.traverse(object => {
    if (!object.isMesh || !requiredNames.has(object.name)) return;
    const positions = object.geometry.attributes.position;
    if (!positions) {
      throw new Error(`La malla de apoyo ${object.name} no contiene posiciones.`);
    }
    meshes.push({
      positions,
      toGroup: groupInverse.clone().multiply(object.matrixWorld)
    });
    requiredNames.delete(object.name);
  });

  if (requiredNames.size) {
    throw new Error(`No se encontraron las mallas de apoyo de oruga: ${[...requiredNames].join(', ')}.`);
  }

  const bounds = new THREE.Box3();
  const point = new THREE.Vector3();
  meshes.forEach(({ positions, toGroup }) => {
    for (let index = 0; index < positions.count; index++) {
      bounds.expandByPoint(
        point.fromBufferAttribute(positions, index).applyMatrix4(toGroup)
      );
    }
  });
  if (bounds.isEmpty()) {
    throw new Error('No se pudieron calcular las superficies de apoyo de las orugas.');
  }

  const middleX = (bounds.min.x + bounds.max.x) / 2;
  const middleZ = (bounds.min.z + bounds.max.z) / 2;
  const contacts = Array(4).fill(null);
  meshes.forEach(({ positions, toGroup }) => {
    for (let index = 0; index < positions.count; index++) {
      point.fromBufferAttribute(positions, index).applyMatrix4(toGroup);
      const side = point.x < middleX ? 0 : 1;
      const axle = point.z < middleZ ? 0 : 1;
      const contactIndex = side * 2 + axle;
      if (!contacts[contactIndex] || point.y < contacts[contactIndex].y) {
        contacts[contactIndex] = {
          x: point.x,
          y: point.y,
          z: point.z,
          centerY: point.y,
          radius: 0,
          axleIndex: axle
        };
      }
    }
  });

  if (contacts.some(contact => !contact)) {
    throw new Error('No se encontraron apoyos de oruga en ambos lados y ejes.');
  }
  return contacts;
}

function createTrackPath(bounds) {
  const radius = (bounds.max.z - bounds.min.z) / 2;
  const centerZ = (bounds.max.z + bounds.min.z) / 2;
  const leftX = bounds.min.x + radius;
  const rightX = bounds.max.x - radius;
  const straightLength = rightX - leftX;

  if (![radius, centerZ, leftX, rightX, straightLength].every(Number.isFinite) ||
    radius <= 0.01 || straightLength <= 0.01) {
    throw new Error('La geometría de la banda no define un recorrido cerrado válido.');
  }

  const straightArcLength = Math.PI * radius;
  const loopLength = 2 * straightLength + 2 * straightArcLength;

  function frameAt(distance) {
    let remaining = positiveModulo(distance, loopLength);
    if (remaining < straightLength) {
      return {
        x: leftX + remaining,
        z: centerZ + radius,
        tangentX: 1,
        tangentZ: 0
      };
    }

    remaining -= straightLength;
    if (remaining < straightArcLength) {
      const angle = Math.PI / 2 - remaining / radius;
      return {
        x: rightX + radius * Math.cos(angle),
        z: centerZ + radius * Math.sin(angle),
        tangentX: Math.sin(angle),
        tangentZ: -Math.cos(angle)
      };
    }

    remaining -= straightArcLength;
    if (remaining < straightLength) {
      return {
        x: rightX - remaining,
        z: centerZ - radius,
        tangentX: -1,
        tangentZ: 0
      };
    }

    remaining -= straightLength;
    const angle = -Math.PI / 2 - remaining / radius;
    return {
      x: leftX + radius * Math.cos(angle),
      z: centerZ + radius * Math.sin(angle),
      tangentX: Math.sin(angle),
      tangentZ: -Math.cos(angle)
    };
  }

  function closestFrame(x, z) {
    const candidates = [];
    const bottomX = THREE.MathUtils.clamp(x, leftX, rightX);
    candidates.push(bottomX - leftX);

    const rightAngle = THREE.MathUtils.clamp(
      Math.atan2(z - centerZ, x - rightX),
      -Math.PI / 2,
      Math.PI / 2
    );
    candidates.push(
      straightLength + (Math.PI / 2 - rightAngle) * radius
    );

    const topX = THREE.MathUtils.clamp(x, leftX, rightX);
    candidates.push(
      straightLength + straightArcLength + rightX - topX
    );

    let leftAngle = Math.atan2(z - centerZ, x - leftX);
    if (leftAngle > -Math.PI / 2) leftAngle -= TWO_PI;
    leftAngle = THREE.MathUtils.clamp(
      leftAngle,
      -3 * Math.PI / 2,
      -Math.PI / 2
    );
    candidates.push(
      2 * straightLength + straightArcLength +
        (-Math.PI / 2 - leftAngle) * radius
    );

    let nearest = null;
    candidates.forEach(distance => {
      const frame = frameAt(distance);
      const separation = Math.hypot(x - frame.x, z - frame.z);
      if (!nearest || separation < nearest.separation) {
        nearest = { ...frame, pathDistance: distance, separation };
      }
    });
    nearest.normalX = -nearest.tangentZ;
    nearest.normalZ = nearest.tangentX;
    return nearest;
  }

  return { frameAt, closestFrame, loopLength };
}

function buildDistanceMap(path, localToVehicle, sampleCount = 128) {
  const samples = [];
  let vehicleDistance = 0;
  let previous = null;

  for (let index = 0; index <= sampleCount; index++) {
    const sourceDistance = path.loopLength * index / sampleCount;
    const frame = path.frameAt(sourceDistance);
    const point = new THREE.Vector3(frame.x, 0, frame.z)
      .applyMatrix4(localToVehicle);
    if (previous) vehicleDistance += point.distanceTo(previous);
    samples.push({ sourceDistance, vehicleDistance });
    previous = point;
  }

  if (!Number.isFinite(vehicleDistance) || vehicleDistance <= 0.01) {
    throw new Error('No se pudo calcular la longitud física de la banda.');
  }
  return { samples, vehicleLoopLength: vehicleDistance };
}

function sourceToVehicleDistance(distance, pathLength, samples) {
  const normalized = positiveModulo(distance, pathLength) / pathLength *
    (samples.length - 1);
  const index = Math.min(samples.length - 2, Math.floor(normalized));
  const fraction = normalized - index;
  const first = samples[index].vehicleDistance;
  const second = samples[index + 1].vehicleDistance;
  return THREE.MathUtils.lerp(first, second, fraction);
}

function vehicleToSourceDistance(distance, vehicleLoopLength, pathLength, samples) {
  const target = positiveModulo(distance, vehicleLoopLength);
  let low = 0;
  let high = samples.length - 1;
  while (low + 1 < high) {
    const middle = Math.floor((low + high) / 2);
    if (samples[middle].vehicleDistance <= target) low = middle;
    else high = middle;
  }

  const first = samples[low];
  const second = samples[high];
  const span = second.vehicleDistance - first.vehicleDistance;
  const fraction = span > 1e-8
    ? (target - first.vehicleDistance) / span
    : 0;
  return THREE.MathUtils.lerp(first.sourceDistance, second.sourceDistance, fraction) %
    pathLength;
}

function matricesMatch(first, second) {
  return first.elements.every((value, index) =>
    Math.abs(value - second.elements[index]) < 1e-5
  );
}

export function prepareTrackBeltAnimation(
  mesh,
  pathMesh,
  group,
  {
    direction = 1,
    maxComponentDistance = 0.45,
    minSideDistance = 0.6,
    maxComponentSpan = 0.8
  } = {}
) {
  if (!mesh?.isMesh || !pathMesh?.isMesh || !group?.isObject3D ||
    ![direction, maxComponentDistance, minSideDistance, maxComponentSpan]
      .every(Number.isFinite) ||
    direction === 0 || maxComponentDistance <= 0 || minSideDistance < 0 ||
    maxComponentSpan <= 0) {
    throw new TypeError('La configuración de movimiento de banda no es válida.');
  }

  group.updateMatrixWorld(true);
  mesh.updateWorldMatrix(true, false);
  pathMesh.updateWorldMatrix(true, false);

  const groupInverse = group.matrixWorld.clone().invert();
  const localToVehicle = groupInverse.clone().multiply(mesh.matrixWorld);
  const pathToVehicle = groupInverse.clone().multiply(pathMesh.matrixWorld);
  if (!matricesMatch(localToVehicle, pathToVehicle)) {
    throw new Error('La banda y su malla guía deben compartir la misma transformación.');
  }

  const pathBounds = pathMesh.geometry.boundingBox ||
    (pathMesh.geometry.computeBoundingBox(), pathMesh.geometry.boundingBox);
  const path = createTrackPath(pathBounds);
  const distanceMap = buildDistanceMap(path, pathToVehicle);
  const sourceGeometry = mesh.geometry;
  const positionSource = sourceGeometry.attributes.position;
  if (!positionSource) {
    throw new Error(`La banda ${mesh.name} no contiene posiciones de vértices.`);
  }

  const modelInverse = mesh.matrixWorld.clone().invert();
  const geometryComponents = connectedGeometryComponents(mesh, modelInverse);
  const movingComponents = [];
  geometryComponents.forEach(component => {
    const center = component.center;
    const size = component.vertices.size
      ? (() => {
        const bounds = new THREE.Box3();
        component.vertices.forEach(index => {
          bounds.expandByPoint(new THREE.Vector3(
            positionSource.getX(index),
            positionSource.getY(index),
            positionSource.getZ(index)
          ));
        });
        return bounds.getSize(new THREE.Vector3());
      })()
      : new THREE.Vector3();
    if (Math.abs(center.y) < minSideDistance ||
      Math.max(size.x, size.z) > maxComponentSpan) return;

    const frame = path.closestFrame(center.x, center.z);
    if (frame.separation > maxComponentDistance) return;

    const indices = [...component.vertices];
    const basePositions = new Float32Array(indices.length * 3);
    const baseNormals = new Float32Array(indices.length * 3);
    const normalSource = sourceGeometry.attributes.normal;
    indices.forEach((vertexIndex, index) => {
      const offset = index * 3;
      basePositions[offset] = positionSource.getX(vertexIndex);
      basePositions[offset + 1] = positionSource.getY(vertexIndex);
      basePositions[offset + 2] = positionSource.getZ(vertexIndex);
      if (normalSource) {
        baseNormals[offset] = normalSource.getX(vertexIndex);
        baseNormals[offset + 1] = normalSource.getY(vertexIndex);
        baseNormals[offset + 2] = normalSource.getZ(vertexIndex);
      }
    });

    const relativeX = center.x - frame.x;
    const relativeZ = center.z - frame.z;
    movingComponents.push({
      indices,
      basePositions,
      baseNormals,
      center,
      alongOffset: relativeX * frame.tangentX + relativeZ * frame.tangentZ,
      normalOffset: relativeX * frame.normalX + relativeZ * frame.normalZ,
      baseFrame: frame,
      vehicleDistance: sourceToVehicleDistance(
        frame.pathDistance,
        path.loopLength,
        distanceMap.samples
      )
    });
  });

  if (!movingComponents.length) {
    throw new Error(`No se encontraron eslabones móviles en ${mesh.name}.`);
  }

  const geometry = sourceGeometry.clone();
  if (!geometry.attributes.normal) geometry.computeVertexNormals();
  mesh.geometry = geometry;
  mesh.frustumCulled = false;

  return {
    geometry,
    path,
    direction,
    components: movingComponents,
    samples: distanceMap.samples,
    sourceLoopLength: path.loopLength,
    vehicleLoopLength: distanceMap.vehicleLoopLength,
    positionAttribute: geometry.attributes.position,
    normalAttribute: geometry.attributes.normal,
    componentCount: movingComponents.length,
    vertexCount: movingComponents.reduce(
      (count, component) => count + component.indices.length,
      0
    )
  };
}

export function advanceTrackBeltAnimation(animation, travelDistance) {
  if (!animation?.components?.length || !Number.isFinite(travelDistance)) {
    throw new TypeError('El movimiento de banda requiere una distancia válida.');
  }
  if (Math.abs(travelDistance) <= 1e-8) return;

  const position = animation.positionAttribute;
  const normal = animation.normalAttribute;
  const directionDistance = travelDistance * animation.direction;

  animation.components.forEach(component => {
    const vehicleDistance = positiveModulo(
      component.vehicleDistance + directionDistance,
      animation.vehicleLoopLength
    );
    const sourceDistance = vehicleToSourceDistance(
      vehicleDistance,
      animation.vehicleLoopLength,
      animation.sourceLoopLength,
      animation.samples
    );
    const frame = animation.path.frameAt(sourceDistance);
    const centerX = frame.x +
      frame.tangentX * component.alongOffset +
      (-frame.tangentZ) * component.normalOffset;
    const centerZ = frame.z +
      frame.tangentZ * component.alongOffset +
      frame.tangentX * component.normalOffset;
    const angle = Math.atan2(frame.tangentZ, frame.tangentX) -
      Math.atan2(component.baseFrame.tangentZ, component.baseFrame.tangentX);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);

    component.indices.forEach((vertexIndex, index) => {
      const offset = index * 3;
      const relativeX = component.basePositions[offset] - component.center.x;
      const relativeZ = component.basePositions[offset + 2] - component.center.z;
      position.setXYZ(
        vertexIndex,
        centerX + relativeX * cos - relativeZ * sin,
        component.basePositions[offset + 1],
        centerZ + relativeX * sin + relativeZ * cos
      );
      normal.setXYZ(
        vertexIndex,
        component.baseNormals[offset] * cos - component.baseNormals[offset + 2] * sin,
        component.baseNormals[offset + 1],
        component.baseNormals[offset] * sin + component.baseNormals[offset + 2] * cos
      );
    });
  });

  position.needsUpdate = true;
  normal.needsUpdate = true;
}
