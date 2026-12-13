import * as THREE from 'three';
import { XREstimatedLight } from 'three/examples/jsm/webxr/XREstimatedLight.js';
import { createWebXRReticle, RETICLE_STATES } from './reticle.js';
import { WebXRPlacementManager } from './placement.js';

/**
 * Feature-detect WebXR 'immersive-ar' session support.
 */
export async function isWebXRARSupported() {
  if (typeof navigator === 'undefined' || !navigator.xr) return false;
  if (typeof navigator.xr.isSessionSupported !== 'function') return false;
  try {
    return await navigator.xr.isSessionSupported('immersive-ar');
  } catch {
    return false;
  }
}

/**
 * Normalize WebXR requestSession errors into actionable user-facing messages.
 */
export function formatWebXRError(err) {
  const name = err?.name || '';
  const msg = String(err?.message || '');
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    return 'WebXR requires HTTPS. Open this invitation over an HTTPS connection.';
  }
  if (name === 'NotAllowedError' || /permission|denied/i.test(msg)) {
    return 'Camera permission was denied. Allow camera access in browser settings and retry.';
  }
  if (name === 'NotSupportedError') {
    return 'WebXR surface tracking is not supported on this device/browser.';
  }
  if (name === 'SecurityError') {
    return 'WebXR session blocked (HTTPS and a user tap are required).';
  }
  return msg || 'Unable to start WebXR AR session.';
}

/**
 * Manages the full WebXR 'immersive-ar' lifecycle:
 * - Hit-test from viewer space with 0.30m square reticle & 10-frame stability gate
 * - Optional plane-detection faint polygon outlines (silently skipped if unsupported)
 * - Optional XRAnchor placement (Object3D fallback) + Reposition support
 * - Optional XREstimatedLight illumination + ground shadow tracking
 * - Session end, permission errors, and tracking-lost recovery
 */
export class WebXRARController {
  constructor({
    arScene,
    stateMachine,
    config,
    domOverlayRoot = null,
    onStateUpdate = null,
    onPlaced = null,
    onReposition = null,
    onTrackingLost = null,
    onSessionEnd = null,
    onError = null,
  }) {
    this.arScene = arScene;
    this.stateMachine = stateMachine;
    this.config = config;
    this.domOverlayRoot = domOverlayRoot;

    this.callbacks = {
      onStateUpdate,
      onPlaced,
      onReposition,
      onTrackingLost,
      onSessionEnd,
      onError,
    };

    this.session = null;
    this.referenceSpace = null;
    this.viewerSpace = null;
    this.hitTestSource = null;
    this.xrLight = null;
    this.defaultEnv = null;
    this.running = false;
    this.trackingLost = false;
    this.lastHitResult = null;
    this.lastFrameMs = 0;
    this._placing = false;

    this.reticle = createWebXRReticle({
      sizeMeters: 0.30,
      stableFramesRequired: 10,
      lerpAlpha: 0.28,
      slerpAlpha: 0.28,
    });
    this.placement = new WebXRPlacementManager({
      defaultRealWorldScale: 1.35,
    });

    // Optional detected-plane faint polygon outlines
    this.planesGroup = new THREE.Group();
    this.planesGroup.name = 'WebXRDetectedPlanes';
    this._planeOutlines = new Map();
    this._planeMat = new THREE.LineBasicMaterial({
      color: new THREE.Color('#FFFFFF'),
      transparent: true,
      opacity: 0.24,
    });
    this._planeMatrix = new THREE.Matrix4();

    this._onSelectBound = () => this._handleSelect();
    this._onSessionEndBound = () => this._handleSessionEnded();
    this._onBeforeXRSelectBound = (e) => {
      if (e.target?.closest?.('button, a, .modal-backdrop')) {
        e.preventDefault();
      }
    };
  }

  async start() {
    if (this.running) return;
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      throw new Error('WebXR requires HTTPS. Please open this page over HTTPS.');
    }
    if (typeof navigator === 'undefined' || !navigator.xr) {
      throw new Error('WebXR is not available in this browser.');
    }

    const sessionOptions = {
      requiredFeatures: ['hit-test'],
      optionalFeatures: ['dom-overlay', 'plane-detection', 'anchors', 'light-estimation'],
    };
    if (this.domOverlayRoot) {
      sessionOptions.domOverlay = { root: this.domOverlayRoot };
    }

