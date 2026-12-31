export type BackdropPresetId = 'obsidian' | 'daylight' | 'golden' | 'light' | 'blueprint' | 'transparent';

export interface StudioSettings {
  backdrop: BackdropPresetId;
  shadows: boolean;
  sunAzimuth: number; // degrees 0..360
  sunElevation: number; // degrees 15..80
  aoStrength: number; // 0..1
  emissiveGlow: boolean;
}

export interface BackdropThemeSpec {
  id: BackdropPresetId;
  label: string;
  swatch: string;
  isLight: boolean;
  /** Top / outer gradient color (null for transparent) */
  gradTop: string | null;
  /** Center / horizon gradient color */
  gradMid: string | null;
  /** Bottom gradient color */
  gradBot: string | null;
  radialGlow?: string;
  /** Lighting defaults recommended for this backdrop */
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  rimColor: number;
  rimIntensity: number;
  shadowOpacity: number;
  gridMinorColor: number;
  gridChunkColor: number;
  gridMinorCss: string;
  gridChunkCss: string;
  defaultSunAzimuth?: number;
  defaultSunElevation?: number;
}

export const DEFAULT_STUDIO_SETTINGS: StudioSettings = {
  backdrop: 'obsidian',
  shadows: true,
  sunAzimuth: 36,
  sunElevation: 52,
  aoStrength: 1.0,
  emissiveGlow: true,
};

