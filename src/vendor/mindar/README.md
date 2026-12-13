# MindAR browser distribution

Vendored from mind-ar 1.2.5 (https://github.com/hiukim/mind-ar-js), MIT licensed; see LICENSE. Embedded TensorFlow license notices are retained.

Local compatibility fixes in mindar-image-three.prod.js:
- Use Three.js outputColorSpace instead of the removed sRGBEncoding export.
- Retain and guard the resize listener so the adapter can remove it on teardown.
- Propagate asynchronous AR startup failures instead of leaving a pending Promise.

The browser-only controller uses globalThis.fetch instead of the unreachable Node node-fetch require, allowing Vite dependency scanning without a Node polyfill.

mindar-image.prod.js exposes the target compiler for scripts/compile_target.mjs. The production runtime is dynamically bundled only when the guest starts AR.
