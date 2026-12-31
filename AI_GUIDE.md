# AI Agent Guide — `schem112`

This tool is designed so AI agents (Claude, Gemini, Codex, Cursor, etc.) can inspect, query, verify, and visually render Minecraft 1.12.2 `.schematic` and `.litematic` files with minimal tokens and zero manual GUI interaction.

## Recommended AI Workflow

1. **Get structured metadata first (zero image tokens):**
   ```bash
   schem112 inspect build.litematic --json
   ```
2. **Inspect container inventories & exact 1.12.2 comparator signal strengths (`0..15`):**
   ```bash
   schem112 inventories build.litematic --json
   schem112 inventories build.litematic --filter diamond --json
   schem112 inventories build.litematic --pos 2,4,3 --json
   ```
3. **Query exact block states or cheap ASCII layer maps:**
   ```bash
   schem112 blocks build.litematic --find comparator
   schem112 blocks build.litematic --pos 2,4,5
   schem112 blocks build.litematic --ascii 1
   ```
4. **Take a single 4-angle contact sheet render (1 image = 360° view + axis legend):**
   ```bash
   schem112 render build.litematic --sheet --highlight-containers -o overview.png --json
   ```
5. **Take targeted cutaways / slices / hidden-block renders:**
   ```bash
   schem112 render build.litematic --preset front --hide glass,stained_glass,water -o redstone.png --json
   schem112 render build.litematic --layer 2 --preset top --ortho -o layer2.png --json
   schem112 render build.litematic --redstone-tweaks -o redstone-tweaks.png --json
   schem112 render build.litematic --renderer software2d -o no-webgl.png --json
   ```
6. **Render visual Minecraft-style inventory sheets (for vision inspection):**
   ```bash
   schem112 render-inventories build.litematic -o inventories.png --json
   ```

## MCP Server Integration

Add `schem112-mcp` to any MCP-compatible client:

```json
{
  "mcpServers": {
    "schematic-viewer-1.12": {
      "command": "node",
      "args": ["/path/to/schematic-viewer-1.12/bin/schem112-mcp.mjs"]
    }
  }
}
```

Available MCP tools:
- `inspect_schematic` — dimensions, regions, materials, containers, signs, entities
- `list_inventories` — slot contents, nested shulkers, enchantments, comparator SS (0–15)
- `query_blocks` — coordinate lookup, block search, top-down ASCII layer maps
- `render_schematic` — single angle / slice / cutaway PNG (saves to disk + returns inline image); `redstone_tweaks: true` uses the Redstone Tweaks textures; `transparent: true` with `show_grid: false` and `show_axes: false` gives only the build on a transparent background
- `render_contact_sheet` — labeled 2×2 overview PNG with axis legend; also accepts `redstone_tweaks`
- `render_inventories` — Minecraft-style inventory grid PNG

## Programmable Browser API (`window.__SCHEM_VIEWER__`)

When automating the web app directly (e.g. via Playwright or an embedded browser):

- Append `?headless=1` to hide UI chrome for full-bleed renders.
- Append `?renderer=2d` to force the zero-WebGL Software 2D renderer.
- Call methods on `window.__SCHEM_VIEWER__`:
  - `await window.__SCHEM_VIEWER__.ready`
  - `await window.__SCHEM_VIEWER__.loadBytes(base64OrUint8Array, fileName)`
  - `window.__SCHEM_VIEWER__.setPreset('iso-ne' | 'iso-sw' | 'top' | 'front' | ...)`
  - `window.__SCHEM_VIEWER__.setCamera({ position, target, fov, ortho })`
  - `window.__SCHEM_VIEWER__.setSlice({ minX, maxX, minY, maxY, minZ, maxZ })`
  - `window.__SCHEM_VIEWER__.setHiddenBlocks(['glass', 'water'])`
  - `window.__SCHEM_VIEWER__.setOverlays({ highlightContainers: true, customHighlights: [[2,4,3]] })`
  - `window.__SCHEM_VIEWER__.setBackend('webgl' | 'software2d')`
  - `window.__SCHEM_VIEWER__.getInventories()`
  - `window.__SCHEM_VIEWER__.capturePNG({ width: 1280, height: 720 })`
  - `await window.__SCHEM_VIEWER__.captureContactSheet()`
  - `window.__SCHEM_VIEWER__.captureInventoriesPNG()`
