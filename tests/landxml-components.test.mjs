import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyCorridorMaterialPreset,
  applyCorridorComponentScales,
  alignmentModelOrigin,
  crossSectionComponentMeshes,
  parseLandXML,
  rigidPavementJointStations,
  updateFlowingWater
} from '../js/landxml.js';
import * as THREE from 'three';

test('uses defined rock maps for gabions and medium-block riprap', () => {
  const materials = [
    ['gabion-cage', 0.96, 0.035, 0.5],
    ['gabion-rock', 0.98, 0.055, 0.7],
    ['riprap', 0.96, 0.025, 0.24]
  ];

  materials.forEach(([preset, roughness, bumpScale, normalScale]) => {
    const mesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshStandardMaterial()
    );
    applyCorridorMaterialPreset(mesh, preset);

    assert.equal(mesh.userData.materialPreset, preset);
    assert.ok(mesh.material.map?.isTexture);
    assert.ok(mesh.material.bumpMap?.isTexture);
    assert.ok(mesh.material.normalMap?.isTexture);
    assert.ok(mesh.material.roughnessMap?.isTexture);
    assert.equal(mesh.material.roughness, roughness);
    assert.equal(mesh.material.bumpScale, bumpScale);
    assert.equal(mesh.material.normalScale.x, normalScale);

    mesh.geometry.dispose();
    mesh.material.dispose();
  });
});

test('uses distinct worn-asphalt and pedestrian-concrete material profiles', () => {
  const materials = [
    ['asphalt-weathered', 0.94, 0.008],
    ['sidewalk-concrete', 0.9, 0.01],
    ['sidewalk-pavers', 0.88, 0.026]
  ];

  materials.forEach(([preset, roughness, bumpScale]) => {
    const mesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshStandardMaterial()
    );
    applyCorridorMaterialPreset(mesh, preset);

    assert.equal(mesh.userData.materialPreset, preset);
    assert.ok(mesh.material.map?.isTexture);
    assert.ok(mesh.material.bumpMap?.isTexture);
    assert.ok(mesh.material.roughnessMap?.isTexture);
    assert.equal(mesh.material.roughness, roughness);
    assert.equal(mesh.material.bumpScale, bumpScale);
    mesh.geometry.dispose();
    mesh.material.dispose();
  });
});

test('animates the separately selectable flowing-water material and preserves channel colors', () => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'color',
    new THREE.Float32BufferAttribute([0.1, 0.4, 0.8, 0.2, 0.5, 0.9, 0.3, 0.6, 1], 3)
  );
  const original = new THREE.MeshPhysicalMaterial();
  const mesh = new THREE.Mesh(geometry, original);
  mesh.userData.water2 = true;

  applyCorridorMaterialPreset(mesh, 'flowing-water');
  assert.equal(mesh.userData.materialPreset, 'flowing-water');
  assert.equal(mesh.material.vertexColors, true);
  assert.ok(mesh.material.map?.isTexture);
  assert.ok(mesh.material.normalMap?.isTexture);
  assert.ok(mesh.material.clearcoatNormalMap?.isTexture);
  assert.equal(mesh.material.transparent, true);
  assert.equal(mesh.material.depthWrite, false);

  const mapOffset = mesh.material.map.offset.x;
  const normalOffset = mesh.material.normalMap.offset.x;
  updateFlowingWater(1);
  assert.ok(mesh.material.map.offset.x > mapOffset);
  assert.ok(mesh.material.normalMap.offset.x > normalOffset);

  applyCorridorMaterialPreset(mesh, 'original');
  assert.equal(mesh.material, original);
  geometry.dispose();
  original.dispose();
});

test('generates alternating contraction and expansion joints for rigid pavement', () => {
  const joints = rigidPavementJointStations(100, 132, 4.5, 27);
  assert.deepEqual(joints.map(joint => joint.station), [104.5, 109, 113.5, 118, 122.5, 127, 131.5]);
  assert.equal(joints[0].type, 'contraction');
  assert.equal(joints.filter(joint => joint.type === 'expansion').length, 1);

  const realLength = rigidPavementJointStations(0, 60, 4.5, 27);
  assert.equal(realLength.filter(joint =>
    joint.type === 'expansion'
  ).length, 2);
});