export const BACKDROP_THEMES: Record<BackdropPresetId, BackdropThemeSpec> = {
  obsidian: {
    id: 'obsidian',
    label: 'Obsidian Studio',
    swatch: 'radial-gradient(circle at 50% 42%, #292e38, #121419)',
    isLight: false,
    gradTop: '#161920',
    gradMid: '#1f232c',
    gradBot: '#111317',
    radialGlow: 'rgba(92, 114, 152, 0.16)',
    sunColor: 0xfff5e4,
    sunIntensity: 1.38,
    hemiSky: 0xc2d4f2,
    hemiGround: 0x5c5349,
    hemiIntensity: 1.08,
    rimColor: 0x89a8d8,
    rimIntensity: 0.34,
    shadowOpacity: 0.40,
    gridMinorColor: 0x353b47,
    gridChunkColor: 0x7b7566,
    gridMinorCss: 'rgba(84, 92, 108, 0.44)',
    gridChunkCss: 'rgba(148, 138, 116, 0.72)',
    defaultSunAzimuth: 36,
    defaultSunElevation: 52,
  },
  daylight: {
    id: 'daylight',
    label: 'Daylight Sky',
    swatch: 'linear-gradient(180deg, #5d99ee 0%, #b5d7fb 68%, #e2f0fd 100%)',
    isLight: true,
    gradTop: '#5e9af0',
    gradMid: '#a9cff9',
    gradBot: '#dfeeff',
    radialGlow: 'rgba(255, 250, 224, 0.28)',
    sunColor: 0xfff8ea,
    sunIntensity: 1.52,
    hemiSky: 0xd4e8ff,
    hemiGround: 0x7c7566,
    hemiIntensity: 1.15,
    rimColor: 0xb0d2ff,
    rimIntensity: 0.26,
    shadowOpacity: 0.28,
    gridMinorColor: 0x88a5c4,
    gridChunkColor: 0x587699,
    gridMinorCss: 'rgba(104, 134, 168, 0.42)',
    gridChunkCss: 'rgba(66, 98, 136, 0.68)',
    defaultSunAzimuth: 44,
    defaultSunElevation: 58,
  },
  golden: {
    id: 'golden',
    label: 'Golden Hour',
    swatch: 'linear-gradient(180deg, #1b243f 0%, #7d4854 55%, #e89b56 100%)',
    isLight: false,
    gradTop: '#18213a',
    gradMid: '#6b3e4f',
    gradBot: '#d98c4e',
    radialGlow: 'rgba(255, 190, 118, 0.26)',
    sunColor: 0xffc684,
    sunIntensity: 1.72,
    hemiSky: 0x9aa8d9,
    hemiGround: 0x7b523b,
    hemiIntensity: 0.92,
    rimColor: 0xffa86a,
    rimIntensity: 0.42,
    shadowOpacity: 0.42,
    gridMinorColor: 0x6b5358,
    gridChunkColor: 0xd9a16c,
    gridMinorCss: 'rgba(155, 112, 108, 0.42)',
    gridChunkCss: 'rgba(224, 166, 110, 0.72)',
    defaultSunAzimuth: 64,
    defaultSunElevation: 26,
  },
  light: {
    id: 'light',
    label: 'Gallery Light',
    swatch: 'radial-gradient(circle at 50% 42%, #ffffff, #e2e3de)',
    isLight: true,
    gradTop: '#ecece8',
    gradMid: '#f6f6f3',
    gradBot: '#dfdfd9',
    radialGlow: 'rgba(255, 255, 255, 0.55)',
    sunColor: 0xfffcf5,
    sunIntensity: 1.32,
    hemiSky: 0xeef3fb,
    hemiGround: 0x8b877d,
    hemiIntensity: 1.2,
    rimColor: 0xd4e2f4,
    rimIntensity: 0.24,
    shadowOpacity: 0.22,
    gridMinorColor: 0xc2c2ba,
    gridChunkColor: 0x8c8a80,
    gridMinorCss: 'rgba(165, 165, 156, 0.5)',
    gridChunkCss: 'rgba(118, 116, 108, 0.7)',
    defaultSunAzimuth: 38,
    defaultSunElevation: 56,
  },
  blueprint: {
    id: 'blueprint',
    label: 'Blueprint',
    swatch: 'linear-gradient(180deg, #0b192c 0%, #132c4c 100%)',
    isLight: false,
    gradTop: '#0a1626',
    gradMid: '#122845',
    gradBot: '#091321',
    radialGlow: 'rgba(56, 189, 248, 0.14)',
    sunColor: 0xe6f4ff,
    sunIntensity: 1.35,
    hemiSky: 0x9bd2ff,
    hemiGround: 0x3b5875,
    hemiIntensity: 1.12,
    rimColor: 0x38bdf8,
    rimIntensity: 0.36,
    shadowOpacity: 0.38,
    gridMinorColor: 0x26547c,
    gridChunkColor: 0x56b6f7,
    gridMinorCss: 'rgba(56, 146, 212, 0.42)',
    gridChunkCss: 'rgba(98, 194, 255, 0.78)',
    defaultSunAzimuth: 38,
    defaultSunElevation: 54,
  },
  transparent: {
    id: 'transparent',
    label: 'Transparent',
    swatch: 'repeating-conic-gradient(#35383f 0% 25%, #23262b 0% 50%) 50% / 10px 10px',
    isLight: false,
    gradTop: null,
    gradMid: null,
    gradBot: null,
    sunColor: 0xfff6e8,
    sunIntensity: 1.42,
    hemiSky: 0xcbe0ff,
    hemiGround: 0x625a50,
    hemiIntensity: 1.1,
    rimColor: 0x9bb8df,
    rimIntensity: 0.3,
    shadowOpacity: 0.36,
    gridMinorColor: 0x454a54,
    gridChunkColor: 0x8a8272,
    gridMinorCss: 'rgba(90, 96, 108, 0.45)',
    gridChunkCss: 'rgba(148, 138, 118, 0.72)',
  },
};

/** Paints the studio backdrop onto any 2D canvas (used for WebGL background texture, Software 2D, and PNG exports). */
export function paintStudioBackdrop(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  presetId: BackdropPresetId
): void {
  const spec = BACKDROP_THEMES[presetId] ?? BACKDROP_THEMES.obsidian;
  if (!spec.gradTop || !spec.gradMid || !spec.gradBot) {
    ctx.clearRect(0, 0, w, h);
    return;
  }

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, spec.gradTop);
  grad.addColorStop(0.56, spec.gradMid);
  grad.addColorStop(1, spec.gradBot);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  if (spec.radialGlow) {
    const rad = ctx.createRadialGradient(w * 0.5, h * 0.46, Math.min(w, h) * 0.04, w * 0.5, h * 0.46, Math.max(w, h) * 0.62);
    rad.addColorStop(0, spec.radialGlow);
    rad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, w, h);
  }

  if (presetId === 'blueprint') {
    ctx.save();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.06)';
    ctx.lineWidth = 1;
    const step = Math.max(24, Math.round(Math.min(w, h) / 28));
    ctx.beginPath();
    for (let x = 0; x <= w; x += step) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, h);
    }
    for (let y = 0; y <= h; y += step) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(w, y + 0.5);
    }
    ctx.stroke();
    ctx.restore();
  }
}
