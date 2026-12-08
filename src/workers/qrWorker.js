import jsQR from 'jsqr';

/**
 * Normalize URL for robust self-URL verification across trailing slashes / index.html / query flags.
 */
function normalizeUrlForMatch(raw, mode = 'origin-path') {
  try {
    const u = new URL(raw);
    const cleanPath = u.pathname
      .replace(/\/index\.html$/i, '')
      .replace(/\/+$/, '');
    if (mode === 'exact-url') {
      return `${u.origin}${cleanPath}${u.search}`;
    }
    return `${u.origin}${cleanPath}`.toLowerCase();
  } catch {
    return String(raw || '').trim().replace(/\/+$/, '').toLowerCase();
  }
}

/**
 * Estimate average frame luminance (0..255) quickly by sampling every 16th pixel.
 */
function estimateLuma(data) {
  let sum = 0;
  let count = 0;
  for (let i = 0; i < data.length; i += 64) {
    // Rec. 601 fast luma
    sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    count += 1;
  }
  return count > 0 ? sum / count : 128;
}

self.onmessage = (event) => {
  const {
    buffer,
    width,
    height,
    expectedUrl,
    validationMode = 'origin-path',
    attemptInvert = false,
  } = event.data;

  const t0 = performance.now();
  const pixels = new Uint8ClampedArray(buffer);
  const avgLuma = estimateLuma(pixels);

  const code = jsQR(pixels, width, height, {
    inversionAttempts: attemptInvert ? 'attemptBoth' : 'dontInvert',
  });

  const detectMs = performance.now() - t0;

  if (!code || !code.location) {
    self.postMessage({
      found: false,
      urlMatched: false,
      avgLuma,
      detectMs,
    });
    return;
  }

  let urlMatched = true;
  if (validationMode !== 'any-for-dev' && expectedUrl) {
    const actualNorm = normalizeUrlForMatch(code.data, validationMode);
    const expectedNorm = normalizeUrlForMatch(expectedUrl, validationMode);
    urlMatched = actualNorm === expectedNorm;
  }

  const loc = code.location;
  self.postMessage({
    found: true,
    urlMatched,
    payload: code.data,
    avgLuma,
    detectMs,
    corners: {
      topLeft: loc.topLeftCorner,
      topRight: loc.topRightCorner,
      bottomRight: loc.bottomRightCorner,
      bottomLeft: loc.bottomLeftCorner,
    },
  });
};
