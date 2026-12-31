import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {
  blockKey,
  getBlockAt,
  loadSchematicFromBytes,
  shortName,
  stateKey,
  voxelIndex,
  type SliceBounds,
} from '../core';
import type { CameraPreset } from '../renderer/camera';
import type { BackendMode } from '../renderer/viewerEngine';
import { HeadlessRenderSession } from '../cli/headlessRenderer';

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: number | string | null;
  method: string;
  params?: Record<string, unknown>;
}

const TOOLS = [
  {
    name: 'inspect_schematic',
    description:
      'Inspect a Minecraft 1.12.2 .schematic, .litematic, or .schem file. Returns dimensions, regions, top materials, container inventory summaries (with comparator signal strengths), signs, and entities.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute or relative path to the .schematic / .litematic / .schem file' },
      },
      required: ['path'],
    },
  },
  {
    name: 'list_inventories',
    description:
      'List all container inventories (chests, double chests, hoppers, dispensers, droppers, furnaces, shulker boxes, hopper/chest minecarts) including nested shulker boxes, custom names, enchantments, and exact 1.12.2 comparator signal strength (0-15).',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path to schematic file' },
        filter: { type: 'string', description: 'Optional filter substring matching container title or item ID/name' },
        pos: {
          type: 'array',
          items: { type: 'number' },
          description: 'Optional [x, y, z] block coordinate to inspect a single container',
        },
      },
      required: ['path'],
    },
  },
  {
    name: 'query_blocks',
    description:
      'Query exact 1.12.2 block states (after actual-state calculation), find blocks by name, inspect a 3D box, or generate a token-efficient ASCII layer map for a given Y level.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path to schematic file' },
        pos: { type: 'array', items: { type: 'number' }, description: 'Exact [x, y, z] block coordinate' },
        find: { type: 'string', description: 'Substring of block ID to locate (e.g. "hopper", "comparator", "shulker")' },
        ascii_layer_y: { type: 'number', description: 'Y layer index to generate a top-down ASCII map with legend' },
      },
      required: ['path'],
    },
  },
  {
    name: 'render_schematic',
    description:
      'Render a crisp PNG of a Minecraft 1.12.2 schematic or litematic from any angle, slice, or cutaway. Returns saved file path plus an inline PNG image.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path to schematic file' },
        output_path: { type: 'string', description: 'Optional PNG output path on disk' },
        preset: {
          type: 'string',
          enum: ['iso-ne', 'iso-nw', 'iso-se', 'iso-sw', 'front', 'back', 'left', 'right', 'top', 'bottom'],
          description: 'Camera angle preset (default: iso-ne)',
        },
        width: { type: 'number', description: 'Image width in pixels (default: 1024)' },
        height: { type: 'number', description: 'Image height in pixels (default: 768)' },
        ortho: { type: 'boolean', description: 'Use orthographic projection' },
        layer: { type: 'number', description: 'Render only a single Y layer' },
        min_y: { type: 'number', description: 'Minimum Y slice' },
        max_y: { type: 'number', description: 'Maximum Y slice' },
        hide: { type: 'array', items: { type: 'string' }, description: 'Block names to hide (e.g. ["glass", "stone"])' },
        highlight_containers: { type: 'boolean', description: 'Draw amber 3D wireframes around containers' },
        highlights: {
          type: 'array',
          items: { type: 'array', items: { type: 'number' } },
          description: 'Specific [x,y,z] coordinates to highlight in cyan',
        },
        redstone_tweaks: { type: 'boolean', description: 'Use the Xekr Redstone Tweaks 1.12 textures (power numbers, clearer components; default: false)' },
        transparent: { type: 'boolean', description: 'Transparent PNG background (default: false). Set show_grid and show_axes to false to keep only the build' },
        show_grid: { type: 'boolean', description: 'Draw the floor grid (default: true)' },
        show_axes: { type: 'boolean', description: 'Draw the X/Y/Z axis lines (default: true)' },
        renderer: { type: 'string', enum: ['webgl', 'software2d'], description: 'Rendering backend (default: webgl)' },
        include_image: { type: 'boolean', description: 'Include inline base64 PNG image in MCP response (default: true)' },
      },
      required: ['path'],
    },
  },
  {
    name: 'render_contact_sheet',
    description:
      'Render a labeled 4-angle (2x2) overview PNG contact sheet (iso-ne, iso-sw, top, front) with axis legend so an AI can inspect the entire build in one image.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path to schematic file' },
        output_path: { type: 'string', description: 'Optional PNG output path on disk' },
        views: { type: 'array', items: { type: 'string' }, description: 'Presets to include (default: iso-ne, iso-sw, top, front)' },
        highlight_containers: { type: 'boolean', description: 'Highlight all containers in 3D' },
        redstone_tweaks: { type: 'boolean', description: 'Use the Xekr Redstone Tweaks 1.12 textures (power numbers, clearer components; default: false)' },
        renderer: { type: 'string', enum: ['webgl', 'software2d'] },
        include_image: { type: 'boolean', description: 'Include inline base64 PNG image (default: true)' },
      },
      required: ['path'],
    },
  },
  {
    name: 'render_inventories',
    description:
      'Render an authentic Minecraft-style visual PNG sheet of container inventories with 1.12.2 item icons, stack counts, and comparator signal strengths.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path to schematic file' },
        output_path: { type: 'string', description: 'Optional PNG output path on disk' },
        max_containers: { type: 'number', description: 'Max containers to include (default: 12)' },
        include_image: { type: 'boolean', description: 'Include inline base64 PNG image (default: true)' },
      },
      required: ['path'],
    },
  },
];

