import * as THREE from 'three';

/**
 * Optional MindAR Image-Target fallback adapter behind config.tracking.mode === 'mindar'.
 * Lazily loads MindAR Three.js from CDN only if explicitly enabled in config.json.
 */
export class MindARFallbackController {
  constructor(containerEl, config, callbacks = {}) {
    this.containerEl = containerEl;
    this.config = config;
    this.callbacks = callbacks;
    this.mindarThree = null;
    this.running = false;
  }

  async start(arScene) {
    const targetSrc = this.config.tracking?.mindar?.targetSrc || './targets/wedding-card.mind';
    const { MindARThree } = await import(
      /* @vite-ignore */
      'https://cdn.jsdelivr.net/npm/mind-ar@1.2.5/dist/mindar-image-three.prod.js'
    );

    this.mindarThree = new MindARThree({
      container: this.containerEl,
      imageTargetSrc: targetSrc,
      maxTrack: 1,
      filterMinCF: 0.0005,
      filterBeta: 0.001,
    });

    const anchor = this.mindarThree.addAnchor(0);
    anchor.onTargetFound = () => this.callbacks.onFound?.();
    anchor.onTargetLost = () => this.callbacks.onLost?.();

    // Reparent AR floating stage into MindAR anchor group (scaled to match target width)
    const scaleToTarget = (this.config.qr?.cardWidthMeters ?? 0.15) / 0.15;
    const wrapper = new THREE.Group();
    wrapper.scale.setScalar(scaleToTarget * 6.5);
    wrapper.add(arScene.pinchGroup);
    anchor.group.add(wrapper);

    await this.mindarThree.start();
    this.running = true;

    const { renderer, scene, camera } = this.mindarThree;
    renderer.setAnimationLoop(() => {
      if (!this.running) return;
      this.callbacks.onTick?.();
      renderer.render(scene, camera);
    });
  }

  stop() {
    this.running = false;
    if (this.mindarThree) {
      try {
        this.mindarThree.stop();
        this.mindarThree.renderer.setAnimationLoop(null);
      } catch {
        // Ignore teardown issues
      }
      this.mindarThree = null;
    }
  }
}
