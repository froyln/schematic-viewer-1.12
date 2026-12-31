# Schematic Viewer 1.12 (`schem112`)

A fast, authentic **Minecraft 1.12.2** 3D schematic & litematic viewer with full **inventory inspection**, **zero-WebGL Software 2D fallback**, and an **AI-first CLI & MCP server**.

**Live Demo (GitHub Pages):** https://froyln.github.io/schematic-viewer-1.12/

## Why build a native 1.12.2 viewer?

Modern web viewers (like MineMev / MevVisualizer or Neythox Visor 3D) are built around 1.20/1.21 assets and block IDs, causing 1.12 `.schematic` and 1.12 `.litematic` builds to render with missing blocks, broken redstone dust, disconnected panes/fences/stairs, missing chests/shulkers, or broken door/bed halves.

**Schem112** is built natively for **Minecraft 1.12.2**:

- **Authentic 1.12.2 Textures & Models:** Extracts official 1.12.2 Programmer Art textures, blockstates, flattened models, item icons, and `en_us.lang` directly from the Minecraft 1.12.2 client JAR (packed into a single 1px-padded texture atlas for blazing-fast rendering).
- **Full 1.12.2 `.schematic` & `.litematic` Support:**
  - Complete legacy Block ID (`0–255` + `AddBlocks`) + Metadata (`0–15`) decoder for `.schematic`
  - Full Litematica 1.12.2 (v4/v5) & modern (v6/v7) `.litematic` parser with exact **negative region size** handling and 64-bit cross-boundary `LitematicaBitArray` decoding
  - Bonus `.schem` (Sponge v2/v3) compatibility
- **True 1.12.2 `getActualState` Pass:** Correctly connects `redstone_wire` (including climbing blocks + exact power 0–15 color curve), `stairs` inner/outer corners, `fence` / `iron_bars` / `glass_pane` / `stained_glass_pane` / `cobblestone_wall`, merges upper/lower door & double-plant halves, pairs double chests, reads bed colors from TileEntities, and locks repeaters.
- **3D Block Entities & Entities:** Renders single & double chests (normal/trapped/ender), all 16 shulker box colors in all 6 orientations, 16-color beds, standing/wall signs, banners, water/lava levels, and hopper/chest/TNT/furnace minecarts!
- **Deep Inventory Inspector:**
  - Click any container in 3D or pick from the **Inventories** sidebar
  - Authentic Minecraft slot grids (54-slot double chest, 27-slot chest/shulker, 5-slot hopper, 9-slot dispenser/dropper, 3-slot furnace, brewing stand, hopper/chest minecarts)
  - Exact **1.12.2 Comparator Signal Strength (`SS 0–15`)** calculation for item filters and storage tech
  - Click-to-peek **nested Shulker Boxes**, enchantments, custom names, lore, and 1.12 item icons
- **Works Without WebGL (Software 2D Fallback):** Automatically detects when WebGL is disabled or unavailable (and lets you toggle manually between `WebGL` and `Software 2D`) using a pure Canvas 2D textured 3D renderer!
- **Built for AI Agents:** Includes `schem112` CLI, headless PNG & 4-angle contact sheet rendering, ASCII layer maps, `schem112-mcp` stdio MCP server, and `window.__SCHEM_VIEWER__` browser API. See [AI_GUIDE.md](./AI_GUIDE.md).

## Quick Start

```bash
npm install
npm run assets   # Uses local 1.12.2 JAR or downloads automatically from Mojang
npm run dev      # Start local web viewer at http://localhost:5173
```

### Build Web Viewer + CLI + MCP Server

```bash
npm run build
```

### CLI Examples

```bash
# Inspect dimensions, materials, containers, signs, entities
node bin/schem112.mjs inspect mybuild.litematic --json

# List all inventories + comparator signal strengths
node bin/schem112.mjs inventories mybuild.litematic --json

# Render a 4-angle labeled contact sheet with containers highlighted
node bin/schem112.mjs render mybuild.litematic --sheet --highlight-containers -o overview.png

# Render with the Xekr Redstone Tweaks 1.12 textures
node bin/schem112.mjs render mybuild.litematic --redstone-tweaks -o redstone.png

# Render using the zero-WebGL Software 2D renderer
node bin/schem112.mjs render mybuild.litematic --renderer software2d -o render-2d.png

# Export visual Minecraft-style inventory grids as PNG
node bin/schem112.mjs render-inventories mybuild.litematic -o inventories.png

# Generate a built-in 1.12.2 demo .schematic or .litematic
node bin/schem112.mjs demo -o demo.schematic
```

## Controls (Web Viewer)

- **Left-drag:** Orbit camera
- **Right-drag / Shift + Left-drag:** Pan camera
- **Scroll wheel:** Zoom
- **WASD + Space / Shift:** Free-fly camera
- **Click any block:** Inspect 1.12.2 BlockState & TileEntity NBT (containers open the Inventory GUI directly)
- **Drag & Drop:** Drop any `.schematic`, `.litematic`, or `.schem` file anywhere on the page