const session = new HeadlessRenderSession();

function send(msg: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function loadFromDisk(filePath: string) {
  const bytes = new Uint8Array(fs.readFileSync(filePath));
  return loadSchematicFromBytes(bytes, path.basename(filePath));
}

async function handleToolCall(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const filePath = String(args.path || '');
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error(`Schematic file not found: ${filePath}`);
  }

  if (name === 'inspect_schematic') {
    const loaded = loadFromDisk(filePath);
    const s = loaded.schematic;
    const summary = {
      name: s.name,
      format: s.format,
      mcVersion: s.mcVersion,
      dimensions: { width: s.width, height: s.height, length: s.length },
      nonAirBlocks: loaded.nonAirBlocks,
      regions: s.regions,
      containerCount: loaded.inventories.length,
      containers: loaded.inventories.map((c) => ({
        title: c.title,
        kind: c.kind,
        position: c.position,
        occupiedSlots: c.occupiedSlots,
        slotCount: c.slotCount,
        totalItems: c.totalItems,
        comparatorSignal: c.comparatorSignal,
      })),
      signs: loaded.signs,
      entities: s.entities.map((e) => ({ id: e.id, position: [e.x, e.y, e.z] })),
      topMaterials: loaded.materials.slice(0, 40),
    };
    return { content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }] };
  }

  if (name === 'list_inventories') {
    const loaded = loadFromDisk(filePath);
    let list = loaded.inventories;
    if (Array.isArray(args.pos) && args.pos.length === 3) {
      const [px, py, pz] = args.pos.map(Number);
      list = list.filter((c) => c.positions.some((p) => p[0] === px && p[1] === py && p[2] === pz));
    }
    if (typeof args.filter === 'string' && args.filter.trim()) {
      const q = args.filter.toLowerCase();
      list = list.filter(
        (c) =>
          c.title.toLowerCase().includes(q) ||
          c.items.some((it) => it.id.toLowerCase().includes(q) || (it.customName?.toLowerCase().includes(q) ?? false))
      );
    }
    return { content: [{ type: 'text', text: JSON.stringify({ count: list.length, inventories: list }, null, 2) }] };
  }

  if (name === 'query_blocks') {
    const loaded = loadFromDisk(filePath);
    const s = loaded.schematic;
    if (Array.isArray(args.pos) && args.pos.length === 3) {
      const [x, y, z] = args.pos.map(Number);
      const state = getBlockAt(s, x, y, z);
      const te = s.tileEntities.get(blockKey(x, y, z)) ?? null;
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ position: [x, y, z], state, tileEntity: te }, (_, v) =>
              typeof v === 'bigint' ? v.toString() : v
            , 2),
          },
        ],
      };
    }
    if (typeof args.ascii_layer_y === 'number') {
      const y = args.ascii_layer_y;
      const symbols = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghijklmnopqrstuvwxyz@#$%&*+=';
      const map = new Map<string, string>();
      const legend: Record<string, string> = { '.': 'minecraft:air' };
      let idx = 0;
      const rows: string[] = [];
      for (let z = 0; z < s.length; z++) {
        let row = '';
        for (let x = 0; x < s.width; x++) {
          const pIdx = s.blocks[voxelIndex(x, y, z, s.width, s.length)];
          if (pIdx === 0) {
            row += '.';
            continue;
          }
          const st = s.palette[pIdx];
          const sn = shortName(st.name);
          let ch = map.get(sn);
          if (!ch) {
            ch = symbols[idx++ % symbols.length];
            map.set(sn, ch);
            legend[ch] = st.name;
          }
          row += ch;
        }
        rows.push(row);
      }
      return { content: [{ type: 'text', text: JSON.stringify({ y, legend, grid: rows }, null, 2) }] };
    }
    if (typeof args.find === 'string') {
      const q = args.find.toLowerCase();
      const matches: Array<{ position: [number, number, number]; state: string }> = [];
      for (let y = 0; y < s.height; y++) {
        for (let z = 0; z < s.length; z++) {
          for (let x = 0; x < s.width; x++) {
            const pIdx = s.blocks[voxelIndex(x, y, z, s.width, s.length)];
            if (pIdx === 0) continue;
            const st = s.palette[pIdx];
            if (st.name.toLowerCase().includes(q)) {
              matches.push({ position: [x, y, z], state: stateKey(st) });
            }
          }
        }
      }
      return { content: [{ type: 'text', text: JSON.stringify({ query: q, count: matches.length, matches: matches.slice(0, 300) }, null, 2) }] };
    }
    throw new Error('Specify pos, find, or ascii_layer_y');
  }

  if (name === 'render_schematic' || name === 'render_contact_sheet') {
    const isSheet = name === 'render_contact_sheet';
    let slice: Partial<SliceBounds> | undefined;
    if (typeof args.layer === 'number') {
      slice = { minY: args.layer, maxY: args.layer };
    } else if (typeof args.min_y === 'number' || typeof args.max_y === 'number') {
      slice = {};
      if (typeof args.min_y === 'number') slice.minY = args.min_y;
      if (typeof args.max_y === 'number') slice.maxY = args.max_y;
    }

    const res = await session.renderFile(filePath, {
      width: typeof args.width === 'number' ? args.width : isSheet ? 1280 : 1024,
      height: typeof args.height === 'number' ? args.height : isSheet ? 960 : 768,
      preset: (args.preset as CameraPreset | undefined) ?? 'iso-ne',
      ortho: Boolean(args.ortho),
      slice,
      hide: Array.isArray(args.hide) ? args.hide.map(String) : undefined,
      highlightContainers: Boolean(args.highlight_containers),
      highlights: Array.isArray(args.highlights)
        ? (args.highlights as number[][]).map((h) => [h[0], h[1], h[2]] as [number, number, number])
        : undefined,
      redstoneTweaks: args.redstone_tweaks === true,
      // Contact sheets always keep their solid background, grid and axis legend.
      transparent: !isSheet && args.transparent === true,
      showGrid: isSheet || args.show_grid !== false,
      showAxes: isSheet || args.show_axes !== false,
      renderer: (args.renderer as BackendMode | undefined) ?? 'webgl',
      sheet: isSheet,
      views: Array.isArray(args.views) ? (args.views as CameraPreset[]) : undefined,
    });

    let savedPath: string | null = null;
    if (typeof args.output_path === 'string' && args.output_path) {
      savedPath = path.resolve(args.output_path);
      fs.mkdirSync(path.dirname(savedPath), { recursive: true });
      fs.writeFileSync(savedPath, res.pngBuffer);
    }

    const content: Array<Record<string, unknown>> = [
      {
        type: 'text',
        text: JSON.stringify({
          outputPath: savedPath,
          backend: res.backend,
          renderMs: res.renderMs,
          bytes: res.pngBuffer.length,
          summary: res.summary,
        }, null, 2),
      },
    ];
    if (args.include_image !== false) {
      content.push({ type: 'image', data: res.base64, mimeType: 'image/png' });
    }
    return { content };
  }

  if (name === 'render_inventories') {
    const maxC = typeof args.max_containers === 'number' ? args.max_containers : 12;
    const res = await session.renderInventoriesFile(filePath, maxC);
    let savedPath: string | null = null;
    if (typeof args.output_path === 'string' && args.output_path) {
      savedPath = path.resolve(args.output_path);
      fs.mkdirSync(path.dirname(savedPath), { recursive: true });
      fs.writeFileSync(savedPath, res.pngBuffer);
    }
    const content: Array<Record<string, unknown>> = [
      {
        type: 'text',
        text: JSON.stringify({ outputPath: savedPath, renderMs: res.renderMs, bytes: res.pngBuffer.length, summary: res.summary }, null, 2),
      },
    ];
    if (args.include_image !== false) {
      content.push({ type: 'image', data: res.base64, mimeType: 'image/png' });
    }
    return { content };
  }

  throw new Error(`Unknown tool: ${name}`);
}

// Tool calls share one browser page, so they run one at a time.
let toolQueue: Promise<unknown> = Promise.resolve();

const rl = readline.createInterface({ input: process.stdin, terminal: false });

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req: JsonRpcRequest;
  try {
    req = JSON.parse(trimmed) as JsonRpcRequest;
  } catch {
    return;
  }

  const id = req.id;
  try {
    if (req.method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'schematic-viewer-1.12', version: '1.0.0' },
        },
      });
    } else if (req.method === 'notifications/initialized') {
      // No response required for notifications
    } else if (req.method === 'tools/list') {
      send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    } else if (req.method === 'tools/call') {
      const params = req.params || {};
      const call = toolQueue.then(() =>
        handleToolCall(String(params.name || ''), (params.arguments as Record<string, unknown>) || {})
      );
      toolQueue = call.catch(() => undefined);
      const result = await call;
      send({ jsonrpc: '2.0', id, result });
    } else if (id !== undefined) {
      send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${req.method}` } });
    }
  } catch (err) {
    if (id !== undefined) {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
        },
      });
    }
  }
});

process.on('SIGINT', async () => {
  await session.close();
  process.exit(0);
});
process.on('SIGTERM', async () => {
  await session.close();
  process.exit(0);
});