    let session;
    try {
      session = await navigator.xr.requestSession('immersive-ar', sessionOptions);
    } catch (err) {
      const friendly = formatWebXRError(err);
      const wrapped = new Error(friendly);
      wrapped.cause = err;
      throw wrapped;
    }

    this.session = session;
    const renderer = this.arScene.renderer;
    renderer.xr.enabled = true;
    renderer.xr.setReferenceSpaceType('local');

    try {
      await renderer.xr.setSession(session);
      this.referenceSpace = await session.requestReferenceSpace('local');
      this.viewerSpace = await session.requestReferenceSpace('viewer');
      this.hitTestSource = await session.requestHitTestSource({ space: this.viewerSpace });
    } catch (err) {
      await session.end().catch(() => {});
      this.session = null;
      throw new Error(formatWebXRError(err));
    }

    // Attach reticle, plane outline container, and optional WebXR light estimation
    this.arScene.scene.add(this.reticle.group);
    this.arScene.scene.add(this.planesGroup);
    this.defaultEnv = this.arScene.scene.environment;

    try {
      this.xrLight = new XREstimatedLight(renderer, true);
      this.xrLight.addEventListener('estimationstart', () => {
        if (!this.running) return;
        this.arScene.setWebXRLightEstimation?.(true, this.xrLight);
      });
      this.xrLight.addEventListener('estimationend', () => {
        this.arScene.setWebXRLightEstimation?.(false, null, this.defaultEnv);
      });
      this.arScene.scene.add(this.xrLight);
    } catch {
      this.xrLight = null;
    }

    if (this.domOverlayRoot) {
      this.domOverlayRoot.addEventListener('beforexrselect', this._onBeforeXRSelectBound);
    }
    session.addEventListener('select', this._onSelectBound);
    session.addEventListener('end', this._onSessionEndBound);

    this.running = true;
    this.trackingLost = false;
    this.lastHitResult = null;
    this.reticle.resetToSearching();
    this.placement.reposition();
    this.lastFrameMs = performance.now();

    this._emitState(RETICLE_STATES.SEARCHING, 0);

