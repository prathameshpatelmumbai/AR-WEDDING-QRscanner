import * as THREE from 'three';

// Artwork is the coordinate reference. Hide the anchor when it is lost,
// rather than integrating estimated camera movement and accumulating drift.
export class MindARFallbackController {
  constructor(containerEl, config, callbacks = {}) {
    this.containerEl = containerEl;
    this.config = config;
    this.callbacks = callbacks;
    this.running = false;
    this.targetVisible = false;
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
      this.callbacks.onLost?.();
    };
    // MindAR normalizes target width to one. Convert the complete scene
    // (including lighting and shadows) from metres to target units once.
    this.wrapper = new THREE.Group();
    this.wrapper.scale.setScalar(1 / this.config.qr.cardWidthMeters);
    this.wrapper.add(arScene.scene);
    this.anchor.group.add(this.wrapper);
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
      this.callbacks.onTick?.();
      mind.renderer.render(mind.scene, mind.camera);
    });
  }

  stop() {
    this.running = false;
    this.targetVisible = false;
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
