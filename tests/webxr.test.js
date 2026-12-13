import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { createWebXRReticle, RETICLE_STATES } from '../src/ar/webxr/reticle.js';
import { WebXRPlacementManager, xrPoseToCardPose } from '../src/ar/webxr/placement.js';
import { formatWebXRError, isWebXRARSupported } from '../src/ar/webxr/arSession.js';

describe('WebXR Reticle (0.30m square, lerp/slerp, 10-frame stability)', () => {
  it('stays hidden in SEARCHING with no hit, stabilizes for 10 frames, then locks SURFACE_FOUND', () => {
    const reticle = createWebXRReticle({ sizeMeters: 0.30, stableFramesRequired: 10 });
    expect(reticle.sizeMeters).toBeCloseTo(0.30, 4);
    expect(reticle.getState()).toBe(RETICLE_STATES.SEARCHING);
    expect(reticle.group.visible).toBe(false);
    expect(reticle.isStableToPlace()).toBe(false);

    // No hit keeps reticle hidden
    reticle.updateFromHitMatrix(null, 0.1);
    expect(reticle.group.visible).toBe(false);

    const m1 = new THREE.Matrix4().makeTranslation(0.1, -0.5, -0.8);
    // Frames 1..9 stabilize smoothly without allowing placement yet
    for (let i = 1; i <= 9; i++) {
      reticle.updateFromHitMatrix(m1.elements, i * 0.016);
      expect(reticle.group.visible).toBe(true);
      expect(reticle.getState()).toBe(RETICLE_STATES.SEARCHING);
      expect(reticle.isStableToPlace()).toBe(false);
    }

    // Frame 10 -> SURFACE_FOUND & placement unlocked
    reticle.updateFromHitMatrix(m1.elements, 0.16);
    expect(reticle.getState()).toBe(RETICLE_STATES.SURFACE_FOUND);
    expect(reticle.isStableToPlace()).toBe(true);
    expect(reticle.getConsecutiveHits()).toBe(10);

    // Smooth lerp prevents instant jump on noisy hit
    const mJump = new THREE.Matrix4().makeTranslation(0.5, -0.5, -0.8);
    reticle.updateFromHitMatrix(mJump.elements, 0.18);
    expect(reticle.group.position.x).toBeGreaterThan(0.1);
    expect(reticle.group.position.x).toBeLessThan(0.35);

    // Placed hides reticle; reset brings searching back
    reticle.markPlaced();
    expect(reticle.getState()).toBe(RETICLE_STATES.PLACED);
    expect(reticle.group.visible).toBe(false);

    reticle.resetToSearching();
    expect(reticle.getState()).toBe(RETICLE_STATES.SEARCHING);
    expect(reticle.getConsecutiveHits()).toBe(0);
    reticle.dispose();
  });
});

describe('WebXR Placement (XRAnchor + Object3D fallback & Y-up to card +Z alignment)', () => {
  it('aligns WebXR Y-up surface normal directly to card +Z sky normal', () => {
    const pose = xrPoseToCardPose({ x: 0, y: -0.4, z: -0.6 }, { x: 0, y: 0, z: 0, w: 1 });
    const cardNormal = new THREE.Vector3(0, 0, 1).applyQuaternion(pose.quaternion);
    expect(cardNormal.x).toBeCloseTo(0, 5);
    expect(cardNormal.y).toBeCloseTo(1, 5);
    expect(cardNormal.z).toBeCloseTo(0, 5);
  });

  it('places with XRAnchor when supported, updates from anchor pose, and deletes on reposition', async () => {
    const deleted = vi.fn();
    const anchorSpace = {};
    const hitResult = {
      createAnchor: vi.fn(async () => ({ anchorSpace, delete: deleted })),
    };
    const mockScene = {
      setPinchScale: vi.fn(),
      applyAnchorPose: vi.fn(),
    };
    const mgr = new WebXRPlacementManager({ defaultRealWorldScale: 1.35 });

    const res = await mgr.place({
      hitResult,
      reticlePose: {
        position: new THREE.Vector3(0.1, -0.3, -0.5),
        quaternion: new THREE.Quaternion(),
      },
      arScene: mockScene,
    });
    expect(res.anchored).toBe(true);
    expect(mgr.isPlaced).toBe(true);
    expect(mockScene.setPinchScale).toHaveBeenCalledWith(1.35);

    const liveMat = new THREE.Matrix4().makeTranslation(0.12, -0.31, -0.52);
    const xrFrame = {
      getPose: vi.fn(() => ({ transform: { matrix: liveMat.elements } })),
    };
    const ok = mgr.updateAnchorPose(xrFrame, {}, mockScene);
    expect(ok).toBe(true);
    expect(mockScene.applyAnchorPose).toHaveBeenLastCalledWith(
      expect.objectContaining({ x: 0.12, y: -0.31, z: -0.52 }),
      expect.any(THREE.Quaternion)
    );

    // Null anchor pose reports tracking lost
    const lostFrame = { getPose: vi.fn(() => null) };
    expect(mgr.updateAnchorPose(lostFrame, {}, mockScene)).toBe(false);

    mgr.reposition();
    expect(deleted).toHaveBeenCalledTimes(1);
    expect(mgr.isPlaced).toBe(false);
  });

  it('falls back to plain Object3D when XRAnchor is unavailable', async () => {
    const mockScene = {
      setPinchScale: vi.fn(),
      applyAnchorPose: vi.fn(),
    };
    const mgr = new WebXRPlacementManager({ defaultRealWorldScale: 1.25 });
    const res = await mgr.place({
      hitResult: {},
      reticlePose: {
        position: new THREE.Vector3(0, -0.4, -0.7),
        quaternion: new THREE.Quaternion(),
      },
      arScene: mockScene,
    });
    expect(res.anchored).toBe(false);
    expect(mgr.fallbackAnchorObj).toBeInstanceOf(THREE.Object3D);
    expect(mgr.updateAnchorPose(null, null, mockScene)).toBe(true);
    mgr.dispose();
  });
});

describe('WebXR Feature Detection & Error Messaging', () => {
  it('detects unsupported environments safely and formats permission/HTTPS errors', async () => {
    expect(await isWebXRARSupported()).toBe(false);
    expect(formatWebXRError({ name: 'NotAllowedError' })).toMatch(/permission/i);
    expect(formatWebXRError({ name: 'NotSupportedError' })).toMatch(/not supported/i);
  });
});
