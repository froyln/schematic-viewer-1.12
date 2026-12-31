export type NavigationMode = 'minecraft' | 'blender';

export type HotkeyAction =
  | 'flyForward'
  | 'flyBackward'
  | 'flyLeft'
  | 'flyRight'
  | 'flyUp'
  | 'flyDown'
  | 'presetNE'
  | 'presetSW'
  | 'presetFront'
  | 'presetTop'
  | 'fitView'
  | 'toggleSpin'
  | 'toggleOrtho'
  | 'toggleGrid'
  | 'toggleAxes'
  | 'toggleChests'
  | 'layerDown'
  | 'layerUp'
  | 'openStudio'
  | 'openReplace'
  | 'openExport'
  | 'toggleInspector';

export type HotkeyMap = Record<HotkeyAction, string>;

export interface HotkeyMeta {
  action: HotkeyAction;
  label: string;
  group: 'Movement' | 'Camera' | 'Tools & Layers';
}

export const DEFAULT_HOTKEYS: HotkeyMap = {
  flyForward: 'KeyW',
  flyBackward: 'KeyS',
  flyLeft: 'KeyA',
  flyRight: 'KeyD',
  flyUp: 'Space',
  flyDown: 'ShiftLeft',
  presetNE: 'Digit1',
  presetSW: 'Digit2',
  presetFront: 'Digit3',
  presetTop: 'Digit4',
  fitView: 'KeyR',
  toggleSpin: 'KeyT',
  toggleOrtho: 'KeyO',
  toggleGrid: 'KeyG',
  toggleAxes: 'KeyX',
  toggleChests: 'KeyC',
  layerDown: 'BracketLeft',
  layerUp: 'BracketRight',
  openStudio: 'KeyL',
  openReplace: 'KeyB',
  openExport: 'KeyE',
  toggleInspector: 'KeyI',
};

export const HOTKEY_META: HotkeyMeta[] = [
  { action: 'flyForward', label: 'Move forward / Zoom in (Blender)', group: 'Movement' },
  { action: 'flyBackward', label: 'Move backward / Zoom out (Blender)', group: 'Movement' },
  { action: 'flyLeft', label: 'Strafe left / Orbit left (Blender)', group: 'Movement' },
  { action: 'flyRight', label: 'Strafe right / Orbit right (Blender)', group: 'Movement' },
  { action: 'flyUp', label: 'Move up / Raise pivot', group: 'Movement' },
  { action: 'flyDown', label: 'Move down / Lower pivot', group: 'Movement' },
  { action: 'presetNE', label: 'North-East isometric view', group: 'Camera' },
  { action: 'presetSW', label: 'South-West isometric view', group: 'Camera' },
  { action: 'presetFront', label: 'Front (-Z) view', group: 'Camera' },
  { action: 'presetTop', label: 'Top (+Y) plan view', group: 'Camera' },
  { action: 'fitView', label: 'Fit schematic to view', group: 'Camera' },
  { action: 'toggleSpin', label: 'Toggle turntable spin', group: 'Camera' },
  { action: 'toggleOrtho', label: 'Toggle orthographic projection', group: 'Camera' },
  { action: 'toggleGrid', label: 'Toggle floor & chunk grid', group: 'Tools & Layers' },
  { action: 'toggleAxes', label: 'Toggle coordinate axes', group: 'Tools & Layers' },
  { action: 'toggleChests', label: 'Outline containers in 3D', group: 'Tools & Layers' },
  { action: 'layerDown', label: 'Step Y layer down', group: 'Tools & Layers' },
  { action: 'layerUp', label: 'Step Y layer up', group: 'Tools & Layers' },
  { action: 'openStudio', label: 'Open Render Studio', group: 'Tools & Layers' },
  { action: 'openReplace', label: 'Open Block Replacer', group: 'Tools & Layers' },
  { action: 'openExport', label: 'Open Export Studio', group: 'Tools & Layers' },
  { action: 'toggleInspector', label: 'Toggle Inspector panel', group: 'Tools & Layers' },
];

export interface UserPreferences {
  navigationMode: NavigationMode;
  flySpeed: number; // multiplier 0.2 .. 5.0
  redstoneTweaks: boolean;
  hotkeys: HotkeyMap;
}