test('renders physical joints on rigid pavement lofts', () => {
  const profile = `<DesignCrossSectSurf name="Pavimento rígido de concreto" closedArea="true">
    <PntList2D>-3.75 0 3.75 0 3.75 -0.25 -3.75 -0.25</PntList2D>
  </DesignCrossSectSurf>`;
  const [alignment] = parseLandXML(`<LandXML><Alignments>
    <Alignment name="Road" length="60" staStart="0"><CoordGeom>
      <Line length="60"><Start>0 0 0</Start><End>60 0 0</End></Line>
    </CoordGeom>
      <CrossSect sta="0">${profile}</CrossSect>
      <CrossSect sta="60">${profile}</CrossSect>
    </Alignment>
  </Alignments></LandXML>`).alignments;
  const components = crossSectionComponentMeshes(
    alignment,
    1,
    alignmentModelOrigin(alignment),
    null,
    false,
    null,
    { includePoints: false, includeLinks: false, includeShapes: true, includeSlopeFills: false }
  );
  const pavement = components.find(component =>
    component.mesh.userData.componentKey === 'rigid-pavement'
  );

  assert.ok(pavement);
  const jointGroup = pavement.mesh.children.find(child =>
    child.userData.rigidPavementJoints === true
  );
  assert.ok(jointGroup);
  assert.ok(jointGroup.children.some(child => child.name === 'Juntas de contracción'));
  assert.ok(jointGroup.children.some(child => child.name === 'Juntas de dilatación selladas'));
});

test('scales corridor UVs and geometry without cumulative drift', () => {
  const geometry = new THREE.BufferGeometry();
  const positions = [0, 0, 0, 2, 2, 2];
  const uvs = [0.25, 0.5, 1, 1];
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());

  applyCorridorComponentScales(mesh, 2, 1.5);
  assert.deepEqual(Array.from(geometry.getAttribute('uv').array), [0.5, 1, 2, 2]);
  assert.deepEqual(Array.from(geometry.getAttribute('position').array), [
    -0.5, -0.5, -0.5,
    2.5, 2.5, 2.5
  ]);
  assert.deepEqual(geometry.boundingBox.min.toArray(), [-0.5, -0.5, -0.5]);
  assert.deepEqual(geometry.boundingBox.max.toArray(), [2.5, 2.5, 2.5]);

  applyCorridorComponentScales(mesh, 1, 1);
  assert.deepEqual(Array.from(geometry.getAttribute('uv').array), uvs);
  assert.deepEqual(Array.from(geometry.getAttribute('position').array), positions);

  geometry.dispose();
  mesh.material.dispose();
});

test('keeps distinct named corridor shapes with parenthetical identifiers', () => {
  const [alignment] = parseLandXML(`<LandXML><Alignments>
    <Alignment name="Road" length="1" staStart="0"><CoordGeom>
      <Line length="1"><Start>0 0 0</Start><End>1 0 0</End></Line>
    </CoordGeom>
      <CrossSect sta="0">
        <DesignCrossSectSurf name="Custom Shape (A)" closedArea="true"><PntList2D>-2 0 2 0 2 1 -2 1</PntList2D></DesignCrossSectSurf>
        <DesignCrossSectSurf name="Custom Shape (B)" closedArea="true"><PntList2D>-1 0 1 0 1 2 -1 2</PntList2D></DesignCrossSectSurf>
      </CrossSect>
      <CrossSect sta="1">
        <DesignCrossSectSurf name="Custom Shape (A)" closedArea="true"><PntList2D>-2 0 2 0 2 1 -2 1</PntList2D></DesignCrossSectSurf>
        <DesignCrossSectSurf name="Custom Shape (B)" closedArea="true"><PntList2D>-1 0 1 0 1 2 -1 2</PntList2D></DesignCrossSectSurf>
      </CrossSect>
    </Alignment>
  </Alignments></LandXML>`).alignments;
  const components = crossSectionComponentMeshes(
    alignment,
    1,
    alignmentModelOrigin(alignment),
    null,
    false,
    null,
    { includePoints: false, includeLinks: false, includeShapes: true, includeSlopeFills: false }
  );

  assert.deepEqual(
    components.map(component => component.label).sort(),
    ['Shape: Custom Shape (A)', 'Shape: Custom Shape (B)']
  );
});

