import './styles/main.css';
import * as THREE from 'three';
import { CameraManager } from './ar/camera.js';
import {
  computeCameraIntrinsics,
  computeCoverCameraParams,
  estimateQRPose,
} from './ar/poseEstimator.js';
import { PoseSmoother } from './ar/oneEuroFilter.js';
import { loadOpenCVAsync } from './ar/opencvLoader.js';
import { GyroDropoutSmoother } from './ar/gyroTracker.js';
import { AssetPreloader } from './ar/modelLoader.js';
import { AudioManager } from './ar/audioManager.js';
import { WeddingARScene } from './ar/arScene.js';
import { AR_STATES, InvitationStateMachine } from './ar/stateMachine.js';
import { MindARFallbackController } from './ar/mindarFallback.js';
import { initDesktopFallback, isMobileDevice } from './ui/desktopFallback.js';
import { PinchZoomController } from './ui/pinchZoom.js';

async function loadConfig() {
  const res = await fetch('./config.json', { cache: 'no-cache' });
  if (!res.ok) throw new Error('Failed to load config.json');
  return res.json();
}

function getExpectedQrUrl(config) {
  const cfg = config.qr?.expectedUrl;
  if (!cfg || cfg === 'auto') {
    return `${window.location.origin}${window.location.pathname}`;
  }
  return cfg;
}

class WeddingWebARApp {
  constructor(config) {
    this.config = config;
    this.params = new URLSearchParams(window.location.search);
    this.isDemoMode = this.params.get('demo') === '1';

    this.videoEl = document.getElementById('camera-video');
    this.canvasEl = document.getElementById('ar-canvas');
    this.mobileUiEl = document.getElementById('mobile-ui');
    this.mindarContainerEl = document.getElementById('mindar-container');

    this.permScreenEl = document.getElementById('permission-screen');
    this.permErrEl = document.getElementById('permission-error');
    this.btnStartEl = document.getElementById('btn-start-ar');
    this.scanOverlayEl = document.getElementById('scan-overlay');
    this.lostOverlayEl = document.getElementById('lost-overlay');
    this.toastBannerEl = document.getElementById('toast-banner');
    this.preloadWrapEl = document.getElementById('preload-bar-wrap');
    this.preloadFillEl = document.getElementById('preload-fill');
    this.preloadPctEl = document.getElementById('preload-pct');
    this.brandPillEl = document.getElementById('brand-pill');
    this.coupleBadgeEl = document.getElementById('couple-badge');
    this.btnTorchEl = document.getElementById('btn-torch');
    this.btnMuteEl = document.getElementById('btn-mute');
    this.iconSoundOnEl = document.getElementById('icon-sound-on');
    this.iconSoundOffEl = document.getElementById('icon-sound-off');
    this.btnReplayEl = document.getElementById('btn-replay');
    this.zoomChipEl = document.getElementById('zoom-chip');
    this.landscapeWarnEl = document.getElementById('landscape-warning');

    this.camera = new CameraManager(this.videoEl);
    this.arScene = new WeddingARScene(this.canvasEl, config);
    this.preloader = new AssetPreloader(this.arScene.renderer, config);
    this.audio = new AudioManager(config.ui?.enableAudio ?? true);
    this.gyro = new GyroDropoutSmoother();

    this.smoother = new PoseSmoother({
      minCutoff: config.tracking?.oneEuro?.minCutoff ?? 1.4,
      beta: config.tracking?.oneEuro?.beta ?? 18.0,
      dCutoff: config.tracking?.oneEuro?.dCutoff ?? 1.0,
      slerpAlpha: config.tracking?.rotationSlerpAlpha ?? 0.28,
    });

    this.stateMachine = new InvitationStateMachine(
      config.animations,
      (nextState, prevState) => this._onStateChanged(nextState, prevState)
    );

    this.qrWorker = null;
    this.workerBusy = false;
    this.detectCanvas = document.createElement('canvas');
    this.detectCtx = this.detectCanvas.getContext('2d', { willReadFrequently: true });

    this.intrinsics = null;
    this.videoSize = { width: 720, height: 1280 };
    this.detectScale = 1.0;
    this.lastDetectSendMs = 0;
    this.lastValidQrMs = 0;
    this.missedFrames = 0;
    this.lowLightCounter = 0;
    this.rafId = 0;
    this.lastFrameMs = performance.now();
    this.assetsReady = false;
    this.toastTimer = null;
    this.zoomTimer = null;
    this.mindarCtrl = null;
    this.pinchCtrl = null;
  }

