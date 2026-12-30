import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import {
  alignmentModelOrigin,
  crossSectionRoadMarkings,
  roadMarkingPointCodes
} from '../js/landxml.js';
import {
  averageRoadMarkingPaths,
  buildManualRoadMarkingShapes,
  manualRoadStudStations,
  manualRoadStudMaxCountAtStation,
  manualRoadMarkingFootprint,
  MANUAL_ROAD_MARKING_TYPES,
  pedestrianCrossingDepthForStripeCount,
  roadMarkingFrameAtStation,
  roadMarkingFramesAtStations,
  roadMarkingPathFromSamples,
  SPEED_LIMIT_RING_SEGMENTS
} from '../js/markings.js';

function bounds(points) {
  return points.reduce((result, [x, z]) => ({
    minX: Math.min(result.minX, x),
    maxX: Math.max(result.maxX, x),
    minZ: Math.min(result.minZ, z),
    maxZ: Math.max(result.maxZ, z)
  }), {
    minX: Infinity,
    maxX: -Infinity,
    minZ: Infinity,
    maxZ: -Infinity
  });
}

function polygonArea(points) {
  return Math.abs(points.reduce((area, point, index) => {
    const next = points[(index + 1) % points.length];
    return area + point[0] * next[1] - next[0] * point[1];
  }, 0) / 2);
}

function polylineEndWidth(shape) {
  const half = shape.length / 2;
  const left = shape[half - 1];
  const right = shape[half];
  return Math.hypot(left[0] - right[0], left[1] - right[1]);
}

test('manual marking catalog contains supported marking and road-stud types', () => {
  assert.deepEqual(MANUAL_ROAD_MARKING_TYPES.map(item => item.id), [
    'stop-line',
    'pedestrian-crossing',
    'yield-triangle',
    'cycle-yield-triangle',
    'speed-limit-50-low',
    'speed-limit-50-high',
    'mobility-reduced-parking',
    'pedestrian-zone-low',
    'pedestrian-zone-high',
    'arrow-straight-30',
    'arrow-straight-70',
    'arrow-turn-left-60',
    'arrow-turn-right-60',
    'arrow-turn-left-70',
    'arrow-turn-right-70',
    'arrow-straight-turn-left-70',
    'arrow-straight-turn-right-70',
    'arrow-straight-exit-70',
    'arrow-u-turn',
    'legend-pare-60',
    'legend-pare-70',
    'legend-solo-bus-60',
    'legend-solo-bus-70',
    'bicycle-pictogram',
    'road-stud-white',
    'road-stud-yellow',
    'road-stud-red',
    'road-stud-blue',
    'road-stud-green'
  ]);
});

test('every catalog marking builds finite, non-collapsed polygons', () => {
  MANUAL_ROAD_MARKING_TYPES.forEach(type => {
    const shapes = buildManualRoadMarkingShapes({ type: type.id });
    assert.ok(shapes.length > 0, `${type.id} should have visible geometry`);
    shapes.forEach((shape, index) => {
      assert.ok(shape.length >= 3, `${type.id} polygon ${index} has too few points`);
      assert.ok(shape.flat().every(Number.isFinite), `${type.id} polygon ${index} is not finite`);
      assert.ok(polygonArea(shape) > 1e-8, `${type.id} polygon ${index} collapsed`);
    });
  });
});

test('stop line uses the prescribed 0.50 m thickness and selected road width', () => {
  const [shape] = buildManualRoadMarkingShapes({ type: 'stop-line', roadWidth: 7 });
  const size = bounds(shape);

  assert.equal(size.maxX - size.minX, 7);
  assert.equal(size.maxZ - size.minZ, 0.5);
});

