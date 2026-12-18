import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addProfilePvi,
  assignAlignmentVerticalProfile,
  createProfileFromTerrain,
  earthworkDifference,
  findProfilePviAtPoint,
  moveSelectedBandKeys,
  moveProfilePvi,
  profileStations,
  removeProfilePvi,
  removeProfilePviVerticalCurve,
  setProfilePviVerticalCurve
} from '../js/longitudinal-profile.js';

test('samples short terrain profiles at roughly one-meter intervals and keeps alignment vertices', () => {
  const stations = profileStations({
    points: [{ station: 18.37 }],
    crossSections: [],
    profiles: [],
    planGeometryPoints: [
      { station: 22.25, geometryType: 'pc' },
      { station: 25.75, geometryType: 'pi' },
      { station: 29.5, geometryType: 'pt' }
    ]
  }, 0, 58.52);

  assert.ok(stations.length > 50);
  assert.ok(stations.every((station, index) =>
    index === 0 || station - stations[index - 1] <= 1
  ));
  assert.ok(stations.includes(18.37));
  assert.ok(stations.includes(22.25));
  assert.ok(stations.includes(25.75));
  assert.ok(stations.includes(29.5));
});

test('preserves PI, PC, PT, and PVI stations when profile samples are capped', () => {
  const stations = profileStations({
    points: [{ station: 1250 }],
    crossSections: [],
    planGeometryPoints: [
      { station: 1100, geometryType: 'pc' },
      { station: 1200, geometryType: 'pi' },
      { station: 1300, geometryType: 'pt' }
    ],
    profiles: []
  }, 0, 2000);

  assert.ok(stations.length <= 1201);
  assert.ok(stations.includes(1100));
  assert.ok(stations.includes(1200));
  assert.ok(stations.includes(1250));
  assert.ok(stations.includes(1300));
});

test('calculates signed earthwork from natural ground to the rasante', () => {
  assert.equal(earthworkDifference({ ground: 100, design: 102 }), 2);
  assert.equal(earthworkDifference({ ground: 100, design: 98 }), -2);
});

test('calculates signed earthwork from natural ground to the subgrade', () => {
  assert.equal(
    earthworkDifference({ ground: 100, design: 102, subgrade: 99 }, 'subgrade'),
    -1
  );
});

test('returns no earthwork when either reference elevation is missing', () => {
  assert.equal(earthworkDifference({ ground: 100, subgrade: null }, 'subgrade'), null);
  assert.equal(earthworkDifference({ design: 102 }), null);
});

test('moves selected bands one position without changing their relative order', () => {
  const order = ['ground', 'design', 'subgrade', 'earthwork', 'slope'];
  const selected = new Set(['design', 'slope']);

  assert.deepEqual(
    moveSelectedBandKeys(order, selected, -1),
    ['design', 'ground', 'subgrade', 'slope', 'earthwork']
  );
  assert.deepEqual(
    moveSelectedBandKeys(order, selected, 1),
    ['ground', 'subgrade', 'design', 'earthwork', 'slope']
  );
});

test('does not move a selected band past the first or last position', () => {
  assert.deepEqual(
    moveSelectedBandKeys(['ground', 'design'], new Set(['ground']), -1),
    ['ground', 'design']
  );
});

test('moves a PVI without crossing the adjacent PVI and updates its vertical curve', () => {
  const profile = {
    name: 'Rasante',
    points: [
      { station: 0, elev: 100 },
      { station: 100, elev: 102 },
      { station: 200, elev: 101 }
    ],
    curves: [
      { station: 100, elev: 102, length: 40 }
    ]
  };

  assert.equal(moveProfilePvi(profile, 1, 120, 104), true);
  assert.equal(profile.points[1].station, 120);
  assert.equal(profile.points[1].elev, 104);
  assert.equal(profile.curves[0].station, 120);
  assert.equal(profile.curves[0].elev, 104);

  assert.equal(moveProfilePvi(profile, 1, 250, 105), true);
  assert.equal(profile.points[1].station, 180);
  assert.equal(moveProfilePvi(profile, 0, 25, 99), true);
  assert.equal(profile.points[0].station, 0);
  assert.equal(profile.points[0].elev, 99);
});

test('finds the nearest visible PVI near a chart point', () => {
  const profile = {
    points: [
      { station: 100, elev: 102 },
      { station: 200, elev: 101 }
    ]
  };
  const geometry = {
    plotLeft: 66,
    plotWidth: 900,
    plotTop: 50,
    plotHeight: 300,
    centerElevation: 101.5,
    verticalScale: 10,
    start: 0,
    end: 300,
    range: 300
  };
  const hit = findProfilePviAtPoint(profile, geometry, 366, 195, 14);
  assert.equal(hit?.index, 0);
});

test('creates a design profile from terrain endpoints', () => {
  const profile = createProfileFromTerrain('Rs-Rasante', 0, 500, 100.25, 102.75);
  assert.equal(profile.name, 'Rs-Rasante');
  assert.deepEqual(profile.points.map(point => [point.station, point.elev]), [
    [0, 100.25],
    [500, 102.75]
  ]);
  assert.deepEqual(profile.curves, []);
});

test('makes the new vertical profile the alignment and corridor elevation reference', () => {
  const oldProfile = createProfileFromTerrain('Rasante', 0, 100, 100, 100);
  const alignment = {
    externalProfile: oldProfile,
    corridorReferenceProfile: oldProfile,
    profiles: [oldProfile]
  };
  const newProfile = createProfileFromTerrain('Rasante', 0, 100, 95, 98);

  assert.equal(assignAlignmentVerticalProfile(alignment, newProfile), true);
  assert.equal(alignment.externalProfile, newProfile);
  assert.equal(alignment.corridorReferenceProfile, newProfile);
  assert.equal(alignment.profiles.length, 1);
  assert.equal(alignment.profiles[0], newProfile);
});

test('adds and removes PVI points while preserving two endpoints', () => {
  const profile = createProfileFromTerrain('Rasante', 0, 500, 100, 102);
  assert.equal(addProfilePvi(profile, 250, 101), 1);
  assert.deepEqual(profile.points.map(point => point.station), [0, 250, 500]);
  assert.equal(removeProfilePvi(profile, 1), true);
  assert.deepEqual(profile.points.map(point => point.station), [0, 500]);
  assert.equal(removeProfilePvi(profile, 0), false);
});

test('adds convex and concave vertical curves to an internal PVI', () => {
  const concaveProfile = createProfileFromTerrain('Rasante', 0, 500, 100, 104);
  addProfilePvi(concaveProfile, 250, 101);

  const concave = setProfilePviVerticalCurve(concaveProfile, 1, 80, 'concave');
  assert.equal(concave.concave, true);
  assert.equal(concave.length, 80);

  const convexProfile = createProfileFromTerrain('Rasante', 0, 500, 100, 104);
  addProfilePvi(convexProfile, 250, 103);
  const convex = setProfilePviVerticalCurve(convexProfile, 1, 60, 'convex');
  assert.equal(convex.concave, false);
  assert.equal(convex.length, 60);
  assert.equal(removeProfilePviVerticalCurve(convexProfile, 1), true);
  assert.equal(convexProfile.curves.length, 0);
});

test('rejects vertical curves that exceed the space between neighboring PVI', () => {
  const profile = createProfileFromTerrain('Rasante', 0, 100, 100, 102);
  addProfilePvi(profile, 40, 100.5);
  assert.equal(setProfilePviVerticalCurve(profile, 1, 81, 'automatic'), null);
});