    renderer.setAnimationLoop((timeMs, xrFrame) => this._onXRFrame(timeMs, xrFrame));
  }

  _emitState(reticleState, consecutiveHits) {
    this.callbacks.onStateUpdate?.({
      state: reticleState,
      consecutiveHits,
      stableRequired: this.reticle.stableFramesRequired,
      canPlace: this.reticle.isStableToPlace(),
    });
  }

  _updateDetectedPlanes(xrFrame) {
    const planes = xrFrame?.detectedPlanes;
    if (!planes || !this.referenceSpace) return;

    this.planesGroup.visible = !this.placement.isPlaced;
    if (this.placement.isPlaced) return;

    for (const [plane, entry] of this._planeOutlines.entries()) {
      if (!planes.has(plane)) {
        entry.line.geometry.dispose();
        this.planesGroup.remove(entry.line);
        this._planeOutlines.delete(plane);
      }
    }

    for (const plane of planes) {
      const pose = xrFrame.getPose(plane.planeSpace, this.referenceSpace);
      if (!pose || !plane.polygon || plane.polygon.length < 3) continue;

      let entry = this._planeOutlines.get(plane);
      if (!entry || entry.lastChangedTime !== plane.lastChangedTime) {
        const pts = plane.polygon.map((p) => new THREE.Vector3(p.x, p.y + 0.001, p.z));
        if (!entry) {
          const geo = new THREE.BufferGeometry().setFromPoints(pts);
          const line = new THREE.LineLoop(geo, this._planeMat);
          this.planesGroup.add(line);
          entry = { line, lastChangedTime: plane.lastChangedTime };
          this._planeOutlines.set(plane, entry);
        } else {
          entry.line.geometry.dispose();
          entry.line.geometry = new THREE.BufferGeometry().setFromPoints(pts);
          entry.lastChangedTime = plane.lastChangedTime;
        }
      }

      this._planeMatrix.fromArray(pose.transform.matrix);
      entry.line.position.setFromMatrixPosition(this._planeMatrix);
      entry.line.quaternion.setFromRotationMatrix(this._planeMatrix);
    }
  }

  _setTrackingLost(lost) {
    if (this.trackingLost === lost) return;
    this.trackingLost = lost;
    this.callbacks.onTrackingLost?.(lost);
  }

  _onXRFrame(timeMs, xrFrame) {
    if (!this.running) return;

    const dtSec = Math.min(Math.max((timeMs - this.lastFrameMs) * 0.001, 0), 0.1);
    this.lastFrameMs = timeMs;
    const timeSec = timeMs * 0.001;

    if (xrFrame && this.referenceSpace) {
      const viewerPose = xrFrame.getViewerPose(this.referenceSpace);
      if (!viewerPose) {
        this._setTrackingLost(true);
      } else {
        this._setTrackingLost(false);

        if (!this.placement.isPlaced && this.hitTestSource) {
          const hits = xrFrame.getHitTestResults(this.hitTestSource);
          if (hits.length > 0) {
            const hit = hits[0];
            const pose = hit.getPose(this.referenceSpace);
            if (pose) {
              this.lastHitResult = hit;
              const nextState = this.reticle.updateFromHitMatrix(pose.transform.matrix, timeSec);
              this._emitState(nextState, this.reticle.getConsecutiveHits());
            } else {
              this.lastHitResult = null;
              const nextState = this.reticle.updateFromHitMatrix(null, timeSec);
              this._emitState(nextState, 0);
            }
          } else {
            this.lastHitResult = null;
            const nextState = this.reticle.updateFromHitMatrix(null, timeSec);
            this._emitState(nextState, 0);
          }

          this._updateDetectedPlanes(xrFrame);
        } else if (this.placement.isPlaced) {
          const anchorOk = this.placement.updateAnchorPose(
            xrFrame,
            this.referenceSpace,
            this.arScene
          );
          if (!anchorOk) {
            this._setTrackingLost(true);
          }
        }
      }
    }

    const snap = this.stateMachine.update(
      dtSec,
      this.config.animations?.coupleRotateDegPerSec ?? 20.0
    );
    this.arScene.update(dtSec, timeSec, snap);
  }

  async _handleSelect() {
    if (!this.running || this._placing || this.placement.isPlaced) return;
    if (!this.reticle.isStableToPlace()) return;

    const reticlePose = this.reticle.getPose();
    if (!reticlePose) return;

    this._placing = true;
    try {
      await this.placement.place({
        hitResult: this.lastHitResult,
        reticlePose,
        arScene: this.arScene,
      });
      this.reticle.markPlaced();
      this.planesGroup.visible = false;
      this._emitState(RETICLE_STATES.PLACED, this.reticle.getConsecutiveHits());
      this.callbacks.onPlaced?.();
    } catch (err) {
      this.callbacks.onError?.(formatWebXRError(err));
    } finally {
      this._placing = false;
    }
  }

  reposition() {
    if (!this.running) return;
    this.placement.reposition();
    this.reticle.resetToSearching();
    this.planesGroup.visible = true;
    this.lastHitResult = null;
    this._emitState(RETICLE_STATES.SEARCHING, 0);
    this.callbacks.onReposition?.();
  }

  _cleanupResources() {
    this.running = false;
    const renderer = this.arScene?.renderer;
    if (renderer) {
      renderer.setAnimationLoop(null);
      renderer.xr.enabled = false;
    }

    if (this.hitTestSource) {
      try {
        this.hitTestSource.cancel();
      } catch {
        // Ignore cancel errors
      }
      this.hitTestSource = null;
    }

    if (this.domOverlayRoot) {
      this.domOverlayRoot.removeEventListener('beforexrselect', this._onBeforeXRSelectBound);
    }
    if (this.session) {
      this.session.removeEventListener('select', this._onSelectBound);
      this.session.removeEventListener('end', this._onSessionEndBound);
      this.session = null;
    }

    this.placement.dispose();
    this.arScene.scene.remove(this.reticle.group);
    this.reticle.dispose();

    for (const entry of this._planeOutlines.values()) {
      entry.line.geometry.dispose();
      this.planesGroup.remove(entry.line);
    }
    this._planeOutlines.clear();
    this._planeMat.dispose();
    this.arScene.scene.remove(this.planesGroup);

    if (this.xrLight) {
      this.arScene.scene.remove(this.xrLight);
      this.xrLight.dispose();
      this.xrLight = null;
    }
    this.arScene.setWebXRLightEstimation?.(false, null, this.defaultEnv);
    this.referenceSpace = null;
    this.viewerSpace = null;
  }

  _handleSessionEnded() {
    if (!this.running && !this.session) return;
    this._cleanupResources();
    this.callbacks.onSessionEnd?.();
  }

  async stop() {
    const sess = this.session;
    this._cleanupResources();
    if (sess) {
      try {
        await sess.end();
      } catch {
        // Ignore session end errors
      }
    }
  }
}