test('all reflective road-stud colors use compact physical footprints', () => {
  const types = [
    'road-stud-white',
    'road-stud-yellow',
    'road-stud-red',
    'road-stud-blue',
    'road-stud-green'
  ].map(id => MANUAL_ROAD_MARKING_TYPES.find(type => type.id === id));
  assert.ok(types.every(Boolean));
  assert.equal(new Set(types.map(type => type.reflectorColor)).size, 5);
  for (const type of types) {
    const footprint = manualRoadMarkingFootprint(type.id);
    const shape = bounds(buildManualRoadMarkingShapes({ type: type.id }).flat());
    assert.equal(footprint.width, 0.12);
    assert.equal(footprint.length, 0.14);
    assert.equal(shape.maxX - shape.minX, 0.12);
    assert.equal(shape.maxZ - shape.minZ, 0.14);
  }
});

test('road-stud series preserve spacing and must remain on the alignment', () => {
  const points = [
    { point: new Vector3(0, 0, 0), station: 0 },
    { point: new Vector3(0, 0, 100), station: 100 }
  ];
  assert.deepEqual(
    manualRoadStudStations({ station: 10, count: 4, spacing: 5 }, points),
    [10, 15, 20, 25]
  );
  assert.deepEqual(
    manualRoadStudStations({ station: 90, count: 3, spacing: 5 }, points),
    [90, 95, 100]
  );
  assert.equal(manualRoadStudStations({ station: 91, count: 3, spacing: 5 }, points), null);
  assert.equal(manualRoadStudStations({ station: 10, count: 0, spacing: 5 }, points), null);
  assert.equal(manualRoadStudStations({ station: 10, count: 2.5, spacing: 5 }, points), null);
  assert.equal(manualRoadStudStations({ station: 10, count: 2, spacing: 0.4 }, points), null);
  assert.equal(manualRoadStudMaxCountAtStation({ station: 0, spacing: 10 }, points), 11);
  assert.equal(manualRoadStudMaxCountAtStation({ station: 90, spacing: 10 }, points), 2);
});

test('road marking paths follow generated line samples and reject series across gaps', () => {
  const path = roadMarkingPathFromSamples([
    {
      distance: 0,
      left: new Vector3(1, 2, 0),
      right: new Vector3(3, 4, 0)
    },
    null,
    {
      distance: 10,
      left: new Vector3(1, 2, 10),
      right: new Vector3(3, 4, 10)
    },
    {
      distance: 20,
      left: new Vector3(1, 2, 20),
      right: new Vector3(3, 4, 20)
    }
  ]);

  assert.deepEqual(path[0].point.toArray(), [2, 3, 0]);
  assert.equal(path[1], null);
  assert.equal(roadMarkingFrameAtStation(path, 5), null);
  assert.deepEqual(
    roadMarkingFramesAtStations(path, [10, 20]).map(frame => frame.position.toArray()),
    [[2, 3, 10], [2, 3, 20]]
  );
  assert.equal(roadMarkingFramesAtStations(path, [0, 10]), null);
  assert.deepEqual(
    manualRoadStudStations({ station: 10, count: 2, spacing: 10 }, path),
    [10, 20]
  );
  assert.equal(manualRoadStudStations({ station: 0, count: 2, spacing: 10 }, path), null);
  assert.equal(manualRoadStudMaxCountAtStation({ station: 10, spacing: 10 }, path), 2);
});

test('road-stud series support up to 5,000 instances while respecting the path limit', () => {
  const points = [
    { point: new Vector3(0, 0, 0), station: 0 },
    { point: new Vector3(0, 0, 3000), station: 3000 }
  ];

  assert.equal(
    manualRoadStudStations({ station: 0, count: 5000, spacing: 0.5 }, points).length,
    5000
  );
  assert.equal(manualRoadStudStations({ station: 0, count: 5001, spacing: 0.5 }, points), null);
  assert.equal(manualRoadStudMaxCountAtStation({ station: 0, spacing: 0.5 }, points), 5000);
});

test('central road-stud target uses the midpoint of the generated central lines', () => {
  const leftPath = [
    { station: 0, point: new Vector3(-0.1, 1, 0) },
    { station: 10, point: new Vector3(-0.1, 2, 10) }
  ];
  const rightPath = [
    { station: 0, point: new Vector3(0.1, 1, 0) },
    { station: 10, point: new Vector3(0.1, 2, 10) }
  ];

  assert.deepEqual(
    averageRoadMarkingPaths([leftPath, rightPath]).map(sample => sample.point.toArray()),
    [[0, 1, 0], [0, 2, 10]]
  );
});

