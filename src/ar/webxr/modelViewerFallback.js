const MODEL_VIEWER_CDN_URL =
  'https://ajax.googleapis.com/ajax/libs/model-viewer/4.0.0/model-viewer.min.js';

let scriptPromise = null;

/**
 * Lazily load Google's <model-viewer> custom element only on browsers without WebXR AR
 * (e.g., iOS Safari for AR Quick Look, or desktop previews).
 */
export function ensureModelViewerLoaded() {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (customElements.get('model-viewer')) return Promise.resolve(true);
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise((resolve) => {
    const script = document.createElement('script');
    script.type = 'module';
    script.src = MODEL_VIEWER_CDN_URL;
    script.onload = () => resolve(Boolean(customElements.get('model-viewer')));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });

  return scriptPromise;
}