test('uses the medium-block UV scale for automatically classified riprap', () => {
  const profile = `<DesignCrossSectSurf name="Enrocado de protección" closedArea="true">
    <PntList2D>-2 0 2 0 2 1 -2 1</PntList2D>
  </DesignCrossSectSurf>`;
  const [alignment] = parseLandXML(`<LandXML><Alignments>
    <Alignment name="Road" length="10" staStart="0"><CoordGeom>
      <Line length="10"><Start>0 0 0</Start><End>10 0 0</End></Line>
    </CoordGeom>
      <CrossSect sta="0">${profile}</CrossSect>
      <CrossSect sta="10">${profile}</CrossSect>
    </Alignment>
  </Alignments></LandXML>`).alignments;
  const components = crossSectionComponentMeshes(
    alignment,
    1,
    alignmentModelOrigin(alignment),
    null,
    false,
    null,
    { includePoints: false, includeLinks: false, includeShapes: true, includeSlopeFills: false }
  );
  const riprap = components.find(component => component.materialKey === 'riprap');
  assert.ok(riprap);
  const uvs = riprap.mesh.geometry.getAttribute('uv');
  const maxU = Math.max(...Array.from(uvs.array).filter((_, index) => index % 2 === 0));
  assert.ok(Math.abs(maxU - 10 / 9) < 1e-5, `Unexpected riprap UV width: ${maxU}`);
});

test('renders cut and fill slopes with the same soil appearance', () => {
  const section = station => `<CrossSect sta="${station}">
    <DesignCrossSectSurf name="Talud de Corte" closedArea="true">
      <PntList2D>-5 0 -3 2 -3 0</PntList2D>
    </DesignCrossSectSurf>
    <DesignCrossSectSurf name="Talud de Relleno" closedArea="true">
      <PntList2D>3 0 5 2 3 0</PntList2D>
    </DesignCrossSectSurf>
  </CrossSect>`;
  const [alignment] = parseLandXML(`<LandXML><Alignments>
    <Alignment name="Road" length="10" staStart="0"><CoordGeom>
      <Line length="10"><Start>0 0 0</Start><End>10 0 0</End></Line>
    </CoordGeom>${section(0)}${section(10)}</Alignment>
  </Alignments></LandXML>`).alignments;
  const components = crossSectionComponentMeshes(
    alignment,
    1,
    alignmentModelOrigin(alignment),
    null,
    false,
    null,
    { includePoints: false, includeLinks: false, includeShapes: true, includeSlopeFills: false }
  );
  const cut = components.find(component => component.key === 'cut-slope');
  const fill = components.find(component => component.key === 'fill-slope');

  assert.ok(cut);
  assert.ok(fill);
  assert.equal(cut.mesh.material.color.getHex(), fill.mesh.material.color.getHex());
  assert.equal(cut.mesh.material.map, fill.mesh.material.map);
});

test('retains a coded shape when its matched material style cannot render it', () => {
  const section = (station, offset) => `<CrossSect sta="${station}">
    <DesignCrossSectSurf name="Relleno_Graderia" closedArea="true">
      <CrossSectPnt code="P_Top">-0.8 0.4</CrossSectPnt>
      <CrossSectPnt code="P_C">-0.3 0.4</CrossSectPnt>
      <CrossSectPnt code="P_C">-0.3 0</CrossSectPnt>
      <CrossSectPnt code="P_C">${offset} 0</CrossSectPnt>
      <CrossSectPnt code="P_Top">${offset} 0.4</CrossSectPnt>
      <CrossSectPnt code="P_Top">-0.8 0.4</CrossSectPnt>
    </DesignCrossSectSurf>
  </CrossSect>`;
  const [alignment] = parseLandXML(`<LandXML><Alignments>
    <Alignment name="Road" length="1" staStart="0"><CoordGeom>
      <Line length="1"><Start>0 0 0</Start><End>1 0 0</End></Line>
    </CoordGeom>${section(0, -1.2365)}${section(1, -1.237)}</Alignment>
  </Alignments></LandXML>`).alignments;
  const components = crossSectionComponentMeshes(
    alignment,
    1,
    alignmentModelOrigin(alignment),
    null,
    false,
    null,
    { includePoints: false, includeLinks: true, includeShapes: true, includeSlopeFills: false }
  );

  assert.ok(components.some(component =>
    component.label === 'Shape: Relleno_Graderia' &&
    component.mesh.userData.codeType === 'Shape'
  ));
});