test('LandXML road marking groups expose their sampled placement paths', () => {
  const alignment = {
    points: [
      { station: 0, x: 100, y: 200 },
      { station: 10, x: 100, y: 210 }
    ],
    crossSections: [0, 10].map(station => ({
      station,
      surfaces: [{
        name: 'Asphalt',
        points: [
          { offset: -5, elevation: 12 },
          { offset: 5, elevation: 12 }
        ]
      }]
    }))
  };
  const markings = crossSectionRoadMarkings(
    alignment,
    1,
    alignmentModelOrigin(alignment)
  );
  const edge = markings.children.find(group =>
    group.userData.roadMarkingId === 'edge-left'
  );

  assert.ok(edge);
  assert.deepEqual(edge.roadMarkingPath.map(sample => sample.station), [0, 10]);
  assert.ok(edge.roadMarkingPath[0].point instanceof Vector3);
});

test('LandXML point-code markings replace standard markings with the selected fixed style', () => {
  const alignment = {
    points: [
      { station: 0, x: 100, y: 200 },
      { station: 10, x: 100, y: 210 }
    ],
    crossSections: [0, 10].map(station => ({
      station,
      surfaces: [{
        name: 'Asphalt',
        points: [
          { offset: -5, elevation: 12 },
          { offset: 0, elevation: 12, codes: ['P_TopCarillD'] },
          { offset: 5, elevation: 12 }
        ]
      }]
    }))
  };
  const origin = alignmentModelOrigin(alignment);
  const markings = crossSectionRoadMarkings(alignment, 1, origin, {
    markingSourceMode: 'point-code',
    markingPointCode: 'P_TopCarillD',
    markingPointColor: 'white'
  });
  const line = markings.children[0];

  assert.deepEqual(roadMarkingPointCodes(alignment), ['P_TopCarillD']);
  assert.equal(markings.children.length, 1);
  assert.equal(markings.userData.markingSourceMode, 'point-code');
  assert.equal(line.userData.roadMarkingId, 'point-code-1');
  assert.equal(line.userData.roadStudTargetLineId, 'point-code-1');
  assert.equal(line.userData.markingPointStyle, 'white-continuous');
  assert.equal(
    line.children[0].children[0].material.color.getHexString(),
    'f4f5f0'
  );
  assert.deepEqual(line.roadMarkingPath.map(sample => sample.station), [0, 10]);
});

test('LandXML point-code markings retain multiple sides and normative styles', () => {
  const alignment = {
    points: [
      { station: 0, x: 100, y: 200 },
      { station: 10, x: 100, y: 210 }
    ],
    crossSections: [0, 10].map(station => ({
      station,
      surfaces: [{
        name: 'Asphalt',
        points: [
          { offset: -5, elevation: 12, codes: ['LeftLine'] },
          { offset: 0, elevation: 12, codes: ['AxisLine'] },
          { offset: 5, elevation: 12, codes: ['RightLine'] }
        ]
      }]
    }))
  };
  const markings = crossSectionRoadMarkings(
    alignment,
    1,
    alignmentModelOrigin(alignment),
    {
      markingSourceMode: 'point-code',
      markingPointLines: [
        { id: 1, code: 'LeftLine', side: 'left', style: 'dashed-yellow' },
        { id: 2, code: 'AxisLine', side: 'center', style: 'double-continuous' },
        { id: 3, code: 'RightLine', side: 'right', style: 'white-continuous' }
      ]
    }
  );

  assert.equal(markings.children.length, 3);
  assert.deepEqual(markings.children.map(line => [
    line.userData.markingPointCode,
    line.userData.markingPointSide,
    line.userData.markingPointStyle,
    line.userData.roadMarkingId
  ]), [
    ['LeftLine', 'left', 'dashed-yellow', 'point-code-1'],
    ['AxisLine', 'center', 'double-continuous', 'point-code-2'],
    ['RightLine', 'right', 'white-continuous', 'point-code-3']
  ]);
  markings.children.forEach(line => {
    const meshes = line.children.flatMap(ribbon => ribbon.children);
    assert.ok(meshes.length > 0);
    assert.deepEqual(line.roadMarkingPath.map(sample => sample.station), [0, 10]);
  });
  assert.equal(markings.children[1].children.length, 2);
  assert.ok(markings.children[1].children.every(ribbon =>
    ribbon.children.every(mesh => mesh.material.color.getHexString() === 'f0c419')
  ));
  assert.deepEqual(
    markings.children[0].children[0].children[0].material.color.getHexString(),
    'f0c419'
  );
  assert.ok(markings.children[0].children[0].children[0].geometry.getAttribute('position').count > 0);
  assert.equal(
    markings.children[2].children[0].children[0].material.color.getHexString(),
    'f4f5f0'
  );
});

