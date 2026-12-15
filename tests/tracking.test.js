import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import {
  cameraPoseToWorldAnchor,
  computeCameraIntrinsics,
  computeCoverCameraParams,
  cvPoseToThreePose,
  solvePlanarPnPJS,
} from '../src/ar/poseEstimator.js';
import { PoseSmoother } from '../src/ar/oneEuroFilter.js';
import { AR_STATES, InvitationStateMachine } from '../src/ar/stateMachine.js';
import {
  SurfaceDetector,
  SurfacePlaneEstimator,
  computeHorizontalSurfacePose,
} from '../src/ar/surfaceDetector.js';
import { PinchZoomController } from '../src/ui/pinchZoom.js';
import { WorldOrientationTracker } from '../src/ar/gyroTracker.js';
import { VisualMotionTracker } from '../src/ar/visualMotionTracker.js';
import { JungleScene } from '../src/ar/jungleScene.js';

/**
 * Helper: project 4 QR object corners using a ground-truth Three.js camera pose
 * to synthetic video pixel coordinates for pose recovery verification.
 */
function projectSyntheticQRCorners(truePosThree, trueQuatThree, qrSizeMeters, intrinsics) {
  const half = qrSizeMeters * 0.5;
  const localPts = [
    new THREE.Vector3(-half, half, 0),  // topLeft
    new THREE.Vector3(half, half, 0),   // topRight
    new THREE.Vector3(half, -half, 0),  // bottomRight
    new THREE.Vector3(-half, -half, 0), // bottomLeft
  ];

  const pixelPts = localPts.map((pt) => {
    const pThree = pt.clone().applyQuaternion(trueQuatThree).add(truePosThree);
    // Three.js camera (+X right, +Y up, -Z forward) -> OpenCV (+X right, +Y down, +Z forward)
    const xCv = pThree.x;
    const yCv = -pThree.y;
    const zCv = -pThree.z;
    return {
      x: intrinsics.fx * (xCv / zCv) + intrinsics.cx,
      y: intrinsics.fy * (yCv / zCv) + intrinsics.cy,
    };
  });

  return {
    topLeft: pixelPts[0],
    topRight: pixelPts[1],
    bottomRight: pixelPts[2],
    bottomLeft: pixelPts[3],
  };
}

describe('6DoF QR Pose Estimation & Camera Projection', () => {
  const intrinsics = computeCameraIntrinsics(720, 1280, 62);
  const qrSize = 0.05; // 5 cm

  it('recovers exact head-on 6DoF pose to sub-millimeter precision', () => {
    const truePos = new THREE.Vector3(0.02, -0.01, -0.35);
    const trueQuat = new THREE.Quaternion();
    const corners = projectSyntheticQRCorners(truePos, trueQuat, qrSize, intrinsics);

    const solved = solvePlanarPnPJS(corners, qrSize, intrinsics);
    expect(solved).not.toBeNull();
    expect(solved.rmse).toBeLessThan(0.1);

    const three = cvPoseToThreePose(solved.R_cv, solved.t_cv);
    expect(three.position.distanceTo(truePos)).toBeLessThan(0.001);
    expect(three.quaternion.angleTo(trueQuat)).toBeLessThan(0.01);
  });

  it('recovers steep 55-degree tilted QR pose cleanly without planar flip', () => {
    const truePos = new THREE.Vector3(-0.04, 0.03, -0.42);
    const trueQuat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(-0.96, 0.25, -0.18, 'XYZ') // ~55 deg tilt + yaw + roll
    );
    const corners = projectSyntheticQRCorners(truePos, trueQuat, qrSize, intrinsics);

    const solved = solvePlanarPnPJS(corners, qrSize, intrinsics);
    expect(solved).not.toBeNull();
    expect(solved.rmse).toBeLessThan(0.25);

    const three = cvPoseToThreePose(solved.R_cv, solved.t_cv);
    expect(three.position.distanceTo(truePos)).toBeLessThan(0.003);
    expect(three.quaternion.angleTo(trueQuat)).toBeLessThan(0.025);
  });

  it('prevents planar tilt flip near head-on view when prevPose is provided', () => {
    const prevTruePos = new THREE.Vector3(0.0, 0.0, -0.35);
    const prevTrueQuat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(0.10, -0.05, 0.0, 'XYZ') // slight ~6 deg tilt
    );
    const nextPos = new THREE.Vector3(0.002, -0.001, -0.35);
    const nextQuat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(0.11, -0.05, 0.01, 'XYZ')
    );
    const corners = projectSyntheticQRCorners(nextPos, nextQuat, qrSize, intrinsics);
    const solved = solvePlanarPnPJS(corners, qrSize, intrinsics, {
      position: prevTruePos,
      quaternion: prevTrueQuat,
    });
    expect(solved).not.toBeNull();
    const three = cvPoseToThreePose(solved.R_cv, solved.t_cv);
    expect(three.quaternion.angleTo(nextQuat)).toBeLessThan(0.03);
  });

  it('aligns Three.js PerspectiveCamera FOV identically to CSS object-fit: cover', () => {
    const vw = 720;
    const vh = 1280;
    const cw = 390;
    const ch = 844;
    const cover = computeCoverCameraParams(vw, vh, cw, ch, intrinsics);

    // Project a 3D point via Three.js camera and compare with CSS object-fit: cover pixel position
    const cam = new THREE.PerspectiveCamera(cover.fov, cover.aspect, 0.01, 10);
    const p3 = new THREE.Vector3(0.05, 0.08, -0.40);
    const ndcThree = p3.clone().project(cam);

    const uVideo = intrinsics.fx * (p3.x / -p3.z) + intrinsics.cx;
    const vVideo = intrinsics.fy * (-p3.y / -p3.z) + intrinsics.cy;
    const screenX = (uVideo - vw * 0.5) * cover.coverScale + cw * 0.5;
    const screenY = (vVideo - vh * 0.5) * cover.coverScale + ch * 0.5;

    const threeX = (ndcThree.x * 0.5 + 0.5) * cw;
    const threeY = (-ndcThree.y * 0.5 + 0.5) * ch;

    expect(Math.abs(threeX - screenX)).toBeLessThan(1e-4);
    expect(Math.abs(threeY - screenY)).toBeLessThan(1e-4);
  });
});

