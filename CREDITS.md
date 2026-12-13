# 3D Assets & Library Credits

All external libraries and generated 3D assets used in this project use permissive, commercially usable open-source or original licenses.

## Original 3D Assets (Generated via Blender 3.4 Pipeline)

| Asset | File | Author | License | Source / Generator |
| --- | --- | --- | --- | --- |
| Stylized Chibi Indian Groom (Sherwani & Safa) | `public/models/groom.glb` | Project Original (`scripts/generate_assets.py`) | CC0 1.0 Universal | Procedural Blender 3.4 Python (`bpy`) pipeline, Draco-compressed glTF 2.0 |
| Stylized Chibi Indian Bride (Lehenga, Dupatta & Jewellery) | `public/models/bride.glb` | Project Original (`scripts/generate_assets.py`) | CC0 1.0 Universal | Procedural Blender 3.4 Python (`bpy`) pipeline, Draco-compressed glTF 2.0 |
| Festive Indian Party Popper Cone | `public/models/popper.glb` | Project Original (`scripts/generate_assets.py`) | CC0 1.0 Universal | Procedural Blender 3.4 Python (`bpy`) pipeline, Draco-compressed glTF 2.0 |
| Hinged Ornate Wedding Invitation Card | Procedural in `src/ar/invitationCard.js` | Project Original | MIT / CC0 | Three.js procedural geometry + Canvas2D PBR gold-foil & maroon velvet textures |
| Couple Portrait Cutout Standee | `public/textures/couple-cutout.webp` | User-supplied photograph (`scripts/process_couple_chromakey.py`) | Project Use | Chroma-keyed & despilled WebP RGBA sprite standing 90° perpendicular at card top edge |

## Optional External Asset Sources (Documented for Blender MCP Workflows)

See `docs/BLENDER_MCP_GUIDE.md` for step-by-step instructions and exact prompts to replace or customize these assets with **Blender MCP** (`blender-mcp`) via:
- **Sketchfab** (filtered for downloadable CC0 / CC-BY models)
- **Hyper3D Rodin / Hunyuan3D** (AI text-to-3D generation inside Blender MCP)
- **Mixamo / Quaternius / Poly Pizza / Kenney** (royalty-free / CC0 stylized props & animations)

## Open-Source Libraries & Decoders

| Library | Purpose | License | URL |
| --- | --- | --- | --- |
| Three.js | WebGL 3D Engine & GLTF/DRACO/KTX2 Loaders | MIT | https://threejs.org/ |
| jsQR | Pure-JS QR code detection & 4-corner localization | Apache-2.0 | https://github.com/cozmo/jsQR |
| OpenCV.js | `solvePnP` (`SOLVEPNP_IPPE_SQUARE`) camera pose estimation | Apache-2.0 | https://docs.opencv.org/ |
| node-qrcode | QR code generation (build-time printable + desktop fallback) | MIT | https://github.com/soldair/node-qrcode |
| Google Draco | 3D mesh compression decoder (`public/draco/`) | Apache-2.0 | https://github.com/google/draco |
| MindAR (Optional Fallback) | Image-target tracking fallback behind `tracking.mode` flag | MIT | https://github.com/hiukim/mind-ar-js |

## Custom invitation cover and image tracking
- Cover: user's latest local invitation_card.glb from 3dmodelfiles, preserving embedded photographic artwork.
- Tracking target: rectified invitation artwork from the same source, resized to the cover's 45:35 proportions.
- MindAR 1.2.5 by hiukim, MIT: https://github.com/hiukim/mind-ar-js (vendored license in src/vendor/mindar/LICENSE).