test('LandXML point-code mode does not silently fall back to standard markings', () => {
  const alignment = {
    points: [
      { station: 0, x: 0, y: 0 },
      { station: 10, x: 0, y: 10 }
    ],
    crossSections: [0, 10].map(station => ({
      station,
      surfaces: [{
        name: 'Asphalt',
        points: [
          { offset: -5, elevation: 12 },
          { offset: 5, elevation: 12 }
        ]
      }]
    }))
  };

  assert.equal(crossSectionRoadMarkings(alignment, 1, alignmentModelOrigin(alignment), {
    markingSourceMode: 'point-code',
    markingPointCode: 'missing-code'
  }), null);

  const ambiguousAlignment = {
    ...alignment,
    crossSections: alignment.crossSections.map(section => ({
      ...section,
      surfaces: [{
        name: 'Asphalt',
        points: [
          { offset: -5, elevation: 12, codes: ['RepeatedCode'] },
          { offset: 0, elevation: 12 },
          { offset: 5, elevation: 12, codes: ['RepeatedCode'] }
        ]
      }]
    }))
  };
  assert.equal(crossSectionRoadMarkings(
    ambiguousAlignment,
    1,
    alignmentModelOrigin(ambiguousAlignment),
    { markingSourceMode: 'point-code', markingPointCode: 'RepeatedCode' }
  ), null);
});

test('pedestrian crossing draws full-width transverse bars and fits them to the crossing depth', () => {
  const shapes = buildManualRoadMarkingShapes({
    type: 'pedestrian-crossing',
    roadWidth: 8,
    length: 3.2,
    stripeWidth: 0.40,
    stripeGap: 0.40,
    stripeCount: 0
  });
  const stripes = shapes.map(bounds).sort((a, b) => a.minZ - b.minZ);

  assert.equal(stripes.length, 4);
  stripes.forEach(stripe => {
    assert.equal(stripe.maxX - stripe.minX, 8);
    assert.ok(Math.abs((stripe.maxZ - stripe.minZ) - 0.4) < 1e-10);
  });
  for (let index = 1; index < stripes.length; index++) {
    assert.ok(Math.abs(stripes[index].minZ - stripes[index - 1].maxZ - 0.4) < 1e-10);
  }

  const fixed = buildManualRoadMarkingShapes({
    type: 'pedestrian-crossing',
    roadWidth: 8,
    length: pedestrianCrossingDepthForStripeCount(6, 0.50, 0.50),
    stripeWidth: 0.50,
    stripeGap: 0.50,
    stripeCount: 6
  });
  assert.equal(fixed.length, 6);
  fixed.forEach(stripe => {
    assert.ok(bounds(stripe).maxX - bounds(stripe).minX === 8);
    assert.ok(Math.abs((bounds(stripe).maxZ - bounds(stripe).minZ) - 0.5) < 1e-10);
  });
});

