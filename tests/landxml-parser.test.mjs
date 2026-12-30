import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decodeLandXML,
  parseLandXML,
  parseLandXMLBuffer,
  resampleCrossSectionsAtInterval
} from '../js/landxml-parser.js';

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

test('decodes and parses LandXML buffers for file-protocol imports', () => {
  const buffer = new TextEncoder().encode(landXmlWithSections(2));
  const [alignment] = parseLandXMLBuffer(buffer).alignments;

  assert.equal(alignment.crossSections.length, 2);
  assert.equal(alignment.crossSections[1].station, 1);
});

test('resamples corridor sections at the requested interval without changing imported sections', () => {
  const sections = [
    { station: 0, surfaces: [{ name: 'Top', points: [
      { offset: -4, elevation: 0 },
      { offset: 4, elevation: 0 }
    ] }] },
    { station: 2, surfaces: [{ name: 'Top', points: [
      { offset: -6, elevation: 2 },
      { offset: 6, elevation: 2 }
    ] }] }
  ];

  const sampled = resampleCrossSectionsAtInterval(sections, 1);

  assert.deepEqual(sampled.map(section => section.station), [0, 1, 2]);
  assert.deepEqual(sampled[1].surfaces[0].points, [
    { offset: -5, elevation: 1 },
    { offset: 5, elevation: 1 }
  ]);
  assert.equal(sections.length, 2);
  assert.equal(sections[0].surfaces[0].points[0].offset, -4);
});

test('selects existing sections for automatic display sampling without cloning profiles', () => {
  const sections = [
    { station: 0, surfaces: [{ name: 'Top', points: [{ offset: -4 }, { offset: 4 }] }] },
    { station: 1, surfaces: [{ name: 'Top', points: [{ offset: -5 }, { offset: 5 }] }] },
    { station: 2, surfaces: [{ name: 'Top', points: [{ offset: -6 }, { offset: 6 }] }] }
  ];

  const sampled = resampleCrossSectionsAtInterval(sections, 1.5, 10000, { interpolate: false });

  assert.equal(sampled[0], sections[0]);
  assert.equal(sampled[1], sections[2]);
  assert.equal(sampled.length, 2);
  assert.equal(sections[1].surfaces[0].points[0].offset, -5);
});

test('preserves stations where corridor component topology changes', () => {
  const top = { name: 'Top', points: [{ offset: -4, elevation: 0 }, { offset: 4, elevation: 0 }] };
  const rare = { name: 'Rare', points: [{ offset: -2, elevation: 0 }, { offset: 2, elevation: 0 }] };
  const sections = [
    { station: 0, surfaces: [top] },
    { station: 1, surfaces: [top, rare] },
    { station: 3, surfaces: [top, rare] },
    { station: 4, surfaces: [top] }
  ];

  const sampled = resampleCrossSectionsAtInterval(sections, 2);

  assert.deepEqual(sampled.map(section => section.station), [0, 1, 2, 3, 4]);
  assert.ok(sampled.some(section => section.station === 1 &&
    section.surfaces.some(surface => surface.name === 'Rare')));
});

test('interpolates closed component rings when their starting vertex changes', () => {
  const sections = [
    { station: 0, surfaces: [{ name: 'Shape', closedArea: true, points: [
      { offset: -2, elevation: 0 },
      { offset: 2, elevation: 0 },
      { offset: 2, elevation: 2 },
      { offset: -2, elevation: 2 }
    ] }] },
    { station: 2, surfaces: [{ name: 'Shape', closedArea: true, points: [
      { offset: 2, elevation: 1 },
      { offset: 2, elevation: 3 },
      { offset: -2, elevation: 3 },
      { offset: -2, elevation: 1 }
    ] }] }
  ];

  const sampled = resampleCrossSectionsAtInterval(sections, 1);

  assert.deepEqual(sampled[1].surfaces[0].points, [
    { offset: -2, elevation: 0.5 },
    { offset: 2, elevation: 0.5 },
    { offset: 2, elevation: 2.5 },
    { offset: -2, elevation: 2.5 }
  ]);
});

test('rejects frequencies that would create too many rendered sections', () => {
  assert.throws(
    () => resampleCrossSectionsAtInterval([{ station: 0 }, { station: 100 }], 0.1, 100),
    RangeError
  );
});

