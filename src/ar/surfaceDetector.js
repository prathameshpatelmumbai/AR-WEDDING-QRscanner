import * as THREE from 'three';

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const ORIGIN_VEC = new THREE.Vector3(0, 0, 0);
const _camFwd = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _awayXZ = new THREE.Vector3();
const _localX = new THREE.Vector3();
const _localY = new THREE.Vector3();
const _basisMat = new THREE.Matrix4();

/**
 * Compute world-space flat horizontal plane pose directly ahead of the phone camera.
 * Uses true ray-plane intersection when surfaceHeightMeters/surfaceY + cameraWorldPos are supplied,
 * so the reticle naturally shrinks in 3D perspective when aiming far and grows large when close.
 * Preserves numeric distanceMeters signature for backwards compatibility.
 */
export function computeHorizontalSurfacePose(
  cameraWorldQuat,
  distanceOrOptions = 0.36,
  hasGyro = true,
  fallbackTiltRad = -0.78
) {
  _camFwd.set(0, 0, -1).applyQuaternion(cameraWorldQuat).normalize();
  _camUp.set(0, 1, 0).applyQuaternion(cameraWorldQuat).normalize();

  const opts =
    typeof distanceOrOptions === 'object' && distanceOrOptions !== null
      ? distanceOrOptions
      : { hitDistanceMeters: distanceOrOptions };

  const minDistance = opts.minDistance ?? 0.24;
  const maxDistance = opts.maxDistance ?? 1.15;
  const camOrigin = opts.cameraWorldPos || ORIGIN_VEC;
  const rawDownDot = -_camFwd.y;

  let dist;
  if (hasGyro && (opts.surfaceY != null || opts.surfaceHeightMeters != null)) {
    const planeY = opts.surfaceY != null ? opts.surfaceY : -Math.abs(opts.surfaceHeightMeters);
    const heightAbovePlane = Math.max(0.12, camOrigin.y - planeY);
    const effDown = Math.max(0.16, rawDownDot);
    dist = THREE.MathUtils.clamp(heightAbovePlane / effDown, minDistance, maxDistance);
  } else {
    dist = THREE.MathUtils.clamp(opts.hitDistanceMeters ?? 0.36, minDistance, maxDistance);
  }

  // Project along camera optical ray from live 3D camera origin onto the horizontal plane
  const position = camOrigin.clone().addScaledVector(_camFwd, dist);

  if (!hasGyro) {
    const tiltQuat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(fallbackTiltRad, 0, 0, 'YXZ')
    );
    const quaternion = cameraWorldQuat.clone().multiply(tiltQuat).normalize();
    return {
      position,
      quaternion,
      downDot: Math.abs(Math.sin(fallbackTiltRad)),
      hitDistance: dist,
    };
  }

  const downDot = rawDownDot;

  // Singularity-free horizontal away vector across [0 deg horizon -> -90 deg top-down]
  _awayXZ.set(_camFwd.x + _camUp.x, 0, _camFwd.z + _camUp.z);
  if (_awayXZ.lengthSq() < 1e-5) {
    _awayXZ.set(0, 0, -1);
  } else {
    _awayXZ.normalize();
  }

  _localX.crossVectors(_awayXZ, WORLD_UP);
  if (_localX.lengthSq() < 1e-5) {
    _localX.set(1, 0, 0);
  } else {
    _localX.normalize();
  }
  _localY.crossVectors(WORLD_UP, _localX).normalize();

  _basisMat.makeBasis(_localX, _localY, WORLD_UP);
  const quaternion = new THREE.Quaternion().setFromRotationMatrix(_basisMat).normalize();

  return { position, quaternion, downDot, hitDistance: dist };
}

/**
 * Multi-signal geometric flat-surface detector (tables, beds, glass, books, cards).
 * Inspects a 64x64 center ROI aligned with the 2D square borderline across 4 quadrants:
 *  1. Lighting & obstruction guard (prevents dark/covered/blown-out lock without rejecting glass)
 *  2. Camera steadiness & gyro angular rate gate
 *  3. Quadrant flow planar coherence (rejects multi-depth foreground/background split edges)
 */
