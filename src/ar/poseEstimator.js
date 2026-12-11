import * as THREE from 'three';
import { getLoadedOpenCV } from './opencvLoader.js';

/**
 * Compute camera intrinsics in raw video pixels from video resolution and vertical FOV.
 * Also computes exact Three.js PerspectiveCamera vertical FOV & aspect for object-fit:cover.
 */
export function computeCameraIntrinsics(videoWidth, videoHeight, fovDeg = 62) {
  const vw = Math.max(1, videoWidth);
  const vh = Math.max(1, videoHeight);
  // Treat fovDeg as the FOV along the shorter/vertical-portrait reference axis or vertical video axis:
  // On mobile portrait streams (e.g. 720x1280), vertical FOV is ~62 deg; on landscape (1280x720),
  // horizontal is wider so deriving focal length from verticalFOV on portrait or longest/shorter side
  // keeps focal length consistent (~0.92 * maxDim or (vh/2)/tan(fov/2)).
  const fovRad = THREE.MathUtils.degToRad(fovDeg);
  const fy = (vh * 0.5) / Math.tan(fovRad * 0.5);
  const fx = fy; // square pixels on modern phone camera sensors
  return {
    fx,
    fy,
    cx: vw * 0.5,
    cy: vh * 0.5,
    width: vw,
    height: vh,
  };
}

/**
 * Match Three.js PerspectiveCamera parameters to a full-bleed <video> with CSS object-fit: cover.
 * Guarantees pixel-accurate alignment across any mobile screen aspect ratio.
 */
export function computeCoverCameraParams(videoWidth, videoHeight, viewportWidth, viewportHeight, intrinsics) {
  const vw = Math.max(1, videoWidth);
  const vh = Math.max(1, videoHeight);
  const cw = Math.max(1, viewportWidth);
  const ch = Math.max(1, viewportHeight);

  const coverScale = Math.max(cw / vw, ch / vh);
  const threeAspect = cw / ch;
  const visibleHalfHeightPx = ch / (2.0 * coverScale);
  const threeFovDeg = THREE.MathUtils.radToDeg(2.0 * Math.atan(visibleHalfHeightPx / intrinsics.fy));

  return {
    aspect: threeAspect,
    fov: threeFovDeg,
    coverScale,
  };
}

/**
 * Solve an N x N dense linear system Ax = b via Gaussian elimination with partial pivoting.
 */
function solveLinearSystem(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const val = Math.abs(M[r][col]);
      if (val > maxVal) {
        maxVal = val;
        pivotRow = r;
      }
    }
    if (maxVal < 1e-12) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const diag = M[col][col];
    for (let j = col; j <= n; j++) M[col][j] /= diag;

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (factor === 0) continue;
      for (let j = col; j <= n; j++) {
        M[r][j] -= factor * M[col][j];
      }
    }
  }

  return M.map((row) => row[n]);
}

function rodriguesToMatrix3(rx, ry, rz) {
  const theta = Math.hypot(rx, ry, rz);
  if (theta < 1e-9) {
    return [
      1, -rz, ry,
      rz, 1, -rx,
      -ry, rx, 1,
    ];
  }
  const kx = rx / theta;
  const ky = ry / theta;
  const kz = rz / theta;
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const v = 1 - c;

  return [
    kx * kx * v + c,      kx * ky * v - kz * s, kx * kz * v + ky * s,
    ky * kx * v + kz * s, ky * ky * v + c,      ky * kz * v - kx * s,
    kz * kx * v - ky * s, kz * ky * v + kx * s, kz * kz * v + c,
  ];
}

function matrix3ToRodrigues(R) {
  // R is row-major 9-element array
  const trace = R[0] + R[4] + R[8];
  const cosTheta = Math.min(1, Math.max(-1, (trace - 1) * 0.5));
  const theta = Math.acos(cosTheta);
  if (theta < 1e-7) {
    return [
      0.5 * (R[7] - R[5]),
      0.5 * (R[2] - R[6]),
      0.5 * (R[3] - R[1]),
    ];
  }
  const denom = 2 * Math.sin(theta);
  if (Math.abs(denom) < 1e-6) {
    // Near 180 deg rotation
    const ax = Math.sqrt(Math.max(0, (R[0] + 1) * 0.5));
    const ay = Math.sqrt(Math.max(0, (R[4] + 1) * 0.5)) * (R[1] >= 0 ? 1 : -1);
    const az = Math.sqrt(Math.max(0, (R[8] + 1) * 0.5)) * (R[2] >= 0 ? 1 : -1);
    const n = Math.hypot(ax, ay, az) || 1;
    return [(ax / n) * theta, (ay / n) * theta, (az / n) * theta];
  }
  return [
    ((R[7] - R[5]) / denom) * theta,
    ((R[2] - R[6]) / denom) * theta,
    ((R[3] - R[1]) / denom) * theta,
  ];
}

