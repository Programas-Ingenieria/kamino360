// Parser DXF con soporte de múltiples superficies por capa
export function parseDXF(text) {
  const lines = text.split(/\r?\n/);
  const pairs = [];
  for (let i = 0; i < lines.length - 1; i += 2) {
    const code = parseInt(lines[i].trim(), 10);
    const val = lines[i + 1];
    if (!isNaN(code)) pairs.push({ code, value: val });
  }

  let inEntities = false;
  let entities = [];
  let current = null;
  for (const p of pairs) {
    if (p.code === 0 && p.value.trim() === 'SECTION') { inEntities = false; continue; }
    if (p.code === 2 && p.value.trim() === 'ENTITIES') { inEntities = true; continue; }
    if (p.code === 0 && p.value.trim() === 'ENDSEC') { if (current) entities.push(current); current = null; inEntities = false; continue; }
    if (!inEntities) continue;
    if (p.code === 0) {
      if (current) entities.push(current);
      current = { type: p.value.trim(), props: {} };
      continue;
    }
    if (current) {
      if (!current.props[p.code]) current.props[p.code] = [];
      current.props[p.code].push(p.value.trim());
    }
  }
  if (current) entities.push(current);

  const surfaces = {}; // layer -> faces[]
  const polylines = []; // {layer, points}
  const linesArr = [];
  const pointsArr = [];

  let i = 0;
  while (i < entities.length) {
    const e = entities[i];
    const layer = e.props[8]?.[0] || '0';
    if (e.type === '3DFACE') {
      const g = (k) => (v) => parseFloat(e.props[k]?.[v] || 0);
      const p0 = [g(10)(0), g(20)(0), g(30)(0)];
      const p1 = [g(11)(0), g(21)(0), g(31)(0)];
      const p2 = [g(12)(0), g(22)(0), g(32)(0)];
      const p3 = [g(13)(0), g(23)(0), g(33)(0)];
      if (!surfaces[layer]) surfaces[layer] = [];
      surfaces[layer].push({ p0, p1, p2 });
      if (Math.abs(p3[0]-p0[0])>1e-9 || Math.abs(p3[1]-p0[1])>1e-9 || Math.abs(p3[2]-p0[2])>1e-9) {
        surfaces[layer].push({ p0, p1: p2, p2: p3 });
      }
    } else if (e.type === 'LWPOLYLINE') {
      const xs = e.props[10] || [];
      const ys = e.props[20] || [];
      const zs = e.props[30] || [];
      const elev = parseFloat(e.props[38]?.[0] || 0);
      const pts = xs.map((x, idx) => ({
        x: parseFloat(x), y: parseFloat(ys[idx] || 0),
        z: zs[idx] ? parseFloat(zs[idx]) : elev
      }));
      if (pts.length >= 2) polylines.push({ layer, points: pts });
    } else if (e.type === 'POLYLINE') {
      const pts = [];
      let j = i + 1;
      while (j < entities.length && entities[j].type === 'VERTEX') {
        const v = entities[j];
        pts.push({
          x: parseFloat(v.props[10]?.[0] || 0),
          y: parseFloat(v.props[20]?.[0] || 0),
          z: parseFloat(v.props[30]?.[0] || 0)
        });
        j++;
      }
      if (pts.length >= 2) polylines.push({ layer, points: pts });
      i = j - 1;
    } else if (e.type === 'LINE') {
      linesArr.push({
        layer,
        start: [parseFloat(e.props[10]?.[0]||0), parseFloat(e.props[20]?.[0]||0), parseFloat(e.props[30]?.[0]||0)],
        end: [parseFloat(e.props[11]?.[0]||0), parseFloat(e.props[21]?.[0]||0), parseFloat(e.props[31]?.[0]||0)]
      });
    } else if (e.type === 'POINT') {
      pointsArr.push({
        layer,
        x: parseFloat(e.props[10]?.[0]||0),
        y: parseFloat(e.props[20]?.[0]||0),
        z: parseFloat(e.props[30]?.[0]||0)
      });
    }
    i++;
  }

  // calcular centroide global
  const allPts = [];
  Object.values(surfaces).forEach(faces => faces.forEach(f => { allPts.push(f.p0, f.p1, f.p2); }));
  polylines.forEach(pl => pl.points.forEach(p => allPts.push([p.x, p.y, p.z])));
  linesArr.forEach(l => { allPts.push(l.start, l.end); });
  pointsArr.forEach(p => allPts.push([p.x, p.y, p.z]));
  let cx = 0, cy = 0, cz = 0;
  if (allPts.length > 0) {
    allPts.forEach(p => { cx += p[0]; cy += p[1]; cz += p[2]; });
    cx /= allPts.length; cy /= allPts.length; cz /= allPts.length;
  }

  return { surfaces, polylines, lines: linesArr, points: pointsArr, center: [cx, cy, cz] };
}

