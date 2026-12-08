/**
 * Lazy-loads OpenCV.js in the background without blocking startup or 60fps rendering.
 * Falls back cleanly if offline or blocked — poseEstimator uses its built-in
 * homography + Levenberg-Marquardt PnP solver until/unless cv.solvePnP is ready.
 */

let loadPromise = null;
let loadedCv = null;

const OPENCV_CDN_URLS = [
  'https://docs.opencv.org/4.9.0/opencv.js',
  'https://cdn.jsdelivr.net/npm/@techstark/opencv-js@4.9.0-release.2/dist/opencv.js',
];

export function getLoadedOpenCV() {
  if (loadedCv && typeof loadedCv.solvePnP === 'function') {
    return loadedCv;
  }
  if (typeof window !== 'undefined' && window.cv && typeof window.cv.solvePnP === 'function') {
    loadedCv = window.cv;
    return loadedCv;
  }
  return null;
}

export function loadOpenCVAsync(timeoutMs = 15000) {
  if (getLoadedOpenCV()) {
    return Promise.resolve(loadedCv);
  }
  if (loadPromise) {
    return loadPromise;
  }

  loadPromise = (async () => {
    for (const url of OPENCV_CDN_URLS) {
      try {
        const cv = await injectScriptWithTimeout(url, timeoutMs);
        if (cv && typeof cv.solvePnP === 'function') {
          loadedCv = cv;
          return cv;
        }
      } catch {
        // Try next mirror or stay on pure-JS planar PnP solver
      }
    }
    return null;
  })();

  return loadPromise;
}

function injectScriptWithTimeout(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new Error('No document'));
      return;
    }

    const script = document.createElement('script');
    script.async = true;
    script.src = url;

    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        script.remove();
        reject(new Error(`OpenCV load timeout: ${url}`));
      }
    }, timeoutMs);

    const finishCheck = () => {
      const checkReady = () => {
        if (done) return;
        const cv = window.cv;
        if (cv && typeof cv.solvePnP === 'function') {
          done = true;
          clearTimeout(timer);
          resolve(cv);
        } else if (cv && typeof cv.onRuntimeInitialized === 'undefined') {
          cv.onRuntimeInitialized = () => {
            if (!done) {
              done = true;
              clearTimeout(timer);
              resolve(window.cv);
            }
          };
        } else {
          setTimeout(checkReady, 50);
        }
      };
      checkReady();
    };

    script.onload = finishCheck;
    script.onerror = () => {
      if (!done) {
        done = true;
        clearTimeout(timer);
        reject(new Error(`OpenCV script error: ${url}`));
      }
    };

    document.head.appendChild(script);
  });
}