test('fills coded links between stations and retains their editable outlines', () => {
  const link = `<DesignCrossSectSurf name="Top">
    <CrossSectPnt code="PavementLeft">-3.5 0</CrossSectPnt>
    <CrossSectPnt code="PavementRight">3.5 0</CrossSectPnt>
  </DesignCrossSectSurf>`;
  const [alignment] = parseLandXML(`<LandXML><Alignments>
    <Alignment name="Road" length="10" staStart="0"><CoordGeom>
      <Line length="10"><Start>0 0 0</Start><End>10 0 0</End></Line>
    </CoordGeom>
      <CrossSect sta="0">${link}</CrossSect>
      <CrossSect sta="10">${link}</CrossSect>
    </Alignment>
  </Alignments></LandXML>`).alignments;
  const components = crossSectionComponentMeshes(
    alignment,
    1,
    alignmentModelOrigin(alignment),
    null,
    false,
    null,
    { includePoints: false, includeLinks: true, includeShapes: false, includeSlopeFills: false }
  );
  const fill = components.find(component =>
    component.mesh.userData.source === 'LandXML Corridor Link Fill'
  );
  const outline = components.find(component =>
    component.mesh.userData.source === 'LandXML Corridor Link'
  );

  assert.ok(fill);
  assert.ok(fill.mesh.isMesh);
  assert.ok(fill.mesh.geometry.getIndex()?.count > 0);
  assert.ok(fill.mesh.geometry.getAttribute('uv').count > 0);
  assert.equal(fill.materialKey, 'asphalt');
  assert.ok(outline?.mesh.userData.visualCompanion);
});

test('does not generate a second fill for links already classified as cut slopes', () => {
  const link = `<DesignCrossSectSurf name="Talud-Corte">
    <CrossSectPnt code="Crown">-3 0</CrossSectPnt>
    <CrossSectPnt code="Daylight">-5 -2</CrossSectPnt>
  </DesignCrossSectSurf>`;
  const [alignment] = parseLandXML(`<LandXML><Alignments>
    <Alignment name="Road" length="10" staStart="0"><CoordGeom>
      <Line length="10"><Start>0 0 0</Start><End>10 0 0</End></Line>
    </CoordGeom>
      <CrossSect sta="0">${link}</CrossSect>
      <CrossSect sta="10">${link}</CrossSect>
    </Alignment>
  </Alignments></LandXML>`).alignments;
  const components = crossSectionComponentMeshes(
    alignment,
    1,
    alignmentModelOrigin(alignment),
    null,
    false,
    null,
    { includePoints: false, includeLinks: true, includeShapes: false, includeSlopeFills: true }
  );

  assert.equal(
    components.filter(component =>
      component.mesh.userData.source === 'LandXML Corridor Link Fill'
    ).length,
    1
  );
});

test('interpolates a short missing coded profile gap', () => {
  const profile = (station, height) => `<CrossSect sta="${station}">
    <DesignCrossSectSurf name="Relleno_Sardinel" closedArea="true">
      <CrossSectPnt code="PF">-1.5 0</CrossSectPnt>
      <CrossSectPnt code="P_TopSar">-1.35 ${height}</CrossSectPnt>
      <CrossSectPnt code="P_TopSar">1.35 ${height}</CrossSectPnt>
      <CrossSectPnt code="PF">1.5 0</CrossSectPnt>
      <CrossSectPnt code="PF">-1.5 0</CrossSectPnt>
    </DesignCrossSectSurf>
  </CrossSect>`;
  const [alignment] = parseLandXML(`<LandXML><Alignments>
    <Alignment name="Road" length="3" staStart="0"><CoordGeom>
      <Line length="3"><Start>0 0 0</Start><End>3 0 0</End></Line>
    </CoordGeom>
      ${profile(0, 0.4)}
      ${profile(3, 0.6)}
    </Alignment>
  </Alignments></LandXML>`).alignments;
  const components = crossSectionComponentMeshes(
    alignment,
    1,
    alignmentModelOrigin(alignment),
    null,
    true,
    null,
    { includePoints: false, includeLinks: false, includeShapes: true, includeSlopeFills: false }
  );
  const matches = components.filter(component =>
    component.label === 'Shape: Relleno_Sardinel'
  );
  assert.ok(matches.length >= 1);
  matches.forEach(component => {
    const position = component.mesh.geometry.getAttribute('position');
    assert.ok(position.count >= 12);
  });
});

