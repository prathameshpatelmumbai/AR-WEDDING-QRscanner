# Wedding invitation WebAR

Live site: https://prathameshpatelmumbai.github.io/AR-WEDDING-QRscanner/

The default experience uses MindAR 1.2.5 image tracking. The invitation's photo-textured 3D cover comes from `3dmodelfiles/invitation_card.glb`, copied unchanged to `public/models/cover.glb`. Its 45:35 aspect ratio is preserved; it opens on the existing spine to reveal the wedding scene and jungle chapter.

## Use the invitation

1. Open the live link on a phone and allow camera access.
2. Point the AR camera at the invitation artwork, printed or displayed on another screen. The desktop page displays both the launch QR and the artwork.
3. Keep the artwork visible. Move slowly in good, even lighting; avoid reflections, motion blur and covering the artwork.
4. Pinch to resize, use two fingers to rotate, or select Replay / Rescan.

The QR opens the website. The artwork—not the QR—provides the image-tracking coordinate reference. Download it at `targets/wedding-card.jpg`. Printing at a different size scales the experience with the target. The supplied target is a rectified reconstruction of the original photograph; use the downloadable artwork for repeatable matching. The original physical card can differ in cropped edges, relief and lighting.

No browser tracker guarantees perfect fixation. This implementation follows the visible image target, hides the model after tracking loss, and resumes its animation after reacquisition. It does not claim markerless world tracking once the image is out of view. Decorative card bobbing and estimated world-position integration are disabled in the default mode.

The existing couple names, event details, couple cutout and jungle animation are retained. Customize them in `public/config.json`.

## Development and verification

```sh
npm ci
npm run dev
npm test
npm run build
```

Open `?demo=1` for a camera-free preview, or `?demo=1&step=page2` for the jungle. Desktop guests have a Preview in 3D link. The legacy QR tracker is available explicitly through `?tracker=qr&preview=mobile`; it is not the default.

Browser checks require `npx playwright install chromium`. With the development server on port 5173, run `node scripts/browser_checks.mjs`. Set `TEST_URL` to a production preview or deployed URL to test that build instead. Checks cover desktop artwork/QR, the loaded GLB, both chapters, camera-denial retry, actual MindAR matching against a synthetic camera stream, tracking loss/recovery and rescan. Screenshots are written to ignored `test-results/`. These checks do not replace physical Android/iPhone camera testing.

To regenerate tracking data after changing the artwork, run `node scripts/compile_target.mjs` while the development server is running. Commit both the JPG and generated `.mind` file together. The target is 1080 x 840, matching the 45:35 cover proportions.

## GitHub Pages

Run `npm run deploy` to build and publish a normal commit to the existing `gh-pages` branch. Repository Pages source is **Deploy from a branch**, `gh-pages`, root. The deploy script preserves branch history and never force-pushes. An optional Actions workflow template remains in `docs/github-pages-workflow.yml`; activating it requires a GitHub credential with workflow scope. Vite uses relative asset paths to support the repository subdirectory. The site requires HTTPS for camera access; GitHub Pages supplies it.

## Tracking implementation

The pinned MindAR browser distribution is bundled locally, with its license and compatibility notes in `src/vendor/mindar/`. The runtime loads when AR starts. The adapter converts the complete scene from metres to MindAR target units using `1 / cardWidthMeters`, retains lights/materials, and disposes the camera and resize listener on shutdown. Startup failures restore a retryable permission screen.

See `CREDITS.md` for asset attribution.
