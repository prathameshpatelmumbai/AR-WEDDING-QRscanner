import * as THREE from 'three';
import { AnchorContinuity } from './anchorContinuity.js';
import { VisualMotionTracker } from './visualMotionTracker.js';

// MindAR measurements remain authoritative; a separate render anchor bridges detection gaps.
export class MindARFallbackController {
  constructor(containerEl, config, callbacks = {}, gyro = null) {
    this.containerEl = containerEl;
    this.config = config;
    this.callbacks = callbacks;
    this.running = false;
    this.targetVisible = false;
    this.gyro = gyro;
    this.continuity = new AnchorContinuity();
    this.motion = new VisualMotionTracker();
    this.cameraQuaternion = new THREE.Quaternion();
    this.estimatedTranslation = new THREE.Vector3();
    this.lastFrameMs = 0;
    this.gapOrientation = new THREE.Quaternion();
    this.gapUsesGyro = false;
    this.trackedHasGyro = false;
  }

  async start(arScene) {
    const targetSrc = this.config.tracking.mindar.targetSrc;
    const response = await fetch(targetSrc);
    if (!response.ok) throw new Error('The invitation tracking target could not be loaded.');
    const { MindARThree } = await import('../vendor/mindar/mindar-image-three.prod.js');
    this.arScene = arScene;
    const mind = this.mindarThree = new MindARThree({
      container: this.containerEl, imageTargetSrc: targetSrc, maxTrack: 1,
      filterMinCF: 0.001, filterBeta: 0.01,
      warmupTolerance: 5, missTolerance: 5,
      uiLoading: 'no', uiScanning: 'no', uiError: 'no',
    });
    this.anchor = mind.addAnchor(0);
    this.anchor.onTargetFound = () => {
      this.targetVisible = true;
      this.callbacks.onFound?.();
    };
    this.anchor.onTargetLost = () => {
      this.targetVisible = false;
      this.gapOrientation.copy(this.cameraQuaternion);
      this.gapUsesGyro=this.trackedHasGyro;
      this.motion.reset();
      this.estimatedTranslation.set(0,0,0);
      this.motion.captureAnchorKeyframe(this.cameraQuaternion);
      this.callbacks.onLost?.();
    };
    // MindAR normalizes target width to one. Convert the complete scene
    // (including lighting and shadows) from metres to target units once.
    this.wrapper = new THREE.Group();
    this.wrapper.scale.setScalar(1 / this.config.qr.cardWidthMeters);
    this.wrapper.add(arScene.scene);
    this.renderAnchor = new THREE.Group();
    this.renderAnchor.name = 'PersistentInvitationAnchor';
    this.renderAnchor.matrixAutoUpdate = false;
    this.renderAnchor.visible = false;
    this.renderAnchor.add(this.wrapper);
    mind.scene.add(this.renderAnchor);
    mind.scene.environment = arScene.scene.environment;
    mind.scene.environmentIntensity = arScene.scene.environmentIntensity;
    mind.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    mind.renderer.toneMapping = arScene.renderer.toneMapping;
    mind.renderer.toneMappingExposure = arScene.renderer.toneMappingExposure;
    mind.renderer.shadowMap.enabled = true;
    mind.renderer.shadowMap.type = THREE.PCFShadowMap;
    arScene.externalRenderer = true;
    arScene.canvas.classList.add('hidden');
    await mind.start();
    this.running = true;
    mind.renderer.setAnimationLoop(() => {
      if (!this.running) return;
      this._updateContinuity(performance.now());
      this.callbacks.onTick?.();
      mind.renderer.render(mind.scene, mind.camera);
    });
  }

  _updateContinuity(now) {
    const dt = this.lastFrameMs ? Math.min(.1,(now-this.lastFrameMs)/1000) : 1/60;
    this.lastFrameMs=now;
    const mind=this.mindarThree;
    const hasGyro=!!this.gyro?.hasReading && now-this.gyro.lastOrientMs<1000 && (this.targetVisible || this.gapUsesGyro);
    if(hasGyro) this.gyro.getCameraQuaternion(this.cameraQuaternion,now);
    if(this.targetVisible) {
      this.trackedHasGyro=hasGyro;
      this.continuity.observe(this.anchor.group.matrix,this.cameraQuaternion,dt);
    } else if(this.continuity.hasPose && this.config.tracking?.continuity?.enabled !== false) {
      // Estimate translation only while sufficiently many background features agree.
      // Low texture / occlusion freezes translation instead of inventing movement.
      const width=this.config.qr.cardWidthMeters;
      const depth=Math.abs(this.continuity.lastMeasured.elements[14])*width;
      const projection=mind.controller.getProjectionMatrix();
      const fov=2*Math.atan(1/projection[5])*180/Math.PI;
      const motion=this.motion.trackFrame(mind.video,{
        cameraWorldQuat:this.cameraQuaternion,hasGyro,
        sceneDepthMeters:depth,fovDeg:fov,isShaking:this.gyro?.isShaking() || false,
      },now);
      if(motion.inliers>=6) {
        if(hasGyro) this.estimatedTranslation.copy(motion.cameraWorldPos).clampLength(0,.25).divideScalar(width);
        else if(!this.gapUsesGyro) this.cameraQuaternion.copy(this.gapOrientation).multiply(motion.quat);
      }
      this.continuity.predict(this.cameraQuaternion,this.estimatedTranslation);
    }
    this.renderAnchor.visible=this.continuity.hasPose && (this.targetVisible || this.config.tracking?.continuity?.enabled !== false);
    this.renderAnchor.matrix.copy(this.continuity.matrix);
  }

  resetAnchor() {
    this.continuity.reset();this.motion.reset();this.estimatedTranslation.set(0,0,0);
    if(this.renderAnchor)this.renderAnchor.visible=false;
  }

  stop() {
    this.running = false;
    this.targetVisible = false;
    this.resetAnchor();
    const mind = this.mindarThree;
    if (mind) {
      mind.renderer.setAnimationLoop(null);
      mind.controller?.stopProcessVideo();
      mind.video?.srcObject?.getTracks().forEach(track => track.stop());
      mind.video?.remove();
      window.removeEventListener('resize', mind._boundResize);
      mind.renderer.dispose();
      this.wrapper?.remove(this.arScene.scene);
      this.containerEl.replaceChildren();
      this.mindarThree = null;
    }
    if (this.arScene) {
      this.arScene.externalRenderer = false;
      this.arScene.canvas.classList.remove('hidden');
    }
  }
}
