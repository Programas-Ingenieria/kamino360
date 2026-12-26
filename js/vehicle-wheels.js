import * as THREE from 'three';

const IRIZAR_WHEEL_MESH_NAMES = ['5pelek', 'rim2Shape002', 'rim2Shape002_1'];
const MAX_WHEEL_COMPONENT_DISTANCE = 0.8;

export function hasWheelAncestorMatching(object, matcher) {
  if (!object?.isObject3D || !(matcher instanceof RegExp)) {
    throw new TypeError('El objeto de rueda y el patrón de nombres deben ser válidos.');
  }
  for (let ancestor = object; ancestor; ancestor = ancestor.parent) {
    matcher.lastIndex = 0;
    if (matcher.test(ancestor.name || '')) return true;
  }
  return false;
}

export function isVehicleTireMesh(object) {
  if (!object?.isMesh) return false;
  for (let ancestor = object; ancestor; ancestor = ancestor.parent) {
    if (/(?:spare|extra)/i.test(ancestor.name || '')) return false;
  }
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

export function connectedGeometryComponents(mesh, modelInverse) {
  const geometry = mesh.geometry;
  const indices = geometry.index;
  const positions = geometry.attributes.position;
  if (!indices || indices.count % 3 !== 0 || !positions) {
    throw new Error(`La malla ${mesh.name} no tiene triángulos indexados válidos.`);
  }
  if (geometry.groups.length) {
    throw new Error(`La malla ${mesh.name} usa grupos de materiales no compatibles con la división de ruedas.`);
  }

  const parents = Int32Array.from({ length: positions.count }, (_, index) => index);
  const ranks = new Uint8Array(positions.count);
  const findRoot = index => {
    let root = index;
    while (parents[root] !== root) root = parents[root];
    while (parents[index] !== index) {
      const next = parents[index];
      parents[index] = root;
      index = next;
    }
    return root;
  };
  const join = (first, second) => {
    let firstRoot = findRoot(first);
    let secondRoot = findRoot(second);
    if (firstRoot === secondRoot) return;
    if (ranks[firstRoot] < ranks[secondRoot]) {
      [firstRoot, secondRoot] = [secondRoot, firstRoot];
    }
    parents[secondRoot] = firstRoot;
    if (ranks[firstRoot] === ranks[secondRoot]) ranks[firstRoot]++;
  };

  for (let index = 0; index < indices.count; index += 3) {
    const first = indices.getX(index);
    const second = indices.getX(index + 1);
    const third = indices.getX(index + 2);
    join(first, second);
    join(second, third);
  }

  const components = new Map();
  for (let index = 0; index < indices.count; index += 3) {
    const first = indices.getX(index);
    const second = indices.getX(index + 1);
    const third = indices.getX(index + 2);
    const root = findRoot(first);
    let component = components.get(root);
    if (!component) {
      component = { indices: [], vertices: new Set() };
      components.set(root, component);
    }
    component.indices.push(first, second, third);
    component.vertices.add(first);
    component.vertices.add(second);
    component.vertices.add(third);
  }

  const sourceToModel = modelInverse.clone().multiply(mesh.matrixWorld);
  return Array.from(components.values(), component => {
    const bounds = new THREE.Box3();
    component.vertices.forEach(index => {
      bounds.expandByPoint(new THREE.Vector3(
        positions.getX(index),
        positions.getY(index),
        positions.getZ(index)
      ).applyMatrix4(sourceToModel));
    });
    component.center = bounds.getCenter(new THREE.Vector3());
    return component;
  });
}

function readAttributeComponent(attribute, index, component) {
  const stride = attribute.isInterleavedBufferAttribute
    ? attribute.data.stride
    : attribute.itemSize;
  const offset = attribute.isInterleavedBufferAttribute ? attribute.offset : 0;
  return attribute.array[index * stride + offset + component];
}

function createWheelPartGeometry(mesh, components, wheelCenter, modelInverse) {
  const sourceGeometry = mesh.geometry;
  const sourceToModel = modelInverse.clone().multiply(mesh.matrixWorld);
  const sourceToPivot = new THREE.Matrix4()
    .makeTranslation(-wheelCenter.x, -wheelCenter.y, -wheelCenter.z)
    .multiply(sourceToModel);
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(sourceToPivot);
  const directionMatrix = new THREE.Matrix3().setFromMatrix4(sourceToPivot);
  const vertexIndices = [];
  const remappedIndices = [];
  const vertexMap = new Map();

  components.forEach(component => {
    component.indices.forEach(index => {
      if (!vertexMap.has(index)) {
        vertexMap.set(index, vertexIndices.length);
        vertexIndices.push(index);
      }
      remappedIndices.push(vertexMap.get(index));
    });
  });

  const geometry = new THREE.BufferGeometry();
  Object.entries(sourceGeometry.attributes).forEach(([name, source]) => {
    const transformedAttribute = ['position', 'normal', 'tangent'].includes(name);
    const values = transformedAttribute
      ? new Float32Array(vertexIndices.length * source.itemSize)
      : new source.array.constructor(vertexIndices.length * source.itemSize);
    vertexIndices.forEach((sourceIndex, vertexIndex) => {
      const targetIndex = vertexIndex * source.itemSize;
      if (name === 'position') {
        const position = new THREE.Vector3(
          source.getX(sourceIndex),
          source.getY(sourceIndex),
          source.getZ(sourceIndex)
        ).applyMatrix4(sourceToPivot);
        values[targetIndex] = position.x;
        values[targetIndex + 1] = position.y;
        values[targetIndex + 2] = position.z;
      } else if (name === 'normal') {
        const normal = new THREE.Vector3(
          source.getX(sourceIndex),
          source.getY(sourceIndex),
          source.getZ(sourceIndex)
        ).applyMatrix3(normalMatrix).normalize();
        values[targetIndex] = normal.x;
        values[targetIndex + 1] = normal.y;
        values[targetIndex + 2] = normal.z;
      } else if (name === 'tangent') {
        const tangent = new THREE.Vector3(
          source.getX(sourceIndex),
          source.getY(sourceIndex),
          source.getZ(sourceIndex)
        ).applyMatrix3(directionMatrix).normalize();
        values[targetIndex] = tangent.x;
        values[targetIndex + 1] = tangent.y;
        values[targetIndex + 2] = tangent.z;
        if (source.itemSize > 3) {
          values[targetIndex + 3] = source.getW(sourceIndex);
        }
      } else {
        for (let component = 0; component < source.itemSize; component++) {
          values[targetIndex + component] = readAttributeComponent(source, sourceIndex, component);
        }
      }
    });
    geometry.setAttribute(
      name,
      new THREE.BufferAttribute(
        values,
        source.itemSize,
        transformedAttribute ? false : source.normalized
      )
    );
  });
  geometry.setIndex(remappedIndices);
  if (!geometry.attributes.normal) geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

export function attachMeshComponentsToWheelPivots(
  model,
  mesh,
  wheelPivots,
  shouldAttach,
  namePrefix = 'wheel component'
) {
  if (!model?.isObject3D || !mesh?.isMesh || !Array.isArray(wheelPivots) ||
    !wheelPivots.length || typeof shouldAttach !== 'function') {
    throw new TypeError('El modelo, la malla, los pivotes y el filtro deben ser válidos.');
  }
  model.updateMatrixWorld(true);
  const modelInverse = model.matrixWorld.clone().invert();
  const components = connectedGeometryComponents(mesh, modelInverse);
  const movingComponents = components.filter(shouldAttach);
  if (!movingComponents.length) return 0;

  movingComponents.forEach((component, index) => {
    const pivot = wheelPivots.reduce((nearest, candidate) =>
      candidate.position.distanceToSquared(component.center) <
        nearest.position.distanceToSquared(component.center)
        ? candidate
        : nearest
    );
    const part = new THREE.Mesh(
      createWheelPartGeometry(mesh, [component], pivot.position, modelInverse),
      mesh.material
    );
    part.name = `${namePrefix} ${index + 1}`;
    part.castShadow = mesh.castShadow;
    part.receiveShadow = mesh.receiveShadow;
    part.frustumCulled = mesh.frustumCulled;
    part.renderOrder = mesh.renderOrder;
    pivot.add(part);
  });

  const movingVertices = new Set(movingComponents.flatMap(component => component.indices));
  const sourceIndices = mesh.geometry.index;
  const keptIndices = [];
  for (let index = 0; index < sourceIndices.count; index += 3) {
    const firstVertex = sourceIndices.getX(index);
    if (movingVertices.has(firstVertex)) continue;
    keptIndices.push(
      firstVertex,
      sourceIndices.getX(index + 1),
      sourceIndices.getX(index + 2)
    );
  }
  mesh.geometry = mesh.geometry.clone();
  mesh.geometry.setIndex(keptIndices);
  mesh.geometry.computeBoundingBox();
  mesh.geometry.computeBoundingSphere();
  model.updateMatrixWorld(true);
  return movingComponents.length;
}

export function applyWheelRoll(wheel, angle) {
  if (!wheel?.object?.isObject3D || !wheel.baseQuaternion?.isQuaternion ||
    !Number.isFinite(angle)) {
    throw new TypeError('El pivote y la orientación base de la rueda deben ser válidos.');
  }
  wheel.object.quaternion.copy(wheel.baseQuaternion);
  wheel.object.rotateX(angle);
}

export function splitIrizarWheelMeshes(model) {
  model.updateMatrixWorld(true);
  const meshes = IRIZAR_WHEEL_MESH_NAMES.map(name => model.getObjectByName(name));
  if (meshes.some(mesh => !mesh?.isMesh)) {
    throw new Error('No se encontraron las mallas de rueda esperadas del Irizar i6.');
  }

  const modelInverse = model.matrixWorld.clone().invert();
  const wheelComponents = connectedGeometryComponents(meshes[0], modelInverse);
  if (wheelComponents.length !== 4) {
    throw new Error(`Se esperaban cuatro ruedas Irizar y se detectaron ${wheelComponents.length}.`);
  }
  const wheelCenters = wheelComponents.map(component => component.center);
  const wheelPivots = wheelCenters.map((center, index) => {
    const pivot = new THREE.Group();
    pivot.name = `trafficWheelPivot-${index + 1}`;
    pivot.position.copy(center);
    pivot.rotation.order = 'YXZ';
    pivot.userData.trafficWheelPivot = true;
    model.add(pivot);
    return pivot;
  });

  meshes.forEach(mesh => {
    const components = connectedGeometryComponents(mesh, modelInverse);
    const componentsByWheel = wheelCenters.map(() => []);
    components.forEach(component => {
      let nearestWheel = 0;
      let nearestDistance = component.center.distanceTo(wheelCenters[0]);
      for (let index = 1; index < wheelCenters.length; index++) {
        const distance = component.center.distanceTo(wheelCenters[index]);
        if (distance < nearestDistance) {
          nearestWheel = index;
          nearestDistance = distance;
        }
      }
      if (nearestDistance <= MAX_WHEEL_COMPONENT_DISTANCE) {
        componentsByWheel[nearestWheel].push(component);
      }
    });

    componentsByWheel.forEach((wheelComponentsForMesh, index) => {
      if (!wheelComponentsForMesh.length) return;
      const part = new THREE.Mesh(
        createWheelPartGeometry(mesh, wheelComponentsForMesh, wheelCenters[index], modelInverse),
        mesh.material
      );
      part.name = `${mesh.name} wheel ${index + 1}`;
      part.castShadow = mesh.castShadow;
      part.receiveShadow = mesh.receiveShadow;
      part.frustumCulled = mesh.frustumCulled;
      part.renderOrder = mesh.renderOrder;
      wheelPivots[index].add(part);
    });
    mesh.parent?.remove(mesh);
  });

  if (wheelPivots.some(pivot => pivot.children.length === 0)) {
    throw new Error('No se pudieron asignar todas las mallas a las ruedas del Irizar i6.');
  }
  model.updateMatrixWorld(true);
  return wheelPivots;
}

export function splitVehicleWheelMeshes(
  model,
  { anchor, meshes, wheelCount, wheelCenters: configuredWheelCenters }
) {
  model.updateMatrixWorld(true);
  const anchorNames = Array.isArray(anchor) ? anchor : [anchor];
  const anchorLabel = anchorNames.join(', ');
  const meshNames = [...new Set([...anchorNames, ...meshes])];
  const meshesByName = new Map(meshNames.map(name => {
    const object = model.getObjectByName(name);
    const namedMeshes = [];
    object?.traverse(child => {
      if (child.isMesh) namedMeshes.push(child);
    });
    return [name, namedMeshes];
  }));
  const anchorMeshes = [...new Set(anchorNames.flatMap(name => meshesByName.get(name) || []))];
  const partMeshes = [...new Set(meshNames.flatMap(name => meshesByName.get(name) || []))];
  const missingNames = meshNames.filter(name => !meshesByName.get(name)?.length);
  if (!anchorMeshes.length || !partMeshes.length || missingNames.length) {
    throw new Error(
      `No se encontraron las mallas de rueda esperadas para ${anchorLabel}: ${missingNames.join(', ')}.`
    );
  }
  if (!Number.isInteger(wheelCount) || wheelCount < 1) {
    throw new Error(`La cantidad de ruedas configurada para ${anchorLabel} no es válida.`);
  }
  if (configuredWheelCenters !== undefined &&
    (!Array.isArray(configuredWheelCenters) ||
      configuredWheelCenters.length !== wheelCount ||
      configuredWheelCenters.some(center =>
        !center || ![center.x, center.y, center.z].every(Number.isFinite)
      ))) {
    throw new Error(`Los centros configurados para las ruedas de ${anchorLabel} no son válidos.`);
  }

  const modelInverse = model.matrixWorld.clone().invert();
  const anchorComponents = anchorMeshes.flatMap(mesh =>
    connectedGeometryComponents(mesh, modelInverse)
  );
  if (anchorComponents.length < wheelCount) {
    throw new Error(`No se detectaron suficientes componentes para separar las ruedas de ${anchorLabel}.`);
  }

  const points = anchorComponents.map(component => component.center);
  const wheelCenters = configuredWheelCenters
    ? configuredWheelCenters.map(center => new THREE.Vector3(center.x, center.y, center.z))
    : (() => {
      const mean = points.reduce((sum, point) => sum.add(point), new THREE.Vector3())
        .multiplyScalar(1 / points.length);
      const centers = [
        points.reduce((farthest, point) =>
          point.distanceToSquared(mean) > farthest.distanceToSquared(mean) ? point : farthest
        ).clone()
      ];
      while (centers.length < wheelCount) {
        let farthestPoint = points[0];
        let farthestDistance = -1;
        for (const point of points) {
          const nearestDistance = Math.min(...centers.map(center => center.distanceToSquared(point)));
          if (nearestDistance > farthestDistance) {
            farthestPoint = point;
            farthestDistance = nearestDistance;
          }
        }
        centers.push(farthestPoint.clone());
      }
      return centers;
    })();

  for (let iteration = 0; !configuredWheelCenters && iteration < 40; iteration++) {
    const componentsByWheel = wheelCenters.map(() => []);
    anchorComponents.forEach(component => {
      let nearestWheel = 0;
      for (let index = 1; index < wheelCenters.length; index++) {
        if (component.center.distanceToSquared(wheelCenters[index]) <
          component.center.distanceToSquared(wheelCenters[nearestWheel])) {
          nearestWheel = index;
        }
      }
      componentsByWheel[nearestWheel].push(component);
    });
    const updatedCenters = componentsByWheel.map((components, index) => {
      if (!components.length) return wheelCenters[index];
      return components.reduce(
        (center, component) => center.add(component.center),
        new THREE.Vector3()
      ).multiplyScalar(1 / components.length);
    });
    const converged = updatedCenters.every((center, index) =>
      center.distanceToSquared(wheelCenters[index]) < 1e-12
    );
    wheelCenters.splice(0, wheelCenters.length, ...updatedCenters);
    if (converged) break;
  }
  const anchorWheelCounts = wheelCenters.map(() => 0);
  anchorComponents.forEach(component => {
    let nearestWheel = 0;
    for (let index = 1; index < wheelCenters.length; index++) {
      if (component.center.distanceToSquared(wheelCenters[index]) <
        component.center.distanceToSquared(wheelCenters[nearestWheel])) {
        nearestWheel = index;
      }
    }
    anchorWheelCounts[nearestWheel]++;
  });
  if (anchorWheelCounts.some(count => count === 0)) {
    throw new Error(`No se pudieron identificar las ${wheelCount} ruedas de ${anchorLabel}.`);
  }

  const wheelPivots = wheelCenters.map((center, index) => {
    const pivot = new THREE.Group();
    pivot.name = `trafficWheelPivot-${index + 1}`;
    pivot.position.copy(center);
    pivot.rotation.order = 'YXZ';
    pivot.userData.trafficWheelPivot = true;
    model.add(pivot);
    return pivot;
  });

  partMeshes.forEach(mesh => {
    const components = connectedGeometryComponents(mesh, modelInverse);
    const componentsByWheel = wheelCenters.map(() => []);
    components.forEach(component => {
      let nearestWheel = 0;
      for (let index = 1; index < wheelCenters.length; index++) {
        if (component.center.distanceToSquared(wheelCenters[index]) <
          component.center.distanceToSquared(wheelCenters[nearestWheel])) {
          nearestWheel = index;
        }
      }
      componentsByWheel[nearestWheel].push(component);
    });
    componentsByWheel.forEach((wheelComponents, index) => {
      if (!wheelComponents.length) return;
      const part = new THREE.Mesh(
        createWheelPartGeometry(mesh, wheelComponents, wheelCenters[index], modelInverse),
        mesh.material
      );
      part.name = `${mesh.name} wheel ${index + 1}`;
      part.castShadow = mesh.castShadow;
      part.receiveShadow = mesh.receiveShadow;
      part.frustumCulled = mesh.frustumCulled;
      part.renderOrder = mesh.renderOrder;
      if (anchorMeshes.includes(mesh)) part.userData.trafficWheelContact = true;
      wheelPivots[index].add(part);
    });
    mesh.parent?.remove(mesh);
  });

  if (wheelPivots.some(pivot => pivot.children.length === 0)) {
    throw new Error(`No se pudieron asignar todas las mallas a las ruedas de ${anchorLabel}.`);
  }
  model.updateMatrixWorld(true);
  return wheelPivots;
}

export function splitVehicleWheelMeshesBySpatialCenters(
  model,
  {
    meshes,
    wheelCenters: configuredWheelCenters,
    meshSpatialMatchers = {},
    stationaryCenters = [],
    maxWheelDistance,
    wheelCenterIndicesByMesh = {},
    wheelAxleDirection
  }
) {
  model.updateMatrixWorld(true);
  const meshNames = [...new Set(meshes || [])];
  const wheelCenters = configuredWheelCenters?.map(center =>
    new THREE.Vector3(center.x, center.y, center.z)
  );
  const fixedCenters = stationaryCenters.map(center =>
    new THREE.Vector3(center.x, center.y, center.z)
  );
  if (!meshNames.length || !wheelCenters?.length ||
    [...wheelCenters, ...fixedCenters].some(center =>
      ![center.x, center.y, center.z].every(Number.isFinite)
    )) {
    throw new Error('La configuración de división espacial de ruedas no es válida.');
  }
  if (wheelAxleDirection !== undefined &&
    (!Array.isArray(wheelAxleDirection) ||
      wheelAxleDirection.length !== 3 ||
      !wheelAxleDirection.every(Number.isFinite) ||
      Math.hypot(...wheelAxleDirection) <= 0.001)) {
    throw new Error('La dirección del eje de rueda configurada no es válida.');
  }
  const sourceMeshes = [];
  const missingNames = [];
  const allowedWheelCenterIndicesByMesh = new WeakMap();
  const normalizeMeshName = value => value.toLowerCase().replace(/[^a-z0-9]/g, '');
  meshNames.forEach(name => {
    const object = model.getObjectByName(name);
    const namedMeshes = new Set();
    const collectNamedMeshes = candidate => candidate?.traverse(child => {
      if (child.isMesh) namedMeshes.add(child);
    });
    collectNamedMeshes(object);
    if (!namedMeshes.size) {
      const normalizedName = normalizeMeshName(name);
      model.traverse(candidate => {
        const candidateName = normalizeMeshName(candidate.name || '');
        if (candidateName.includes(normalizedName)) collectNamedMeshes(candidate);
      });
    }
    if (!namedMeshes.size && meshSpatialMatchers[name]) {
      model.updateMatrixWorld(true);
      const modelInverse = model.matrixWorld.clone().invert();
      const matcher = meshSpatialMatchers[name];
      const targetCenter = new THREE.Vector3(
        matcher.center.x,
        matcher.center.y,
        matcher.center.z
      );
      model.traverse(candidate => {
        if (!candidate.isMesh ||
          candidate.geometry.attributes.position?.count !== matcher.vertexCount) return;
        if (!candidate.geometry.boundingBox) candidate.geometry.computeBoundingBox();
        if (!candidate.geometry.boundingBox) return;
        const meshToModel = modelInverse.clone().multiply(candidate.matrixWorld);
        const center = candidate.geometry.boundingBox.clone()
          .applyMatrix4(meshToModel)
          .getCenter(new THREE.Vector3());
        if (center.distanceTo(targetCenter) <= matcher.tolerance) {
          namedMeshes.add(candidate);
        }
      });
    }
    if (!namedMeshes.size) {
      missingNames.push(name);
      return;
    }
    namedMeshes.forEach(mesh => {
      sourceMeshes.push(mesh);
      const allowedCenters = wheelCenterIndicesByMesh[name];
      if (allowedCenters) allowedWheelCenterIndicesByMesh.set(mesh, allowedCenters);
    });
  });
  if (missingNames.length) {
    throw new Error(`No se encontraron las mallas de rueda esperadas: ${missingNames.join(', ')}.`);
  }
  Object.entries(wheelCenterIndicesByMesh).forEach(([name, indices]) => {
    if (!meshNames.includes(name) ||
      !Array.isArray(indices) ||
      !indices.length ||
      indices.some(index =>
        !Number.isInteger(index) || index < 0 || index >= wheelCenters.length
      )) {
      throw new Error(`Los centros permitidos para la malla ${name} no son válidos.`);
    }
  });
  const uniqueSourceMeshes = [...new Set(sourceMeshes)];

  const allCenters = [...wheelCenters, ...fixedCenters];
  if (maxWheelDistance !== undefined &&
    (!Number.isFinite(maxWheelDistance) || maxWheelDistance <= 0)) {
    throw new Error('La distancia máxima de división de ruedas no es válida.');
  }
  const maxWheelDistanceSquared = maxWheelDistance === undefined
    ? Infinity
    : maxWheelDistance ** 2;
  const modelInverse = model.matrixWorld.clone().invert();
  const wheelPivots = wheelCenters.map((center, index) => {
    const pivot = new THREE.Group();
    pivot.name = `trafficWheelPivot-${index + 1}`;
    pivot.position.copy(center);
    pivot.rotation.order = 'YXZ';
    pivot.userData.trafficWheelPivot = true;
    if (wheelAxleDirection) {
      pivot.userData.trafficWheelAxleDirection = [...wheelAxleDirection];
    }
    model.add(pivot);
    return pivot;
  });
  const fixedPivots = fixedCenters.map((center, index) => {
    const pivot = new THREE.Group();
    pivot.name = `trafficWheelStationary-${index + 1}`;
    pivot.position.copy(center);
    model.add(pivot);
    return pivot;
  });

  uniqueSourceMeshes.forEach(mesh => {
    const geometry = mesh.geometry;
    const positions = geometry.attributes.position;
    const sourceIndices = geometry.index;
    const indexCount = sourceIndices?.count ?? positions?.count ?? 0;
    const hasCompatibleMaterialGroups = geometry.groups.length <= 1 &&
      (!Array.isArray(mesh.material) || mesh.material.length === 1);
    if (!positions || indexCount === 0 || indexCount % 3 !== 0 ||
      !hasCompatibleMaterialGroups) {
      throw new Error(`La malla ${mesh.name} no contiene triángulos compatibles.`);
    }

    const sourceToModel = modelInverse.clone().multiply(mesh.matrixWorld);
    const allowedWheelCenterIndices = allowedWheelCenterIndicesByMesh.get(mesh) ||
      wheelCenterIndicesByMesh[mesh.name];
    const candidateCenterIndices = allowedWheelCenterIndices
      ? [
        ...allowedWheelCenterIndices,
        ...fixedCenters.map((_, index) => wheelCenters.length + index)
      ]
      : allCenters.map((_, index) => index);
    const findNearestCenterIndex = center => {
      let nearestCenter = candidateCenterIndices[0];
      for (let index = 1; index < candidateCenterIndices.length; index++) {
        const centerIndex = candidateCenterIndices[index];
        if (center.distanceToSquared(allCenters[centerIndex]) <
          center.distanceToSquared(allCenters[nearestCenter])) {
          nearestCenter = centerIndex;
        }
      }
      return nearestCenter;
    };
    const components = allCenters.map(() => ({ indices: [], vertices: new Set() }));
    const remainingIndices = [];
    if (maxWheelDistance !== undefined) {
      connectedGeometryComponents(mesh, modelInverse).forEach(component => {
        const nearestCenter = findNearestCenterIndex(component.center);
        if (component.center.distanceToSquared(allCenters[nearestCenter]) > maxWheelDistanceSquared) {
          remainingIndices.push(...component.indices);
          return;
        }
        components[nearestCenter].indices.push(...component.indices);
        component.vertices.forEach(vertexIndex =>
          components[nearestCenter].vertices.add(vertexIndex)
        );
      });
    } else {
      for (let index = 0; index < indexCount; index += 3) {
        const triangle = [0, 1, 2].map(offset =>
          sourceIndices ? sourceIndices.getX(index + offset) : index + offset
        );
        const center = triangle.reduce((sum, vertexIndex) =>
          sum.add(new THREE.Vector3(
            positions.getX(vertexIndex),
            positions.getY(vertexIndex),
            positions.getZ(vertexIndex)
          ).applyMatrix4(sourceToModel)), new THREE.Vector3()).multiplyScalar(1 / 3);
        const nearestCenter = findNearestCenterIndex(center);
        const component = components[nearestCenter];
        component.indices.push(...triangle);
        triangle.forEach(vertexIndex => component.vertices.add(vertexIndex));
      }
    }

    components.forEach((component, centerIndex) => {
      if (!component.indices.length) {
        if (maxWheelDistance !== undefined || !candidateCenterIndices.includes(centerIndex)) return;
        throw new Error(`No se encontraron triángulos para el centro ${centerIndex + 1} de ${mesh.name}.`);
      }
      const isWheel = centerIndex < wheelCenters.length;
      const pivot = isWheel
        ? wheelPivots[centerIndex]
        : fixedPivots[centerIndex - wheelCenters.length];
      const part = new THREE.Mesh(
        createWheelPartGeometry(mesh, [component], allCenters[centerIndex], modelInverse),
        mesh.material
      );
      part.name = `${mesh.name} ${isWheel ? 'wheel' : 'stationary'} ${centerIndex + 1}`;
      part.userData.trafficWheelContact = isWheel;
      part.castShadow = mesh.castShadow;
      part.receiveShadow = mesh.receiveShadow;
      part.frustumCulled = mesh.frustumCulled;
      part.renderOrder = mesh.renderOrder;
      pivot.add(part);
    });
    if (remainingIndices.length) {
      const remainder = new THREE.BufferGeometry();
      Object.entries(geometry.attributes).forEach(([name, attribute]) => {
        remainder.setAttribute(name, attribute.clone());
      });
      remainder.setIndex(remainingIndices);
      if (!remainder.attributes.normal) remainder.computeVertexNormals();
      remainder.computeBoundingBox();
      remainder.computeBoundingSphere();
      mesh.geometry = remainder;
    } else {
      mesh.parent?.remove(mesh);
    }
  });

  if (wheelPivots.some(pivot => pivot.children.length === 0)) {
    throw new Error('No se pudieron asignar todas las mallas a las ruedas configuradas.');
  }
  model.updateMatrixWorld(true);
  return wheelPivots;
}
