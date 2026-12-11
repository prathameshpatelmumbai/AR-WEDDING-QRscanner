# Royal Indian Wedding • 6DoF QR WebAR Invitation

A **mobile-first, zero-install WebAR experience** anchored in 6DoF to a printed QR code. Pointing a phone camera (iOS Safari 16+ / Android Chrome) at the wedding invitation QR code reveals a floating A5 Indian wedding card that scales to real-world size, opens like a book to display config-driven couple details, pops out stylized chibi 3D Bride & Groom dolls with celebratory party poppers, confetti, streamers, and glowing blue light bursts, then settles into a smooth continuous rotation loop with a soft blue aura.

> **Live Deployment (HTTPS):** `https://prathameshpatelmumbai.github.io/AR-WEDDING-QRscanner/`

---

## Project Structure

```text
AR-WEDDING-QRscanner/
├── docs/
│   ├── BLENDER_MCP_GUIDE.md       # Blender MCP (Sketchfab / Hyper3D Rodin) + Blender 3.4 guide
│   └── github-pages-workflow.yml  # Optional GitHub Actions workflow template for Pages CI/CD
├── public/
│   ├── config.json                # Couple names, date, venue, QR width, colors, durations, mode
│   ├── draco/                     # Self-hosted Three.js Draco WASM/JS decoders
│   ├── models/
│   │   ├── groom.glb              # Chibi Indian groom in sherwani & safa (Draco GLB, ~131 KB)
│   │   ├── bride.glb              # Chibi Indian bride in lehenga & dupatta (Draco GLB, ~152 KB)
│   │   └── popper.glb             # Festive maroon/gold/turquoise party popper (Draco GLB, ~10 KB)
│   ├── qr/                        # Generated printable PNG & SVG QR codes (with quiet zone)
│   ├── icon.svg
│   └── manifest.webmanifest       # PWA manifest (portrait lock metadata)
├── scripts/
│   ├── deploy_gh_pages.mjs        # Builds & deploys dist/ to gh-pages branch
│   ├── generate_assets.py         # Reproducible Blender 3.4 procedural chibi asset builder
│   └── generate_qr.mjs            # High-ECC printable QR generator script
├── src/
│   ├── ar/
│   │   ├── arScene.js             # Three.js scene, shadow catcher, 6DoF anchor & stage choreography
│   │   ├── audioManager.js        # Web Audio API festive chime & popper SFX (tap-unlocked)
│   │   ├── camera.js              # getUserMedia environment stream, torch & error handling
│   │   ├── celebrationEffects.js  # Instanced confetti, streamers, poppers & additive blue glow aura
│   │   ├── gyroTracker.js         # Optional DeviceOrientation dropout-only smoothing
│   │   ├── invitationCard.js      # Procedural A5 hinged card + gold-foil/config Canvas2D PBR maps
│   │   ├── mindarFallback.js      # Optional MindAR image-target fallback behind config flag
│   │   ├── modelLoader.js         # GLTFLoader + DRACOLoader + KTX2Loader background preloader
│   │   ├── oneEuroFilter.js       # 3D One-Euro position filter + quaternion SLERP + prediction
│   │   ├── opencvLoader.js        # Lazy background loader for OpenCV.js solvePnP
│   │   ├── poseEstimator.js       # SOLVEPNP_IPPE_SQUARE + pure-JS Homography/LM PnP + cover FOV math
│   │   └── stateMachine.js        # IDLE -> ... -> ROTATE_LOOP + LOST pause/resume state machine
│   ├── styles/main.css            # Mobile-first 100dvh safe-area portrait UI + desktop fallback
│   ├── ui/
│   │   ├── desktopFallback.js     # "Please open this on your phone" + live QR generator
│   │   └── pinchZoom.js           # Bounded +/-20% QR-anchored pinch-to-zoom controller
│   ├── workers/
│   │   └── qrWorker.js            # Off-thread jsQR 4-corner detection + URL match + luma estimator
│   └── main.js
├── tests/
│   └── tracking.test.js           # Vitest suite for 6DoF PnP, cover projection, smoothing & states
├── CREDITS.md
├── index.html
├── package.json
└── vite.config.js
```

---

## Local Development & Deployment

### Prerequisites
- Node.js 20+
- Optional: Blender 3.4+ (only needed if regenerating `.glb` files via `scripts/generate_assets.py`)

### Run Locally
```bash
npm install
npm test
npm run dev
```
> **Note:** Mobile camera (`getUserMedia`) requires HTTPS (or `localhost`). To test on a physical phone over your local Wi-Fi, tunnel with `npx cloudflared tunnel --url http://localhost:5173` or use the live GitHub Pages HTTPS URL.
>
> Opening on desktop displays the **"Please open this on your phone"** screen with a live QR code. Append `?demo=1` only when previewing the 3D choreography in a desktop browser.

