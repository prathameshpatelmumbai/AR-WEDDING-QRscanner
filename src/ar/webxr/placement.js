import * as THREE from 'three';

const XR_TO_CARD_QUAT = new THREE.Quaternion().setFromEuler(
  new THREE.Euler(-Math.PI * 0.5, 0, 0, 'XYZ')
);

/**
 * Convert a WebXR surface pose (Y-up normal) to the WeddingARScene card pose (+Z normal).
 */
export function xrPoseToCardPose(xrPosition, xrOrientation) {
  const position = new THREE.Vector3(xrPosition.x, xrPosition.y, xrPosition.z);
  const xrQuat = new THREE.Quaternion(
    xrOrientation.x,
    xrOrientation.y,
    xrOrientation.z,
    xrOrientation.w
  ).normalize();
  const quaternion = xrQuat.clone().multiply(XR_TO_CARD_QUAT).normalize();
  return { position, quaternion };
}

/**
 * Manages WebXR anchor-backed (or Object3D-fallback) placement, real-world scaling,
 * and repositioning of the 3D invitation scene.
 */
export class WebXRPlacementManager {
  constructor({ defaultRealWorldScale = 1.35 } = {}) {
    this.defaultRealWorldScale = defaultRealWorldScale;
    this.xrAnchor = null;
    this.fallbackAnchorObj = null;
    this.isPlaced = false;
    this._mat = new THREE.Matrix4();
    this._pos = new THREE.Vector3();
    this._quat = new THREE.Quaternion();
  }

  /**
   * Place the AR scene at the current reticle / XRHitTestResult pose.
   * Uses an XRAnchor when supported by the browser, otherwise falls back to a plain Object3D.
   */
  async place({ hitResult = null, reticlePose = null, arScene }) {
    this.clearAnchor();

    let placedViaAnchor = false;
    if (hitResult && typeof hitResult.createAnchor === 'function') {
      try {
        this.xrAnchor = await hitResult.createAnchor();
        placedViaAnchor = Boolean(this.xrAnchor);
      } catch {
        this.xrAnchor = null;
      }
    }

    if (!placedViaAnchor && reticlePose) {
      const obj = new THREE.Object3D();
      obj.name = 'WebXRFallbackAnchor';
      obj.position.copy(reticlePose.position);
      obj.quaternion.copy(reticlePose.quaternion);
      this.fallbackAnchorObj = obj;
    }

    if (reticlePose && arScene) {
      const cardPose = xrPoseToCardPose(reticlePose.position, reticlePose.quaternion);
      arScene.setPinchScale(this.defaultRealWorldScale);
      arScene.applyAnchorPose(cardPose.position, cardPose.quaternion);
    }

    this.isPlaced = true;
    return { anchored: placedViaAnchor };
  }

  /**
   * Sync the placed invitation pose from the live XRAnchor (or Object3D fallback).
   * Returns false if an active XRAnchor temporarily lost tracking this frame.
   */
  updateAnchorPose(xrFrame, referenceSpace, arScene) {
    if (!this.isPlaced || !arScene) return true;

    if (this.xrAnchor && xrFrame && referenceSpace) {
      const pose = xrFrame.getPose(this.xrAnchor.anchorSpace, referenceSpace);
      if (!pose) {
        return false;
      }
      this._mat.fromArray(pose.transform.matrix);
      this._pos.setFromMatrixPosition(this._mat);
      this._quat.setFromRotationMatrix(this._mat);
      const cardPose = xrPoseToCardPose(this._pos, this._quat);
      arScene.applyAnchorPose(cardPose.position, cardPose.quaternion);
      return true;
    }

    if (this.fallbackAnchorObj) {
      const cardPose = xrPoseToCardPose(
        this.fallbackAnchorObj.position,
        this.fallbackAnchorObj.quaternion
      );
      arScene.applyAnchorPose(cardPose.position, cardPose.quaternion);
      return true;
    }

    return true;
  }

  reposition() {
    this.clearAnchor();
    this.isPlaced = false;
  }

  clearAnchor() {
    if (this.xrAnchor) {
      try {
        this.xrAnchor.delete?.();
      } catch {
        // Ignore already-deleted anchor
      }
      this.xrAnchor = null;
    }
    this.fallbackAnchorObj = null;
  }

  dispose() {
    this.reposition();
  }
}