  initUI() {
    this.mobileUiEl.classList.remove('hidden');

    const groom = this.config.couple?.groomName || 'Aarav';
    const bride = this.config.couple?.brideName || 'Meera';
    document.getElementById('welcome-names').textContent = `${groom} & ${bride}`;
    document.getElementById('welcome-blessing').textContent =
      this.config.couple?.blessing || '॥ श्री गणेशाय नमः ॥';
    this.coupleBadgeEl.textContent = `${groom} & ${bride}`;

    this.btnStartEl.addEventListener('click', () => this.startExperience());
    this.btnMuteEl.addEventListener('click', () => {
      const muted = this.audio.toggleMute();
      this.iconSoundOnEl.classList.toggle('hidden', muted);
      this.iconSoundOffEl.classList.toggle('hidden', !muted);
    });
    this.btnTorchEl.addEventListener('click', async () => {
      const next = await this.camera.setTorch(!this.camera.torchOn);
      this.btnTorchEl.classList.toggle('active', next);
    });
    this.btnReplayEl.addEventListener('click', () => {
      this.audio.unlock();
      this.arScene.celebration.reset();
      this.stateMachine.replay();
      this.audio.playCardOpenChime();
    });

    if (this.config.ui?.enablePinchZoom !== false) {
      this.pinchCtrl = new PinchZoomController(document.getElementById('app'), {
        minScale: this.config.ui?.pinchMinScale ?? 0.8,
        maxScale: this.config.ui?.pinchMaxScale ?? 1.2,
        onScaleChange: (scale) => {
          this.arScene.setPinchScale(scale);
          this.zoomChipEl.textContent = `${scale.toFixed(2)}×`;
          this.zoomChipEl.classList.remove('hidden');
          clearTimeout(this.zoomTimer);
          this.zoomTimer = setTimeout(() => {
            this.zoomChipEl.classList.add('hidden');
          }, 1200);
        },
      });
    }

    const updateOrientationWarn = () => {
      const isLandscape = window.innerWidth > window.innerHeight && window.innerHeight < 560;
      this.landscapeWarnEl.classList.toggle('hidden', !isLandscape);
      this._syncViewportProjection();
    };
    window.addEventListener('resize', updateOrientationWarn);
    window.addEventListener('pagehide', () => this.dispose());

    // Begin preloading 3D GLB assets immediately even while waiting for user tap
    this._startAssetPreload();

    // If demo mode requested via ?demo=1, auto-start virtual QR verification
    if (this.isDemoMode) {
      this.startExperience();
    }
  }

  _startAssetPreload() {
    this.preloadWrapEl.classList.remove('hidden');
    this.preloader
      .preloadAll((progress) => {
        const pct = Math.round(progress * 100);
        this.preloadFillEl.style.width = `${pct}%`;
        this.preloadPctEl.textContent = `${pct}%`;
      })
      .then((assets) => {
        this.assetsReady = true;
        this.arScene.attachModels(assets);
        this.preloadFillEl.style.width = '100%';
        this.preloadPctEl.textContent = '100%';
        setTimeout(() => {
          this.preloadWrapEl.classList.add('hidden');
        }, 450);
      })
      .catch((err) => {
        console.error('Model preload error:', err);
        this.showToast('Some 3D models failed to load. Check connection.', 4000);
      });
  }