test('keeps coded shape lofts continuous when a section has an extra profile', () => {
  const profile = (height, outerOffset) => `<DesignCrossSectSurf name="Relleno_Graderia" closedArea="true">
    <CrossSectPnt code="P_Top">-0.8 ${height}</CrossSectPnt>
    <CrossSectPnt code="P_C">-0.3 ${height}</CrossSectPnt>
    <CrossSectPnt code="P_C">-0.3 0</CrossSectPnt>
    <CrossSectPnt code="P_C">${outerOffset} 0</CrossSectPnt>
    <CrossSectPnt code="P_Top">${outerOffset} ${height}</CrossSectPnt>
    <CrossSectPnt code="P_Top">-0.8 ${height}</CrossSectPnt>
  </DesignCrossSectSurf>`;
  const section = (station, shapes) =>
    `<CrossSect sta="${station}">${shapes.join('')}</CrossSect>`;
  const [alignment] = parseLandXML(`<LandXML><Alignments>
    <Alignment name="Road" length="3" staStart="0"><CoordGeom>
      <Line length="3"><Start>0 0 0</Start><End>3 0 0</End></Line>
    </CoordGeom>
      ${section(0, [profile(0.57, -1.2)])}
      ${section(1, [profile(0.57, -1.21), profile(0.27, -1.21)])}
      ${section(2, [profile(0.24, -1.21)])}
      ${section(3, [profile(0.24, -1.21)])}
    </Alignment>
  </Alignments></LandXML>`).alignments;
  const components = crossSectionComponentMeshes(
    alignment,
    1,
    alignmentModelOrigin(alignment),
    null,
    false,
    null,
    { includePoints: false, includeLinks: false, includeShapes: true, includeSlopeFills: false }
  );
  const graderiaMeshes = components.filter(component =>
    component.label === 'Shape: Relleno_Graderia'
  );

  assert.equal(graderiaMeshes.length, 1);
  assert.equal(graderiaMeshes[0].sectionCount, 4);
});