describe('One-Euro Pose Smoothing & Jitter Rejection', () => {
  it('suppresses stationary pixel jitter under 2mm at 30cm distance', () => {
    const intrinsics = computeCameraIntrinsics(720, 1280, 62);
    const qrSize = 0.05;
    const truePos = new THREE.Vector3(0, 0, -0.30);
    const trueQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.5, 0.1, 0));
    const baseCorners = projectSyntheticQRCorners(truePos, trueQuat, qrSize, intrinsics);

    const smoother = new PoseSmoother({ minCutoff: 1.2, beta: 14.0, slerpAlpha: 0.25 });
    let maxDev = 0;

    for (let f = 0; f < 40; f++) {
      const jitter = (idx) => Math.sin(f * 2.1 + idx) * 0.9; // +/-0.9px corner noise
      const noisy = {
        topLeft: { x: baseCorners.topLeft.x + jitter(0), y: baseCorners.topLeft.y + jitter(1) },
        topRight: { x: baseCorners.topRight.x + jitter(2), y: baseCorners.topRight.y + jitter(3) },
        bottomRight: { x: baseCorners.bottomRight.x + jitter(4), y: baseCorners.bottomRight.y + jitter(5) },
        bottomLeft: { x: baseCorners.bottomLeft.x + jitter(6), y: baseCorners.bottomLeft.y + jitter(7) },
      };
      const solved = solvePlanarPnPJS(noisy, qrSize, intrinsics);
      const three = cvPoseToThreePose(solved.R_cv, solved.t_cv);
      const res = smoother.update(f * 33, three.position, three.quaternion);
      if (f > 10) {
        maxDev = Math.max(maxDev, res.position.distanceTo(truePos));
      }
    }

    expect(maxDev).toBeLessThan(0.002); // < 2 mm equivalent at 30 cm!
  });
});

describe('Invitation State Machine', () => {
  const stepSeconds = (sm, totalSec, rotateDeg = 20.0) => {
    const step = 0.05;
    let remaining = totalSec;
    while (remaining > 1e-6) {
      const dt = Math.min(step, remaining);
      sm.update(dt, rotateDeg);
      remaining -= dt;
    }
  };

  it('progresses sequentially and resumes without resetting after LOST', () => {
    const sm = new InvitationStateMachine({
      cardGrowDurationSec: 1.0,
      cardOpenDurationSec: 1.0,
      coupleRiseDurationSec: 1.0,
      celebrationDurationSec: 2.0,
    });

    sm.onCameraReady();
    sm.startScanning();
    expect(sm.state).toBe(AR_STATES.SCANNING);

    sm.onTargetFound();
    expect(sm.state).toBe(AR_STATES.QR_FOUND);

    // Advance past qrFoundHold (0.18s) into CARD_GROW
    stepSeconds(sm, 0.2);
    expect(sm.state).toBe(AR_STATES.CARD_GROW);

    // Advance halfway through CARD_GROW
    stepSeconds(sm, 0.5);
    const snapMid = sm.getSnapshot();
    expect(snapMid.growProgress).toBeGreaterThan(0.45);
    expect(snapMid.growProgress).toBeLessThan(0.6);

    // Lose QR for 2 seconds -> state becomes LOST and progress freezes
    sm.onTargetLost();
    expect(sm.state).toBe(AR_STATES.LOST);
    stepSeconds(sm, 2.0);
    expect(sm.getSnapshot().growProgress).toBeCloseTo(snapMid.growProgress, 4);

    // Re-detect -> resumes seamlessly in CARD_GROW right where it left off!
    sm.onTargetFound();
    expect(sm.state).toBe(AR_STATES.CARD_GROW);

    // Finish sequence through CARD_OPEN -> COUPLE_RISE -> CELEBRATION -> ROTATE_LOOP
    stepSeconds(sm, 0.6);
    expect(sm.state).toBe(AR_STATES.CARD_OPEN);
    stepSeconds(sm, 1.1);
    expect(sm.state).toBe(AR_STATES.COUPLE_RISE);
    stepSeconds(sm, 1.1);
    expect(sm.state).toBe(AR_STATES.CELEBRATION);
    stepSeconds(sm, 2.1);
    expect(sm.state).toBe(AR_STATES.ROTATE_LOOP);

    const beforeSpin = sm.getSnapshot().coupleSpinAngleRad;
    stepSeconds(sm, 1.0, 20.0);
    const afterSpin = sm.getSnapshot().coupleSpinAngleRad;
    expect(THREE.MathUtils.radToDeg(afterSpin - beforeSpin)).toBeCloseTo(20.0, 2);
  });
});

