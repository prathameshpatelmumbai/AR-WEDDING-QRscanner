# 3D Asset Pipeline & Blender MCP Production Guide

This guide documents both the **Blender MCP (`blender-mcp`) AI/Sketchfab workflow** and the **reproducible Blender Python pipeline** (`scripts/generate_assets.py`) used to create the stylized chibi Indian Wedding 3D assets under strict mobile WebAR budgets (`< 30k` triangles per character, Draco-compressed GLB, `< 8 MB` total app payload).

---

## 1. Asset Targets & Technical Budget

| Asset | File | Target Poly Budget | Features |
| --- | --- | --- | --- |
| Invitation Card | Procedural in `src/ar/invitationCard.js` | `< 1,500` tris | Hinged spine cover, gold-foil mandala & dynamic Canvas2D config text |
| Groom Doll | `public/models/groom.glb` | `< 30,000` tris (actual ~8.1k) | Ivory & gold sherwani, maroon stole, safa/turban with kalgi, mojari juttis, `Idle` clip |
| Bride Doll | `public/models/bride.glb` | `< 30,000` tris (actual ~10.4k) | Pleated crimson-gold lehenga, sheer dupatta veil, maang tikka, nath, jhumkas, chooda, `Idle` clip |
| Party Popper | `public/models/popper.glb` | `< 3,000` tris (actual ~618) | Maroon, gold & turquoise festive cone |
| Confetti & Streamers | InstancedMesh / Sprites in `src/ar/celebrationEffects.js` | `< 1,000` tris | 3D physics ribbons, tumbling foil confetti, additive blue bloom sparks |

---

## 2. Step-by-Step Workflow Using Blender MCP (`blender-mcp`)

If you connect Claude / Antigravity / Cursor to **Blender MCP** (`uvx blender-mcp`) with Blender open:

### Step A — Verify Blender Connection & Clean Scene
Prompt:
> "Use Blender MCP `get_scene_info` to confirm connection, then delete default Cube/Camera/Light and set scene units to Metric (1 unit = 1 meter)."

### Step B — Option 1: Search & Download CC0 / CC-BY Assets from Sketchfab
Prompt:
> "Search Sketchfab via `search_sketchfab_models` for downloadable CC0 or CC-BY stylized chibi characters or Indian wedding props:
> - query: `'chibi groom sherwani'` or `'cute stylized character base'` (filter `downloadable=True`)
> - query: `'party popper cone stylized'` (filter `downloadable=True`)
> Check the license with `get_sketchfab_model_status` / metadata before downloading, and log author + URL + license in `CREDITS.md`."

### Step C — Option 2: Generate Missing Characters via Hyper3D Rodin / Hunyuan3D in Blender MCP
Use these exact MCP prompts when generating custom chibi Indian wedding characters:

1. **Chibi Indian Groom (`groom.glb`)**:
   > "Using `generate_hyper3d_model_via_text` (or Hunyuan3D in `blender-mcp`), generate a stylized cute chibi Indian groom doll in an ivory and gold embroidered sherwani with a maroon stole, royal maroon & gold safa turban with a feathered kalgi brooch, mojari shoes, big cute head and expressive eyes, warm soft toy-like PBR materials, symmetrical front-facing A-pose, game-ready under 30,000 triangles."

2. **Chibi Indian Bride (`bride.glb`)**:
   > "Using `generate_hyper3d_model_via_text` (or Hunyuan3D in `blender-mcp`), generate a stylized cute chibi Indian bride doll wearing a pleated crimson and gold zari lehenga, draped translucent bridal dupatta over her head, gold kundan necklace, maang tikka, nath nose ring, jhumka earrings, and red-gold chooda bangles, big cute chibi head with glossy eyes and soft smile, game-ready under 30,000 triangles."

3. **Festive Party Popper Cone (`popper.glb`)**:
   > "Generate a stylized festive party popper cone in maroon, gold metallic bands, and turquoise accents, centered at world origin pointing +Z up, under 3,000 triangles."

### Step D — Rigging / Idle Animation (Mixamo or Blender Keyframes)
If using static generated meshes:
- **Mixamo**: Upload FBX/OBJ to mixamo.com, apply `Breathing Idle` or `Happy Idle`, download FBX without skin or with skin (`30 fps`), import back into Blender.
- **Or Procedural Blender Hierarchy**: Parent `Torso -> Head, LeftArm, RightArm` and keyframe a 96-frame (`24 fps`) seamless sine-wave breathing/head-sway loop (as implemented in `scripts/generate_assets.py`).

### Step E — Optimization & Draco GLB Export (Mandatory for Mobile 60fps)
Run inside Blender MCP (`execute_blender_code`) before exporting:
1. **Normalize scale & origin**: Place feet strictly at `Z = 0`, facing `-Y` in Blender (which glTF converts to `+Z` forward, `+Y` up), normalized height `~1.0 m`.
2. **Decimate if needed**: If any character exceeds `28,000` triangles, apply a `DECIMATE` modifier (`ratio = 25000 / current_tris`) and triangulate/apply transforms.
3. **Texture resize & WebP**: Resize any external albedo/roughness maps to max `1024x1024` (or `512x512` for small props) and set export image format to `WEBP` (or `AUTO`).
4. **Export GLB with Draco compression**:
   ```python
   bpy.ops.export_scene.gltf(
       filepath="public/models/groom.glb",
       export_format="GLB",
       use_selection=True,
       export_yup=True,
       export_apply=True,
       export_animations=True,
       export_draco_mesh_compression_enable=True,
       export_draco_mesh_compression_level=6,
   )
   ```

---

## 3. Reproducible Local Build (`scripts/generate_assets.py`)

To regenerate all three Draco-compressed `.glb` files deterministically with Blender 3.4+:

```powershell
& "C:\Program Files\Blender Foundation\Blender 3.4\blender.exe" --background --python scripts/generate_assets.py
```

Output:
- `public/models/groom.glb` (~131 KB, Draco compressed, 5 merged meshes)
- `public/models/bride.glb` (~152 KB, Draco compressed, 7 merged meshes)
- `public/models/popper.glb` (~10 KB, Draco compressed, 1 merged mesh)