test('keeps styled closed component lofts continuous when a section has an extra profile', () => {
  const previousDocument = globalThis.document;
  const context = {
    fillRect() {},
    beginPath() {},
    ellipse() {},
    fill() {}
  };
  globalThis.document = {
    createElement: () => ({ getContext: () => context }),
    createElementNS: () => ({
      addEventListener() {},
      removeEventListener() {},
      set src(value) { this._src = value; }
    })
  };
  try {
    const profile = height => `<DesignCrossSectSurf name="Base Granular" closedArea="true">
      <PntList2D>-1.2 0 -0.3 0 -0.3 ${height} -1.2 ${height}</PntList2D>
    </DesignCrossSectSurf>`;
    const sections = [
      `<CrossSect sta="0">${profile(0.57)}</CrossSect>`,
      `<CrossSect sta="1">${profile(0.57)}${profile(0.27)}</CrossSect>`,
      `<CrossSect sta="2">${profile(0.24)}</CrossSect>`,
      `<CrossSect sta="3">${profile(0.24)}</CrossSect>`
    ].join('');
    const [alignment] = parseLandXML(`<LandXML><Alignments>
      <Alignment name="Road" length="3" staStart="0"><CoordGeom>
        <Line length="3"><Start>0 0 0</Start><End>3 0 0</End></Line>
      </CoordGeom>${sections}</Alignment>
    </Alignments></LandXML>`).alignments;
    const components = crossSectionComponentMeshes(
      alignment,
      1,
      alignmentModelOrigin(alignment),
      null,
      false,
      null,
      { includePoints: false, includeLinks: false, includeShapes: true, includeSlopeFills: false }
    );
    const baseMeshes = components.filter(component => component.label === 'Base');

    assert.equal(baseMeshes.length, 1);
    assert.equal(baseMeshes[0].sectionCount, 4);
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test('keeps wall texture scale consistent with vertical exaggeration', () => {
  const previousDocument = globalThis.document;
  const gradient = { addColorStop() {} };
  const context = {
    createLinearGradient: () => gradient,
    fillRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    strokeRect() {},
    arc() {},
    fill() {}
  };
  globalThis.document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => context
    })
  };

  try {
    const surface = elevation => `<DesignCrossSectSurf name="Muro" closedArea="true">
      <PntList2D>-0.5 ${elevation} 0.5 ${elevation} 0.5 ${elevation + 1} -0.5 ${elevation + 1}</PntList2D>
    </DesignCrossSectSurf>`;
    const [alignment] = parseLandXML(`<LandXML><Alignments>
      <Alignment name="Road" length="1" staStart="0"><CoordGeom>
        <Line length="1"><Start>0 0 0</Start><End>1 0 0</End></Line>
      </CoordGeom>
        <CrossSect sta="0">${surface(0)}</CrossSect>
        <CrossSect sta="1">${surface(1)}</CrossSect>
      </Alignment>
    </Alignments></LandXML>`).alignments;
    const textureUvRanges = vertExag => {
      const [component] = crossSectionComponentMeshes(
        alignment,
        vertExag,
        alignmentModelOrigin(alignment),
        null,
        false,
        null,
        { includePoints: false, includeLinks: false, includeShapes: true, includeSlopeFills: false }
      );
      const uv = component.mesh.geometry.getAttribute('uv');
      const uValues = Array.from({ length: uv.count }, (_, index) => uv.getX(index));
      const vValues = Array.from({ length: uv.count }, (_, index) => uv.getY(index));
      return {
        u: Math.max(...uValues) - Math.min(...uValues),
        v: Math.max(...vValues) - Math.min(...vValues)
      };
    };

    const normalScale = textureUvRanges(1);
    const exaggeratedScale = textureUvRanges(2);
    assert.ok(normalScale.u > 0.65, 'wall UVs must include distance along the climbing corridor');
    assert.ok(normalScale.v > 0);
    assert.ok(Math.abs(exaggeratedScale.v / normalScale.v - 2) < 1e-6);
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test('keeps coded left and right lofts on the same profile when offsets differ by noise', () => {
  const previousDocument = globalThis.document;
  const gradient = { addColorStop() {} };
  const context = new Proxy({}, {
    get(target, key) {
      if (key === 'createLinearGradient' || key === 'createRadialGradient') return () => gradient;
      return () => {};
    },
    set() {
      return true;
    }
  });

  test('keeps the primary closed profile stable when an extra low profile appears', () => {
    const profile = (station, height) => `<CrossSect sta="${station}">
      <DesignCrossSectSurf name="Relleno_Graderia" closedArea="true">
        <CrossSectPnt code="PF">-1.2 0</CrossSectPnt>
        <CrossSectPnt code="PS">-0.3 0</CrossSectPnt>
        <CrossSectPnt code="PS">-0.3 ${height}</CrossSectPnt>
        <CrossSectPnt code="PF">-1.2 ${height}</CrossSectPnt>
        <CrossSectPnt code="PF">-1.2 0</CrossSectPnt>
      </DesignCrossSectSurf>
    </CrossSect>`;
    const extraProfile = (station, height) => `<CrossSect sta="${station}">
      ${profile(0, height).replace(/<CrossSect\b[^>]*>|<\/CrossSect>/g, '')}
    </CrossSect>`;
    const [alignment] = parseLandXML(`<LandXML><Alignments>
      <Alignment name="Road" length="3" staStart="0"><CoordGeom>
        <Line length="3"><Start>0 0 0</Start><End>3 0 0</End></Line>
      </CoordGeom>
        ${profile(0, 0.57)}
        ${profile(1, 0.57)}
        ${profile(2, 0.57)}
        ${extraProfile(2, 0.27)}
        ${profile(3, 0.24)}
      </Alignment>
    </Alignments></LandXML>`).alignments;
    const component = crossSectionComponentMeshes(
      alignment,
      1,
      alignmentModelOrigin(alignment),
      null,
      false,
      null,
      { includePoints: false, includeLinks: false, includeShapes: true, includeSlopeFills: false }
    ).find(item => item.label === 'Shape: Relleno_Graderia');

    assert.ok(component);
    const position = component.mesh.geometry.getAttribute('position');
    let minimumSectionHeight = Infinity;
    let maximumSectionHeight = -Infinity;
    for (let index = 0; index < position.count; index++) {
      const y = position.getY(index);
      minimumSectionHeight = Math.min(minimumSectionHeight, y);
      maximumSectionHeight = Math.max(maximumSectionHeight, y);
    }
    assert.ok(minimumSectionHeight >= -1e-5);
    assert.ok(maximumSectionHeight <= 0.58);
  });

  test('keeps a secondary profile run continuous across a missing intermediate slot', () => {
    const profile = (station, height, extra) => `<CrossSect sta="${station}">
      <DesignCrossSectSurf name="Relleno_Sardinel" closedArea="true">
        <CrossSectPnt code="PF">-1.5 0</CrossSectPnt>
        <CrossSectPnt code="P_TopSar">-1.35 ${height}</CrossSectPnt>
        <CrossSectPnt code="P_TopSar">1.35 ${height}</CrossSectPnt>
        <CrossSectPnt code="PF">1.5 0</CrossSectPnt>
        <CrossSectPnt code="PF">-1.5 0</CrossSectPnt>
      </DesignCrossSectSurf>
      ${extra ? `<DesignCrossSectSurf name="Relleno_Sardinel" closedArea="true">
        <CrossSectPnt code="PF">-1.5 ${height}</CrossSectPnt>
        <CrossSectPnt code="P_TopSar">-1.35 ${height + 0.2}</CrossSectPnt>
        <CrossSectPnt code="P_TopSar">1.35 ${height + 0.2}</CrossSectPnt>
        <CrossSectPnt code="PF">1.5 ${height}</CrossSectPnt>
        <CrossSectPnt code="PF">-1.5 ${height}</CrossSectPnt>
      </DesignCrossSectSurf>` : ''}
    </CrossSect>`;
    const [alignment] = parseLandXML(`<LandXML><Alignments>
      <Alignment name="Road" length="3" staStart="0"><CoordGeom>
        <Line length="3"><Start>0 0 0</Start><End>3 0 0</End></Line>
      </CoordGeom>
        ${profile(0, 0.4, true)}
        ${profile(1, 0.4, true)}
        ${profile(2, 0.4, false)}
        ${profile(3, 0.35, false)}
      </Alignment>
    </Alignments></LandXML>`).alignments;
    const components = crossSectionComponentMeshes(
      alignment,
      1,
      alignmentModelOrigin(alignment),
      null,
      false,
      null,
      { includePoints: false, includeLinks: false, includeShapes: true, includeSlopeFills: false }
    ).filter(component => component.label === 'Shape: Relleno_Sardinel');

    assert.ok(components.length >= 1);
  });

  test('closes short and long left-right profiles without leaving an end gap', () => {
    const profile = (station, endOffset, height) => `<CrossSect sta="${station}">
      <DesignCrossSectSurf name="Relleno_Sardinel" closedArea="true">
        <CrossSectPnt code="PF">-1.5 0</CrossSectPnt>
        <CrossSectPnt code="P_TopSar">-1.35 ${height}</CrossSectPnt>
        <CrossSectPnt code="P_TopSar">${endOffset} ${height}</CrossSectPnt>
        <CrossSectPnt code="PF">${endOffset} 0</CrossSectPnt>
        <CrossSectPnt code="PF">-1.5 0</CrossSectPnt>
      </DesignCrossSectSurf>
    </CrossSect>`;
    const [alignment] = parseLandXML(`<LandXML><Alignments>
      <Alignment name="Road" length="3" staStart="0"><CoordGeom>
        <Line length="3"><Start>0 0 0</Start><End>3 0 0</End></Line>
      </CoordGeom>
        ${profile(0, 1.5, 0.4)}
        ${profile(1, 1.5, 0.4)}
        ${profile(2, 1.45, 0.35)}
        ${profile(3, 1.45, 0.35)}
      </Alignment>
    </Alignments></LandXML>`).alignments;
    const components = crossSectionComponentMeshes(
      alignment,
      1,
      alignmentModelOrigin(alignment),
      null,
      false,
      null,
      { includePoints: false, includeLinks: false, includeShapes: true, includeSlopeFills: false }
    ).filter(component => component.label === 'Shape: Relleno_Sardinel');

    assert.ok(components.length >= 1);
    assert.ok(components[0].mesh.geometry.getAttribute('position').count >= 12);
  });

  test('aligns coded closed-ring vertices instead of crossing left and right edges', () => {
    const profile = (station, leftOrder) => {
      const leftBottom = '<CrossSectPnt code="P_Left">-2 0</CrossSectPnt>';
      const leftTop = '<CrossSectPnt code="P_LeftTop">-1.2 1</CrossSectPnt>';
      const rightTop = '<CrossSectPnt code="P_RightTop">1.2 1</CrossSectPnt>';
      const rightBottom = '<CrossSectPnt code="P_Right">2 0</CrossSectPnt>';
      const points = leftOrder
        ? [leftBottom, leftTop, rightTop, rightBottom]
        : [rightBottom, rightTop, leftTop, leftBottom];
      return `<CrossSect sta="${station}">
        <DesignCrossSectSurf name="Target Profile" closedArea="true">${points.join('')}</DesignCrossSectSurf>
      </CrossSect>`;
    };
    const [alignment] = parseLandXML(`<LandXML><Alignments>
      <Alignment name="Road" length="2" staStart="0"><CoordGeom>
        <Line length="2"><Start>0 0 0</Start><End>2 0 0</End></Line>
      </CoordGeom>
        ${profile(0, true)}
        ${profile(1, false)}
        ${profile(2, true)}
      </Alignment>
    </Alignments></LandXML>`).alignments;
    const components = crossSectionComponentMeshes(
      alignment,
      1,
      alignmentModelOrigin(alignment),
      null,
      false,
      null,
      { includePoints: false, includeLinks: false, includeShapes: true, includeSlopeFills: false }
    ).filter(component => component.label === 'Shape: Target Profile');

    assert.equal(components.length, 1);
    const position = components[0].mesh.geometry.getAttribute('position');
    for (let index = 0; index < position.count; index++) {
      assert.ok(Number.isFinite(position.getX(index)));
      assert.ok(Number.isFinite(position.getY(index)));
      assert.ok(Number.isFinite(position.getZ(index)));
    }
  });
  globalThis.document = {
    createElement: () => ({ width: 0, height: 0, getContext: () => context }),
    createElementNS: () => ({
      addEventListener() {},
      removeEventListener() {},
      set src(value) { this._src = value; }
    })
  };
  try {
    const profile = (side, height, outerOffset) => {
      const innerOffset = side === 'left' ? -0.3 : 0.3;
      const outer = side === 'left' ? -outerOffset : outerOffset;
      return `<DesignCrossSectSurf name="Stair Profile" closedArea="true">
        <PntList2D>${outer} 0 ${innerOffset} 0 ${innerOffset} ${height} ${outer} ${height}</PntList2D>
      </DesignCrossSectSurf>`;
    };
    const [alignment] = parseLandXML(`<LandXML><Alignments>
      <Alignment name="Road" length="2" staStart="0"><CoordGeom>
        <Line length="2"><Start>0 0 0</Start><End>2 0 0</End></Line>
      </CoordGeom>
        <CrossSect sta="0">${profile('left', 0.4, 1)}${profile('right', 0.4, 1)}</CrossSect>
        <CrossSect sta="1">
          ${profile('left', 0.4, 1)}${profile('left', 0.15, 1.001)}
          ${profile('right', 0.4, 1.001)}${profile('right', 0.15, 1)}
        </CrossSect>
        <CrossSect sta="2">${profile('left', 0.15, 1.001)}${profile('right', 0.15, 1)}</CrossSect>
      </Alignment>
    </Alignments></LandXML>`).alignments;
    const shapeComponents = crossSectionComponentMeshes(
      alignment,
      1,
      alignmentModelOrigin(alignment),
      null,
      false,
      null,
      { includePoints: false, includeLinks: false, includeShapes: true, includeSlopeFills: false }
    ).filter(component => component.mesh.userData.codeType === 'Shape');

    assert.equal(shapeComponents.length, 2);
    shapeComponents.forEach(component => {
      const position = component.mesh.geometry.getAttribute('position');
      const middleSectionHeights = Array.from({ length: position.count }, (_, index) => index)
        .filter(index => Math.abs(position.getX(index) - 1) <= 1e-5)
        .map(index => position.getY(index));

      assert.ok(middleSectionHeights.length > 0);
      assert.ok(Math.abs(Math.max(...middleSectionHeights) - 0.15) <= 1e-5);
    });
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});