describe('End-to-End QR Generation -> jsQR 4-Corner Detection -> 6DoF Pose', () => {
  it('decodes generated invitation QR and estimates accurate real-world Z depth', () => {
    const url = 'https://prathameshpatelmumbai.github.io/AR-WEDDING-QRscanner/';
    const qr = QRCode.create(url, { errorCorrectionLevel: 'H' });
    const n = qr.modules.size;
    const quiet = 6;
    const cellPx = 8;
    const imgW = 640;
    const imgH = 640;
    const qrSpanPx = n * cellPx;
    const offset = Math.floor((imgW - qrSpanPx) / 2);

    const rgba = new Uint8ClampedArray(imgW * imgH * 4);
    rgba.fill(255); // white background

    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!qr.modules.get(r, c)) continue;
        const x0 = offset + c * cellPx;
        const y0 = offset + r * cellPx;
        for (let dy = 0; dy < cellPx; dy++) {
          for (let dx = 0; dx < cellPx; dx++) {
            const idx = ((y0 + dy) * imgW + (x0 + dx)) * 4;
            rgba[idx] = 20;
            rgba[idx + 1] = 10;
            rgba[idx + 2] = 15;
            rgba[idx + 3] = 255;
          }
        }
      }
    }

    const decoded = jsQR(rgba, imgW, imgH, { inversionAttempts: 'dontInvert' });
    expect(decoded).not.toBeNull();
    expect(decoded.data).toBe(url);

    const intrinsics = computeCameraIntrinsics(imgW, imgH, 62);
    const qrWidthMeters = 0.05;
    const corners = {
      topLeft: decoded.location.topLeftCorner,
      topRight: decoded.location.topRightCorner,
      bottomRight: decoded.location.bottomRightCorner,
      bottomLeft: decoded.location.bottomLeftCorner,
    };

    const solved = solvePlanarPnPJS(corners, qrWidthMeters, intrinsics);
    expect(solved).not.toBeNull();
    expect(solved.rmse).toBeLessThan(2.5);

    const three = cvPoseToThreePose(solved.R_cv, solved.t_cv);
    // Expected Z distance = fx * physicalWidth / pixelWidth
    const expectedZ = -(intrinsics.fx * qrWidthMeters) / qrSpanPx;
    expect(Math.abs(three.position.z - expectedZ)).toBeLessThan(0.005);
    expect(Math.abs(three.position.x)).toBeLessThan(0.003);
    expect(Math.abs(three.position.y)).toBeLessThan(0.003);
    expect(quiet).toBeGreaterThan(0);
  });
});

describe('Persistent World-Space QR Anchor & Frustum Visibility', () => {
  it('stays fixed at spawned world spot and exits view when camera turns away', () => {
    const qrCamPos = new THREE.Vector3(0, 0, -0.35);
    const qrCamQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.5, 0, 0));
    const camSpawnQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.4, 0.6, 0, 'YXZ'));

    const anchor = cameraPoseToWorldAnchor(qrCamPos, qrCamQuat, camSpawnQuat);

    // 1. At spawn camera orientation, anchor projects straight to center (NDC ~ 0,0)
    const cam = new THREE.PerspectiveCamera(62, 390 / 844, 0.02, 20);
    cam.quaternion.copy(camSpawnQuat);
    cam.updateMatrixWorld();
    const ndcAtSpawn = anchor.position.clone().project(cam);
    expect(Math.abs(ndcAtSpawn.x)).toBeLessThan(1e-5);
    expect(Math.abs(ndcAtSpawn.y)).toBeLessThan(1e-5);
    expect(ndcAtSpawn.z).toBeLessThan(1);

    // 2. Camera turns 65 deg right away from spawned area -> anchor exits horizontal view (|NDC.x| > 1)
    const turnAway = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -1.15);
    cam.quaternion.copy(camSpawnQuat).premultiply(turnAway);
    cam.updateMatrixWorld();
    const ndcAway = anchor.position.clone().project(cam);
    expect(Math.abs(ndcAway.x)).toBeGreaterThan(1.0);

    // 3. Camera turns back to spawned area -> anchor returns to center right where spawned
    cam.quaternion.copy(camSpawnQuat);
    cam.updateMatrixWorld();
    const ndcBack = anchor.position.clone().project(cam);
    expect(Math.abs(ndcBack.x)).toBeLessThan(1e-5);
    expect(Math.abs(ndcBack.y)).toBeLessThan(1e-5);
  });
});