function reprojectionResiduals(params, objPts, imgPts, intrinsics) {
  const [rx, ry, rz, tx, ty, tz] = params;
  const R = rodriguesToMatrix3(rx, ry, rz);
  const { fx, fy, cx, cy } = intrinsics;
  const res = new Array(8);
  let sse = 0;

  for (let i = 0; i < 4; i++) {
    const X = objPts[i][0];
    const Y = objPts[i][1];
    const Z = objPts[i][2];
    const px = R[0] * X + R[1] * Y + R[2] * Z + tx;
    const py = R[3] * X + R[4] * Y + R[5] * Z + ty;
    const pz = Math.max(1e-4, R[6] * X + R[7] * Y + R[8] * Z + tz);
    const u = fx * (px / pz) + cx;
    const v = fy * (py / pz) + cy;
    const du = u - imgPts[i].x;
    const dv = v - imgPts[i].y;
    res[i * 2] = du;
    res[i * 2 + 1] = dv;
    sse += du * du + dv * dv;
  }

  return { res, rmse: Math.sqrt(sse / 4) };
}

function refineLM(initParams, objPts, imgPts, intrinsics, maxIter = 8) {
  let params = [...initParams];
  let current = reprojectionResiduals(params, objPts, imgPts, intrinsics);

  let lambda = 1e-3;
  const eps = 1e-5;
  for (let iter = 0; iter < maxIter; iter++) {
    if (current.rmse < 0.04) break;

    const J = Array.from({ length: 8 }, () => new Array(6).fill(0));
    for (let k = 0; k < 6; k++) {
      const pPert = [...params];
      pPert[k] += eps;
      const pert = reprojectionResiduals(pPert, objPts, imgPts, intrinsics);
      for (let r = 0; r < 8; r++) {
        J[r][k] = (pert.res[r] - current.res[r]) / eps;
      }
    }

    const JTJ = Array.from({ length: 6 }, () => new Array(6).fill(0));
    const JTr = new Array(6).fill(0);
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 6; j++) {
        let s = 0;
        for (let r = 0; r < 8; r++) s += J[r][i] * J[r][j];
        JTJ[i][j] = s + (i === j ? lambda : 0);
      }
      let sr = 0;
      for (let r = 0; r < 8; r++) sr += J[r][i] * current.res[r];
      JTr[i] = -sr;
    }

    const step = solveLinearSystem(JTJ, JTr);
    if (!step) break;

    const candidate = params.map((val, idx) => val + step[idx]);
    if (candidate[5] <= 0.02) {
      lambda *= 10;
      continue;
    }
    const candEval = reprojectionResiduals(candidate, objPts, imgPts, intrinsics);
    if (candEval.rmse <= current.rmse) {
      params = candidate;
      current = candEval;
      lambda = Math.max(lambda * 0.3, 1e-6);
    } else {
      lambda *= 5;
    }
  }

  return { params, rmse: current.rmse };
}

function threePoseToCvParams(prevPose) {
  const m = new THREE.Matrix4().compose(
    prevPose.position,
    prevPose.quaternion,
    new THREE.Vector3(1, 1, 1)
  );
  const e = m.elements; // column-major
  // R_cv = diag(1, -1, -1) * R_three
  const R_cv = [
     e[0],  e[4],  e[8],
    -e[1], -e[5], -e[9],
    -e[2], -e[6], -e[10],
  ];
  const rvec = matrix3ToRodrigues(R_cv);
  return [
    rvec[0], rvec[1], rvec[2],
    prevPose.position.x, -prevPose.position.y, -prevPose.position.z,
  ];
}