test('fixed pedestrian crossing stripe counts calculate the depth needed to fit', () => {
  assert.equal(pedestrianCrossingDepthForStripeCount(6, 0.4, 0.4), 4.4);
  assert.equal(pedestrianCrossingDepthForStripeCount(1, 0.4, 0.4), 0.4);
  assert.equal(pedestrianCrossingDepthForStripeCount(0, 0.4, 0.4), 0);
});

test('straight arrows match the two manual dimension sets', () => {
  const lowArrow = buildManualRoadMarkingShapes({ type: 'arrow-straight-30' });
  const lowSpeed = bounds(lowArrow.flat());
  const highSpeed = bounds(buildManualRoadMarkingShapes({ type: 'arrow-straight-70' }).flat());

  assert.ok(Math.abs((lowSpeed.maxZ - lowSpeed.minZ) - 2) < 1e-10);
  assert.ok(Math.abs((lowSpeed.maxX - lowSpeed.minX) - 0.66) < 1e-10);
  assert.ok(Math.abs((highSpeed.maxZ - highSpeed.minZ) - 4.5) < 1e-10);
  assert.ok(Math.abs((highSpeed.maxX - highSpeed.minX) - 1.8) < 1e-10);
  assert.ok(Math.abs((bounds(lowArrow[1]).maxZ - bounds(lowArrow[1]).minZ) - 0.76) < 1e-10);
});

test('turn arrows mirror by direction and use the low- and high-speed lengths', () => {
  const leftLow = buildManualRoadMarkingShapes({ type: 'arrow-turn-left-60' });
  const rightLow = buildManualRoadMarkingShapes({ type: 'arrow-turn-right-60' });
  const leftHigh = buildManualRoadMarkingShapes({ type: 'arrow-turn-left-70' });
  const combinedBounds = shapes => {
    const sizes = shapes.map(bounds);
    return {
      minX: Math.min(...sizes.map(size => size.minX)),
      maxX: Math.max(...sizes.map(size => size.maxX)),
      minZ: Math.min(...sizes.map(size => size.minZ)),
      maxZ: Math.max(...sizes.map(size => size.maxZ))
    };
  };
  const lowLeftBounds = combinedBounds(leftLow);
  const lowRightBounds = combinedBounds(rightLow);
  const highLeftBounds = combinedBounds(leftHigh);

  assert.ok(Math.abs((lowLeftBounds.maxZ - lowLeftBounds.minZ) - 2) < 1e-10);
  assert.ok(Math.abs((lowLeftBounds.maxX - lowLeftBounds.minX) - 0.65) < 1e-10);
  assert.ok(Math.abs((highLeftBounds.maxZ - highLeftBounds.minZ) - 4.5) < 1e-10);
  assert.ok(Math.abs((highLeftBounds.maxX - highLeftBounds.minX) - 1.22) < 1e-10);
  assert.ok(Math.abs(highLeftBounds.maxX - 0.61) < 1e-10);
  assert.ok(Math.abs(lowLeftBounds.maxX - 0.325) < 1e-10);
  const lowSpec = MANUAL_ROAD_MARKING_TYPES.find(item => item.id === 'arrow-turn-left-60');
  const highSpec = MANUAL_ROAD_MARKING_TYPES.find(item => item.id === 'arrow-turn-left-70');
  assert.ok(leftLow[1][0][0] < 0);
  assert.ok(rightLow[1][0][0] > 0);
  assert.ok(leftHigh[1][0][0] < 0);
  assert.ok(Math.abs(lowSpec.turnRadius - lowSpec.shaftWidth / 2 - 0.15) < 1e-10);
  assert.ok(Math.abs(lowSpec.turnRadius + lowSpec.shaftWidth / 2 - 0.29) < 1e-10);
  assert.ok(Math.abs(highSpec.turnRadius - highSpec.shaftWidth / 2 - 0.22) < 1e-10);
  assert.ok(Math.abs(highSpec.turnRadius + highSpec.shaftWidth / 2 - 0.52) < 1e-10);
  assert.ok(Math.abs(lowLeftBounds.minX + lowRightBounds.maxX) < 1e-10);
  assert.ok(Math.abs(lowLeftBounds.maxX + lowRightBounds.minX) < 1e-10);
});