describe('Flat Surface Reticle, Tap Placement & 2-Finger Circular Rotation', () => {
  it('transitions SCANNING -> SURFACE_SCAN -> SURFACE_READY -> CARD_GROW on single confirmation', () => {
    const sm = new InvitationStateMachine();
    sm.onCameraReady();
    sm.startScanning();
    sm.enterSurfaceScan();
    expect(sm.state).toBe(AR_STATES.SURFACE_SCAN);
    expect(sm.getSnapshot().isSurfacePhase).toBe(true);
    expect(sm.getSnapshot().isVisible).toBe(false);

    sm.setSurfaceLocked(true);
    expect(sm.state).toBe(AR_STATES.SURFACE_READY);
    expect(sm.getSnapshot().isSurfaceReady).toBe(true);

    sm.confirmSurfacePlacement();
    expect(sm.state).toBe(AR_STATES.QR_FOUND);
    expect(sm.getSnapshot().isVisible).toBe(true);
    sm.update(0.1);
    sm.update(0.1);
    expect(sm.state).toBe(AR_STATES.CARD_GROW);
  });

  it('computes singularity-free horizontal plane pose from 45 deg down to 90 deg top-down', () => {
    // Tilted 45 deg down looking ahead along -Z
    const q45 = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 4, 0, 0, 'YXZ'));
    const p45 = computeHorizontalSurfacePose(q45, 0.36, true);
    expect(p45.downDot).toBeCloseTo(Math.SQRT1_2, 3);
    const localUp45 = new THREE.Vector3(0, 0, 1).applyQuaternion(p45.quaternion);
    expect(localUp45.y).toBeCloseTo(1.0, 4); // perpendicular +Z aligns straight world UP

    // Looking straight 90 deg top-down at table/book/glass
    const q90 = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0, 'YXZ'));
    const p90 = computeHorizontalSurfacePose(q90, 0.36, true);
    expect(p90.downDot).toBeCloseTo(1.0, 4);
    const localUp90 = new THREE.Vector3(0, 0, 1).applyQuaternion(p90.quaternion);
    expect(localUp90.y).toBeCloseTo(1.0, 4);

    // Non-gyro fallback centers on view ray with tilted tabletop angle
    const qId = new THREE.Quaternion();
    const pNoGyro = computeHorizontalSurfacePose(qId, 0.36, false);
    expect(pNoGyro.position.x).toBeCloseTo(0, 4);
    expect(pNoGyro.position.y).toBeCloseTo(0, 4);
    expect(pNoGyro.position.z).toBeCloseTo(-0.36, 4);
  });

  it('locks automatically on steady downward surface and rejects upward tilt', () => {
    const det = new SurfaceDetector();
    const qUp = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.6, 0, 0, 'YXZ'));
    const bad = det.analyze(null, { cameraWorldQuat: qUp, hasGyro: true, downDot: -0.5 }, 100);
    expect(bad.ready).toBe(false);
    expect(bad.reason).toBe('tilt');

    det.reset();
    const qDown = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.75, 0, 0, 'YXZ'));
    let res = null;
    for (let t = 100; t <= 900; t += 70) {
      res = det.analyze(null, { cameraWorldQuat: qDown, hasGyro: true, downDot: 0.68 }, t);
    }
    expect(res.ready).toBe(true);
    expect(res.reason).toBe('ready');
  });

  it('shrinks reticle in perspective on far rays and enlarges it on near rays via SurfacePlaneEstimator', () => {
    const est = new SurfacePlaneEstimator({ defaultHeightMeters: 0.5 });
    // QR rests 0.40 m down at ~55 deg tilt
    const qTilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.96, 0, 0, 'YXZ'));
    const qrLocalPos = new THREE.Vector3(0, 0, -0.45);
    const calibratedH = est.calibrateFromQRPose(qrLocalPos, qTilt);
    expect(calibratedH).toBeCloseTo(0.45 * Math.sin(0.96), 2);

    // Steep look down near table -> closer hit distance -> larger projected reticle on screen
    const qNear = new THREE.Quaternion().setFromEuler(new THREE.Euler(-1.35, 0, 0, 'YXZ'));
    const nearPose = computeHorizontalSurfacePose(
      qNear,
      { surfaceY: est.surfaceY, cameraWorldPos: new THREE.Vector3(0, 0, 0) },
      true
    );

    // Shallow aim further across table/floor -> larger hit distance -> smaller projected reticle on screen
    const qFar = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.28, 0, 0, 'YXZ'));
    const farPose = computeHorizontalSurfacePose(
      qFar,
      { surfaceY: est.surfaceY, cameraWorldPos: new THREE.Vector3(0, 0, 0) },
      true
    );

    expect(farPose.hitDistance).toBeGreaterThan(nearPose.hitDistance * 2.5);

    // Project a 0.22m square's width at near vs far pose in perspective camera
    const cam = new THREE.PerspectiveCamera(62, 390 / 844, 0.02, 20);
    cam.quaternion.copy(qNear);
    cam.updateMatrixWorld();
    const nearLeft = nearPose.position.clone().add(new THREE.Vector3(-0.11, 0, 0).applyQuaternion(nearPose.quaternion)).project(cam);
    const nearRight = nearPose.position.clone().add(new THREE.Vector3(0.11, 0, 0).applyQuaternion(nearPose.quaternion)).project(cam);
    const nearWidthNdc = Math.abs(nearRight.x - nearLeft.x);

    cam.quaternion.copy(qFar);
    cam.updateMatrixWorld();
    const farLeft = farPose.position.clone().add(new THREE.Vector3(-0.11, 0, 0).applyQuaternion(farPose.quaternion)).project(cam);
    const farRight = farPose.position.clone().add(new THREE.Vector3(0.11, 0, 0).applyQuaternion(farPose.quaternion)).project(cam);
    const farWidthNdc = Math.abs(farRight.x - farLeft.x);

    expect(nearWidthNdc).toBeGreaterThan(farWidthNdc * 2.5);

    // Visual looming (>1) shrinks clearance (closer), <1 expands clearance (farther)
    const hBefore = est.planeHeightMeters;
    for (let i = 0; i < 6; i++) {
      est.update({ downDot: 0.7, hasGyro: true, scaleFactor: 1.06, reason: 'scanning', dtSec: 0.05 });
    }
    const hCloser = est.planeHeightMeters;
    expect(hCloser).toBeLessThan(hBefore * 0.85);

    for (let i = 0; i < 12; i++) {
      est.update({ downDot: 0.7, hasGyro: true, scaleFactor: 0.93, reason: 'scanning', dtSec: 0.05 });
    }
    expect(est.planeHeightMeters).toBeGreaterThan(hCloser * 1.35);
  });

  it('supports simultaneous 2-finger pinch resize and circular rotation across -PI/+PI seam', () => {
    const origDoc = globalThis.document;
    globalThis.document = {
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    try {
      const ctrl = new PinchZoomController(null, { minScale: 0.45, maxScale: 2.4, rotationSensitivity: 1.0 });
      // Fingers rotating clockwise across PI -> -PI boundary (170 deg -> -170 deg = +20 deg CW)
      const a1 = (170 * Math.PI) / 180;
      const a2 = (-170 * Math.PI) / 180;
      ctrl.applyTouchDelta(
        [{ clientX: 0, clientY: 0 }, { clientX: Math.cos(a1) * 100, clientY: Math.sin(a1) * 100 }],
        [{ clientX: 0, clientY: 0 }, { clientX: Math.cos(a2) * 150, clientY: Math.sin(a2) * 150 }]
      );
      expect(ctrl.scale).toBeCloseTo(1.5, 2);
      // Clockwise screen (+20 deg dAngle) turns Three.js tabletop model clockwise (-20 deg around +Z)
      expect(THREE.MathUtils.radToDeg(ctrl.rotationRad)).toBeCloseTo(-20.0, 1);
      ctrl.dispose();
    } finally {
      globalThis.document = origDoc;
    }
  });
});

