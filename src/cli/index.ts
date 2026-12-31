import fs from 'node:fs';
import path from 'node:path';
import {
  blockKey,
  buildDemo112LitematicBytes,
  buildDemo112SchematicBytes,
  getBlockAt,
  loadSchematicFromBytes,
  shortName,
  stateKey,
  voxelIndex,
  type LoadedSchematic,
  type SliceBounds,
} from '../core';
import type { CameraPreset } from '../renderer/camera';
import type { BackendMode } from '../renderer/viewerEngine';
import { HeadlessRenderSession } from './headlessRenderer';

function parseTuple3(val: string): [number, number, number] {
  const parts = val.split(',').map((s) => Number(s.trim()));
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    throw new Error(`Expected x,y,z triple, got "${val}"`);
  }
  return [parts[0], parts[1], parts[2]];
}

function parseClip6(val: string): SliceBounds {
  const p = val.split(',').map((s) => Number(s.trim()));
  if (p.length !== 6 || p.some((n) => Number.isNaN(n))) {
    throw new Error(`Expected x1,y1,z1,x2,y2,z2, got "${val}"`);
  }
  return {
    minX: Math.min(p[0], p[3]),
    minY: Math.min(p[1], p[4]),
    minZ: Math.min(p[2], p[5]),
    maxX: Math.max(p[0], p[3]),
    maxY: Math.max(p[1], p[4]),
    maxZ: Math.max(p[2], p[5]),
  };
}