/**
 * Pure-JS planar homography initialization + Levenberg-Marquardt PnP refinement.
 * Uses optional prevPose temporal branch check to prevent planar flip ambiguity near head-on views.
 */
export function solvePlanarPnPJS(corners, qrSizeMeters, intrinsics, prevPose = null) {
  const half = qrSizeMeters * 0.5;
  const objPts = [
    [-half, half, 0],  // topLeft
    [half, half, 0],   // topRight
    [half, -half, 0],  // bottomRight
    [-half, -half, 0], // bottomLeft
  ];
  const imgPts = [
    corners.topLeft,
    corners.topRight,
    corners.bottomRight,
    corners.bottomLeft,
  ];

  // 1. DLT Homography in normalized camera coordinates (h22 = 1)
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const X = objPts[i][0];
    const Y = objPts[i][1];
    const xn = (imgPts[i].x - intrinsics.cx) / intrinsics.fx;
    const yn = (imgPts[i].y - intrinsics.cy) / intrinsics.fy;

    A.push([X, Y, 1, 0, 0, 0, -xn * X, -xn * Y]);
    b.push(xn);

    A.push([0, 0, 0, X, Y, 1, -yn * X, -yn * Y]);
    b.push(yn);
  }

  const h = solveLinearSystem(A, b);
  if (!h) return null;

  let c1 = [h[0], h[3], h[6]];
  let c2 = [h[1], h[4], h[7]];
  let c3 = [h[2], h[5], 1.0];

  // Ensure positive depth (tz > 0 in OpenCV camera coordinates)
  if (c3[2] < 0) {
    c1 = c1.map((v) => -v);
    c2 = c2.map((v) => -v);
    c3 = c3.map((v) => -v);
  }

  const n1 = Math.hypot(c1[0], c1[1], c1[2]) || 1;
  const n2 = Math.hypot(c2[0], c2[1], c2[2]) || 1;
  const scale = 0.5 * (n1 + n2);

  let r1 = c1.map((v) => v / n1);
  let r2 = c2.map((v) => v / n2);
  const t = c3.map((v) => v / scale);

  // Symmetric closest orthogonalization of r1, r2
  const sum = [r1[0] + r2[0], r1[1] + r2[1], r1[2] + r2[2]];
  const diff = [r1[0] - r2[0], r1[1] - r2[1], r1[2] - r2[2]];
  const sumLen = Math.hypot(sum[0], sum[1], sum[2]) || 1;
  const diffLen = Math.hypot(diff[0], diff[1], diff[2]) || 1;
  const u = sum.map((v) => v / sumLen);
  const v = diff.map((v) => v / diffLen);

  r1 = [
    (u[0] + v[0]) * Math.SQRT1_2,
    (u[1] + v[1]) * Math.SQRT1_2,
    (u[2] + v[2]) * Math.SQRT1_2,
  ];
  r2 = [
    (u[0] - v[0]) * Math.SQRT1_2,
    (u[1] - v[1]) * Math.SQRT1_2,
    (u[2] - v[2]) * Math.SQRT1_2,
  ];
  const r3 = [
    r1[1] * r2[2] - r1[2] * r2[1],
    r1[2] * r2[0] - r1[0] * r2[2],
    r1[0] * r2[1] - r1[1] * r2[0],
  ];

  const R0 = [
    r1[0], r2[0], r3[0],
    r1[1], r2[1], r3[1],
    r1[2], r2[2], r3[2],
  ];

  // Candidate A: fresh homography-initialized LM
  const candA = refineLM([...matrix3ToRodrigues(R0), t[0], t[1], t[2]], objPts, imgPts, intrinsics, 8);
  let chosen = candA;

  // Candidate B: temporal extrinsic guess refinement to prevent planar ambiguity flips
  if (prevPose && prevPose.position && prevPose.quaternion && -prevPose.position.z > 0.03) {
    const prevInit = threePoseToCvParams(prevPose);
    const candB = refineLM(prevInit, objPts, imgPts, intrinsics, 8);
    if (candB.params[5] > 0.02) {
      const R_A = rodriguesToMatrix3(candA.params[0], candA.params[1], candA.params[2]);
      const R_B = rodriguesToMatrix3(candB.params[0], candB.params[1], candB.params[2]);
      const poseA = cvPoseToThreePose(R_A, [candA.params[3], candA.params[4], candA.params[5]]);
      const poseB = cvPoseToThreePose(R_B, [candB.params[3], candB.params[4], candB.params[5]]);
      const angA = poseA.quaternion.angleTo(prevPose.quaternion);
      const angB = poseB.quaternion.angleTo(prevPose.quaternion);

      if (candB.rmse < candA.rmse || (angA > 0.35 && angB < angA && candB.rmse <= candA.rmse + 0.55)) {
        chosen = candB;
      }
    }
  }

  const R_cv = rodriguesToMatrix3(chosen.params[0], chosen.params[1], chosen.params[2]);
  return {
    R_cv,
    t_cv: [chosen.params[3], chosen.params[4], chosen.params[5]],
    rmse: chosen.rmse,
    solver: 'js-homography-lm',
  };
}