export class SurfaceDetector {
  constructor() {
    this.patchSize = 64;
    this.canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    if (this.canvas) {
      this.canvas.width = this.patchSize;
      this.canvas.height = this.patchSize;
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    } else {
      this.ctx = null;
    }

    this.prevLuma = null;
    this.currLuma = new Uint8Array(this.patchSize * this.patchSize);
    this.confidence = 0;
    this.isLocked = false;
    this.lastSampleMs = 0;
    this.prevGyroQuat = new THREE.Quaternion();
    this.hasPrevGyro = false;
    this.emaDispersion = 0;
    this.hasDispersion = false;
    this.lastResult = {
      ready: false,
      confidence: 0,
      reason: 'scanning',
      downDot: 0.7,
      meanLuma: 120,
      motionDelta: 0,
      planarDispersion: 0,
      scaleFactor: 1.0,
      meanShiftPx: 0,
    };
  }

  reset() {
    this.prevLuma = null;
    this.confidence = 0;
    this.isLocked = false;
    this.lastSampleMs = 0;
    this.hasPrevGyro = false;
    this.emaDispersion = 0;
    this.hasDispersion = false;
    this.lastResult = {
      ready: false,
      confidence: 0,
      reason: 'scanning',
      downDot: 0.7,
      meanLuma: 120,
      motionDelta: 0,
      planarDispersion: 0,
      scaleFactor: 1.0,
      meanShiftPx: 0,
    };
  }

  /**
   * Compute quadrant optical shifts & fit an isotropic planar similarity model
   * (dx = u0 + s*(x - cx), dy = v0 + s*(y - cy)) so genuine approach/retreat zooming
   * yields radial looming scale without false uneven rejections, while split 3D depths fail.
   */
  _measurePlanarCoherence(prev, curr, w) {
    const quadCenters = [
      [18, 18],
      [46, 18],
      [18, 46],
      [46, 46],
    ];
    const shifts = [];
    const blockR = 6;
    const search = 4;

    for (const [cx, cy] of quadCenters) {
      let gradEnergy = 0;
      for (let y = cy - blockR; y <= cy + blockR; y += 2) {
        const row = y * w;
        for (let x = cx - blockR; x <= cx + blockR; x += 2) {
          gradEnergy += Math.abs(prev[row + x + 1] - prev[row + x - 1]) +
            Math.abs(prev[(y + 1) * w + x] - prev[(y - 1) * w + x]);
        }
      }
      const avgGrad = gradEnergy / 49;
      if (avgGrad < 5.0) continue;

      let bestDx = 0;
      let bestDy = 0;
      let bestSad = Infinity;
      let zeroSad = 0;

      for (let dy = -search; dy <= search; dy++) {
        for (let dx = -search; dx <= search; dx++) {
          let sad = 0;
          for (let by = -blockR; by <= blockR; by += 2) {
            const row1 = (cy + by) * w;
            const row2 = (cy + by + dy) * w;
            for (let bx = -blockR; bx <= blockR; bx += 2) {
              sad += Math.abs(prev[row1 + cx + bx] - curr[row2 + cx + bx + dx]);
            }
          }
          if (dx === 0 && dy === 0) zeroSad = sad;
          if (sad < bestSad) {
            bestSad = sad;
            bestDx = dx;
            bestDy = dy;
          }
        }
      }

      if (bestSad < zeroSad * 0.96 || zeroSad - bestSad > 20) {
        shifts.push([cx, cy, bestDx, bestDy]);
      }
    }

    if (shifts.length < 2) {
      return { dispersion: 0, scaleFactor: 1.0, meanShiftPx: 0 };
    }

    let meanDx = 0;
    let meanDy = 0;
    for (const [, , dx, dy] of shifts) {
      meanDx += dx;
      meanDy += dy;
    }
    meanDx /= shifts.length;
    meanDy /= shifts.length;

    const half = w * 0.5;
    let scaleNum = 0;
    let scaleDen = 0;
    for (const [qx, qy, dx, dy] of shifts) {
      const ox = qx - half;
      const oy = qy - half;
      scaleNum += ox * (dx - meanDx) + oy * (dy - meanDy);
      scaleDen += ox * ox + oy * oy;
    }

    const slope =
      shifts.length >= 3 && scaleDen > 1e-3
        ? THREE.MathUtils.clamp(scaleNum / scaleDen, -0.14, 0.14)
        : 0;
    const scaleFactor = THREE.MathUtils.clamp(1 + slope, 0.88, 1.14);

    let maxDev = 0;
    for (const [qx, qy, dx, dy] of shifts) {
      const predDx = meanDx + slope * (qx - half);
      const predDy = meanDy + slope * (qy - half);
      const d = Math.hypot(dx - predDx, dy - predDy);
      if (d > maxDev) maxDev = d;
    }

    return {
      dispersion: maxDev,
      scaleFactor,
      meanShiftPx: Math.hypot(meanDx, meanDy),
    };
  }