function parseFlags(args: string[]): { positional: string[]; flags: Record<string, string | boolean> } {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const key = a.slice(2);
        const next = args[i + 1];
        if (next && !next.startsWith('-')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (a === '-o' && args[i + 1]) {
      flags.out = args[++i];
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

function loadFile(filePath: string): LoadedSchematic {
  const bytes = new Uint8Array(fs.readFileSync(filePath));
  return loadSchematicFromBytes(bytes, path.basename(filePath));
}

export function buildAsciiLayerMap(loaded: LoadedSchematic, y: number): {
  y: number;
  legend: Record<string, string>;
  grid: string[];
} {
  const s = loaded.schematic;
  if (y < 0 || y >= s.height) {
    throw new Error(`Layer y=${y} out of bounds (0..${s.height - 1})`);
  }
  const symbols = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghijklmnopqrstuvwxyz@#$%&*+=';
  const blockToChar = new Map<string, string>();
  const legend: Record<string, string> = { '.': 'minecraft:air' };
  let symIdx = 0;

  const grid: string[] = [];
  for (let z = 0; z < s.length; z++) {
    let row = '';
    for (let x = 0; x < s.width; x++) {
      const pIdx = s.blocks[voxelIndex(x, y, z, s.width, s.length)];
      if (pIdx === 0) {
        row += '.';
        continue;
      }
      const st = s.palette[pIdx];
      const name = shortName(st.name);
      let ch = blockToChar.get(name);
      if (!ch) {
        ch = symbols[symIdx % symbols.length];
        symIdx++;
        blockToChar.set(name, ch);
        legend[ch] = st.name;
      }
      row += ch;
    }
    grid.push(row);
  }
  return { y, legend, grid };
}

function printHelp(): void {
  console.log(`schem112 — Minecraft 1.12.2 Schematic & Litematic CLI (Built for Humans & AI Agents)

Usage:
  schem112 inspect <file> [--json]
  schem112 inventories <file> [--pos x,y,z] [--filter text] [--json]
  schem112 blocks <file> [--pos x,y,z | --find pattern | --box x1,y1,z1,x2,y2,z2 | --ascii y] [--json]
  schem112 render <file> -o <out.png> [options]
  schem112 render-inventories <file> -o <out.png> [--max 12] [--json]
  schem112 layers <file> --out-dir <dir> [--from 0 --to N] [--preset top|iso-ne] [--width 800 --height 800] [--redstone-tweaks] [--json]
  schem112 demo -o <out.schematic|out.litematic>

Render options:
  --preset <iso-ne|iso-nw|iso-se|iso-sw|front|back|left|right|top|bottom>
  --sheet                    Render a 2x2 labeled multi-angle contact sheet (great for AI vision!)
  --views <v1,v2,...>        Custom presets for --sheet (default: iso-ne,iso-sw,top,front)
  --width <px> --height <px> Output dimensions (default: 1280x720)
  --ortho                    Use orthographic projection
  --camera <x,y,z> --target <x,y,z> [--fov 45]
  --layer <y>                Render only a single Y layer
  --min-y <y> --max-y <y>    Vertical slice range
  --clip <x1,y1,z1,x2,y2,z2> Exact 3D bounding-box crop
  --hide <b1,b2,...>         Hide block types (e.g. glass,stained_glass,water)
  --highlight-containers     Draw amber 3D wireframes around every chest/hopper/shulker
  --highlight <x,y,z;...>    Draw cyan 3D wireframes around specific coordinates
  --redstone-tweaks          Use the Xekr Redstone Tweaks 1.12 textures (power numbers, clearer components)
  --no-grid --no-axes --transparent
  --renderer <webgl|software2d>  Force WebGL or zero-WebGL Software 2D renderer
  --json                     Print machine-readable JSON output
`);
}

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
    printHelp();
    return;
  }

  const { positional, flags } = parseFlags(rest);
  const asJson = Boolean(flags.json);

  if (cmd === 'demo') {
    const outPath = String(flags.out || positional[0] || 'demo-1.12.2.schematic');
    const isLitematic = outPath.toLowerCase().endsWith('.litematic');
    const bytes = isLitematic ? buildDemo112LitematicBytes() : buildDemo112SchematicBytes();
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, bytes);
    const out = { path: path.resolve(outPath), format: isLitematic ? 'litematic' : 'schematic', bytes: bytes.length };
    console.log(asJson ? JSON.stringify(out, null, 2) : `Wrote ${out.format} demo (${out.bytes} bytes) to ${out.path}`);
    return;
  }

  const filePath = positional[0];
  if (!filePath) {
    throw new Error(`Missing <file> argument for "${cmd}". Run "schem112 --help".`);
  }

  if (cmd === 'inspect') {
    const loaded = loadFile(filePath);
    const s = loaded.schematic;
    const report = {
      file: path.resolve(filePath),
      name: s.name,
      format: s.format,
      mcVersion: s.mcVersion,
      dataVersion: s.dataVersion,
      author: s.author,
      dimensions: { width: s.width, height: s.height, length: s.length },
      nonAirBlocks: loaded.nonAirBlocks,
      paletteSize: s.palette.length,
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
      materials: loaded.materials,
      parseMs: loaded.parseMs,
    };
    if (asJson) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`${report.name} (${report.format}, ${report.mcVersion})`);
      console.log(`Size: ${s.width}x${s.height}x${s.length} | Blocks: ${loaded.nonAirBlocks} | Containers: ${loaded.inventories.length} | Entities: ${s.entities.length}`);
      console.log('\nTop Materials:');
      for (const m of loaded.materials.slice(0, 15)) {
        console.log(`  ${String(m.count).padStart(6)}  ${m.variantLabel} (${m.stacks})`);
      }
      if (loaded.inventories.length > 0) {
        console.log('\nContainers:');
        for (const c of loaded.inventories) {
          console.log(`  (${c.position.join(',')}) ${c.title} [${c.kind}] — ${c.totalItems} items, SS=${c.comparatorSignal}`);
        }
      }
    }
    return;
  }

  if (cmd === 'inventories') {
    const loaded = loadFile(filePath);
    let list = loaded.inventories;
    if (typeof flags.pos === 'string') {
      const [px, py, pz] = parseTuple3(flags.pos);
      list = list.filter((c) => c.positions.some((p) => p[0] === px && p[1] === py && p[2] === pz));
    }
    if (typeof flags.filter === 'string') {
      const q = flags.filter.toLowerCase();
      list = list.filter(
        (c) =>
          c.title.toLowerCase().includes(q) ||
          c.items.some((it) => it.id.toLowerCase().includes(q) || (it.customName?.toLowerCase().includes(q) ?? false))
      );
    }
    if (asJson) {
      console.log(JSON.stringify({ count: list.length, inventories: list }, null, 2));
    } else {
      for (const c of list) {
        console.log(`\n=== ${c.title} (${c.kind}) @ (${c.position.join(', ')}) | ${c.totalItems} items | SS=${c.comparatorSignal} ===`);
        if (c.items.length === 0) console.log('  (empty)');
        for (const it of c.items) {
          const extra = [
            it.customName ? `"${it.customName}"` : '',
            it.shulkerItems ? `[Nested Shulker: ${it.shulkerItems.length} stacks]` : '',
          ]
            .filter(Boolean)
            .join(' ');
          console.log(`  Slot ${String(it.slot).padStart(2)}: ${String(it.count).padStart(2)}x ${it.id}${it.damage ? `:${it.damage}` : ''} ${extra}`);
          if (it.shulkerItems) {
            for (const sub of it.shulkerItems) {
              console.log(`      └─ Slot ${String(sub.slot).padStart(2)}: ${String(sub.count).padStart(2)}x ${sub.id}`);
            }
          }
        }
      }
    }
    return;
  }

  if (cmd === 'blocks') {
    const loaded = loadFile(filePath);
    const s = loaded.schematic;
    if (typeof flags.pos === 'string') {
      const [x, y, z] = parseTuple3(flags.pos);
      const state = getBlockAt(s, x, y, z);
      const te = s.tileEntities.get(blockKey(x, y, z)) ?? null;
      const out = { position: [x, y, z], state, tileEntity: te };
      console.log(JSON.stringify(out, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2));
      return;
    }
    if (flags.ascii !== undefined) {
      const y = Number(flags.ascii === true ? 0 : flags.ascii);
      const map = buildAsciiLayerMap(loaded, y);
      if (asJson) {
        console.log(JSON.stringify(map, null, 2));
      } else {
        console.log(`Layer Y=${y} (${s.width}x${s.length}, X→right, Z→down):`);
        map.grid.forEach((row, z) => console.log(`${String(z).padStart(3)} | ${row}`));
        console.log('\nLegend:');
        for (const [k, v] of Object.entries(map.legend)) console.log(`  ${k} = ${v}`);
      }
      return;
    }
    if (typeof flags.find === 'string') {
      const q = flags.find.toLowerCase();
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
      console.log(JSON.stringify({ query: q, count: matches.length, matches: matches.slice(0, 500) }, null, 2));
      return;
    }
    if (typeof flags.box === 'string') {
      const b = parseClip6(flags.box);
      const list: Array<{ position: [number, number, number]; state: string }> = [];
      for (let y = Math.max(0, b.minY); y <= Math.min(s.height - 1, b.maxY); y++) {
        for (let z = Math.max(0, b.minZ); z <= Math.min(s.length - 1, b.maxZ); z++) {
          for (let x = Math.max(0, b.minX); x <= Math.min(s.width - 1, b.maxX); x++) {
            const pIdx = s.blocks[voxelIndex(x, y, z, s.width, s.length)];
            if (pIdx === 0) continue;
            list.push({ position: [x, y, z], state: stateKey(s.palette[pIdx]) });
          }
        }
      }
      console.log(JSON.stringify({ box: b, count: list.length, blocks: list }, null, 2));
      return;
    }
    throw new Error('Provide one of --pos x,y,z | --find pattern | --box x1,y1,z1,x2,y2,z2 | --ascii y');
  }

  if (cmd === 'render') {
    const outPath = String(flags.out || `${path.basename(filePath, path.extname(filePath))}.png`);
    let slice: Partial<SliceBounds> | undefined;
    if (typeof flags.clip === 'string') {
      slice = parseClip6(flags.clip);
    } else if (flags.layer !== undefined) {
      const y = Number(flags.layer);
      slice = { minY: y, maxY: y };
    } else if (flags['min-y'] !== undefined || flags['max-y'] !== undefined) {
      slice = {};
      if (flags['min-y'] !== undefined) slice.minY = Number(flags['min-y']);
      if (flags['max-y'] !== undefined) slice.maxY = Number(flags['max-y']);
    }

    const highlights =
      typeof flags.highlight === 'string'
        ? flags.highlight.split(';').map((s) => parseTuple3(s))
        : undefined;

    const session = new HeadlessRenderSession();
    try {
      const res = await session.renderFile(filePath, {
        width: flags.width ? Number(flags.width) : undefined,
        height: flags.height ? Number(flags.height) : undefined,
        preset: (flags.preset as CameraPreset | undefined) ?? 'iso-ne',
        ortho: Boolean(flags.ortho),
        camera: typeof flags.camera === 'string' ? parseTuple3(flags.camera) : undefined,
        target: typeof flags.target === 'string' ? parseTuple3(flags.target) : undefined,
        fov: flags.fov ? Number(flags.fov) : undefined,
        slice,
        hide: typeof flags.hide === 'string' ? flags.hide.split(',').map((s) => s.trim()) : undefined,
        highlightContainers: Boolean(flags['highlight-containers']),
        highlights,
        showGrid: !flags['no-grid'],
        showAxes: !flags['no-axes'],
        transparent: Boolean(flags.transparent),
        redstoneTweaks: Boolean(flags['redstone-tweaks']),
        renderer: (flags.renderer as BackendMode | undefined) ?? 'webgl',
        sheet: Boolean(flags.sheet),
        views: typeof flags.views === 'string' ? (flags.views.split(',') as CameraPreset[]) : undefined,
      });

      fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
      fs.writeFileSync(outPath, res.pngBuffer);
      const output = {
        output: path.resolve(outPath),
        bytes: res.pngBuffer.length,
        backend: res.backend,
        renderMs: res.renderMs,
        summary: res.summary,
      };
      console.log(asJson ? JSON.stringify(output, null, 2) : `Rendered ${output.output} (${output.bytes} bytes, ${output.backend}, ${output.renderMs}ms)`);
    } finally {
      await session.close();
    }
    return;
  }

  if (cmd === 'render-inventories') {
    const outPath = String(flags.out || `${path.basename(filePath, path.extname(filePath))}-inventories.png`);
    const maxC = flags.max ? Number(flags.max) : 12;
    const session = new HeadlessRenderSession();
    try {
      const res = await session.renderInventoriesFile(filePath, maxC);
      fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
      fs.writeFileSync(outPath, res.pngBuffer);
      const output = { output: path.resolve(outPath), bytes: res.pngBuffer.length, renderMs: res.renderMs, summary: res.summary };
      console.log(asJson ? JSON.stringify(output, null, 2) : `Rendered inventories sheet to ${output.output} (${output.bytes} bytes)`);
    } finally {
      await session.close();
    }
    return;
  }

  if (cmd === 'layers') {
    const outDir = String(flags['out-dir'] || flags.out || './layers');
    fs.mkdirSync(outDir, { recursive: true });
    const loaded = loadFile(filePath);
    const fromY = Math.max(0, flags.from !== undefined ? Number(flags.from) : 0);
    const toY = Math.min(loaded.schematic.height - 1, flags.to !== undefined ? Number(flags.to) : loaded.schematic.height - 1);
    const preset = (flags.preset as CameraPreset | undefined) ?? 'top';
    const width = flags.width ? Number(flags.width) : 800;
    const height = flags.height ? Number(flags.height) : 800;

    const session = new HeadlessRenderSession();
    const files: string[] = [];
    try {
      for (let y = fromY; y <= toY; y++) {
        const res = await session.renderFile(filePath, {
          width,
          height,
          preset,
          ortho: preset === 'top' || Boolean(flags.ortho),
          slice: { minY: y, maxY: y },
          redstoneTweaks: Boolean(flags['redstone-tweaks']),
          renderer: (flags.renderer as BackendMode | undefined) ?? 'webgl',
        });
        const p = path.resolve(outDir, `layer-${String(y).padStart(3, '0')}.png`);
        fs.writeFileSync(p, res.pngBuffer);
        files.push(p);
      }
    } finally {
      await session.close();
    }
    console.log(asJson ? JSON.stringify({ outDir: path.resolve(outDir), layers: files }, null, 2) : `Exported ${files.length} layers to ${path.resolve(outDir)}`);
    return;
  }

  throw new Error(`Unknown command "${cmd}". Run "schem112 --help".`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
