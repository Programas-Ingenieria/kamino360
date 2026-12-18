import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

// ---------- CSV Alineamiento ----------
export async function loadAlignmentCSV(file, sharedOrigin = null) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => {
      try {
        const lines = e.target.result.trim().split(/\r?\n/);
        const coordinates = [];
        lines.forEach(line => {
          if (!line.trim() || line.startsWith('#')) return;
          const parts = line.split(/[;,\t]/).map(s => s.trim());
          if (parts.length < 2) return;
          const x = parseFloat(parts[0]);
          const northing = parseFloat(parts[1]);
          const elevation = parts.length >= 3 ? parseFloat(parts[2]) : 0;
          if (!Number.isFinite(x) || !Number.isFinite(northing) || !Number.isFinite(elevation)) return;
          coordinates.push({ x, northing, elevation });
        });
        if (coordinates.length < 2) throw new Error('Se necesitan al menos 2 puntos.');
        const origin = sharedOrigin || coordinates.reduce((sum, point) => {
          sum.x += point.x;
          sum.y += point.northing;
          sum.elevation += point.elevation;
          return sum;
        }, { x: 0, y: 0, elevation: 0 });
        const xIsNorthing = Boolean(sharedOrigin?.xIsNorthing ||
          (!sharedOrigin && coordinates[0].x > 1000000 &&
            coordinates[0].northing < 1000000));
        if (!sharedOrigin) {
          origin.x /= coordinates.length;
          origin.y /= coordinates.length;
          origin.elevation /= coordinates.length;
          origin.xIsNorthing = xIsNorthing;
        }
        const originEasting = xIsNorthing ? origin.y : origin.x;
        const originNorthing = xIsNorthing ? origin.x : origin.y;
        let station = 0;
        const points = coordinates.map((coordinate, index) => {
          if (index > 0) {
            const previous = coordinates[index - 1];
            station += Math.hypot(coordinate.x - previous.x, coordinate.northing - previous.northing);
          }
          const easting = xIsNorthing ? coordinate.northing : coordinate.x;
          const northing = xIsNorthing ? coordinate.x : coordinate.northing;
          const point = new THREE.Vector3(
            easting - originEasting,
            coordinate.elevation - origin.elevation,
            originNorthing - northing
          );
          point.station = station;
          return point;
        });
        resolve({ points, origin });
      } catch (err) {
        reject(err);
      }
    };
    reader.onerror = reject;
    reader.readAsText(file);
  });
}

// ---------- Heightmap desde imagen ----------
export async function loadTerrainFromImage(file, size = 300, heightScale = 20) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const w = img.width, h = img.height;
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, w, h).data;

      const segments = Math.min(200, Math.max(50, Math.floor(Math.sqrt(w * h) / 2)));
      const geo = new THREE.PlaneGeometry(size, size, segments, segments);
      geo.rotateX(-Math.PI / 2);
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const z = pos.getZ(i);
        // mapear a coordenadas de imagen
        const u = (x / size + 0.5) * (w - 1);
        const v = (z / size + 0.5) * (h - 1);
        const ix = Math.floor(Math.max(0, Math.min(w - 1, u)));
        const iy = Math.floor(Math.max(0, Math.min(h - 1, v)));
        const idx = (iy * w + ix) * 4;
        const gray = data[idx] / 255;
        pos.setY(i, gray * heightScale);
      }
      geo.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({ color: 0x3a7d44, roughness: 0.85 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.receiveShadow = true;
      URL.revokeObjectURL(url);
      resolve({ mesh, width: w, height: h, segments });
    };
    img.onerror = reject;
    img.src = url;
  });
}

// ---------- glTF ----------
export async function loadGLTFFile(file) {
  return new Promise((resolve, reject) => {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const url = URL.createObjectURL(file);
    loader.load(url, gltf => {
      URL.revokeObjectURL(url);
      const model = gltf.scene;
      model.traverse(child => {
        if (child.isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
        }
      });
      resolve(model);
    }, undefined, reject);
  });
}

export async function loadGLTFUrl(url) {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(url);
  const model = gltf.scene;
  model.traverse(child => {
    if (child.isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
  return model;
}


// ---------- Utilidades ----------
export function sampleAlignmentHeight(points, t) {
  // t in [0,1] along polyline
  if (points.length < 2) return points[0] || new THREE.Vector3();
  let total = 0;
  const segs = [];
  for (let i = 0; i < points.length - 1; i++) {
    const d = points[i].distanceTo(points[i + 1]);
    segs.push(d);
    total += d;
  }
  let target = t * total;
  let acc = 0;
  for (let i = 0; i < segs.length; i++) {
    if (acc + segs[i] >= target || i === segs.length - 1) {
      const local = (target - acc) / segs[i];
      return new THREE.Vector3().lerpVectors(points[i], points[i + 1], Math.max(0, Math.min(1, local)));
    }
    acc += segs[i];
  }
  return points[points.length - 1].clone();
}

export function alignmentTangent(points, t) {
  const eps = 1e-4;
  const a = sampleAlignmentHeight(points, Math.max(0, t - eps));
  const b = sampleAlignmentHeight(points, Math.min(1, t + eps));
  return b.clone().sub(a).normalize();
}