### Build & Deploy
```bash
npm run build
npm run deploy
```
`npm run deploy` builds `dist/` and pushes it cleanly to the `gh-pages` branch served over HTTPS by **GitHub Pages** (an optional Actions CI/CD template is also provided in `docs/github-pages-workflow.yml`).

---

## Printable QR Code & Size Recommendations

Generate high error-correction (`H` = 30% recovery) printable QR files with a 4-module quiet zone:
```bash
npm run qr -- https://prathameshpatelmumbai.github.io/AR-WEDDING-QRscanner/
```
Outputs `public/qr/wedding-qr-printable.png` (1200×1200 px) and `public/qr/wedding-qr-printable.svg`.

| Print Use Case | QR Matrix Width | Minimum White Quiet Zone | `config.json` `physicalWidthMeters` | Resulting Card Size |
| --- | --- | --- | --- | --- |
| Coaster / Table Tent | **5.0 cm** (Recommended) | 6 mm on all sides | `0.05` (default) | ~10.5 cm × 14.8 cm (Compact Invite) |
| Compact Invite Corner | 3.5 cm (Minimum) | 5 mm on all sides | `0.035` | ~10.5 cm × 14.8 cm (Compact Invite) |
| Reception Standee | 10.0 cm | 12 mm on all sides | `0.10` | ~10.5 cm × 14.8 cm (Compact Invite) |

**Printing tips:** Print on **matte uncoated cardstock** (300 GSM). Avoid glossy UV lamination over the QR itself, as specular glare reduces corner contrast under indoor lighting.

---

## Testing Checklist

- [ ] **QR Detection & Scale Lock:** Scan a 5 cm × 5 cm QR from ~30–40 cm away; verify the card appears in `< 2 s` and spans ~15 cm × 21 cm (3× the QR width).
- [ ] **Wrong QR Rejection:** Point camera at a random Wi-Fi/UPI QR; verify the `"Wrong QR code"` toast appears and the card does NOT trigger.
- [ ] **6DoF Translation & Orbit:** Move phone left/right/closer/farther and walk 180° around the table; verify the card & couple remain glued to the QR plane with no screen-center drifting.
- [ ] **Steep Tilt (up to 60°):** Tilt phone smoothly up to 60° off-normal; verify pose stays stable without planar flipping.
- [ ] **Fast Pan / Shake:** Pan rapidly across the QR and stop; verify One-Euro adaptive filter snaps swiftly then settles with `< 2 mm` jitter at 30 cm.
- [ ] **Persistent World Anchor (No QR Needed After Spawn):** Scan the QR once, then completely remove/cover the QR; verify the card, couple, and confetti finish playing smoothly in place. Turn the phone away from the spawned spot and verify the 3D scene leaves the screen, then turn back and verify it reappears at the exact spot. Tap **Rescan** to re-anchor at a new location.
- [ ] **Dim Light & Torch:** Test in dim evening light; verify low-light banner appears and Torch toggle works on Android Chrome.
- [ ] **Cross-Browser Mobile:** Verify portrait `100dvh` layout, audio unlock on first tap, mute toggle, replay button, and real-time 2-finger pinch resizing (`0.45×–2.40×`) on **iOS Safari 16+** and **Android Chrome**.
- [ ] **Desktop Fallback:** Open the URL on laptop/desktop; verify `"Please open this on your phone"` screen renders with scannable QR to the same URL.

---

## Known Limitations & Tuning Tips

1. **Camera FOV Calibration (`tracking.cameraFovDeg`):**
   - Browsers do not expose exact physical camera focal length via standard `getUserMedia`. Default `62°` matches typical modern iPhone/Android 1× wide rear lenses.
   - If the 3D card appears slightly too large/small or drifts slightly when orbiting at steep angles on a specific device, adjust `tracking.cameraFovDeg` in `public/config.json` between `58` and `68`.
2. **One-Euro Smoothing Tuning (`tracking.oneEuro`):**
   - **`minCutoff` (default `0.85`)**: Lower (`0.55–0.75`) removes more stationary micro-jitter; raise (`1.3–1.8`) if slight lag feels noticeable at rest.
   - **`beta` (default `14.0`)**: Raise (`22–32`) for ultra-snappy tracking during rapid hand movement; lower (`8–11`) for smoother cinematic pans.
   - **`rotationSlerpAlpha` (default `0.16`)**: Controls rotational damping when stationary.
3. **Steep Tilt Beyond ~65° or Strong Glare:**
   - Standard `jsQR` relies on detecting all three finder squares. Beyond ~65° oblique tilt or harsh reflections, detection rate drops; switching `tracking.mode` to `"mindar"` in `public/config.json` enables feature-point image tracking on a custom `.mind` target (`public/targets/wedding-card.mind`).
4. **iOS Safari Orientation Lock & Torch:**
   - iOS Safari ignores `screen.orientation.lock('portrait')` and does not expose `MediaTrackCapabilities.torch`; the UI hides the torch button cleanly when unsupported and displays a gentle rotate hint if held in landscape.