test('parses every alignment and the roadway name from one LandXML', () => {
  const data = parseLandXML(`<LandXML><Roadways><Roadway name="Rotonda" staStart="0."/></Roadways><Alignments>
    <Alignment name="Norte" length="10" staStart="0"><CoordGeom><Line length="10"><Start>0 0 0</Start><End>10 0 0</End></Line></CoordGeom></Alignment>
    <Alignment name="Sur" length="10" staStart="0"><CoordGeom><Line length="10"><Start>0 10 0</Start><End>10 10 0</End></Line></CoordGeom></Alignment>
  </Alignments></LandXML>`);

  assert.deepEqual(data.alignments.map(alignment => alignment.name), ['Norte', 'Sur']);
  assert.deepEqual(data.roadways, [{ name: 'Rotonda' }]);
});

test('parses namespace-prefixed LandXML elements', () => {
  const xml = landXmlWithSections(3)
    .replace(/(<\/?)([A-Za-z][\w.-]*)(?=[\s/>])/g, '$1lx:$2');
  const [alignment] = parseLandXML(xml).alignments;

  assert.equal(alignment.name, 'Road');
  assert.equal(alignment.crossSections.length, 3);
});

test('parses LandXML attributes enclosed in single quotes', () => {
  const xml = landXmlWithSections(2).replace(/="([^"]*)"/g, "='$1'");
  const [alignment] = parseLandXML(xml).alignments;

  assert.equal(alignment.name, 'Road');
  assert.equal(alignment.crossSections.length, 2);
});

test('preserves material and shape identifiers in parenthetical suffixes', () => {
  const [alignment] = parseLandXML(`<LandXML><Alignments>
    <Alignment name="Road" length="1" staStart="0"><CoordGeom>
      <Line length="1"><Start>0 0 0</Start><End>1 0 0</End></Line>
    </CoordGeom>
      <CrossSect sta="0">
        <DesignCrossSectSurf name="Asfalto (Carril 1)"><PntList2D>-2 0 2 0</PntList2D></DesignCrossSectSurf>
        <DesignCrossSectSurf name="Asfalto (Carril 2)"><PntList2D>-1 0 1 0</PntList2D></DesignCrossSectSurf>
      </CrossSect>
    </Alignment>
  </Alignments></LandXML>`).alignments;

  assert.deepEqual(
    alignment.crossSections[0].surfaces.map(surface => surface.trackName),
    ['Asfalto (Carril 1)', 'Asfalto (Carril 2)']
  );
});

test('decodes UTF-16 LandXML files', () => {
  const xml = '<?xml version="1.0" encoding="UTF-16"?><LandXML />';
  const bytes = new Uint8Array(2 + xml.length * 2);
  bytes.set([0xff, 0xfe]);
  for (let index = 0; index < xml.length; index++) {
    bytes[2 + index * 2] = xml.charCodeAt(index) & 0xff;
    bytes[3 + index * 2] = xml.charCodeAt(index) >> 8;
  }

  assert.equal(decodeLandXML(bytes), xml);
});

test('uses the XML declaration to decode legacy single-byte encodings', () => {
  const xml = '<?xml version="1.0" encoding="ISO-8859-1"?><LandXML name="Diseño"/>';
  const bytes = Uint8Array.from(Buffer.from(xml, 'latin1'));

  assert.equal(decodeLandXML(bytes), xml);
});

test('preserves every section in oversized alignments', () => {
  const [alignment] = parseLandXML(landXmlWithSections(1600)).alignments;

  assert.equal(alignment.crossSections.length, 1600);
  assert.equal(alignment.crossSectionsSourceCount, 1600);
  assert.equal(alignment.crossSections[0].station, 0);
  assert.equal(alignment.crossSections.at(-1).station, 1599);
});

test('retains stations with no recognized surfaces to prevent false lofts across them', () => {
  const [alignment] = parseLandXML(`<LandXML><Alignments>
    <Alignment name="Road" length="2" staStart="0"><CoordGeom>
      <Line length="2"><Start>0 0 0</Start><End>2 0 0</End></Line>
    </CoordGeom>
      <CrossSect sta="0"><DesignCrossSectSurf name="Top"><PntList2D>-5 0 5 0</PntList2D></DesignCrossSectSurf></CrossSect>
      <CrossSect sta="1"></CrossSect>
      <CrossSect sta="2"><DesignCrossSectSurf name="Top"><PntList2D>-5 0 5 0</PntList2D></DesignCrossSectSurf></CrossSect>
    </Alignment>
  </Alignments></LandXML>`).alignments;

  assert.equal(alignment.crossSections.length, 3);
  assert.deepEqual(alignment.crossSections.map(section => section.station), [0, 1, 2]);
  assert.equal(alignment.crossSections[1].surfaces.length, 0);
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
