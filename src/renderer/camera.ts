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

export class UnifiedCameraController {
  readonly perspCamera: THREE.PerspectiveCamera;
  readonly orthoCamera: THREE.OrthographicCamera;
  ortho = false;
  fov = 45;

  target = new THREE.Vector3(0, 0, 0);
  distance = 20;
  yaw = Math.PI * 0.25; // azimuth around Y
  pitch = 0.52; // elevation above XZ plane
  aspect = 16 / 9;

  flyMode = false;
  readonly flyPosition = new THREE.Vector3(10, 10, 10);

  constructor(aspect = 16 / 9) {
    this.aspect = aspect;
    this.perspCamera = new THREE.PerspectiveCamera(this.fov, aspect, 0.1, 2000);
    this.orthoCamera = new THREE.OrthographicCamera(-10 * aspect, 10 * aspect, 10, -10, -1000, 2000);
    this.syncCameras();
  }

  get activeCamera(): THREE.PerspectiveCamera | THREE.OrthographicCamera {
    return this.ortho ? this.orthoCamera : this.perspCamera;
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

  fitBounds(width: number, height: number, length: number, preset: CameraPreset = 'iso-ne'): void {
    const cx = width * 0.5;
    const cy = height * 0.5;
    const cz = length * 0.5;
    this.target.set(cx, cy, cz);

    const radius = Math.max(2, Math.hypot(width, height, length) * 0.55);
    const fovRad = (this.fov * Math.PI) / 180;
    this.distance = Math.max(4, (radius / Math.sin(fovRad * 0.5)) * 1.04);

    this.applyPresetAngles(preset);
    this.flyMode = false;
    this.syncCameras();
  }

  applyPresetAngles(preset: CameraPreset): void {
    switch (preset) {
      case 'iso-ne': // Looking from +X, +Y, -Z (North-East)
        this.yaw = Math.PI * 0.75;
        this.pitch = 0.56;
        break;
      case 'iso-se': // Looking from +X, +Y, +Z (South-East)
        this.yaw = Math.PI * 0.25;
        this.pitch = 0.56;
        break;
      case 'iso-sw': // Looking from -X, +Y, +Z (South-West)
        this.yaw = -Math.PI * 0.25;
        this.pitch = 0.56;
        break;
      case 'iso-nw': // Looking from -X, +Y, -Z (North-West)
        this.yaw = -Math.PI * 0.75;
        this.pitch = 0.56;
        break;
      case 'front': // Looking from -Z toward +Z (North side facing viewer)
        this.yaw = Math.PI;
        this.pitch = 0.14;
        break;
      case 'back': // Looking from +Z toward -Z
        this.yaw = 0;
        this.pitch = 0.14;
        break;
      case 'right': // Looking from +X
        this.yaw = Math.PI * 0.5;
        this.pitch = 0.14;
        break;
      case 'left': // Looking from -X
        this.yaw = -Math.PI * 0.5;
        this.pitch = 0.14;
        break;
      case 'top':
        this.yaw = Math.PI;
        this.pitch = Math.PI * 0.495;
        break;
      case 'bottom':
        this.yaw = Math.PI;
        this.pitch = -Math.PI * 0.495;
        break;
    }
    this.syncCameras();
  }

  setExact(position: [number, number, number], target: [number, number, number], fov?: number, ortho?: boolean): void {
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
    this.yaw -= deltaX * 0.007;
    this.pitch = Math.max(-Math.PI * 0.495, Math.min(Math.PI * 0.495, this.pitch + deltaY * 0.007));
    this.syncCameras();
  }

  pan(deltaX: number, deltaY: number): void {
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

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