/**
 * Helper: render synthetic 3D scene dots with Gaussian splats onto a w x h luma buffer
 * for mathematical validation of optical flow pitch sign, fast motion range, and 3DoF translation.
 */
function renderSyntheticLumaScene(camPos, camQuat, w = 90, h = 160, fovDeg = 62) {
  const buf = new Uint8Array(w * h);
  buf.fill(90);

  const cam = new THREE.PerspectiveCamera(fovDeg, w / h, 0.02, 10);
  cam.position.copy(camPos);
  cam.quaternion.copy(camQuat);
  cam.updateMatrixWorld();

  // Deterministic grid of high-contrast 3D anchors lying on the Z = -0.40 plane
  const blobs = [];
  for (let gx = -5; gx <= 5; gx++) {
    for (let gy = -6; gy <= 6; gy++) {
      const p3 = new THREE.Vector3(gx * 0.08, gy * 0.08, -0.4);
      const ndc = p3.clone().project(cam);
      if (ndc.z < 1 && Math.abs(ndc.x) < 1.15 && Math.abs(ndc.y) < 1.15) {
        blobs.push({
          ux: (ndc.x * 0.5 + 0.5) * w,
          vy: (-ndc.y * 0.5 + 0.5) * h,
          amp: ((gx + gy) & 1) === 0 ? 130 : -75,
        });
      }
    }
  }

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let val = 100;
      for (let i = 0; i < blobs.length; i++) {
        const b = blobs[i];
        const dx = x - b.ux;
        const dy = y - b.vy;
        const d2 = dx * dx + dy * dy;
        if (d2 < 18) {
          val += b.amp * Math.exp(-d2 * 0.32);
        }
      }
      buf[y * w + x] = Math.max(0, Math.min(255, Math.round(val)));
    }
  }
  return buf;
}

