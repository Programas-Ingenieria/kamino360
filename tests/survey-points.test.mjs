import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseSurveyPointText,
  triangulateSurveyPoints
} from '../js/survey-points.js';

test('parses a header-based survey CSV with a quoted description', () => {
  const parsed = parseSurveyPointText(
    'Point,Easting,Northing,Elevation,Description\n1,500000,7200000,125.5,"borde, cuneta"\n',
    'PNEZD'
  );

  assert.equal(parsed.hasHeader, true);
  assert.deepEqual(parsed.points[0], {
    id: '1',
    easting: 500000,
    northing: 7200000,
    elevation: 125.5,
    description: 'borde, cuneta'
  });
});

test('parses PNEZD semicolon rows using decimal commas and reports invalid lines', () => {
  const parsed = parseSurveyPointText(
    '1;7200000,25;500000,5;125,75;EJE\nfila;invalida\n2;7200001,25;500001,5;126,75;BORDE\n',
    'PNEZD'
  );

  assert.equal(parsed.points[0].easting, 500000.5);
  assert.equal(parsed.points[0].northing, 7200000.25);
  assert.equal(parsed.points[0].elevation, 125.75);
  assert.equal(parsed.skippedRows, 1);
  assert.equal(parsed.issues[0].line, 2);
});

test('parses coordinate columns from an ENZ file without a header', () => {
  const parsed = parseSurveyPointText(
    '10 20 3\n11 20 4\n10 21 5\n',
    'ENZ'
  );

  assert.deepEqual(parsed.points.map(point => [
    point.easting,
    point.northing,
    point.elevation
  ]), [[10, 20, 3], [11, 20, 4], [10, 21, 5]]);
});

test('triangulates a square and removes duplicate XY positions', () => {
  const result = triangulateSurveyPoints([
    { x: 0, y: 0, z: 0 },
    { x: 1, y: 0, z: 1 },
    { x: 1, y: 1, z: 2 },
    { x: 0, y: 1, z: 1 },
    { x: 0, y: 0, z: 3 }
  ]);

  assert.equal(result.duplicates, 1);
  assert.equal(result.points.length, 4);
  assert.equal(result.faces.length, 2);
  assert.ok(result.faces.flat().every(index => index >= 0 && index < result.points.length));
});

test('rejects collinear points instead of returning an empty surface', () => {
  assert.throws(
    () => triangulateSurveyPoints([
      { x: 0, y: 0, z: 0 },
      { x: 1, y: 0, z: 1 },
      { x: 2, y: 0, z: 2 }
    ]),
    /colineales/
  );
});