  /**
   * Detect cliff edges / table-to-floor drop-offs & sharp multi-surface split inside the square ROI
   * by checking quadrant luminance continuity and variance balance (supports glass & printed books).
   */
  _measureQuadBalance(buf, w) {
    const qMeans = [];
    const qStds = [];
    const half = w >> 1;

    for (let qy = 0; qy < 2; qy++) {
      for (let qx = 0; qx < 2; qx++) {
        const y0 = qy * half + 4;
        const y1 = (qy + 1) * half - 4;
        const x0 = qx * half + 4;
        const x1 = (qx + 1) * half - 4;
        let s = 0;
        let s2 = 0;
        let cnt = 0;
        for (let y = y0; y < y1; y++) {
          const row = y * w;
          for (let x = x0; x < x1; x++) {
            const v = buf[row + x];
            s += v;
            s2 += v * v;
            cnt++;
          }
        }
        const m = s / Math.max(1, cnt);
        qMeans.push(m);
        qStds.push(Math.sqrt(Math.max(0, s2 / Math.max(1, cnt) - m * m)));
      }
    }

    const minM = Math.min(...qMeans);
    const maxM = Math.max(...qMeans);
    const minS = Math.min(...qStds);
    const maxS = Math.max(...qStds);

    const meanJump = maxM - minM;
    const stdRatio = maxS / Math.max(4, minS);
    return { meanJump, stdRatio };
  }

  analyzeLumaBuffer(lumaArr, { cameraWorldQuat, hasGyro = false, downDot = 0.7 } = {}, dtMs = 65) {
    const n = this.currLuma.length;
    this.currLuma.set(lumaArr);

    let sum = 0;
    let sumSq = 0;
    let diffSum = 0;

    for (let i = 0; i < n; i++) {
      const y = this.currLuma[i];
      sum += y;
      sumSq += y * y;
      if (this.prevLuma) {
        diffSum += Math.abs(y - this.prevLuma[i]);
      }
    }

    const meanLuma = sum / n;
    const stdLuma = Math.sqrt(Math.max(0, sumSq / n - meanLuma * meanLuma));
    const motionDelta = this.prevLuma ? diffSum / n : 3;
    const quadBalance = this._measureQuadBalance(this.currLuma, this.patchSize);

    let planarDispersion = 0;
    let scaleFactor = 1.0;
    let meanShiftPx = 0;
    if (this.prevLuma) {
      const coh = this._measurePlanarCoherence(this.prevLuma, this.currLuma, this.patchSize);
      planarDispersion = coh.dispersion;
      scaleFactor = coh.scaleFactor;
      meanShiftPx = coh.meanShiftPx;
      this.emaDispersion = this.hasDispersion
        ? this.emaDispersion * 0.5 + planarDispersion * 0.5
        : planarDispersion;
      this.hasDispersion = true;
    } else {
      this.prevLuma = new Uint8Array(n);
    }
    this.prevLuma.set(this.currLuma);

    return this._evaluateSignals(
      {
        meanLuma,
        stdLuma,
        motionDelta,
        planarDispersion: this.emaDispersion,
        scaleFactor,
        meanShiftPx,
        meanJump: quadBalance.meanJump,
        stdRatio: quadBalance.stdRatio,
        cameraWorldQuat,
        hasGyro,
        downDot,
      },
      dtMs
    );
  }