describe('High-Accuracy VIO 6DoF Tracking, Low-Latency IMU & Planar Surface Verification', () => {
  it('tracks fast yaw/pitch turns with adaptive IMU SLERP & lead under < 2.5 deg lag', () => {
    const tracker = new WorldOrientationTracker();
    // Simulate rapid 180 deg/s rotation (3.6 deg per 20ms frame) across 8 frames
    for (let i = 0; i <= 8; i++) {
      tracker.feedOrientation(i * 3.6, 55, 0, 0, i * 20);
    }
    const qSmooth = tracker.getCameraQuaternion(new THREE.Quaternion(), 8 * 20 + 8);
    const angleDiffDeg = THREE.MathUtils.radToDeg(qSmooth.angleTo(tracker.rawQuat));
    expect(angleDiffDeg).toBeLessThan(2.5);
  });

  it('samples a camera frame only once, and samples it again after a session reset', () => {
    const tracker = new VisualMotionTracker();
    let frame = 1;
    let reads = 0;
    const video = {
      readyState: 2, videoWidth: 90, videoHeight: 160,
      getVideoPlaybackQuality: () => ({ totalVideoFrames: frame }),
    };
    tracker.ctx = {
      drawImage() { reads++; },
      getImageData: () => ({ data: new Uint8ClampedArray(90 * 160 * 4) }),
    };
    tracker.trackFrame(video, {}, 100);
    tracker.trackFrame(video, {}, 140);
    expect(reads).toBe(1);
    frame++;
    tracker.trackFrame(video, {}, 150);
    expect(reads).toBe(2);
    tracker.reset();
    tracker.trackFrame(video, {}, 190);
    expect(reads).toBe(3);
  });

  it('recovers fast non-gyro rotation (+pitch sign & large 12px/frame step) via pyramidal optical flow', () => {
    const vio = new VisualMotionTracker();
    const q0 = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0, 'YXZ'));
    // Positive +0.085 rad UP pitch (~5 deg, moves points down ~+11 px!) and -0.075 rad yaw RIGHT
    const q1 = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.085, -0.075, 0, 'YXZ'));

    const f0 = renderSyntheticLumaScene(new THREE.Vector3(), q0);
    const f1 = renderSyntheticLumaScene(new THREE.Vector3(), q1);

    vio.trackLumaFrame(f0, { w: 90, h: 160, fovDeg: 62, hasGyro: false, nowMs: 1000 });
    const res = vio.trackLumaFrame(f1, { w: 90, h: 160, fovDeg: 62, hasGyro: false, nowMs: 1033 });

    expect(res.inliers).toBeGreaterThanOrEqual(4);
    expect(vio.pitchRad).toBeGreaterThan(0.055); // strictly positive (+pitch UP fixed!)
    expect(vio.yawRad).toBeLessThan(-0.045);    // right turn (-yaw)
  });

  it('recovers genuine 3DoF camera lateral & forward translation when IMU orientation is supplied', () => {
    const vio = new VisualMotionTracker();
    const qCam = new THREE.Quaternion();
    const p0 = new THREE.Vector3(0, 0, 0);
    // Camera moves +0.035m RIGHT (+X) and +0.025m CLOSER (-Z) relative to textured surface at Z=-0.40
    const p1 = new THREE.Vector3(0.035, 0, -0.025);

    const f0 = renderSyntheticLumaScene(p0, qCam);
    const f1 = renderSyntheticLumaScene(p1, qCam);

    vio.trackLumaFrame(f0, {
      w: 90,
      h: 160,
      fovDeg: 62,
      cameraWorldQuat: qCam,
      hasGyro: true,
      sceneDepthMeters: 0.4,
      nowMs: 1000,
    });
    let res = null;
    for (let k = 1; k <= 3; k++) {
      res = vio.trackLumaFrame(f1, {
        w: 90,
        h: 160,
        fovDeg: 62,
        cameraWorldQuat: qCam,
        hasGyro: true,
        sceneDepthMeters: 0.4,
        nowMs: 1000 + k * 33,
      });
    }

    expect(res.inliers).toBeGreaterThanOrEqual(4);
    expect(res.cameraWorldPos.x).toBeGreaterThan(0.022);
    expect(res.cameraWorldPos.z).toBeLessThan(-0.012);
  });

  it('rejects split-depth non-planar surfaces while locking coherent flat scenes', () => {
    const det = new SurfaceDetector();
    const w = 64;
    const mkFrame = (topShift, botShift) => {
      const buf = new Uint8Array(w * w);
      for (let y = 0; y < w; y++) {
        const shift = y < w / 2 ? topShift : botShift;
        for (let x = 0; x < w; x++) {
          const sx = x - shift;
          const v = 120 + 60 * Math.sin(sx * 0.45) * Math.cos(y * 0.45);
          buf[y * w + x] = Math.max(0, Math.min(255, Math.round(v)));
        }
      }
      return buf;
    };

    const qDown = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.7, 0, 0, 'YXZ'));
    // Feed multi-depth split parallax (top moves +3px while bottom moves -3px -> dispersion 6px!)
    let res = det.analyzeLumaBuffer(mkFrame(0, 0), { cameraWorldQuat: qDown, hasGyro: true, downDot: 0.65 }, 65);
    res = det.analyzeLumaBuffer(mkFrame(3, -3), { cameraWorldQuat: qDown, hasGyro: true, downDot: 0.65 }, 65);
    expect(res.ready).toBe(false);
    expect(res.planarDispersion).toBeGreaterThan(2.2);
    expect(res.reason).toBe('uneven');
  });

  it('rejects sharp table-edge drop-off discontinuities across center square', () => {
    const det = new SurfaceDetector();
    const w = 64;
    const edgeBuf = new Uint8Array(w * w);
    for (let y = 0; y < w; y++) {
      for (let x = 0; x < w; x++) {
        // Left half: textured bright wooden tabletop (~180); Right half: dark flat floor abyss (~22)
        edgeBuf[y * w + x] = x < 32 ? (175 + ((x + y) % 2) * 40) : 22;
      }
    }
    const qDown = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.7, 0, 0, 'YXZ'));
    const res = det.analyzeLumaBuffer(edgeBuf, { cameraWorldQuat: qDown, hasGyro: true, downDot: 0.7 }, 65);
    expect(res.ready).toBe(false);
    expect(res.reason).toBe('edge');
  });

  it('holds coordinate fixed during rapid oscillatory phone shake and corrects drift via keyframe', () => {
    const gyro = new WorldOrientationTracker();
    // Alternating +-6 deg wrist shake at 50Hz -> detects oscillation & drops overshoot lead
    for (let i = 0; i < 10; i++) {
      const yaw = (i % 2 === 0 ? 1 : -1) * 6.0;
      gyro.feedOrientation(yaw, 55, 0, 0, i * 20);
    }
    expect(gyro.isShaking()).toBe(true);
    const qOut = gyro.getCameraQuaternion(new THREE.Quaternion(), 195);
    expect(qOut.angleTo(gyro.smoothedQuat)).toBeLessThan(1e-5); // lead disabled during shake!

    // Stationary tremor test: tiny +-0.10 deg sensor noise while holding still stays < 0.05 deg
    const stillGyro = new WorldOrientationTracker();
    stillGyro.feedOrientation(0, 45, 0, 0, 0);
    const baseQ = stillGyro.getCameraQuaternion(new THREE.Quaternion(), 16);
    let maxTremorDeg = 0;
    for (let i = 1; i <= 15; i++) {
      stillGyro.feedOrientation((i % 2 ? 1 : -1) * 0.1, 45 + (i % 2 ? 0.08 : -0.08), 0, 0, i * 16);
      const q = stillGyro.getCameraQuaternion(new THREE.Quaternion(), i * 16 + 4);
      maxTremorDeg = Math.max(maxTremorDeg, THREE.MathUtils.radToDeg(q.angleTo(baseQ)));
    }
    expect(maxTremorDeg).toBeLessThan(0.05);

    // VIO freezes translation under shake & pulls back via spawn keyframe
    const vio = new VisualMotionTracker();
    const qCam = new THREE.Quaternion();
    const sceneRef = renderSyntheticLumaScene(new THREE.Vector3(0, 0, 0), qCam);
    const corrupted = renderSyntheticLumaScene(new THREE.Vector3(0.05, 0, 0), qCam);

    vio.captureAnchorKeyframe(qCam);
    vio.trackLumaFrame(sceneRef, { w: 90, h: 160, cameraWorldQuat: qCam, hasGyro: true, nowMs: 1000 });
    // Even if image shifts strongly while phone shakes, shake gate holds coordinate pinned at (0,0,0)!
    const duringShake = vio.trackLumaFrame(corrupted, {
      w: 90,
      h: 160,
      cameraWorldQuat: qCam,
      hasGyro: true,
      isShaking: true,
      nowMs: 1030,
    });
    expect(duringShake.cameraWorldPos.length()).toBeLessThan(0.002);

    // Inject small drift (3 cm) and return calm view matching spawn keyframe -> keyframe pulls it back!
    vio._rawCamWorldPos.set(0.03, 0, 0);
    const locked = vio.trackLumaFrame(sceneRef, {
      w: 90,
      h: 160,
      cameraWorldQuat: qCam,
      hasGyro: true,
      isShaking: false,
      nowMs: 1063,
    });
    expect(vio._rawCamWorldPos.x).toBeLessThan(0.025);
    expect(locked.cameraWorldPos.length()).toBeLessThan(0.03);
  });

  it('advances camera forward without pulling backward when walking closer toward the model', () => {
    const vio = new VisualMotionTracker();
    const qCam = new THREE.Quaternion();
    const anchorZ = -0.50;
    vio.captureAnchorKeyframe(qCam);

    let prevZ = 0;
    for (let step = 0; step <= 10; step++) {
      const trueZ = -step * 0.016; // walk 16 cm closer toward anchor at -0.50 m
      const frame = renderSyntheticLumaScene(new THREE.Vector3(0, 0, trueZ), qCam);
      const res = vio.trackLumaFrame(frame, {
        w: 90,
        h: 160,
        fovDeg: 62,
        cameraWorldQuat: qCam,
        hasGyro: true,
        sceneDepthMeters: Math.max(0.22, Math.abs(anchorZ - prevZ)),
        nowMs: 1000 + step * 40,
      });
      prevZ = res.cameraWorldPos.z;
    }
    // Camera genuinely approached the model (-Z forward) instead of pulling back to 0!
    expect(prevZ).toBeLessThan(-0.08);
  });

  it('shows haldi and jungle after successive 15-second intervals, then settles wildlife', () => {
    const sm = new InvitationStateMachine({
      cardGrowDurationSec: 1.0,
      cardOpenDurationSec: 1.0,
      coupleRiseDurationSec: 1.0,
      celebrationDurationSec: 3.0,
      page2DelaySec: 15,
      page3DelaySec: 15,
      page2OpenDurationSec: 1.0,
      page2WildlifeDurationSec: 10.0,
    });

    const stepSec = (total) => {
      let rem = total;
      while (rem > 1e-6) {
        const dt = Math.min(0.05, rem);
        sm.update(dt);
        rem -= dt;
      }
    };

    sm.onCameraReady();
    sm.startScanning();
    sm.confirmSurfacePlacement();

    // Advance past QR_FOUND (0.18s) -> CARD_GROW (1.0s) -> CARD_OPEN (1.0s)
    stepSec(2.25);
    expect(sm.state).toBe(AR_STATES.COUPLE_RISE);

    // Advance 14.5s total since Page 1 opened -> still Page 1 ROTATE_LOOP
    stepSec(14.5);
    expect(sm.state).toBe(AR_STATES.ROTATE_LOOP);

    // Pass 15.0s mark -> Page 2 automatically opens!
    stepSec(0.75);
    expect(sm.state).toBe(AR_STATES.PAGE2_OPEN);

    // Finish 1.0s Page 2 leaf flip -> PAGE2_ACTIVE (haldi setup)
    stepSec(1.1);
    expect(sm.state).toBe(AR_STATES.PAGE2_ACTIVE);

    expect(sm.getSnapshot().page3FlipProgress).toBe(0);
    expect(sm.getSnapshot().wildlifeElapsedSec).toBe(0);
    stepSec(14.5);
    expect(sm.state).toBe(AR_STATES.PAGE2_ACTIVE);
    stepSec(.6);
    expect(sm.state).toBe(AR_STATES.PAGE3_OPEN);
    stepSec(1.1);
    expect(sm.state).toBe(AR_STATES.PAGE3_ACTIVE);

    // Verify JungleScene runs Dog/Wolf/Lion/Fawn + Birds smoothly for 10s and hides them after 10s
    const jungle = new JungleScene({});
    jungle.update(1.0, 5.0, 10.0, 27.0, 1.0);
    expect(jungle.group.visible).toBe(true);
    expect(jungle.sceneryGroup.visible).toBe(true);
    expect(jungle.wildlifeGroup.visible).toBe(true);
    expect(jungle.animals.length).toBe(4);
    expect(jungle.birds.length).toBe(5);

    // Advance 10.0s in PAGE3_ACTIVE -> transitions to PAGE3_SETTLED and wildlife disappears
    stepSec(10.1);
    expect(sm.state).toBe(AR_STATES.PAGE3_SETTLED);
    const settledSnap = sm.getSnapshot();
    jungle.update(
      settledSnap.page3FlipProgress,
      settledSnap.wildlifeElapsedSec,
      settledSnap.wildlifeDurationSec,
      38.0,
      settledSnap.opacity
    );
    expect(jungle.sceneryGroup.visible).toBe(true);
    expect(jungle.wildlifeGroup.visible).toBe(false);
    jungle.dispose();
  });
});
