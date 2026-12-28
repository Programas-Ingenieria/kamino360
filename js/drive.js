import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';

export class DriveController {
  constructor(camera, points) {
    this.camera = camera;
    this.points = points || [];
    this.t = 0; // 0..1
    this.segments = [];
    this.totalDistance = 0;
    this.speed = 36; // km/h
    this.playing = false;
    this.eyeHeight = 1.6;
    this.eyeLookAhead = 40;
    this.eyeYaw = 0;
    this.eyeOffsetX = 0;
    this.eyeElevationOffset = 0;
    this.panoramaMode = false;
    this.follow = true;
    this.showLine = false;
    this.lineStyle = {
      color: '#00a9c7',
      lineType: 'solid',
      lineWidth: 2
    };

    // línea visual del alineamiento
    this.line = null;
    this.setPoints(this.points);
  }

  setPoints(points) {
    this.points = points;
    this.t = 0;
    this.segments = [];
    this.totalDistance = 0;
    const hasStationing = this.points.length > 1
      && this.points.every(point => Number.isFinite(point.station));
    const firstStation = Number.isFinite(this.points[0]?.station)
      ? this.points[0].station
      : 0;
    let fallbackStation = firstStation;
    for (let i = 0; i < this.points.length - 1; i++) {
      const start = this.points[i];
      const end = this.points[i + 1];
      const length = start.distanceTo(end);
      if (length <= 1e-6) continue;
      const horizontalLength = Math.hypot(end.x - start.x, end.z - start.z);
      this.segments.push({
        start,
        end,
        length,
        startDistance: this.totalDistance,
        endDistance: this.totalDistance + length,
        startStation: hasStationing ? start.station : fallbackStation,
        endStation: hasStationing ? end.station : fallbackStation + (horizontalLength || length)
      });
      this.totalDistance += length;
      if (!hasStationing) fallbackStation += horizontalLength || length;
    }
    this.rebuildLine();
  }

  rebuildLine() {
    if (this.line) {
      this.line.parent && this.line.parent.remove(this.line);
      this.line.geometry.dispose();
      this.line.material.dispose();
      this.line = null;
    }
    if (!this.points || this.points.length < 2) return;
    const positions = [];
    this.points.forEach(point => positions.push(point.x, point.y, point.z));
    const geo = new LineGeometry().setPositions(positions);
    const mat = new LineMaterial({
      color: this.lineStyle.color,
      linewidth: this.lineStyle.lineWidth,
      transparent: true,
      opacity: 0.85,
      dashed: this.lineStyle.lineType !== 'solid',
      dashScale: 1,
      dashSize: this.lineStyle.lineType === 'dotted' ? 0.12 : 1,
      gapSize: this.lineStyle.lineType === 'dotted' ? 0.28 : 1,
      resolution: new THREE.Vector2(window.innerWidth, window.innerHeight)
    });
    this.line = new Line2(geo, mat);
    this.line.computeLineDistances();
    this.line.visible = this.showLine;
  }

  setLineStyle(style = {}) {
    this.lineStyle = {
      color: /^#[0-9a-f]{6}$/i.test(style.color) ? style.color : '#00a9c7',
      lineType: ['solid', 'dashed', 'dotted'].includes(style.lineType)
        ? style.lineType
        : 'solid',
      lineWidth: Number.isFinite(style.lineWidth)
        ? THREE.MathUtils.clamp(style.lineWidth, 1, 20)
        : 2
    };
    if (this.line) {
      this.line.material.color.set(this.lineStyle.color);
      this.line.material.linewidth = this.lineStyle.lineWidth;
      this.line.material.dashed = this.lineStyle.lineType !== 'solid';
      this.line.material.dashSize = this.lineStyle.lineType === 'dotted' ? 0.12 : 1;
      this.line.material.gapSize = this.lineStyle.lineType === 'dotted' ? 0.28 : 1;
      this.line.material.needsUpdate = true;
      this.line.computeLineDistances();
    }
  }

  setLineResolution(width, height) {
    if (this.line?.material?.resolution) {
      this.line.material.resolution.set(width, height);
      this.line.material.needsUpdate = true;
    }
  }

  setShowLine(v) {
    this.showLine = v;
    if (this.line) this.line.visible = v;
  }

  // longitud total
  totalLength() {
    return this.totalDistance;
  }