test('U-turn, legends, and speed symbols use recognizable marking geometry', () => {
  const uTurn = buildManualRoadMarkingShapes({ type: 'arrow-u-turn' });
  const pare = buildManualRoadMarkingShapes({ type: 'legend-pare-60' });
  const soloBus = buildManualRoadMarkingShapes({ type: 'legend-solo-bus-60' });
  const speed = buildManualRoadMarkingShapes({ type: 'speed-limit-50-low' });
  const bicycle = buildManualRoadMarkingShapes({ type: 'bicycle-pictogram' });
  const triangle = buildManualRoadMarkingShapes({ type: 'yield-triangle' });

  assert.equal(uTurn.length, 2);
  assert.ok(pare.length >= 8);
  assert.ok(soloBus.length > 10 && soloBus.length < 80);
  assert.ok(speed.length > 64 && speed.length < 100);
  const bicycleBounds = bounds(bicycle.flat());
  assert.ok(bicycleBounds.maxZ - bicycleBounds.minZ > bicycleBounds.maxX - bicycleBounds.minX);
  assert.equal(triangle.length, 3);
  const uTurnBounds = bounds(uTurn.flat());
  assert.ok(Math.abs((uTurnBounds.maxZ - uTurnBounds.minZ) - 5) < 0.05);
  assert.ok(Math.abs((uTurnBounds.maxX - uTurnBounds.minX) - 1.7) < 0.05);
});

test('speed-limit value is editable and faces the approach without mirroring', () => {
  const speed50 = buildManualRoadMarkingShapes({
    type: 'speed-limit-50-low',
    speedValue: 50
  });
  const speed30 = buildManualRoadMarkingShapes({
    type: 'speed-limit-50-low',
    speedValue: 30
  });
  const five = bounds(speed50[SPEED_LIMIT_RING_SEGMENTS]);
  const zero = bounds(speed50.slice(SPEED_LIMIT_RING_SEGMENTS + 1).flat());

  assert.ok((five.minX + five.maxX) / 2 > 0);
  assert.ok((zero.minX + zero.maxX) / 2 < 0);
  assert.notDeepEqual(
    speed30.slice(SPEED_LIMIT_RING_SEGMENTS),
    speed50.slice(SPEED_LIMIT_RING_SEGMENTS)
  );
});

test('speed-limit values beginning with 1 use a flagged, readable digit', () => {
  ['1', '10', '1000'].forEach(speedValue => {
    const textShapes = buildManualRoadMarkingShapes({
      type: 'speed-limit-50-low',
      speedValue
    }).slice(SPEED_LIMIT_RING_SEGMENTS);
    const topAndStem = bounds(textShapes[0]);
    const base = bounds(textShapes[1]);

    assert.ok(topAndStem.maxZ > base.maxZ, `${speedValue} should have a visible top flag`);
    assert.ok(
      base.maxX - base.minX > topAndStem.maxX - topAndStem.minX,
      `${speedValue} should have a full-width base`
    );
  });
});