  _evaluateSignals(
    {
      meanLuma,
      stdLuma,
      motionDelta,
      planarDispersion,
      scaleFactor = 1.0,
      meanShiftPx = 0,
      meanJump = 0,
      stdRatio = 1,
      cameraWorldQuat,
      hasGyro,
      downDot,
    },
    dtMs
  ) {
    let gyroSpeedRadSec = 0;
    if (hasGyro && cameraWorldQuat) {
      if (this.hasPrevGyro && dtMs > 0) {
        const ang = cameraWorldQuat.angleTo(this.prevGyroQuat);
        gyroSpeedRadSec = ang / (dtMs * 0.001);
      }
      this.prevGyroQuat.copy(cameraWorldQuat);
      this.hasPrevGyro = true;
    }

    // Lighting gate rejects covered/pitch-black lenses while cleanly allowing transparent glass or white tables
    const lightingOk = meanLuma >= 14 && !(stdLuma < 1.1 && meanLuma < 24);
    const tiltOk = !hasGyro || downDot >= 0.26;
    const maxMotion = hasGyro ? 8.8 : 7.0;
    const steadyOk = motionDelta < maxMotion && gyroSpeedRadSec < 0.52;
    const planarOk = planarDispersion < 1.95;
    // Reject sharp edge-of-table / abyss split when half of square differs drastically in both bright & texture
    const surfaceContinuous = !(meanJump > 50 && stdRatio > 3.2);

    const dtSec = dtMs * 0.001;
    let reason = 'scanning';

    if (!lightingOk) {
      this.confidence = Math.max(0, this.confidence - dtSec * 1.4);
      reason = 'dark';
    } else if (!tiltOk) {
      this.confidence = Math.max(0, this.confidence - dtSec * 1.8);
      reason = 'tilt';
    } else if (!surfaceContinuous) {
      this.confidence = Math.max(0, this.confidence - dtSec * 0.9);
      reason = 'edge';
    } else if (!planarOk && gyroSpeedRadSec < 0.65) {
      this.confidence = Math.max(0, this.confidence - dtSec * 0.85);
      reason = 'uneven';
    } else if (!steadyOk) {
      const bleed = this.isLocked ? 0.5 : 0.95;
      this.confidence = Math.max(0, this.confidence - dtSec * bleed);
      reason = 'moving';
    } else {
      // Verified coherent steady flat surface ramps 0 -> 1 cleanly in ~0.7s
      this.confidence = Math.min(1, this.confidence + dtSec * 1.45);
    }

    if (!this.isLocked && this.confidence >= 0.98) {
      this.isLocked = true;
    } else if (
      this.isLocked &&
      (!lightingOk || (hasGyro && downDot < 0.08) || this.confidence < 0.25)
    ) {
      this.isLocked = false;
    }

    if (this.isLocked) {
      reason = 'ready';
    }

    this.lastResult = {
      ready: this.isLocked,
      confidence: this.confidence,
      reason,
      downDot,
      meanLuma,
      motionDelta,
      planarDispersion,
      scaleFactor,
      meanShiftPx,
      dtSec,
    };
    return this.lastResult;
  }

  analyze(videoEl, { cameraWorldQuat, hasGyro = false, downDot = 0.7 } = {}, nowMs = performance.now()) {
    const dtMs = this.lastSampleMs > 0 ? Math.min(200, nowMs - this.lastSampleMs) : 65;
    if (nowMs - this.lastSampleMs < 62 && this.lastSampleMs > 0) {
      return this.lastResult;
    }
    this.lastSampleMs = nowMs;

    if (this.ctx && videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
      const vw = videoEl.videoWidth;
      const vh = videoEl.videoHeight;
      const roiSpan = Math.round(Math.min(vw, vh) * 0.48);
      const sx = Math.max(0, Math.floor((vw - roiSpan) * 0.5));
      const sy = Math.max(0, Math.floor((vh - roiSpan) * 0.5));

      this.ctx.drawImage(videoEl, sx, sy, roiSpan, roiSpan, 0, 0, this.patchSize, this.patchSize);
      const rgba = this.ctx.getImageData(0, 0, this.patchSize, this.patchSize).data;

      const buf = new Uint8Array(this.patchSize * this.patchSize);
      for (let i = 0, p = 0; i < buf.length; i++, p += 4) {
        buf[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
      }
      return this.analyzeLumaBuffer(buf, { cameraWorldQuat, hasGyro, downDot }, dtMs);
    }

    return this._evaluateSignals(
      {
        meanLuma: 128,
        stdLuma: 18,
        motionDelta: 2,
        planarDispersion: 0,
        cameraWorldQuat,
        hasGyro,
        downDot,
      },
      dtMs
    );
  }
}

/**
 * Estimates continuous metric distance from camera to the active horizontal flat plane
 * using QR calibration, ray-plane foreshortening (h / downDot), visual radial looming,
 * and optional linear-acceleration optical parallax.
 */
export class SurfacePlaneEstimator {
  constructor({
    defaultHeightMeters = 0.42,
    minHeightMeters = 0.22,
    maxHeightMeters = 0.72,
    minHitDistance = 0.30,
    maxHitDistance = 0.85,
  } = {}) {
    this.defaultHeightMeters = defaultHeightMeters;
    this.minHeightMeters = minHeightMeters;
    this.maxHeightMeters = maxHeightMeters;
    this.minHitDistance = minHitDistance;
    this.maxHitDistance = maxHitDistance;

    this.surfaceY = -defaultHeightMeters;
    this.planeHeightMeters = defaultHeightMeters;
    this.lastHitDistance = defaultHeightMeters;
    this._qrWorldTmp = new THREE.Vector3();
  }