import * as THREE from 'three';

export function dxfToSurfaces(result, vertExag = 1, modelOrigin = null) {
  const [cx, cy, cz] = result.center;
  const origin = modelOrigin || { x: cx, y: cy, elevation: cz };
  const out = [];
  Object.entries(result.surfaces).forEach(([layer, faces]) => {
    const ptMap = new Map();
    const pts = [];
    const idx = [];
    function getIdx(p) {
      const key = p.map(v => v.toFixed(6)).join(',');
      if (ptMap.has(key)) return ptMap.get(key);
      const i = pts.length / 3;
      pts.push(p[0], p[1], p[2]);
      ptMap.set(key, i);
      return i;
    }
    faces.forEach(f => {
      const a = [f.p0[0]-origin.x, (f.p0[2]-origin.elevation)*vertExag, f.p0[1]-origin.y];
      const b = [f.p1[0]-origin.x, (f.p1[2]-origin.elevation)*vertExag, f.p1[1]-origin.y];
      const c = [f.p2[0]-origin.x, (f.p2[2]-origin.elevation)*vertExag, f.p2[1]-origin.y];
      idx.push(getIdx(a), getIdx(b), getIdx(c));
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const elevations = [];
    for (let i = 0; i < pts.length; i += 3) elevations.push(pts[i + 1] / Math.max(vertExag, 1));
    let minElevation = Math.min(...elevations);
    let maxElevation = Math.max(...elevations);
    const elevationRange = Math.max(maxElevation - minElevation, 1);
    const colors = [];
    const low = new THREE.Color(0x6f7f45);
    const mid = new THREE.Color(0x91a85d);
    const high = new THREE.Color(0xc7bea1);
    elevations.forEach(elevation => {
      const t = THREE.MathUtils.clamp((elevation - minElevation) / elevationRange, 0, 1);
      const color = t < 0.65
        ? low.clone().lerp(mid, t / 0.65)
        : mid.clone().lerp(high, (t - 0.65) / 0.35);
      colors.push(color.r, color.g, color.b);
    });
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.02,
      side: THREE.DoubleSide
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    mesh.userData.layer = layer;
    mesh.userData.source = 'DXF TIN';
    out.push({ layer, mesh });
  });
  return out;
}

export function dxfToAlignments(result, vertExag = 1, modelOrigin = null) {
  const [cx, cy, cz] = result.center;
  const origin = modelOrigin || { x: cx, y: cy, elevation: cz };
  return result.polylines.map(pl => {
    let station = 0;
    const points = pl.points.map((p, index) => {
      if (index > 0) {
        const previous = pl.points[index - 1];
        station += Math.hypot(p.x - previous.x, p.y - previous.y);
      }
      const point = new THREE.Vector3(
        p.x - origin.x,
        (p.z - origin.elevation) * vertExag,
        p.y - origin.y
      );
      point.station = station;
      return point;
    });
    return { layer: pl.layer, points };
  });
}