import * as THREE from 'three';

export type CameraPreset =
  | 'iso-ne'
  | 'iso-nw'
  | 'iso-se'
  | 'iso-sw'
  | 'front'
  | 'back'
  | 'left'
  | 'right'
  | 'top'
  | 'bottom';

export interface CameraConfig {
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
  ortho: boolean;
}

export interface CameraTransition {
  startTime: number;
  durationMs: number;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
  fromDist: number;
  toDist: number;
  fromYaw: number;
  toYaw: number;
  fromPitch: number;
  toPitch: number;
}

export class UnifiedCameraController {
  readonly perspCamera: THREE.PerspectiveCamera;
  readonly orthoCamera: THREE.OrthographicCamera;
  ortho = false;
  fov = 42;

  target = new THREE.Vector3(0, 0, 0);
  distance = 20;
  yaw = Math.PI * 0.25; // azimuth around Y
  pitch = 0.52; // elevation above XZ plane
  aspect = 16 / 9;

  flyMode = false;
  readonly flyPosition = new THREE.Vector3(10, 10, 10);
  private transition: CameraTransition | null = null;

  constructor(aspect = 16 / 9) {
    this.aspect = aspect;
    this.perspCamera = new THREE.PerspectiveCamera(this.fov, aspect, 0.1, 2000);
    this.orthoCamera = new THREE.OrthographicCamera(-10 * aspect, 10 * aspect, 10, -10, -1000, 2000);
    this.syncCameras();
  }

  get activeCamera(): THREE.PerspectiveCamera | THREE.OrthographicCamera {
    return this.ortho ? this.orthoCamera : this.perspCamera;
  }

  get isAnimating(): boolean {
    return this.transition !== null;
  }

  cancelTransition(): void {
    this.transition = null;
  }

  setAspect(aspect: number): void {
    this.aspect = Math.max(0.1, aspect);
    this.perspCamera.aspect = this.aspect;
    this.perspCamera.updateProjectionMatrix();
    this.syncCameras();
  }

  setOrtho(ortho: boolean): void {
    this.ortho = ortho;
    this.syncCameras();
  }

  setFov(fov: number): void {
    this.fov = Math.max(15, Math.min(110, fov));
    this.perspCamera.fov = this.fov;
    this.perspCamera.updateProjectionMatrix();
  }

  computeFitPose(
    width: number,
    height: number,
    length: number,
    preset: CameraPreset = 'iso-ne'
  ): { target: THREE.Vector3; distance: number; yaw: number; pitch: number } {
    const { yaw, pitch } = getPresetAngles(preset);
    const cx = width * 0.5;
    // Slight downward shift of camera target raises the build into the visual sweet spot above the bottom dock
    const cy = height * 0.48 - Math.max(0.25, height * 0.04);
    const cz = length * 0.5;

    // Project all 8 bounding-box corners into view space to compute exact tight fit for BOTH horizontal & vertical FOV!
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);

    // Camera forward (from target to camera is fwdOut)
    const fx = sinY * cosP;
    const fy = sinP;
    const fz = cosY * cosP;
    // Right vector = normalize(cross(worldUp, fwdOut)) ->Wait: camera looks -fwdOut, so right = normalize(cross(-fwdOut, up)) = normalize(cross(up, fwdOut))
    let rx = fz;
    let ry = 0;
    let rz = -fx;
    const rLen = Math.hypot(rx, rz);
    if (rLen > 1e-5) {
      rx /= rLen;
      rz /= rLen;
    } else {
      rx = -cosY;
      rz = sinY;
    }
    // Up vector = cross(fwdOut, right)
    const ux = fy * rz - fz * ry;
    const uy = fz * rx - fx * rz;
    const uz = fx * ry - fy * rx;

    let maxHalfX = 0.5;
    let maxHalfY = 0.5;
    let maxDepth = 0.5;
    for (const bx of [0, width]) {
      for (const by of [0, height]) {
        for (const bz of [0, length]) {
          const dx = bx - cx;
          const dy = by - cy;
          const dz = bz - cz;
          maxHalfX = Math.max(maxHalfX, Math.abs(dx * rx + dy * ry + dz * rz));
          maxHalfY = Math.max(maxHalfY, Math.abs(dx * ux + dy * uy + dz * uz));
          maxDepth = Math.max(maxDepth, Math.abs(dx * fx + dy * fy + dz * fz));
        }
      }
    }

