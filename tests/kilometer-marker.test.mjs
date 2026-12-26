import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatKilometerMarker,
  normalizeKilometerMarkerNumber,
  normalizeKilometerMarkerRouteCode,
  parseKilometerMarkerRouteCode
} from '../js/kilometer-marker.mjs';

test('route codes split into prefix and route number for the two-line marker', () => {
  assert.deepEqual(parseKilometerMarkerRouteCode('PE 28C'), { prefix: 'PE', number: '28C' });
  assert.deepEqual(parseKilometerMarkerRouteCode('am-100'), { prefix: 'AM', number: '100' });
  assert.equal(normalizeKilometerMarkerRouteCode('lm519'), 'LM 519');
});

test('non-empty route codes require a two-letter prefix and a route number', () => {
  assert.equal(parseKilometerMarkerRouteCode('PE'), null);
  assert.equal(parseKilometerMarkerRouteCode('AM 100 2'), null);
});

test('blank route codes normalize to an empty optional value', () => {
  assert.equal(normalizeKilometerMarkerRouteCode(''), '');
});

test('kilometer display uses the kilometer number, not a km-plus-meters station', () => {
  assert.equal(formatKilometerMarker(2005), '2');
  assert.equal(formatKilometerMarker(12003), '12');
  assert.equal(normalizeKilometerMarkerNumber('2+005'), '2005');
});