test('speed-limit marking stays circular and keeps its value inside when resized', () => {
  const speed = buildManualRoadMarkingShapes({ type: 'speed-limit-50-low' });
  const ringShapes = speed.slice(0, SPEED_LIMIT_RING_SEGMENTS);
  const ring = bounds(ringShapes.flat());
  const ringWidth = ring.maxX - ring.minX;
  const ringLength = ring.maxZ - ring.minZ;
  const radius = Math.min(ringWidth, ringLength) / 2;
  const textRadius = Math.max(...speed.slice(SPEED_LIMIT_RING_SEGMENTS).flat().map(([x, z]) => Math.hypot(x, z)));

  assert.equal(ringShapes.length, SPEED_LIMIT_RING_SEGMENTS);
  assert.ok(Math.abs(ringWidth - ringLength) < 1e-10);
  ringShapes.forEach(shape => {
    assert.ok(Math.abs(Math.hypot(...shape[0]) - radius) < 1e-10);
  });
  assert.ok(textRadius < radius - Math.min(0.12, ringWidth * 0.08));

  const maximumSpeed = buildManualRoadMarkingShapes({
    type: 'speed-limit-50-low',
    speedValue: 130
  });
  const maximumValueRadius = Math.max(
    ...maximumSpeed.slice(SPEED_LIMIT_RING_SEGMENTS).flat().map(([x, z]) => Math.hypot(x, z))
  );
  assert.ok(maximumValueRadius < radius - Math.min(0.12, ringWidth * 0.08));

  const resized = buildManualRoadMarkingShapes({
    type: 'speed-limit-50-low',
    markingWidth: 1.6,
    length: 3
  });
  const resizedRing = bounds(resized.slice(0, SPEED_LIMIT_RING_SEGMENTS).flat());
  assert.ok(Math.abs((resizedRing.maxX - resizedRing.minX) - 1.408) < 1e-10);
  assert.ok(Math.abs((resizedRing.maxZ - resizedRing.minZ) - 1.408) < 1e-10);
});

test('road legends face the approach without mirroring PARE or SOLO BUS', () => {
  const pare = buildManualRoadMarkingShapes({ type: 'legend-pare-60' });
  const soloBus = buildManualRoadMarkingShapes({ type: 'legend-solo-bus-60' });
  const firstGlyphCenterX = shapes => {
    const first = bounds(shapes[0]);
    return (first.minX + first.maxX) / 2;
  };

  assert.ok(firstGlyphCenterX(pare) > 0);
  assert.ok(firstGlyphCenterX(soloBus) > 0);
});

test('curved arrow shafts keep their full width where they meet their arrowheads', () => {
  const rightTurn = buildManualRoadMarkingShapes({ type: 'arrow-turn-right-70' });
  const combined = buildManualRoadMarkingShapes({ type: 'arrow-straight-turn-left-70' });
  const exit = buildManualRoadMarkingShapes({ type: 'arrow-straight-exit-70' });
  const uTurn = buildManualRoadMarkingShapes({ type: 'arrow-u-turn' });

  assert.ok(Math.abs(polylineEndWidth(rightTurn[0]) - 0.30) < 1e-8);
  assert.ok(Math.abs(polylineEndWidth(combined[2]) - 0.56) < 1e-8);
  assert.ok(Math.abs(polylineEndWidth(exit[0]) - 0.58) < 1e-8);
  assert.ok(Math.abs(polylineEndWidth(uTurn[0]) - 0.20) < 1e-8);
});

test('pedestrian-zone marking is a white pedestrian pictogram without a background panel', () => {
  const shapes = buildManualRoadMarkingShapes({ type: 'pedestrian-zone-low' });

  assert.ok(shapes.length > 10);
  assert.ok(shapes.every(shape => shape.color === 0xf4f5f0));
  assert.ok(shapes.every(shape => bounds(shape).maxX - bounds(shape).minX < 1.8));
  const headCenterZ = shapes.slice(0, 20).flat().reduce((sum, point) => sum + point[1], 0) /
    shapes.slice(0, 20).flat().length;
  assert.ok(headCenterZ > 0, 'pedestrian head should follow the reference orientation');
});

test('wheelchair, pedestrian, and bicycle pictograms use rounded stroke geometry', () => {
  ['mobility-reduced-parking', 'pedestrian-zone-low', 'bicycle-pictogram'].forEach(type => {
    const shapes = buildManualRoadMarkingShapes({ type });
    assert.ok(shapes.some(shape => shape.length > 4), `${type} should have rounded stroke polygons`);
  });
});

