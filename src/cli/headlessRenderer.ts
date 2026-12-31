import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright-core';
import type { SliceBounds } from '../core';
import type { CameraPreset } from '../renderer/camera';
import type { BackendMode } from '../renderer/viewerEngine';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.map': 'application/json',
};

function findProjectRoot(): string {
  // Works both from src/cli/ (dev) and dist-cli/ (bundled)
  let dir = __dirname;
  for (let i = 0; i < 5; i++) {
    if (fs.existsSync(path.join(dir, 'dist', 'index.html'))) {
      return dir;
    }
    dir = path.dirname(dir);
  }
  return path.resolve(__dirname, '..');
}

export function findChromiumExecutable(): string | undefined {
  const envPath = process.env.SCHEM112_BROWSER || process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  if (envPath && fs.existsSync(envPath)) return envPath;

  // Auto-discover Playwright's cached Chromium (prefer full chromium for WebGL, fallback to headless_shell)
  const cacheDir = path.join(os.homedir(), '.cache', 'ms-playwright');
  if (fs.existsSync(cacheDir)) {
    const entries = fs.readdirSync(cacheDir).sort().reverse();
    const candidates: string[] = [];
    for (const entry of entries) {
      if (entry.startsWith('chromium-')) {
        candidates.push(
          path.join(cacheDir, entry, 'chrome-linux', 'chrome'),
          path.join(cacheDir, entry, 'chrome-linux64', 'chrome'),
          path.join(cacheDir, entry, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium')
        );
      }
    }
    for (const entry of entries) {
      if (entry.startsWith('chromium_headless_shell-')) {
        candidates.push(
          path.join(cacheDir, entry, 'chrome-linux', 'headless_shell'),
          path.join(cacheDir, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell')
        );
      }
    }
    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }
  }

  for (const sys of ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']) {
    if (fs.existsSync(sys)) return sys;
  }
  return undefined;
}

export interface HeadlessRenderOptions {
  width?: number;
  height?: number;
  preset?: CameraPreset;
  ortho?: boolean;
  camera?: [number, number, number];
  target?: [number, number, number];
  fov?: number;
  slice?: Partial<SliceBounds>;
  hide?: string[];
  highlightContainers?: boolean;
  highlights?: Array<[number, number, number]>;
  showGrid?: boolean;
  showAxes?: boolean;
  transparent?: boolean;
  redstoneTweaks?: boolean;
  renderer?: BackendMode;
  sheet?: boolean;
  views?: CameraPreset[];
}

export interface HeadlessRenderResult {
  pngBuffer: Buffer;
  base64: string;
  backend: BackendMode;
  summary: Record<string, unknown>;
  renderMs: number;
}

export class HeadlessRenderSession {
  private server: http.Server | null = null;
  private browser: Browser | null = null;
  private page: Page | null = null;
  private port = 0;

  async start(preferredRenderer: BackendMode = 'webgl'): Promise<void> {
    if (this.page) return;
    const root = findProjectRoot();
    const distDir = path.join(root, 'dist');
    if (!fs.existsSync(path.join(distDir, 'index.html'))) {
      throw new Error(`Built viewer not found at ${distDir}. Run "npm run build" first.`);
    }

    this.server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      const safeRel = path.normalize(urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, ''));
      const fullPath = path.join(distDir, safeRel);
      if (!fullPath.startsWith(distDir) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(fullPath).pipe(res);
    });

    await new Promise<void>((resolve) => {
      this.server!.listen(0, '127.0.0.1', () => {
        const addr = this.server!.address();
        this.port = typeof addr === 'object' && addr ? addr.port : 0;
        resolve();
      });
    });

    const executablePath = findChromiumExecutable();
    this.browser = await chromium.launch({
      headless: true,
      executablePath,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--ignore-gpu-blocklist',
      ],
    });

    this.page = await this.browser.newPage({ viewport: { width: 1280, height: 720 } });
    await this.page.goto(`http://127.0.0.1:${this.port}/?headless=1&renderer=${preferredRenderer}`, {
      waitUntil: 'domcontentloaded',
    });
    await this.page.evaluate(async () => {
      const api = (window as unknown as { __SCHEM_VIEWER__: { ready: Promise<void> } }).__SCHEM_VIEWER__;
      await api.ready;
    });
  }

  async renderFile(filePath: string, opts: HeadlessRenderOptions = {}): Promise<HeadlessRenderResult> {
    const t0 = performance.now();
    await this.start(opts.renderer ?? 'webgl');
    const bytes = fs.readFileSync(filePath);
    const b64 = bytes.toString('base64');
    const fileName = path.basename(filePath);

    const res = await this.page!.evaluate(
      async ({ b64Data, fName, options }) => {
        const api = (window as unknown as { __SCHEM_VIEWER__: Record<string, (...a: unknown[]) => unknown> }).__SCHEM_VIEWER__;
        if (options.renderer) {
          api.setBackend(options.renderer);
        }
        const wantTweaks = options.redstoneTweaks ?? false;
        if ((await api.setRedstoneTweaks(wantTweaks)) !== wantTweaks) {
          throw new Error('Could not load the Redstone Tweaks pack. Run "npm run build" to rebuild the viewer.');
        }
        const summary = (await api.loadBytes(b64Data, fName)) as Record<string, unknown>;
        if (options.slice) api.setSlice(options.slice);
        if (options.hide && options.hide.length > 0) api.setHiddenBlocks(options.hide);
        api.setOverlays({
          showGrid: options.showGrid ?? true,
          showAxes: options.showAxes ?? true,
          highlightContainers: options.highlightContainers ?? false,
          customHighlights: options.highlights ?? [],
          backgroundColor: options.transparent ? null : '#171716',
        });

        if (options.camera && options.target) {
          api.setCamera({
            position: options.camera,
            target: options.target,
            fov: options.fov ?? 45,
            ortho: options.ortho ?? false,
          });
        } else {
          if (options.ortho !== undefined) api.setCamera({ ortho: options.ortho });
          if (options.fov !== undefined) api.setCamera({ fov: options.fov });
          if (options.preset) api.setPreset(options.preset);
        }

        let dataUrl: string;
        if (options.sheet) {
          dataUrl = (await api.captureContactSheet({
            views: options.views ?? ['iso-ne', 'iso-sw', 'top', 'front'],
            cellWidth: Math.round((options.width ?? 1280) / 2),
            cellHeight: Math.round((options.height ?? 960) / 2),
          })) as string;
        } else {
          dataUrl = api.capturePNG({
            width: options.width ?? 1280,
            height: options.height ?? 720,
            transparent: options.transparent ?? false,
          }) as string;
        }

        return {
          dataUrl,
          backend: api.getBackend() as BackendMode,
          summary,
        };
      },
      { b64Data: b64, fName: fileName, options: opts }
    );

    const pngBase64 = res.dataUrl.replace(/^data:image\/png;base64,/, '');
    return {
      pngBuffer: Buffer.from(pngBase64, 'base64'),
      base64: pngBase64,
      backend: res.backend,
      summary: res.summary,
      renderMs: Math.round((performance.now() - t0) * 100) / 100,
    };
  }

  async renderInventoriesFile(filePath: string, maxContainers = 12): Promise<HeadlessRenderResult> {
    const t0 = performance.now();
    await this.start('webgl');
    const bytes = fs.readFileSync(filePath);
    const b64 = bytes.toString('base64');
    const fileName = path.basename(filePath);

    const res = await this.page!.evaluate(
      async ({ b64Data, fName, maxC }) => {
        const api = (window as unknown as { __SCHEM_VIEWER__: Record<string, (...a: unknown[]) => unknown> }).__SCHEM_VIEWER__;
        const summary = (await api.loadBytes(b64Data, fName)) as Record<string, unknown>;
        const dataUrl = api.captureInventoriesPNG(maxC) as string;
        return { dataUrl, backend: api.getBackend() as BackendMode, summary };
      },
      { b64Data: b64, fName: fileName, maxC: maxContainers }
    );

    const pngBase64 = res.dataUrl.replace(/^data:image\/png;base64,/, '');
    return {
      pngBuffer: Buffer.from(pngBase64, 'base64'),
      base64: pngBase64,
      backend: res.backend,
      summary: res.summary,
      renderMs: Math.round((performance.now() - t0) * 100) / 100,
    };
  }

  async close(): Promise<void> {
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
      this.page = null;
    }
    if (this.server) {
      await new Promise<void>((resolve) => this.server!.close(() => resolve()));
      this.server = null;
    }
  }
}
