import assert from 'node:assert/strict';
import test from 'node:test';
import { parseLandXML } from '../js/landxml-parser.js';

function landXmlWithSections(count, rareComponentStation = null) {
  const sections = Array.from({ length: count }, (_, station) =>
    `<CrossSect sta="${station}"><DesignCrossSectSurf name="Top"><PntList2D>-5 0 5 0</PntList2D></DesignCrossSectSurf>${station === rareComponentStation
      ? '<DesignCrossSectSurf name="Rare Shape"><CrossSectPnt code="RareCode">-2 0</CrossSectPnt><CrossSectPnt code="RareCode">-1 1</CrossSectPnt></DesignCrossSectSurf>'
      : ''}</CrossSect>`
  ).join('');
  return `<LandXML><Alignments><Alignment name="Road" length="${count}" staStart="0"><CoordGeom><Line length="${count}"><Start>0 0 0</Start><End>${count} 0 0</End></Line></CoordGeom>${sections}</Alignment></Alignments></LandXML>`;
}

function landXmlWithLongCurve(sectionCount) {
  const sections = Array.from({ length: sectionCount }, (_, station) =>
    `<CrossSect sta="${station}"><DesignCrossSectSurf name="Top"><PntList2D>-5 0 5 0</PntList2D></DesignCrossSectSurf></CrossSect>`
  ).join('');
  return `<LandXML><Alignments><Alignment name="Road" length="${sectionCount}" staStart="0"><CoordGeom><Line length="100"><Start>0 0 0</Start><End>100 0 0</End></Line><Curve length="157.0796327" rot="ccw" delta="90"><Center>100 100</Center><Start>100 0 0</Start><End>200 100 0</End></Curve><Line length="${sectionCount - 257.0796327}"><Start>200 100 0</Start><End>${sectionCount - 57.0796327} 100 0</End></Line></CoordGeom>${sections}</Alignment></Alignments></LandXML>`;
}

test('preserves every section in small alignments', () => {
  const [alignment] = parseLandXML(landXmlWithSections(4)).alignments;

  assert.equal(alignment.crossSections.length, 4);
  assert.equal(alignment.crossSectionsSourceCount, 4);
  assert.equal(alignment.crossSections[3].station, 3);
});

test('parses every alignment and the roadway name from one LandXML', () => {
  const data = parseLandXML(`<LandXML><Roadways><Roadway name="Rotonda" staStart="0."/></Roadways><Alignments>
    <Alignment name="Norte" length="10" staStart="0"><CoordGeom><Line length="10"><Start>0 0 0</Start><End>10 0 0</End></Line></CoordGeom></Alignment>
    <Alignment name="Sur" length="10" staStart="0"><CoordGeom><Line length="10"><Start>0 10 0</Start><End>10 10 0</End></Line></CoordGeom></Alignment>
  </Alignments></LandXML>`);

  assert.deepEqual(data.alignments.map(alignment => alignment.name), ['Norte', 'Sur']);
  assert.deepEqual(data.roadways, [{ name: 'Rotonda' }]);
});

test('uniformly samples oversized alignments and retains both ends', () => {
  const [alignment] = parseLandXML(landXmlWithSections(1600)).alignments;

  assert.equal(alignment.crossSections.length, 800);
  assert.equal(alignment.crossSectionsSourceCount, 1600);
  assert.equal(alignment.crossSections[0].station, 0);
  assert.equal(alignment.crossSections.at(-1).station, 1599);
});

test('retains sections where a component only appears between regular samples', () => {
  const rareStation = 802;
  const [alignment] = parseLandXML(landXmlWithSections(1600, rareStation)).alignments;
  const rareSection = alignment.crossSections.find(section => section.station === rareStation);

  assert.ok(rareSection);
  assert.ok(rareSection.surfaces.some(surface => surface.name === 'Rare Shape'));
  assert.ok(rareSection.surfaces.some(surface =>
    surface.points.some(point => point.codes?.includes('RareCode'))
  ));
});

test('preserves dense cross sections through curves when sampling large alignments', () => {
  const [alignment] = parseLandXML(landXmlWithLongCurve(1600)).alignments;
  const curveStations = alignment.crossSections
    .map(section => section.station)
    .filter(station => station >= 105 && station <= 252);
  const maximumCurveGap = Math.max(...curveStations.slice(1).map((station, index) =>
    station - curveStations[index]
  ));

  assert.ok(curveStations.length > 90);
  assert.ok(maximumCurveGap <= 6);
});

test('exposes horizontal segment geometry for profile data bands', () => {
  const [alignment] = parseLandXML(landXmlWithLongCurve(1600)).alignments;
  const [tangent, curve, finalTangent] = alignment.horizontalGeometry;

  assert.equal(tangent.type, 'line');
  assert.equal(tangent.startStation, 0);
  assert.equal(tangent.endStation, 100);
  assert.equal(curve.type, 'curve');
  assert.equal(curve.startStation, 100);
  assert.equal(curve.radius, 100);
  assert.ok(Math.abs(curve.endStation - 257.0796327) < 0.001);
  assert.equal(curve.clockwise, false);
  assert.equal(finalTangent.type, 'line');
  assert.ok(Math.abs(finalTangent.startStation - 257.0796327) < 0.001);
});