  async startExperience() {
    this.btnStartEl.disabled = true;
    this.btnStartEl.textContent = 'Starting Camera…';
    this.permErrEl.classList.add('hidden');
    if (!this.isDemoMode) {
      this.audio.unlock();
    }

    // Attempt portrait orientation lock on supporting mobile browsers (Android Chrome PWA)
    try {
      await screen.orientation?.lock?.('portrait');
    } catch {
      // iOS Safari does not support screen.orientation.lock outside fullscreen
    }

    // Optional gyro dropout smoothing
    if (this.config.tracking?.useGyroDropoutSmoothing && !this.isDemoMode) {
      this.gyro.requestAndStart().catch(() => {});
    }

    // Check MindAR fallback flag
    const useMindAR =
      this.params.get('tracker') === 'mindar' ||
      this.config.tracking?.mode === 'mindar' ||
      this.config.tracking?.mindar?.enabled === true;

    if (useMindAR && !this.isDemoMode) {
      await this._startMindARFallback();
      return;
    }

    if (this.isDemoMode) {
      this.permScreenEl.classList.add('hidden');
      this.videoSize = { width: 720, height: 1280 };
      this._syncViewportProjection();
      this.stateMachine.onCameraReady();
      this.stateMachine.startScanning();
      this._startDemoLoop();
      return;
    }

    try {
      const camInfo = await this.camera.start();
      this.videoSize = { width: camInfo.width, height: camInfo.height };
      this.btnTorchEl.classList.toggle('hidden', !camInfo.torchSupported);

      this.permScreenEl.classList.add('hidden');
      this.scanOverlayEl.classList.remove('hidden');
      this._syncViewportProjection();

      this.stateMachine.onCameraReady();
      this.stateMachine.startScanning();

      this._initQRWorker();
      // Lazy-load OpenCV.js in background (pure-JS Homography+LM handles initial frames seamlessly)
      loadOpenCVAsync().catch(() => {});

      this.lastFrameMs = performance.now();
      this.rafId = requestAnimationFrame((t) => this._loop(t));
    } catch (err) {
      this.btnStartEl.disabled = false;
      this.btnStartEl.textContent = 'Retry Camera Access';
      this.permErrEl.textContent = err.message || 'Unable to start camera.';
      this.permErrEl.classList.remove('hidden');
    }
  }

  async _startMindARFallback() {
    try {
      this.permScreenEl.classList.add('hidden');
      this.mindarContainerEl.classList.remove('hidden');
      this.scanOverlayEl.classList.remove('hidden');
      this.stateMachine.onCameraReady();
      this.stateMachine.startScanning();

      this.mindarCtrl = new MindARFallbackController(this.mindarContainerEl, this.config, {
        onFound: () => {
          if (this.assetsReady) this.stateMachine.onTargetFound();
        },
        onLost: () => {
          this.stateMachine.onTargetLost();
        },
        onTick: () => {
          const now = performance.now();
          const dt = (now - this.lastFrameMs) * 0.001;
          this.lastFrameMs = now;
          const snap = this.stateMachine.update(
            dt,
            this.config.animations?.coupleRotateDegPerSec ?? 20.0
          );
          this.arScene.update(dt, now * 0.001, snap);
        },
      });
      await this.mindarCtrl.start(this.arScene);
    } catch (err) {
      this.showToast(`MindAR failed: ${err.message}`, 5000);
    }
  }

  _syncViewportProjection() {
    const cw = window.innerWidth || 390;
    const ch = window.innerHeight || 844;
    const fovDeg = this.config.tracking?.cameraFovDeg ?? 62;
    this.intrinsics = computeCameraIntrinsics(this.videoSize.width, this.videoSize.height, fovDeg);
    const cover = computeCoverCameraParams(
      this.videoSize.width,
      this.videoSize.height,
      cw,
      ch,
      this.intrinsics
    );
    this.arScene.resize(cw, ch, cover.fov, cover.aspect);

    const maxDim = this.config.tracking?.detectionMaxDimension ?? 640;
    this.detectScale = Math.min(1.0, maxDim / Math.max(this.videoSize.width, this.videoSize.height));
    this.detectCanvas.width = Math.max(160, Math.round(this.videoSize.width * this.detectScale));
    this.detectCanvas.height = Math.max(160, Math.round(this.videoSize.height * this.detectScale));
  }