/**
 * Convert OpenCV camera-frame (R_cv, t_cv) to Three.js camera-frame Position & Quaternion.
 * OpenCV: +X right, +Y down, +Z forward.
 * Three.js: +X right, +Y up, +Z backward.
 * Conversion matrix C = diag(1, -1, -1) has det(C) = +1 (proper 180 deg X-rotation).
 */
export function cvPoseToThreePose(R_cv, t_cv) {
  // R_three = C * R_cv
  // Row 0 unchanged, Row 1 negated, Row 2 negated
  const m = new THREE.Matrix4().set(
    R_cv[0],  R_cv[1],  R_cv[2],  t_cv[0],
    -R_cv[3], -R_cv[4], -R_cv[5], -t_cv[1],
    -R_cv[6], -R_cv[7], -R_cv[8], -t_cv[2],
    0,        0,        0,        1
  );

  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  m.decompose(position, quaternion, scale);
  quaternion.normalize();

  return { position, quaternion };
}

/**
 * Convert a camera-relative 6DoF QR pose into a fixed 3D World-Space anchor
 * using the phone camera's world orientation quaternion at spawn time.
 */
export function cameraPoseToWorldAnchor(camPos, camQuat, cameraWorldQuat) {
  const position = camPos.clone().applyQuaternion(cameraWorldQuat);
  const quaternion = cameraWorldQuat.clone().multiply(camQuat).normalize();
  return { position, quaternion };
}

/**
 * Solve 6DoF QR pose using OpenCV.js SOLVEPNP_IPPE_SQUARE when loaded,
 * falling back seamlessly to our pure-JS planar homography + LM solver.
 */
export function estimateQRPose(corners, qrSizeMeters, intrinsics, prevPose = null) {
  const cv = getLoadedOpenCV();
  if (cv) {
    const cvPose = solveWithOpenCV(cv, corners, qrSizeMeters, intrinsics, prevPose);
    if (cvPose) {
      const threePose = cvPoseToThreePose(cvPose.R_cv, cvPose.t_cv);
      return {
        ...threePose,
        rmse: cvPose.rmse,
        solver: cvPose.solver,
      };
    }
  }

  const jsPose = solvePlanarPnPJS(corners, qrSizeMeters, intrinsics, prevPose);
  if (!jsPose) return null;

  const threePose = cvPoseToThreePose(jsPose.R_cv, jsPose.t_cv);
  return {
    ...threePose,
    rmse: jsPose.rmse,
    solver: jsPose.solver,
  };
}