const COOKIE_HOTKEYS = 'schem112_hotkeys';
const COOKIE_NAV = 'schem112_nav';
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365; // 1 year

function getCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const prefix = `${encodeURIComponent(name)}=`;
  const parts = document.cookie.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      try {
        return decodeURIComponent(trimmed.slice(prefix.length));
      } catch {
        return null;
      }
    }
  }
  return null;
}

function setCookie(name: string, value: string): void {
  if (typeof document === 'undefined') return;
  document.cookie = `${encodeURIComponent(name)}=${encodeURIComponent(value)}; path=/; max-age=${COOKIE_MAX_AGE}; SameSite=Lax`;
}

export function loadUserPreferences(): UserPreferences {
  const hotkeys: HotkeyMap = { ...DEFAULT_HOTKEYS };
  const rawKeys = getCookie(COOKIE_HOTKEYS);
  if (rawKeys) {
    try {
      const parsed = JSON.parse(rawKeys) as Partial<Record<string, unknown>>;
      for (const action of Object.keys(DEFAULT_HOTKEYS) as HotkeyAction[]) {
        const v = parsed[action];
        if (typeof v === 'string' && v.length > 0 && v.length <= 32) {
          hotkeys[action] = v;
        }
      }
    } catch {
      // Ignore malformed cookie
    }
  }

  let navigationMode: NavigationMode = 'minecraft';
  let flySpeed = 1.0;
  let redstoneTweaks = false;
  const rawNav = getCookie(COOKIE_NAV);
  if (rawNav) {
    try {
      const parsed = JSON.parse(rawNav) as {
        navigationMode?: unknown;
        flySpeed?: unknown;
        redstoneTweaks?: unknown;
      };
      if (parsed.navigationMode === 'blender' || parsed.navigationMode === 'minecraft') {
        navigationMode = parsed.navigationMode;
      }
      if (typeof parsed.flySpeed === 'number' && Number.isFinite(parsed.flySpeed)) {
        flySpeed = Math.max(0.2, Math.min(5.0, Math.round(parsed.flySpeed * 10) / 10));
      }
      if (typeof parsed.redstoneTweaks === 'boolean') {
        redstoneTweaks = parsed.redstoneTweaks;
      }
    } catch {
      // Ignore malformed cookie
    }
  }

  return { navigationMode, flySpeed, redstoneTweaks, hotkeys };
}

export function saveHotkeysCookie(hotkeys: HotkeyMap): void {
  // Store only overrides vs defaults so the cookie stays tiny (<500 bytes)
  const overrides: Partial<HotkeyMap> = {};
  for (const action of Object.keys(DEFAULT_HOTKEYS) as HotkeyAction[]) {
    if (hotkeys[action] !== DEFAULT_HOTKEYS[action]) {
      overrides[action] = hotkeys[action];
    }
  }
  setCookie(COOKIE_HOTKEYS, JSON.stringify(overrides));
}

export function saveNavCookie(navigationMode: NavigationMode, flySpeed: number, redstoneTweaks = false): void {
  setCookie(
    COOKIE_NAV,
    JSON.stringify({
      navigationMode,
      flySpeed: Math.max(0.2, Math.min(5.0, Math.round(flySpeed * 10) / 10)),
      redstoneTweaks,
    })
  );
}

/** Formats a KeyboardEvent.code (e.g. 'KeyW', 'Digit1', 'BracketLeft', 'ShiftLeft') into a clean keycap label. */
export function formatKeyCode(code: string): string {
  if (code.startsWith('Key') && code.length === 4) return code.slice(3);
  if (code.startsWith('Digit') && code.length === 6) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  const map: Record<string, string> = {
    Space: 'Space',
    ShiftLeft: 'L-Shift',
    ShiftRight: 'R-Shift',
    ControlLeft: 'L-Ctrl',
    ControlRight: 'R-Ctrl',
    AltLeft: 'L-Alt',
    AltRight: 'R-Alt',
    BracketLeft: '[',
    BracketRight: ']',
    Backslash: '\\',
    Slash: '/',
    Semicolon: ';',
    Quote: "'",
    Comma: ',',
    Period: '.',
    Minus: '-',
    Equal: '=',
    Backquote: '`',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    Tab: 'Tab',
    Enter: 'Enter',
    Backspace: 'Bksp',
  };
  return map[code] ?? code;
}