  _initQRWorker() {
    if (this.qrWorker) this.qrWorker.terminate();
    this.qrWorker = new Worker(new URL('./workers/qrWorker.js', import.meta.url), {
      type: 'module',
    });

    this.qrWorker.onmessage = (event) => {
      this.workerBusy = false;
      const res = event.data;
      const now = performance.now();

      // Low-light check
      if (typeof res.avgLuma === 'number') {
        if (res.avgLuma < 44) {
          this.lowLightCounter += 1;
          if (this.lowLightCounter === 20 && !this.camera.torchOn) {
            const msg = this.camera.torchSupported
              ? 'Low light detected — tap the flashlight icon above'
              : 'Low light detected — move to a brighter spot';
            this.showToast(msg, 3800);
          }
        } else {
          this.lowLightCounter = 0;
        }
      }

      if (!res.found) {
        this.missedFrames += 1;
        return;
      }

      if (!res.urlMatched) {
        this.missedFrames += 1;
        this.showToast('Wrong QR code — point at the Wedding Invitation QR', 2600);
        return;
      }

      // Scale detected corners from downscaled frame back to native video coordinates
      const invScale = 1.0 / this.detectScale;
      const corners = {
        topLeft: { x: res.corners.topLeft.x * invScale, y: res.corners.topLeft.y * invScale },
        topRight: { x: res.corners.topRight.x * invScale, y: res.corners.topRight.y * invScale },
        bottomRight: { x: res.corners.bottomRight.x * invScale, y: res.corners.bottomRight.y * invScale },
        bottomLeft: { x: res.corners.bottomLeft.x * invScale, y: res.corners.bottomLeft.y * invScale },
      };

      const qrWidthMeters = this.config.qr?.physicalWidthMeters ?? 0.05;
      const pose = estimateQRPose(corners, qrWidthMeters, this.intrinsics);
      if (!pose || pose.rmse > 14.0) {
        this.missedFrames += 1;
        return;
      }

      this.missedFrames = 0;
      this.lastValidQrMs = now;
      this.gyro.syncBaseline();

      this.smoother.update(now, pose.position, pose.quaternion);

      // Reveal only after preloaded models are ready (preloaded during scanning)
      if (this.assetsReady) {
        this.stateMachine.onTargetFound();
      }
    };
  }

  _dispatchQRFrame(now) {
    if (this.workerBusy || !this.qrWorker) return;
    if (this.videoEl.readyState < 2 || this.videoEl.videoWidth === 0) return;

    const fps = this.config.tracking?.detectionFps ?? 24;
    const minIntervalMs = 1000 / Math.max(5, fps);
    if (now - this.lastDetectSendMs < minIntervalMs) return;

    this.lastDetectSendMs = now;
    this.workerBusy = true;

    const dw = this.detectCanvas.width;
    const dh = this.detectCanvas.height;
    this.detectCtx.drawImage(this.videoEl, 0, 0, dw, dh);
    const imgData = this.detectCtx.getImageData(0, 0, dw, dh);

    const attemptInvert = this.missedFrames > 0 && this.missedFrames % 6 === 0;
    this.qrWorker.postMessage(
      {
        buffer: imgData.data.buffer,
        width: dw,
        height: dh,
        expectedUrl: getExpectedQrUrl(this.config),
        validationMode: this.config.qr?.validationMode ?? 'origin-path',
        attemptInvert,
      },
      [imgData.data.buffer]
    );
  }

