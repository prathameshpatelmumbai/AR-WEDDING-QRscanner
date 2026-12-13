import * as THREE from 'three';

export const RETICLE_STATES = {
  SEARCHING: 'SEARCHING',
  SURFACE_FOUND: 'SURFACE_FOUND',
  PLACED: 'PLACED',
};

/**
 * Modular WebXR square reticle (~0.30 m real-world size):
 * - Lies flat on the XZ plane (+Y normal matches WebXR hit-test surface normal)
 * - White outer border & 4 corner brackets with gold accent
 * - Smooth position lerp & rotation slerp to eliminate jitter
 * - Requires ~10 consecutive stable frames before allowing placement
 * - Subtle pulsing animation while searching / stabilizing
 */
export function createWebXRReticle({
  sizeMeters = 0.30,
  stableFramesRequired = 10,
  lerpAlpha = 0.28,
  slerpAlpha = 0.28,
} = {}) {
  const group = new THREE.Group();
  group.name = 'WebXRReticle';
  group.visible = false;

  const half = sizeMeters * 0.5;
  const bracketLen = sizeMeters * 0.24;
  const strokeW = Math.max(0.004, sizeMeters * 0.022);
  const yLift = 0.0015; // Slight 1.5mm lift avoids Z-fighting with detected surface

  const whiteMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#FFFFFF'),
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const goldMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#E5B84B'),
    transparent: true,
    opacity: 0.90,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const outlineMat = new THREE.LineBasicMaterial({
    color: new THREE.Color('#FFFFFF'),
    transparent: true,
    opacity: 0.55,
  });

  const goldOutlineMat = new THREE.LineBasicMaterial({
    color: new THREE.Color('#E5B84B'),
    transparent: true,
    opacity: 0.78,
  });

  // 1. Thin outer square outline (0.30m x 0.30m on XZ plane)
  const outerPts = [
    new THREE.Vector3(-half, yLift, -half),
    new THREE.Vector3(half, yLift, -half),
    new THREE.Vector3(half, yLift, half),
    new THREE.Vector3(-half, yLift, half),
  ];
  const outerGeo = new THREE.BufferGeometry().setFromPoints(outerPts);
  const outerLoop = new THREE.LineLoop(outerGeo, outlineMat);
  group.add(outerLoop);

  // 2. Inner gold accent outline (0.27m x 0.27m)
  const innerHalf = half * 0.90;
  const innerPts = [
    new THREE.Vector3(-innerHalf, yLift, -innerHalf),
    new THREE.Vector3(innerHalf, yLift, -innerHalf),
    new THREE.Vector3(innerHalf, yLift, innerHalf),
    new THREE.Vector3(-innerHalf, yLift, innerHalf),
  ];
  const innerGeo = new THREE.BufferGeometry().setFromPoints(innerPts);
  const innerLoop = new THREE.LineLoop(innerGeo, goldOutlineMat);
  group.add(innerLoop);

  // 3. 4 bold corner L-brackets (white outer + gold inner accent)
  const barHGeo = new THREE.PlaneGeometry(bracketLen, strokeW);
  barHGeo.rotateX(-Math.PI * 0.5);
  const barVGeo = new THREE.PlaneGeometry(strokeW, bracketLen);
  barVGeo.rotateX(-Math.PI * 0.5);

  const corners = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  for (const [sx, sz] of corners) {
    const hBar = new THREE.Mesh(barHGeo, whiteMat);
    hBar.position.set(sx * (half - bracketLen * 0.5), yLift + 0.0004, sz * half);
    group.add(hBar);

    const vBar = new THREE.Mesh(barVGeo, whiteMat);
    vBar.position.set(sx * half, yLift + 0.0004, sz * (half - bracketLen * 0.5));
    group.add(vBar);
  }

  // 4. Center gold target ring & white center dot
  const ringGeo = new THREE.RingGeometry(0.014, 0.020, 28);
  ringGeo.rotateX(-Math.PI * 0.5);
  const ringMesh = new THREE.Mesh(ringGeo, goldMat);
  ringMesh.position.y = yLift + 0.0005;
  group.add(ringMesh);

  const dotGeo = new THREE.CircleGeometry(0.006, 20);
  dotGeo.rotateX(-Math.PI * 0.5);
  const dotMesh = new THREE.Mesh(dotGeo, whiteMat);
  dotMesh.position.y = yLift + 0.0006;
  group.add(dotMesh);

  const targetPos = new THREE.Vector3();
  const targetQuat = new THREE.Quaternion();
  const hitMatrix = new THREE.Matrix4();

  let state = RETICLE_STATES.SEARCHING;
  let consecutiveHits = 0;
  let hasSmoothPose = false;
  let lastValidPose = null;

  function applyStateVisuals(timeSec) {
    if (state === RETICLE_STATES.PLACED || consecutiveHits === 0) {
      group.visible = false;
      return;
    }

    group.visible = true;
    if (state === RETICLE_STATES.SURFACE_FOUND) {
      // SURFACE_FOUND & stable -> crisp white + bright gold locked state
      whiteMat.color.set('#FFFFFF');
      whiteMat.opacity = 0.98;
      goldMat.color.set('#E5B84B');
      goldMat.opacity = 0.96;
      outlineMat.opacity = 0.72;
      goldOutlineMat.opacity = 0.92;
      group.scale.setScalar(1.0 + 0.015 * Math.sin(timeSec * 4.0));
      return;
    }

    // Stabilizing (< 10 consecutive hits) -> subtle pulsing warm gold/white
    const pulse = 0.5 + 0.5 * Math.sin(timeSec * 5.2);
    whiteMat.color.set('#FFF6DF');
    whiteMat.opacity = 0.58 + 0.26 * pulse;
    goldMat.color.set('#FFD97D');
    goldMat.opacity = 0.65 + 0.25 * pulse;
    outlineMat.opacity = 0.35 + 0.25 * pulse;
    goldOutlineMat.opacity = 0.45 + 0.30 * pulse;
    group.scale.setScalar(0.96 + 0.05 * pulse);
  }

  return {
    group,
    sizeMeters,
    stableFramesRequired,
    getState() {
      return state;
    },
    getConsecutiveHits() {
      return consecutiveHits;
    },
    isStableToPlace() {
      return state === RETICLE_STATES.SURFACE_FOUND && consecutiveHits >= stableFramesRequired;
    },
    getPose() {
      if (!lastValidPose) return null;
      return {
        position: group.position.clone(),
        quaternion: group.quaternion.clone(),
      };
    },
    /**
     * Feed a WebXR hit pose (4x4 column-major Float32Array from XRPose.transform.matrix)
     * or null when no hit was found this frame.
     */
    updateFromHitMatrix(matrixArray, timeSec = 0) {
      if (state === RETICLE_STATES.PLACED) {
        group.visible = false;
        return state;
      }

      if (!matrixArray) {
        consecutiveHits = 0;
        hasSmoothPose = false;
        state = RETICLE_STATES.SEARCHING;
        applyStateVisuals(timeSec);
        return state;
      }

      hitMatrix.fromArray(matrixArray);
      targetPos.setFromMatrixPosition(hitMatrix);
      targetQuat.setFromRotationMatrix(hitMatrix);

      if (!hasSmoothPose) {
        group.position.copy(targetPos);
        group.quaternion.copy(targetQuat);
        hasSmoothPose = true;
      } else {
        group.position.lerp(targetPos, lerpAlpha);
        group.quaternion.slerp(targetQuat, slerpAlpha).normalize();
      }

      lastValidPose = {
        position: group.position.clone(),
        quaternion: group.quaternion.clone(),
      };

      consecutiveHits += 1;
      state =
        consecutiveHits >= stableFramesRequired
          ? RETICLE_STATES.SURFACE_FOUND
          : RETICLE_STATES.SEARCHING;

      applyStateVisuals(timeSec);
      return state;
    },
    markPlaced() {
      state = RETICLE_STATES.PLACED;
      group.visible = false;
    },
    resetToSearching() {
      state = RETICLE_STATES.SEARCHING;
      consecutiveHits = 0;
      hasSmoothPose = false;
      lastValidPose = null;
      group.visible = false;
    },
    dispose() {
      outerGeo.dispose();
      innerGeo.dispose();
      barHGeo.dispose();
      barVGeo.dispose();
      ringGeo.dispose();
      dotGeo.dispose();
      whiteMat.dispose();
      goldMat.dispose();
      outlineMat.dispose();
      goldOutlineMat.dispose();
    },
  };
}