    const vFovRad = (this.fov * Math.PI) / 180;
    const tanV = Math.tan(vFovRad * 0.5);
    const tanH = tanV * Math.max(0.32, this.aspect);

    // Fill ~68% of vertical and ~76% of horizontal canvas cleanly (works on both ultrawide and 390px portrait mobile!)
    const padV = this.aspect < 0.8 ? 1.48 : 1.38;
    const padH = this.aspect < 0.8 ? 1.30 : 1.24;
    const distV = (maxHalfY * padV) / tanV + maxDepth * 0.45;
    const distH = (maxHalfX * padH) / tanH + maxDepth * 0.45;
    const distance = Math.max(3.8, Math.max(distV, distH));

    return { target: new THREE.Vector3(cx, cy, cz), distance, yaw, pitch };
  }

  fitBounds(width: number, height: number, length: number, preset: CameraPreset = 'iso-ne', animate = false): void {
    const pose = this.computeFitPose(width, height, length, preset);
    if (animate && !this.flyMode) {
      this.animateTo(pose.target, pose.distance, pose.yaw, pose.pitch, 260);
      return;
    }
    this.transition = null;
    this.target.copy(pose.target);
    this.distance = pose.distance;
    this.yaw = pose.yaw;
    this.pitch = pose.pitch;
    this.flyMode = false;
    this.syncCameras();
  }

  animateTo(target: THREE.Vector3, distance: number, yaw: number, pitch: number, durationMs = 260): void {
    // Shortest angular path for yaw
    const diffYaw = ((((yaw - this.yaw) % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    this.flyMode = false;
    this.transition = {
      startTime: performance.now(),
      durationMs,
      fromTarget: this.target.clone(),
      toTarget: target.clone(),
      fromDist: this.distance,
      toDist: distance,
      fromYaw: this.yaw,
      toYaw: this.yaw + diffYaw,
      fromPitch: this.pitch,
      toPitch: pitch,
    };
  }

  stepTransition(now: number): boolean {
    if (!this.transition) return false;
    const tr = this.transition;
    const rawT = Math.min(1, Math.max(0, (now - tr.startTime) / tr.durationMs));
    // Smooth cubic ease-out
    const t = 1 - Math.pow(1 - rawT, 3);
    this.target.lerpVectors(tr.fromTarget, tr.toTarget, t);
    this.distance = tr.fromDist + (tr.toDist - tr.fromDist) * t;
    this.yaw = tr.fromYaw + (tr.toYaw - tr.fromYaw) * t;
    this.pitch = tr.fromPitch + (tr.toPitch - tr.fromPitch) * t;
    this.syncCameras();
    if (rawT >= 1) {
      this.transition = null;
    }
    return true;
  }

  applyPresetAngles(preset: CameraPreset): void {
    const { yaw, pitch } = getPresetAngles(preset);
    this.transition = null;
    this.yaw = yaw;
    this.pitch = pitch;
    this.syncCameras();
  }

  setExact(position: [number, number, number], target: [number, number, number], fov?: number, ortho?: boolean): void {
    this.transition = null;
    if (fov !== undefined) this.setFov(fov);
    if (ortho !== undefined) this.ortho = ortho;
    this.target.set(target[0], target[1], target[2]);
    const dx = position[0] - target[0];
    const dy = position[1] - target[1];
    const dz = position[2] - target[2];
    const dist = Math.max(0.5, Math.hypot(dx, dy, dz));
    this.distance = dist;
    this.pitch = Math.asin(Math.max(-0.999, Math.min(0.999, dy / dist)));
    this.yaw = Math.atan2(dx, dz);
    this.flyMode = false;
    this.syncCameras();
  }

  orbit(deltaX: number, deltaY: number): void {
    this.transition = null;
    this.yaw -= deltaX * 0.007;
    this.pitch = Math.max(-Math.PI * 0.495, Math.min(Math.PI * 0.495, this.pitch + deltaY * 0.007));
    this.syncCameras();
  }

  pan(deltaX: number, deltaY: number): void {
    this.transition = null;
    const cam = this.activeCamera;
    const right = new THREE.Vector3();
    const up = new THREE.Vector3();
    cam.matrixWorld.extractBasis(right, up, new THREE.Vector3());
    const scale = this.distance * 0.0014;
    this.target.addScaledVector(right, -deltaX * scale);
    this.target.addScaledVector(up, deltaY * scale);
    if (this.flyMode) {
      this.flyPosition.addScaledVector(right, -deltaX * scale);
      this.flyPosition.addScaledVector(up, deltaY * scale);
    }
    this.syncCameras();
  }

  zoom(factor: number): void {
    this.transition = null;
    if (this.flyMode) {
      // Dolly smoothly forward/backward along the look direction instead of ignoring scroll in flyMode
      const dir = new THREE.Vector3(
        -Math.sin(this.yaw) * Math.cos(this.pitch),
        -Math.sin(this.pitch),
        -Math.cos(this.yaw) * Math.cos(this.pitch)
      ).normalize();
      const step = (factor < 1 ? 1 : -1) * Math.max(0.8, this.distance * 0.12);
      this.flyPosition.addScaledVector(dir, step);
      this.syncCameras();
      return;
    }
    this.distance = Math.max(1.5, Math.min(800, this.distance * factor));
    this.syncCameras();
  }

  moveFly(forward: number, strafe: number, vertical: number, speed: number): void {
    this.transition = null;
    if (!this.flyMode) {
      this.flyPosition.copy(this.perspCamera.position);
      this.flyMode = true;
    }
    const dir = new THREE.Vector3(
      -Math.sin(this.yaw) * Math.cos(this.pitch),
      -Math.sin(this.pitch),
      -Math.cos(this.yaw) * Math.cos(this.pitch)
    ).normalize();
    const right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();

    this.flyPosition.addScaledVector(dir, forward * speed);
    this.flyPosition.addScaledVector(right, strafe * speed);
    this.flyPosition.y += vertical * speed;
    this.target.copy(this.flyPosition).addScaledVector(dir, Math.max(4, this.distance * 0.3));
    this.syncCameras();
  }

  syncCameras(): void {
    let px: number, py: number, pz: number;
    if (this.flyMode) {
      px = this.flyPosition.x;
      py = this.flyPosition.y;
      pz = this.flyPosition.z;
      const lookDir = new THREE.Vector3(
        -Math.sin(this.yaw) * Math.cos(this.pitch),
        -Math.sin(this.pitch),
        -Math.cos(this.yaw) * Math.cos(this.pitch)
      );
      this.target.set(px + lookDir.x * 10, py + lookDir.y * 10, pz + lookDir.z * 10);
    } else {
      const cosP = Math.cos(this.pitch);
      px = this.target.x + this.distance * Math.sin(this.yaw) * cosP;
      py = this.target.y + this.distance * Math.sin(this.pitch);
      pz = this.target.z + this.distance * Math.cos(this.yaw) * cosP;
    }

    this.perspCamera.position.set(px, py, pz);
    this.perspCamera.lookAt(this.target);
    this.perspCamera.updateMatrixWorld(true);

    const halfH = Math.tan(((this.fov * Math.PI) / 180) * 0.5) * this.distance;
    const halfW = halfH * this.aspect;
    this.orthoCamera.left = -halfW;
    this.orthoCamera.right = halfW;
    this.orthoCamera.top = halfH;
    this.orthoCamera.bottom = -halfH;
    this.orthoCamera.position.set(px, py, pz);
    this.orthoCamera.lookAt(this.target);
    this.orthoCamera.updateProjectionMatrix();
    this.orthoCamera.updateMatrixWorld(true);
  }

  getConfig(): CameraConfig {
    const p = this.activeCamera.position;
    return {
      position: [round2(p.x), round2(p.y), round2(p.z)],
      target: [round2(this.target.x), round2(this.target.y), round2(this.target.z)],
      fov: this.fov,
      ortho: this.ortho,
    };
  }
}

function getPresetAngles(preset: CameraPreset): { yaw: number; pitch: number } {
  switch (preset) {
    case 'iso-ne':
      return { yaw: Math.PI * 0.75, pitch: 0.54 };
    case 'iso-se':
      return { yaw: Math.PI * 0.25, pitch: 0.54 };
    case 'iso-sw':
      return { yaw: -Math.PI * 0.25, pitch: 0.54 };
    case 'iso-nw':
      return { yaw: -Math.PI * 0.75, pitch: 0.54 };
    case 'front':
      return { yaw: Math.PI, pitch: 0.14 };
    case 'back':
      return { yaw: 0, pitch: 0.14 };
    case 'right':
      return { yaw: Math.PI * 0.5, pitch: 0.14 };
    case 'left':
      return { yaw: -Math.PI * 0.5, pitch: 0.14 };
    case 'top':
      return { yaw: Math.PI, pitch: Math.PI * 0.495 };
    case 'bottom':
      return { yaw: Math.PI, pitch: -Math.PI * 0.495 };
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