test('combined arrow options contain a branch in addition to the straight arrow', () => {
  const straight = buildManualRoadMarkingShapes({ type: 'arrow-straight-70' });
  const combined = buildManualRoadMarkingShapes({ type: 'arrow-straight-turn-left-70' });
  const combinedRight = buildManualRoadMarkingShapes({ type: 'arrow-straight-turn-right-70' });
  const exit = buildManualRoadMarkingShapes({ type: 'arrow-straight-exit-70' });
  const leftHead = bounds(combined[3]);
  const rightHead = bounds(combinedRight[3]);
  const exitBounds = bounds(exit.flat());
  const straightHeadBaseZ = 4.5 / 2 - 1.58;

  assert.ok(combined.length > straight.length);
  assert.ok(bounds(combined[2]).minZ > -1.5);
  assert.ok(bounds(combinedRight[2]).minZ > -1.5);
  assert.ok(combined[3][0][1] < straightHeadBaseZ);
  assert.ok(combinedRight[3][0][1] < straightHeadBaseZ);
  assert.ok(leftHead.maxX < 0);
  assert.ok(rightHead.minX > 0);
  assert.ok(Math.abs((leftHead.maxZ - leftHead.minZ) - 1.95) < 1e-10);
  assert.ok(Math.abs((leftHead.maxX - leftHead.minX) - 0.52) < 1e-10);
  const straightHead = bounds(combined[1]);
  assert.ok(Math.abs((straightHead.maxX - straightHead.minX) - 1.05) < 1e-10);
  assert.ok(Math.abs((straightHead.maxZ - straightHead.minZ) - 1.58) < 1e-10);
  assert.equal(exit.length, 2);
  assert.ok(Math.abs((exitBounds.maxZ - exitBounds.minZ) - 4.5) < 1e-10);
  assert.ok(exitBounds.maxX - exitBounds.minX > 2.6);
  assert.ok(exit[1].some(([x, z]) => x > 2 && z > 2));
  assert.ok(Math.abs(MANUAL_ROAD_MARKING_TYPES.find(item =>
    item.id === 'arrow-straight-70'
  ).width - 1.8) < 1e-10);
});

test('symbol width and length edits scale geometry and persist in its footprint', () => {
  const type = 'arrow-straight-70';
  const shapes = buildManualRoadMarkingShapes({
    type,
    markingWidth: 2.4,
    length: 6
  });
  const size = bounds(shapes.flat());
  const footprint = manualRoadMarkingFootprint(type, {
    markingWidth: 2.4,
    length: 6
  });

  assert.ok(Math.abs(size.maxX - size.minX - 2.4) < 1e-10);
  assert.ok(Math.abs(size.maxZ - size.minZ - 6) < 1e-10);
  assert.deepEqual(footprint, { width: 2.4, length: 6 });
});

test('editable legend dimensions scale the rendered vector lettering', () => {
  const type = 'legend-solo-bus-60';
  const baseline = bounds(buildManualRoadMarkingShapes({ type }).flat());
  const edited = bounds(buildManualRoadMarkingShapes({
    type,
    markingWidth: 3.5,
    length: 5
  }).flat());

  assert.ok(Math.abs((edited.maxX - edited.minX) /
    (baseline.maxX - baseline.minX) - 3.5 / 2.8) < 1e-10);
  assert.ok(Math.abs((edited.maxZ - edited.minZ) /
    (baseline.maxZ - baseline.minZ) - 5 / 3.6) < 1e-10);
});

test('marking placement interpolates the alignment station and local right side', () => {
  const path = [
    { station: 100, point: new Vector3(0, 0, 0) },
    { station: 110, point: new Vector3(0, 1, 10) },
    { station: 120, point: new Vector3(10, 2, 10) }
  ];
  const firstFrame = roadMarkingFrameAtStation(path, 105);
  const secondFrame = roadMarkingFrameAtStation(path, 115);

  assert.deepEqual(firstFrame.position.toArray(), [0, 0.5, 5]);
  assert.deepEqual(firstFrame.forward.toArray(), [0, 0, 1]);
  assert.deepEqual(firstFrame.right.toArray(), [1, 0, 0]);
  assert.deepEqual(secondFrame.position.toArray(), [5, 1.5, 10]);
  assert.deepEqual(secondFrame.forward.toArray(), [1, 0, 0]);
  assert.deepEqual(secondFrame.right.toArray(), [0, 0, -1]);
  assert.equal(roadMarkingFrameAtStation(path, 99), null);
});