function solveWithOpenCV(cv, corners, qrSizeMeters, intrinsics, prevPose = null) {
  const half = qrSizeMeters * 0.5;
  const objArr = [
    -half,  half, 0,
     half,  half, 0,
     half, -half, 0,
    -half, -half, 0,
  ];
  const imgArr = [
    corners.topLeft.x,     corners.topLeft.y,
    corners.topRight.x,    corners.topRight.y,
    corners.bottomRight.x, corners.bottomRight.y,
    corners.bottomLeft.x,  corners.bottomLeft.y,
  ];

  let objMat = null;
  let imgMat = null;
  let camMat = null;
  let distMat = null;
  let rvec = null;
  let tvec = null;
  let rotMat = null;

  try {
    objMat = cv.matFromArray(4, 1, cv.CV_32FC3, objArr);
    imgMat = cv.matFromArray(4, 1, cv.CV_32FC2, imgArr);
    camMat = cv.matFromArray(3, 3, cv.CV_64FC1, [
      intrinsics.fx, 0,             intrinsics.cx,
      0,             intrinsics.fy, intrinsics.cy,
      0,             0,             1,
    ]);
    distMat = cv.matFromArray(4, 1, cv.CV_64FC1, [0, 0, 0, 0]);
    rvec = new cv.Mat();
    tvec = new cv.Mat();
    rotMat = new cv.Mat();

    const flag = typeof cv.SOLVEPNP_IPPE_SQUARE === 'number'
      ? cv.SOLVEPNP_IPPE_SQUARE
      : cv.SOLVEPNP_ITERATIVE;

    const objPts = [
      [-half,  half, 0],
      [ half,  half, 0],
      [ half, -half, 0],
      [-half, -half, 0],
    ];
    const imgPts = [corners.topLeft, corners.topRight, corners.bottomRight, corners.bottomLeft];

    // Prefer solvePnPGeneric to pick the temporally consistent IPPE planar branch
    if (prevPose && typeof cv.solvePnPGeneric === 'function' && typeof cv.MatVector === 'function') {
      const rvecs = new cv.MatVector();
      const tvecs = new cv.MatVector();
      try {
        const count = cv.solvePnPGeneric(objMat, imgMat, camMat, distMat, rvecs, tvecs, false, flag);
        const candidates = [];
        const nSol = Math.min(rvecs.size(), tvecs.size(), typeof count === 'number' ? count : 2);
        for (let i = 0; i < nSol; i++) {
          const rvMat = rvecs.get(i);
          const tvMat = tvecs.get(i);
          const tzCand = tvMat.data64F[2];
          if (Number.isFinite(tzCand) && tzCand > 0.02 && tzCand <= 10) {
            cv.Rodrigues(rvMat, rotMat);
            const R_cand = Array.from(rotMat.data64F);
            const t_cand = [tvMat.data64F[0], tvMat.data64F[1], tzCand];
            const rvArr = Array.from(rvMat.data64F);
            const { rmse } = reprojectionResiduals(
              [rvArr[0], rvArr[1], rvArr[2], t_cand[0], t_cand[1], t_cand[2]],
              objPts,
              imgPts,
              intrinsics
            );
            const threeCand = cvPoseToThreePose(R_cand, t_cand);
            const ang = threeCand.quaternion.angleTo(prevPose.quaternion);
            candidates.push({ R_cv: R_cand, t_cv: t_cand, rmse, ang });
          }
          rvMat.delete();
          tvMat.delete();
        }
        if (candidates.length > 0) {
          candidates.sort((a, b) => a.rmse - b.rmse);
          let best = candidates[0];
          if (candidates.length > 1) {
            const alt = candidates[1];
            if (alt.rmse <= best.rmse * 1.45 + 0.35 && alt.ang < best.ang) {
              best = alt;
            }
          }
          return { R_cv: best.R_cv, t_cv: best.t_cv, rmse: best.rmse, solver: 'opencv-ippe-generic' };
        }
      } finally {
        rvecs.delete();
        tvecs.delete();
      }
    }

    const ok = cv.solvePnP(objMat, imgMat, camMat, distMat, rvec, tvec, false, flag);
    if (!ok) return null;

    const tz = tvec.data64F[2];
    if (!Number.isFinite(tz) || tz <= 0.02 || tz > 10) return null;

    cv.Rodrigues(rvec, rotMat);
    const R_cv = Array.from(rotMat.data64F);
    const t_cv = [tvec.data64F[0], tvec.data64F[1], tvec.data64F[2]];

    const rv = Array.from(rvec.data64F);
    const { rmse } = reprojectionResiduals(
      [rv[0], rv[1], rv[2], t_cv[0], t_cv[1], t_cv[2]],
      objPts,
      imgPts,
      intrinsics
    );

    return { R_cv, t_cv, rmse, solver: 'opencv-ippe' };
  } catch {
    return null;
  } finally {
    objMat?.delete();
    imgMat?.delete();
    camMat?.delete();
    distMat?.delete();
    rvec?.delete();
    tvec?.delete();
    rotMat?.delete();
  }
}