  _loop(now) {
    this.rafId = requestAnimationFrame((t) => this._loop(t));

    const dtSec = Math.min((now - this.lastFrameMs) * 0.001, 0.1);
    this.lastFrameMs = now;

    this._dispatchQRFrame(now);

    const lostTimeoutMs = this.config.tracking?.lostTimeoutMs ?? 1100;
    const sinceDetect = this.lastValidQrMs > 0 ? now - this.lastValidQrMs : Infinity;

    if (this.stateMachine.hasStartedExperience) {
      if (sinceDetect > lostTimeoutMs) {
        this.stateMachine.onTargetLost();
      } else if (sinceDetect > 16) {
        // Short dropout prediction with velocity decay + optional gyro delta
        const gyroDelta = this.gyro.enabled ? this.gyro.consumeDeltaQuaternion() : null;
        this.smoother.predict(now, gyroDelta);
      }
    }

    if (this.smoother.hasPose) {
      this.arScene.applyAnchorPose(this.smoother.position, this.smoother.quaternion);
    }

    const snap = this.stateMachine.update(
      dtSec,
      this.config.animations?.coupleRotateDegPerSec ?? 20.0
    );
    this.arScene.update(dtSec, now * 0.001, snap);
  }

  _startDemoLoop() {
    // Synthetic tilted table-top QR pose for headless/desktop preview verification (?demo=1)
    const demoPos = new THREE.Vector3(0.03, -0.02, -0.45);
    const demoQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.78, 0.10, 0.0));
    this.arScene.applyAnchorPose(demoPos, demoQuat);

    const tick = (now) => {
      this.rafId = requestAnimationFrame(tick);
      const dtSec = Math.min((now - this.lastFrameMs) * 0.001, 0.1);
      this.lastFrameMs = now;

      if (this.assetsReady && !this.stateMachine.hasStartedExperience) {
        this.stateMachine.onTargetFound();
      }

      const snap = this.stateMachine.update(
        dtSec,
        this.config.animations?.coupleRotateDegPerSec ?? 20.0
      );
      this.arScene.update(dtSec, now * 0.001, snap);
    };
    this.lastFrameMs = performance.now();
    this.rafId = requestAnimationFrame(tick);
  }

  _onStateChanged(nextState, prevState) {
    const isScanning = nextState === AR_STATES.SCANNING || nextState === AR_STATES.CAMERA_READY;
    const isLost = nextState === AR_STATES.LOST;

    this.scanOverlayEl.classList.toggle('hidden', !isScanning);
    this.lostOverlayEl.classList.toggle('hidden', !isLost);
    this.brandPillEl.classList.toggle('locked', this.stateMachine.hasStartedExperience && !isLost);
    this.btnReplayEl.classList.toggle('hidden', !this.stateMachine.hasStartedExperience);

    if (nextState === AR_STATES.CARD_OPEN && prevState === AR_STATES.CARD_GROW) {
      this.audio.playCardOpenChime();
    }

    if (nextState === AR_STATES.CELEBRATION && prevState === AR_STATES.COUPLE_RISE) {
      this.arScene.celebration.triggerBurst();
      this.audio.playPopperBurst();
    }
  }

  showToast(message, durationMs = 3000) {
    this.toastBannerEl.textContent = message;
    this.toastBannerEl.classList.remove('hidden');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastBannerEl.classList.add('hidden');
    }, durationMs);
  }

  dispose() {
    cancelAnimationFrame(this.rafId);
    this.qrWorker?.terminate();
    this.camera.stop();
    this.gyro.dispose();
    this.mindarCtrl?.stop();
    this.pinchCtrl?.dispose();
    this.preloader.dispose();
    this.arScene.dispose();
    this.audio.dispose();
  }
}

async function bootstrap() {
  let config;
  try {
    config = await loadConfig();
  } catch (err) {
    console.error(err);
    document.body.innerHTML =
      '<div style="padding:24px;color:#fff;font-family:sans-serif">Failed to load invitation config.</div>';
    return;
  }

  if (!isMobileDevice()) {
    await initDesktopFallback(config);
    return;
  }

  const app = new WeddingWebARApp(config);
  app.initUI();
  window.__weddingARApp = app;
}

bootstrap();