  stationAt(t) {
    if (!this.segments.length) return null;
    const distance = THREE.MathUtils.clamp(t, 0, 1) * this.totalDistance;
    let low = 0;
    let high = this.segments.length - 1;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (this.segments[middle].endDistance < distance) low = middle + 1;
      else high = middle;
    }
    const segment = this.segments[low];
    const local = THREE.MathUtils.clamp(
      (distance - segment.startDistance) / segment.length,
      0,
      1
    );
    return THREE.MathUtils.lerp(segment.startStation, segment.endStation, local);
  }

  positionAt(t) {
    if (this.totalDistance <= 0) return this.camera.position.clone();
    return this.positionAtDistance(THREE.MathUtils.clamp(t, 0, 1) * this.totalDistance);
  }

  positionAtDistance(distance) {
    if (!this.segments.length) return this.camera.position.clone();
    const target = THREE.MathUtils.clamp(distance, 0, this.totalDistance);
    let low = 0;
    let high = this.segments.length - 1;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (this.segments[middle].endDistance < target) low = middle + 1;
      else high = middle;
    }
    const segment = this.segments[low];
    const local = THREE.MathUtils.clamp(
      (target - segment.startDistance) / segment.length,
      0,
      1
    );
    return new THREE.Vector3().lerpVectors(segment.start, segment.end, local);
  }

  tangentAt(t) {
    if (this.totalDistance <= 0) return new THREE.Vector3(0, 0, -1);
    const distance = THREE.MathUtils.clamp(t, 0, 1) * this.totalDistance;
    return this.tangentAtDistance(distance);
  }

  tangentAtDistance(distance) {
    const probe = Math.min(1, this.totalDistance);
    const from = this.positionAtDistance(Math.max(0, distance - probe));
    const to = this.positionAtDistance(Math.min(this.totalDistance, distance + probe));
    const dir = to.sub(from);
    if (dir.length() < 1e-6) return new THREE.Vector3(0, 0, -1);
    return dir.normalize();
  }

  updateCamera(t) {
    if (this.totalDistance <= 0) return;
    const distance = THREE.MathUtils.clamp(t, 0, 1) * this.totalDistance;
    const position = this.positionAtDistance(distance);
    const forward = this.tangentAtDistance(distance);
    const right = new THREE.Vector3(forward.z, 0, -forward.x).normalize();
    this.camera.position.copy(position);
    this.camera.position.y += this.eyeHeight +
      (Number.isFinite(this.eyeElevationOffset) ? this.eyeElevationOffset : 0);
    this.camera.position.addScaledVector(right, this.eyeOffsetX);

    if (this.follow) {
      const endForward = this.tangentAtDistance(this.totalDistance);
      let lookAhead = Math.max(0.1, this.eyeLookAhead);
      let target;
      for (let attempt = 0; attempt < 12; attempt++) {
        const targetDistance = Math.min(this.totalDistance, distance + lookAhead);
        const distanceOnPath = targetDistance - distance;
        target = this.positionAtDistance(targetDistance);
        target.add(endForward.clone().multiplyScalar(lookAhead - distanceOnPath));
        target.y += this.eyeHeight +
          (this.panoramaMode ? (Number.isFinite(this.eyeElevationOffset) ? this.eyeElevationOffset * 0.25 : 0) : 0);
        target.addScaledVector(right, this.eyeOffsetX);
        const direction = target.clone().sub(this.camera.position).normalize();
        if (direction.dot(forward) >= 0.7 || lookAhead <= 0.1) break;
        lookAhead = Math.max(0.1, lookAhead * 0.5);
      }
      const gaze = target.clone().sub(this.camera.position).normalize();
      const yaw = THREE.MathUtils.degToRad(this.eyeYaw);
      const horizontalGaze = gaze.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      this.camera.lookAt(this.camera.position.clone().add(horizontalGaze));
    }
    if (this.panoramaMode && this.camera.fov !== 65) {
      this.camera.fov = 65;
      this.camera.updateProjectionMatrix();
    }
  }

  update(delta) {
    if (!this.playing || this.totalDistance <= 0) return;
    const speedMetersPerSecond = Math.max(0, this.speed) / 3.6;
    this.t = Math.min(1, this.t + (speedMetersPerSecond * delta) / this.totalDistance);
    this.updateCamera(this.t);
    if (this.t >= 1) this.playing = false;
  }

  play() {
    if (this.totalDistance > 0) {
      this.updateCamera(this.t);
      this.playing = true;
    }
  }

  pause() { this.playing = false; }

  stop() {
    this.playing = false;
    this.t = 0;
    this.updateCamera(this.t);
  }
}