  reset(heightMeters = this.defaultHeightMeters) {
    const h = THREE.MathUtils.clamp(heightMeters, this.minHeightMeters, this.maxHeightMeters);
    this.surfaceY = -h;
    this.planeHeightMeters = h;
    this.lastHitDistance = THREE.MathUtils.clamp(h, this.minHitDistance, this.maxHitDistance);
  }

  calibrateFromQRPose(qrCamPos, cameraWorldQuat = null) {
    if (!qrCamPos) {
      this.reset();
      return this.planeHeightMeters;
    }
    this._qrWorldTmp.copy(qrCamPos);
    if (cameraWorldQuat) {
      this._qrWorldTmp.applyQuaternion(cameraWorldQuat);
    }
    const verticalDrop = -this._qrWorldTmp.y;
    const h =
      verticalDrop >= 0.20
        ? THREE.MathUtils.clamp(verticalDrop, this.minHeightMeters, 0.68)
        : THREE.MathUtils.clamp(qrCamPos.length() * 1.1, 0.36, 0.58);

    this.surfaceY = -h;
    this.planeHeightMeters = h;
    this.lastHitDistance = THREE.MathUtils.clamp(qrCamPos.length(), this.minHitDistance, this.maxHitDistance);
    return h;
  }

  update({
    downDot = 0.7,
    hasGyro = true,
    cameraWorldPos = null,
    scaleFactor = 1.0,
    vioScaleFactor = 1.0,
    meanShiftPx = 0,
    focalPx = 420,
    linearSpeedMps = 0,
    reason = 'scanning',
    dtSec = 0.033,
  } = {}) {
    const camY = cameraWorldPos ? cameraWorldPos.y : 0;
    let clearance = THREE.MathUtils.clamp(
      camY - this.surfaceY,
      this.minHeightMeters,
      this.maxHeightMeters
    );

    const surfaceUsable = reason !== 'dark' && reason !== 'edge' && reason !== 'tilt';
    if (surfaceUsable) {
      // 1. Visual looming expansion (>1 = moving closer -> shrink clearance; <1 = pulling back -> grow clearance)
      const looming =
        Math.abs(scaleFactor - 1.0) >= Math.abs(vioScaleFactor - 1.0)
          ? scaleFactor
          : vioScaleFactor;
      if (Math.abs(looming - 1.0) > 0.004 && Math.abs(looming - 1.0) < 0.14) {
        const dampedLoom = 1.0 + (looming - 1.0) * 0.65;
        clearance = THREE.MathUtils.clamp(
          clearance / THREE.MathUtils.clamp(dampedLoom, 0.91, 1.09),
          this.minHeightMeters,
          this.maxHeightMeters
        );
      }

      // 2. Bounded inertial-optical depth blend when genuine translation coincides with planar flow
      if (
        linearSpeedMps > 0.06 &&
        linearSpeedMps < 0.85 &&
        meanShiftPx > 0.35 &&
        focalPx > 60 &&
        dtSec > 0
      ) {
        const flowRadPerSec = meanShiftPx / focalPx / Math.max(0.016, dtSec);
        if (flowRadPerSec >= 0.05 && flowRadPerSec <= 2.2) {
          const metricDist = THREE.MathUtils.clamp(
            linearSpeedMps / flowRadPerSec,
            this.minHitDistance,
            this.maxHitDistance
          );
          const obsHeight = THREE.MathUtils.clamp(
            metricDist * Math.max(0.25, downDot),
            this.minHeightMeters,
            this.maxHeightMeters
          );
          clearance = clearance * 0.93 + obsHeight * 0.07;
        }
      }
    }

    this.surfaceY = camY - clearance;
    this.planeHeightMeters = clearance;

    const effDown = hasGyro ? Math.max(0.16, downDot) : Math.max(0.35, downDot);
    const targetHit = THREE.MathUtils.clamp(
      clearance / effDown,
      this.minHitDistance,
      this.maxHitDistance
    );
    this.lastHitDistance = this.lastHitDistance * 0.62 + targetHit * 0.38;

    return {
      planeHeightMeters: this.planeHeightMeters,
      surfaceY: this.surfaceY,
      hitDistance: this.lastHitDistance,
    };
  }
}
