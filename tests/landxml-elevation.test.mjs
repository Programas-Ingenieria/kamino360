import assert from 'node:assert/strict';
import test from 'node:test';
import { alignmentToPoints } from '../js/landxml.js';

test('alignments keep their own profile elevations in the shared real-coordinate frame', () => {
  const origin = { x: 8600000, y: 500000, elevation: 100, xIsNorthing: true };
  const makeAlignment = (name, elevation) => ({
    stationStart: 0,
    points: [
      { x: 8600000, y: 500000, z: 0, station: 0 },
      { x: 8600000, y: 500010, z: 0, station: 10 }
    ],
    profiles: [{
      name: `${name} - Rasante`,
      points: [
        { station: 0, elev: elevation },
        { station: 10, elev: elevation + 10 }
      ]
    }]
  });

  const first = alignmentToPoints(makeAlignment('Eje A', 110), 1, origin);
  const second = alignmentToPoints(makeAlignment('Eje B', 250), 1, origin);

  assert.equal(first[0].y, 10);
  assert.equal(second[0].y, 150);
  assert.equal(first[1].y, 20);
  assert.equal(second[1].y, 160);
  assert.equal(first[0].x, 0);
  assert.equal(first[0].z, 0);
  assert.equal(first[1].x, 10);
  assert.equal(first[1].z, 0);
});
