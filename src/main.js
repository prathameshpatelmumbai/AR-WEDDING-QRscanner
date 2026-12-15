import { prepareTrackedImage, startWorldTrackedSession } from './ar/worldTrackedSession.js';
import './styles/main.css';
import * as THREE from 'three';
import { CameraManager } from './ar/camera.js';
import {
  cameraPoseToWorldAnchor,
  computeCameraIntrinsics,
  computeCoverCameraParams,
  estimateQRPose,
} from './ar/poseEstimator.js';
import { PoseSmoother } from './ar/oneEuroFilter.js';
import { loadOpenCVAsync } from './ar/opencvLoader.js';
import { WorldOrientationTracker } from './ar/gyroTracker.js';
import { VisualMotionTracker } from './ar/visualMotionTracker.js';
import { SurfaceDetector, SurfacePlaneEstimator, computeHorizontalSurfacePose } from './ar/surfaceDetector.js';
import { XR8SlamController } from './ar/xr8SlamController.js';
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
    this.xr8FeedCanvasEl = document.getElementById('xr8-feed-canvas');
    this.canvasEl = document.getElementById('ar-canvas');
    this.mobileUiEl = document.getElementById('mobile-ui');
    this.mindarContainerEl = document.getElementById('mindar-container');

    this.permScreenEl = document.getElementById('permission-screen');
    this.permErrEl = document.getElementById('permission-error');
    this.btnStartEl = document.getElementById('btn-start-ar');
    this.scanOverlayEl = document.getElementById('scan-overlay');
    this.lostOverlayEl = document.getElementById('lost-overlay');
    this.surfaceOverlayEl = document.getElementById('surface-overlay');
    this.surfaceHudCardEl = document.getElementById('surface-hud-card');
    this.surfaceInstructionEl = document.getElementById('surface-instruction');
    this.surfaceProgressTrackEl = document.getElementById('surface-progress-track');
    this.surfaceProgressFillEl = document.getElementById('surface-progress-fill');
    this.surfaceTapPillEl = document.getElementById('surface-tap-pill');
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
    this.btnRescanEl = document.getElementById('btn-rescan');
    this.zoomChipEl = document.getElementById('zoom-chip');
    this.landscapeWarnEl = document.getElementById('landscape-warning');

    this.camera = new CameraManager(this.videoEl);
    this.arScene = new WeddingARScene(this.canvasEl, config);
    this.preloader = new AssetPreloader(this.arScene.renderer, config);
    this.audio = new AudioManager(config.ui?.enableAudio ?? true);
    this.gyro = new WorldOrientationTracker();
    this.visualTracker = new VisualMotionTracker();
    this.surfaceDetector = new SurfaceDetector();
    this.surfaceEstimator = new SurfacePlaneEstimator();
    this.xr8Ctrl = new XR8SlamController();
    this.usingXr8 = false;

    this.worldAnchor = null;
    this.anchorLocked = false;
    this.qrScannedForSurface = false;
    this.scannedSurfaceDistance = 0.36;
    this.pendingSurfacePose = null;
    this._tapStart = null;
    this.spawnSettleWindowMs = 350;
    this._camWorldQuat = new THREE.Quaternion();
    this._gyroAlignQuat = new THREE.Quaternion();
    this._hasGyroAlign = false;

    this.smoother = new PoseSmoother({
      minCutoff: config.tracking?.oneEuro?.minCutoff ?? 0.85,
      beta: config.tracking?.oneEuro?.beta ?? 14.0,
      dCutoff: config.tracking?.oneEuro?.dCutoff ?? 1.0,
      slerpAlpha: config.tracking?.rotationSlerpAlpha ?? 0.16,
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
    this.fullDetectW = 360;
    this.fullDetectH = 640;
    this.trackedRoi = null;
    this.pendingCrop = null;
    this.roiMissedCount = 0;
    this.emaDetectMs = 6.0;
    this.pendingReadbackMs = 0;
    this.barcodeDetector = null;
    this.barcodeBusy = false;
    this.hasVideoFrameCallback = false;
    this.videoFrameSeq = 0;
    this.lastScannedVideoSeq = -1;
    this.lastVfcMs = 0;
    this.vfcHandle = 0;
    this.searchSkipToggle = 0;
    this.useInlineQrFallback = false;
    this.hasShownPinchHint = false;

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

    if (!this.isDemoMode && !this.params.has('tracker')) {
      prepareTrackedImage(this.config).then(target => { this.xrTarget = target; }).catch(()=>{});
    }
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
      if (this.mindarCtrl && !this.mindarCtrl.targetVisible && !this.config.tracking?.continuity?.enabled) this.stateMachine.onTargetLost();
      this.audio.playCardOpenChime();
    });
    this.btnRescanEl?.addEventListener('click', () => {
      this.rescanTarget();
    });

    if (this.config.ui?.enablePinchZoom !== false) {
      this.pinchCtrl = new PinchZoomController(document.getElementById('app'), {
        minScale: this.config.ui?.pinchMinScale ?? 0.45,
        maxScale: this.config.ui?.pinchMaxScale ?? 2.4,
        shouldIgnoreEvent: () => !this.permScreenEl.classList.contains('hidden'),
        onTransformChange: ({ scale, rotationRad }) => {
          this.arScene.setPinchScale(scale);
          this.arScene.setUserRotationRad(rotationRad);

          const rawDeg = Math.round(((rotationRad * 180) / Math.PI) % 360);
          const normDeg = ((rawDeg + 540) % 360) - 180;
          const hasScale = Math.abs(scale - 1.0) >= 0.03;
          const hasRot = Math.abs(normDeg) >= 2;

          if (hasScale && hasRot) {
            this.zoomChipEl.textContent = `Size ${scale.toFixed(2)}× • ${normDeg}° ↺`;
          } else if (hasRot) {
            this.zoomChipEl.textContent = `Rotate ${normDeg}° ↺`;
          } else {
            this.zoomChipEl.textContent = `Size ${scale.toFixed(2)}× ↺`;
          }

          this.zoomChipEl.classList.remove('hidden');
          clearTimeout(this.zoomTimer);
          this.zoomTimer = setTimeout(() => {
            if (Math.abs(scale - 1.0) < 0.03 && Math.abs(normDeg) < 2) {
              this.zoomChipEl.classList.add('hidden');
            }
          }, 2400);
        },
      });
      this.zoomChipEl.addEventListener('click', () => {
        this.pinchCtrl?.reset();
      });
    }

    this._setupSurfaceTapListener();

    const updateOrientationWarn = () => {
      const isLandscape = window.innerWidth > window.innerHeight && window.innerHeight < 560;
      this.landscapeWarnEl.classList.toggle('hidden', !isLandscape);
      this._syncViewportProjection();
    };
    window.addEventListener('resize', updateOrientationWarn);
    window.addEventListener('pagehide', () => this.dispose());
    window.addEventListener('pageshow', event => { if (event.persisted) window.location.reload(); });

    // Begin preloading 3D GLB assets immediately even while waiting for user tap
    this.assetsPromise = this._startAssetPreload();

    // If demo mode requested via ?demo=1, auto-start virtual QR verification
    if (this.isDemoMode) {
      this.startExperience();
    }
  }

  _startAssetPreload() {
    this.preloadWrapEl.classList.remove('hidden');
    return this.preloader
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
        this.assetsReady = true; // Never block the invitation card if 3D models time out
        this.preloadWrapEl.classList.add('hidden');
      });
  }

  async startExperience() {
    this.btnStartEl.disabled = true;
    this.btnStartEl.textContent = 'Starting Camera…';
    this.permErrEl.classList.add('hidden');

    if (this.xrTarget) {
      this.audio.unlock();
      try { await startWorldTrackedSession(this,this.xrTarget); return; }
      catch { /* Use camera image tracking when native tracking is unavailable. */ }
    }
    // Synchronously trigger gesture-gated APIs BEFORE any await (critical for iOS Safari)
    if (!this.isDemoMode) {
      this.audio.unlock();
      if (this.config.tracking?.useGyroDropoutSmoothing || this.config.tracking?.continuity?.enabled) {
        this.gyro.requestAndStart().catch(() => {});
      }
    }

    // Attempt portrait orientation lock on supporting mobile browsers (Android Chrome PWA)
    try {
      await screen.orientation?.lock?.('portrait');
    } catch {
      // iOS Safari does not support screen.orientation.lock outside fullscreen
    }

    // Check MindAR fallback flag
    const useMindAR =
      this.params.get('tracker') === 'mindar' ||
      this.config.tracking?.mode === 'mindar' ||
      this.config.tracking?.mindar?.enabled === true;

    if (useMindAR && this.params.get('tracker') !== 'qr' && !this.isDemoMode) {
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

    // Prefer commercial 8th Wall 6DoF WebSLAM (zero shake + 1:1 metric approach scale) when ready
    const allowXr8 =
      this.params.get('tracker') !== 'vio' &&
      this.config.tracking?.useXr8Slam !== false &&
      Boolean(this.xr8FeedCanvasEl);
    if (allowXr8) {
      const xr8Ready = await XR8SlamController.waitUntilReady(3200);
      if (xr8Ready && XR8SlamController.isSupported()) {
        try {
          await this._startXr8Experience();
          return;
        } catch (err) {
          console.warn('XR8 SLAM fallback to CameraManager + VIO:', err?.message || err);
          this.xr8Ctrl.stop();
          this.usingXr8 = false;
          this.xr8FeedCanvasEl?.classList.add('hidden');
          this.videoEl.classList.remove('hidden');
        }
      }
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
      this._initBarcodeDetector();
      this._startVideoFrameWatcher();
      // Only load ~20MB OpenCV.js if explicitly opted-in via config.tracking.useOpenCV
      if (this.config.tracking?.useOpenCV === true) {
        loadOpenCVAsync().catch(() => {});
      }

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
      // Start the camera and image tracker while the invitation downloads.
      this.lastFrameMs = performance.now();
      this.permScreenEl.classList.add('hidden');
      this.videoEl.classList.add('hidden');
      this.mindarContainerEl.classList.remove('hidden');
      this.scanOverlayEl.classList.remove('hidden');
      this.stateMachine.onCameraReady();
      this.stateMachine.startScanning();

      this.mindarCtrl = new MindARFallbackController(this.mindarContainerEl, this.config, {
        onFound: () => {
          this.lostOverlayEl.classList.add('hidden');
          this.brandPillEl.classList.add('locked');
          if (this.assetsReady) this.stateMachine.onTargetFound();
        },
        onLost: () => {
          if (this.config.tracking?.continuity?.enabled && this.stateMachine.hasStartedExperience) {
            this.brandPillEl.classList.remove('locked');
            this.lostOverlayEl.querySelector('p').textContent='Position estimated • Show the card to realign';
            this.lostOverlayEl.classList.remove('hidden');
          } else this.stateMachine.onTargetLost();
        },
        onTick: () => {
          if (this.mindarCtrl.targetVisible && this.assetsReady) this.stateMachine.onTargetFound();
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
      this.mindarCtrl.gyro = this.gyro;
      await this.mindarCtrl.start(this.arScene);
    } catch (err) {
      this.mindarCtrl?.stop();
      this.mindarCtrl = null;
      this.mindarContainerEl.classList.add('hidden');
      this.scanOverlayEl.classList.add('hidden');
      this.permScreenEl.classList.remove('hidden');
      this.btnStartEl.disabled = false;
      this.btnStartEl.textContent = 'Retry Camera';
      this.permErrEl.textContent = err?.message || 'Camera access failed. Allow camera access in your browser, then retry.';
      this.permErrEl.classList.remove('hidden');
    }
  }

  async _startXr8Experience() {
    this.usingXr8 = true;
    this.btnTorchEl.classList.add('hidden');
    this.videoEl.classList.add('hidden');
    this.xr8FeedCanvasEl.classList.remove('hidden');

    this._initQRWorker();

    await this.xr8Ctrl.start({
      feedCanvas: this.xr8FeedCanvasEl,
      arScene: this.arScene,
      onCameraReady: () => {
        this.permScreenEl.classList.add('hidden');
        this.scanOverlayEl.classList.remove('hidden');
        this._syncViewportProjection();
        this.stateMachine.onCameraReady();
        this.stateMachine.startScanning();
        this.xr8Ctrl.setStage('qr');
      },
      onQrFramePixels: ({ pixels, width, height, meanLuma, now }) => {
        this._dispatchXr8QRPixels(pixels, width, height, meanLuma, now);
      },
      onSurfaceUpdate: ({ pose, ready, confidence, reason, hitDistance }) => {
        if (this.worldAnchor || !this.qrScannedForSurface) return;
        this.pendingSurfacePose = {
          position: pose.position.clone(),
          quaternion: pose.quaternion.clone(),
          anchoredWithGyro: true,
          hitDistance,
          isWorldAbsolute: true,
        };
        this.arScene.setSurfaceReticle({
          visible: true,
          position: pose.position,
          quaternion: pose.quaternion,
          ready,
          confidence,
        });
        this.stateMachine.setSurfaceLocked(ready);
        this._updateSurfaceHud({ ready, confidence, reason, hitDistance });
      },
      onTick: (dtSec, now) => {
        if (this.worldAnchor) {
          this.arScene.applyAnchorPose(this.worldAnchor.position, this.worldAnchor.quaternion);
        }
        const snap = this.stateMachine.update(
          dtSec,
          this.config.animations?.coupleRotateDegPerSec ?? 20.0
        );
        this.arScene.update(dtSec, now * 0.001, snap);
      },
      onException: (err) => {
        console.warn('XR8 runtime exception:', err);
      },
    });
  }

  _dispatchXr8QRPixels(pixels, width, height, meanLuma, now) {
    if (this.workerBusy || (!this.qrWorker && !this.useInlineQrFallback)) return;
    const baseFps = this.config.tracking?.detectionFps ?? 24;
    const adaptiveIntervalMs = Math.max(1000 / Math.max(6, baseFps), this.emaDetectMs * 1.6);
    if (now - this.lastDetectSendMs < adaptiveIntervalMs) return;
    this.lastDetectSendMs = now;

    if (this.videoSize.width !== width || this.videoSize.height !== height) {
      this.videoSize = { width, height };
    }

    this.workerBusy = true;
    this.pendingReadbackMs = 0;
    this.pendingCrop = { sx: 0, sy: 0, sw: width, sh: height, dw: width, dh: height };

    const copy = new Uint8ClampedArray(pixels);
    const attemptInvert = !this.trackedRoi && this.missedFrames > 0 && this.missedFrames % 4 === 0;

    if (this.useInlineQrFallback) {
      import('jsqr')
        .then(({ default: jsQR }) => {
          const t0 = performance.now();
          const code = jsQR(copy, width, height, {
            inversionAttempts: attemptInvert ? 'attemptBoth' : 'dontInvert',
          });
          this.workerBusy = false;
          if (!code || !code.location) {
            this._handleQRResult({ found: false, urlMatched: false, avgLuma: meanLuma, detectMs: performance.now() - t0 });
            return;
          }
          this._handleQRResult({
            found: true,
            urlMatched: this._matchesExpectedUrl(code.data),
            payload: code.data,
            avgLuma: meanLuma,
            detectMs: performance.now() - t0,
            corners: {
              topLeft: code.location.topLeftCorner,
              topRight: code.location.topRightCorner,
              bottomRight: code.location.bottomRightCorner,
              bottomLeft: code.location.bottomLeftCorner,
            },
          });
        })
        .catch(() => {
          this.workerBusy = false;
        });
      return;
    }

    this.qrWorker.postMessage(
      {
        buffer: copy.buffer,
        width,
        height,
        expectedUrl: getExpectedQrUrl(this.config),
        validationMode: this.config.qr?.validationMode ?? 'origin-path',
        attemptInvert,
      },
      [copy.buffer]
    );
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

    const maxDim = this.config.tracking?.detectionMaxDimension ?? 460;
    const scale = Math.min(1.0, maxDim / Math.max(this.videoSize.width, this.videoSize.height));
    this.fullDetectW = Math.max(160, Math.round(this.videoSize.width * scale));
    this.fullDetectH = Math.max(160, Math.round(this.videoSize.height * scale));
    if (!this.trackedRoi) {
      this.detectCanvas.width = this.fullDetectW;
      this.detectCanvas.height = this.fullDetectH;
    }
  }

  _initBarcodeDetector() {
    if (typeof window === 'undefined' || !('BarcodeDetector' in window)) return;
    if (typeof window.BarcodeDetector.getSupportedFormats === 'function') {
      window.BarcodeDetector.getSupportedFormats()
        .then((formats) => {
          if (Array.isArray(formats) && formats.includes('qr_code')) {
            this.barcodeDetector = new window.BarcodeDetector({ formats: ['qr_code'] });
          }
        })
        .catch(() => {});
    }
  }

  _startVideoFrameWatcher() {
    if (typeof this.videoEl.requestVideoFrameCallback !== 'function') {
      this.hasVideoFrameCallback = false;
      return;
    }
    this.hasVideoFrameCallback = true;
    this.lastVfcMs = performance.now();
    const onFrame = () => {
      this.videoFrameSeq += 1;
      this.lastVfcMs = performance.now();
      if (this.videoEl && this.videoEl.srcObject) {
        this.vfcHandle = this.videoEl.requestVideoFrameCallback(onFrame);
      }
    };
    this.vfcHandle = this.videoEl.requestVideoFrameCallback(onFrame);
  }

  _updateTrackedRoiFromCorners(corners) {
    const xs = [corners.topLeft.x, corners.topRight.x, corners.bottomRight.x, corners.bottomLeft.x];
    const ys = [corners.topLeft.y, corners.topRight.y, corners.bottomRight.y, corners.bottomLeft.y];
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const span = Math.max(maxX - minX, maxY - minY, 64);
    const pad = Math.max(48, span * 0.42);

    const vw = this.videoSize.width;
    const vh = this.videoSize.height;
    const sx = Math.max(0, Math.floor(minX - pad));
    const sy = Math.max(0, Math.floor(minY - pad));
    const ex = Math.min(vw, Math.ceil(maxX + pad));
    const ey = Math.min(vh, Math.ceil(maxY + pad));
    const sw = Math.max(96, ex - sx);
    const sh = Math.max(96, ey - sy);
    this.trackedRoi = { sx, sy, sw, sh };
  }

  _matchesExpectedUrl(rawPayload) {
    const mode = this.config.qr?.validationMode ?? 'origin-path';
    if (mode === 'any-for-dev') return true;
    const expected = getExpectedQrUrl(this.config);
    if (!expected) return true;
    try {
      const a = new URL(rawPayload);
      const b = new URL(expected);
      const pa = a.pathname.replace(/\/index\.html$/i, '').replace(/\/+$/, '');
      const pb = b.pathname.replace(/\/index\.html$/i, '').replace(/\/+$/, '');
      if (mode === 'exact-url') {
        return `${a.origin}${pa}${a.search}` === `${b.origin}${pb}${b.search}`;
      }
      return `${a.origin}${pa}`.toLowerCase() === `${b.origin}${pb}`.toLowerCase();
    } catch {
      return String(rawPayload || '').trim().replace(/\/+$/, '').toLowerCase() ===
        String(expected).trim().replace(/\/+$/, '').toLowerCase();
    }
  }

  _initQRWorker() {
    if (this.qrWorker) {
      this.qrWorker.terminate();
      this.qrWorker = null;
    }
    this.useInlineQrFallback = false;

    try {
      this.qrWorker = new Worker(new URL('./workers/qrWorker.js', import.meta.url));
      this.qrWorker.onmessage = (event) => {
        this.workerBusy = false;
        this._handleQRResult(event.data);
      };
      this.qrWorker.onerror = () => {
        // Fallback smoothly to in-thread jsQR if a mobile webview blocks Worker scripts
        this.workerBusy = false;
        this.useInlineQrFallback = true;
        this.qrWorker?.terminate();
        this.qrWorker = null;
      };
    } catch {
      this.useInlineQrFallback = true;
      this.qrWorker = null;
    }
  }

  _handleQRResult(res) {
    const now = performance.now();

    const totalProcMs = (res.detectMs || 0) + this.pendingReadbackMs;
    if (totalProcMs > 0 && totalProcMs < 150) {
      this.emaDetectMs = this.emaDetectMs * 0.8 + totalProcMs * 0.2;
    }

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
      this.roiMissedCount += 1;
      if (this.trackedRoi && this.roiMissedCount >= 2) {
        this.trackedRoi = null; // widen back to full-frame search
      }
      return;
    }

    if (!res.urlMatched) {
      this.missedFrames += 1;
      this.roiMissedCount += 1;
      this.showToast('Wrong QR code — point at the Wedding Invitation QR', 2600);
      return;
    }

    // Map detected corners from ROI/downscaled crop back to native video coordinates
    const crop = this.pendingCrop || {
      sx: 0,
      sy: 0,
      sw: this.videoSize.width,
      sh: this.videoSize.height,
      dw: this.detectCanvas.width,
      dh: this.detectCanvas.height,
    };
    const scaleX = crop.sw / crop.dw;
    const scaleY = crop.sh / crop.dh;
    const mapPt = (pt) => ({
      x: crop.sx + pt.x * scaleX,
      y: crop.sy + pt.y * scaleY,
    });

    const corners = {
      topLeft: mapPt(res.corners.topLeft),
      topRight: mapPt(res.corners.topRight),
      bottomRight: mapPt(res.corners.bottomRight),
      bottomLeft: mapPt(res.corners.bottomLeft),
    };

    const qrWidthMeters = this.config.qr?.physicalWidthMeters ?? 0.05;
    const prevPose = this.smoother.hasPose
      ? { position: this.smoother.position, quaternion: this.smoother.quaternion }
      : null;
    const pose = estimateQRPose(corners, qrWidthMeters, this.intrinsics, prevPose);
    if (!pose || pose.rmse > 10.0) {
      this.missedFrames += 1;
      this.roiMissedCount += 1;
      return;
    }

    this.missedFrames = 0;
    this.roiMissedCount = 0;
    this.lastValidQrMs = now;
    this._updateTrackedRoiFromCorners(corners);
    this.gyro.syncBaseline();

    this.smoother.update(now, pose.position, pose.quaternion);

    const usePersistentWorldAnchor = this.config.tracking?.persistentWorldAnchor !== false;
    const requireSurfaceTap = this.config.tracking?.requireSurfaceTap !== false;

    if (usePersistentWorldAnchor && requireSurfaceTap) {
      this.scannedSurfaceDistance = THREE.MathUtils.clamp(pose.position.length(), 0.24, 1.4);
      if (!this.qrScannedForSurface && !this.stateMachine.hasStartedExperience) {
        this.qrScannedForSurface = true;
        this.trackedRoi = null;
        this.surfaceDetector.reset();
        this.visualTracker.keyframePosReset();
        if (this.usingXr8) {
          this.xr8Ctrl.setStage('surface');
        } else {
          if (this.gyro.hasReading) {
            this.gyro.getCameraQuaternion(this._camWorldQuat);
          } else {
            this._camWorldQuat.copy(this.visualTracker.quat);
          }
          this.surfaceEstimator.calibrateFromQRPose(pose.position, this._camWorldQuat);
        }
        this.stateMachine.enterSurfaceScan();
        this.showToast('QR verified! Aim at any flat surface', 2600);
      }
      return;
    }

    if (usePersistentWorldAnchor) {
      const anchoredWithGyro = this.gyro.hasReading;
      if (anchoredWithGyro) {
        this.gyro.getCameraQuaternion(this._camWorldQuat);
        this._hasGyroAlign = true;
        this._gyroAlignQuat.identity();
      } else {
        this._camWorldQuat.copy(this.visualTracker.quat);
        this._hasGyroAlign = false;
      }
      const worldPose = cameraPoseToWorldAnchor(
        this.smoother.position,
        this.smoother.quaternion,
        this._camWorldQuat
      );

      if (!this.worldAnchor) {
        this.worldAnchor = {
          position: worldPose.position,
          quaternion: worldPose.quaternion,
          anchoredWithGyro,
          spawnTimeMs: now,
        };
      } else if (!this.anchorLocked) {
        // Refine world anchor cleanly during initial 350ms settle window
        this.worldAnchor.position.copy(worldPose.position);
        this.worldAnchor.quaternion.copy(worldPose.quaternion);
        this.worldAnchor.anchoredWithGyro = anchoredWithGyro;
      }

      this.arScene.setCameraWorldQuaternion(this._camWorldQuat);
      this.arScene.applyAnchorPose(this.worldAnchor.position, this.worldAnchor.quaternion);
    }

    // Reveal immediately (models attach when ready)
    this.stateMachine.onTargetFound();
  }

  _setupSurfaceTapListener() {
    this._activePointers = new Set();

    this._onPointerDown = (e) => {
      this._activePointers.add(e.pointerId);
      if (this._activePointers.size > 1 || this.pinchCtrl?.isTwoFingerActive()) {
        // Cancel pending single-tap whenever a 2nd finger touches down
        this._tapStart = null;
        return;
      }
      if (!this.stateMachine.getSnapshot().isSurfacePhase) return;
      if (e.isPrimary === false) return;
      if (e.target.closest('button, a, .modal-backdrop')) return;
      this._tapStart = {
        x: e.clientX,
        y: e.clientY,
        time: performance.now(),
        pointerId: e.pointerId,
      };
    };

    this._onPointerUp = (e) => {
      this._activePointers.delete(e.pointerId);
      const start = this._tapStart;
      this._tapStart = null;
      if (!this.stateMachine.getSnapshot().isSurfacePhase) return;
      if (this._activePointers.size > 0 || this.pinchCtrl?.isTwoFingerActive()) return;
      if (e.target.closest('button, a, .modal-backdrop')) return;
      if (!start || start.pointerId !== e.pointerId) return;

      const moved = Math.hypot(e.clientX - start.x, e.clientY - start.y);
      const elapsed = performance.now() - start.time;
      if (moved > 20 || elapsed > 700) return;

      if (this.stateMachine.state === AR_STATES.SURFACE_READY) {
        this.confirmSurfacePlacement();
      } else if (this.stateMachine.state === AR_STATES.SURFACE_SCAN) {
        this.showToast('Hold steady a moment — scanning flat surface…', 1800);
      }
    };

    this._onPointerCancel = (e) => {
      this._activePointers.delete(e.pointerId);
      this._tapStart = null;
    };

    document.addEventListener('pointerdown', this._onPointerDown, { passive: true });
    document.addEventListener('pointerup', this._onPointerUp, { passive: true });
    document.addEventListener('pointercancel', this._onPointerCancel, { passive: true });
  }

  confirmSurfacePlacement() {
    if (this.stateMachine.hasStartedExperience) return false;
    if (!this.pendingSurfacePose) {
      const pose = computeHorizontalSurfacePose(
        this._camWorldQuat,
        this.scannedSurfaceDistance,
        this.gyro.hasReading
      );
      this.pendingSurfacePose = {
        position: pose.position,
        quaternion: pose.quaternion,
        anchoredWithGyro: this.gyro.hasReading,
      };
    }

    const now = performance.now();
    if (this.usingXr8) {
      this.xr8Ctrl.setStage('placed');
    } else {
      if (this.gyro.hasReading) {
        this.gyro.getCameraQuaternion(this._camWorldQuat, now);
      }
      this.visualTracker.captureAnchorKeyframe(this._camWorldQuat);
      this.visualTracker.prevLuma = null;
      this.visualTracker.prevGyroQuat = this._camWorldQuat.clone();
    }

    this.worldAnchor = {
      position: this.pendingSurfacePose.position.clone(),
      quaternion: this.pendingSurfacePose.quaternion.clone(),
      anchoredWithGyro: this.pendingSurfacePose.anchoredWithGyro,
      spawnTimeMs: now,
    };
    this.anchorLocked = true;
    this.arScene.setSurfaceReticle({ visible: false });
    if (this.usingXr8) {
      this.arScene.setCameraWorldPose(this.xr8Ctrl.cameraPosition, this.xr8Ctrl.cameraQuaternion);
    } else {
      this.arScene.setCameraWorldPose(this.visualTracker.cameraWorldPos, this._camWorldQuat);
    }
    this.arScene.applyAnchorPose(this.worldAnchor.position, this.worldAnchor.quaternion);
    this.audio.unlock();
    this.stateMachine.confirmSurfacePlacement();
    return true;
  }

  _updateSurfaceHud(surf) {
    if (!this.surfaceInstructionEl || !this.surfaceProgressFillEl) return;
    const pct = Math.round(Math.max(0, Math.min(1, surf.confidence)) * 100);
    this.surfaceProgressFillEl.style.width = `${pct}%`;

    const distTag =
      typeof surf.hitDistance === 'number' && Number.isFinite(surf.hitDistance)
        ? ` (${surf.hitDistance.toFixed(2)} m)`
        : '';

    const msgMap = {
      dark: 'More light needed to detect flat surface',
      tilt: 'Tilt phone down toward any flat surface',
      edge: 'Center square away from table edges',
      moving: 'Move slowly over flat surface…',
      uneven: 'Aim directly over a flat, uncluttered surface',
      scanning: `Detecting flat surface${distTag}…`,
      ready: `Flat surface locked${distTag}!`,
    };
    this.surfaceInstructionEl.textContent = msgMap[surf.reason] || msgMap.scanning;
    this.surfaceHudCardEl?.classList.toggle('locked', surf.ready);
    this.surfaceTapPillEl?.classList.toggle('hidden', !surf.ready);
  }

  _updateSurfaceDetectionLoop(now) {
    const fovDeg = this.config.tracking?.cameraFovDeg ?? 62;
    let vioRes = null;

    if (this.gyro.hasReading) {
      this.gyro.getCameraQuaternion(this._camWorldQuat, now);
      this._hasGyroAlign = true;
      this._gyroAlignQuat.identity();
      if (!this.isDemoMode) {
        vioRes = this.visualTracker.trackFrame(
          this.videoEl,
          {
            cameraWorldQuat: this._camWorldQuat,
            hasGyro: true,
            sceneDepthMeters: this.surfaceEstimator.lastHitDistance,
            fovDeg,
            isShaking: this.gyro.isShaking(),
          },
          now
        );
      }
    } else {
      vioRes = this.visualTracker.trackFrame(
        this.videoEl,
        {
          hasGyro: false,
          sceneDepthMeters: this.surfaceEstimator.lastHitDistance,
          fovDeg,
        },
        now
      );
      this._camWorldQuat.copy(vioRes.quat);
      this._hasGyroAlign = false;
    }

    const camPos = this.visualTracker.cameraWorldPos;
    this.arScene.setCameraWorldPose(camPos, this._camWorldQuat);

    const prelimPose = computeHorizontalSurfacePose(
      this._camWorldQuat,
      {
        surfaceY: this.surfaceEstimator.surfaceY,
        cameraWorldPos: camPos,
        hitDistanceMeters: this.surfaceEstimator.lastHitDistance,
      },
      this.gyro.hasReading
    );

    const surf = this.surfaceDetector.analyze(
      this.isDemoMode ? null : this.videoEl,
      {
        cameraWorldQuat: this._camWorldQuat,
        hasGyro: this.gyro.hasReading,
        downDot: prelimPose.downDot,
      },
      now
    );

    const linEst =
      this.gyro.hasReading && !this.isDemoMode
        ? this.gyro.getLinearMotionEstimate(now)
        : { valid: false, speedMps: 0 };
    const focalPx =
      this.intrinsics?.fy ?? (1280 * 0.5) / Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5));

    const planeEst = this.surfaceEstimator.update({
      downDot: prelimPose.downDot,
      hasGyro: this.gyro.hasReading,
      cameraWorldPos: camPos,
      scaleFactor: surf.scaleFactor ?? 1.0,
      vioScaleFactor: vioRes?.scaleRatio ?? 1.0,
      meanShiftPx: surf.meanShiftPx ?? 0,
      focalPx,
      linearSpeedMps: linEst.valid ? linEst.speedMps : 0,
      reason: surf.reason,
      dtSec: surf.dtSec ?? 0.065,
    });

    const surfacePose = computeHorizontalSurfacePose(
      this._camWorldQuat,
      {
        surfaceY: planeEst.surfaceY,
        cameraWorldPos: camPos,
        hitDistanceMeters: planeEst.hitDistance,
      },
      this.gyro.hasReading
    );

    if (!this.isDemoMode && typeof surf.meanLuma === 'number') {
      this.arScene.adaptNaturalLighting(surf.meanLuma);
    }

    // Store anchor relative to cameraWorldPos since confirmSurfacePlacement resets keyframe origin to (0,0,0)
    this.pendingSurfacePose = {
      position: surfacePose.position.clone().sub(camPos),
      quaternion: surfacePose.quaternion,
      anchoredWithGyro: this.gyro.hasReading,
      hitDistance: surfacePose.hitDistance,
    };

    this.arScene.setSurfaceReticle({
      visible: true,
      position: surfacePose.position,
      quaternion: surfacePose.quaternion,
      ready: surf.ready,
      confidence: surf.confidence,
    });
    this.stateMachine.setSurfaceLocked(surf.ready);
    this._updateSurfaceHud({ ...surf, hitDistance: surfacePose.hitDistance });
  }

  rescanTarget() {
    if (this.worldSession) { this.worldSession.reset(); return; }
    if (this.mindarCtrl) {
      this.mindarCtrl.resetAnchor();
      this.lostOverlayEl.classList.add('hidden');
      this.pinchCtrl?.reset();
      this.arScene.celebration.reset();
      this.stateMachine.resetToScanning();
      return;
    }
    this.worldAnchor = null;
    this.anchorLocked = false;
    this.qrScannedForSurface = false;
    this.pendingSurfacePose = null;
    this._hasGyroAlign = false;
    this._gyroAlignQuat.identity();
    this.trackedRoi = null;
    this.missedFrames = 0;
    this.roiMissedCount = 0;
    this.lastValidQrMs = 0;
    this.smoother.reset();
    this.visualTracker.reset();
    this.surfaceDetector.reset();
    this.surfaceEstimator.reset();
    this.pinchCtrl?.reset();
    this.arScene.resetAnchor();
    if (this.usingXr8) {
      this.xr8Ctrl.recenter();
    }
    this.stateMachine.resetToScanning();
  }

  _dispatchQRFrame(now) {
    if (this.workerBusy || (!this.qrWorker && !this.useInlineQrFallback)) return;
    if (this.videoEl.readyState < 2 || this.videoEl.videoWidth === 0) return;

    // Only skip duplicate frame if videoFrameCallback is actively firing within last 250ms
    if (
      this.hasVideoFrameCallback &&
      now - this.lastVfcMs < 250 &&
      this.videoFrameSeq === this.lastScannedVideoSeq
    ) {
      return;
    }

    const baseFps = this.config.tracking?.detectionFps ?? 24;
    const adaptiveIntervalMs = Math.max(1000 / Math.max(6, baseFps), this.emaDetectMs * 1.6);
    if (now - this.lastDetectSendMs < adaptiveIntervalMs) return;

    this.lastDetectSendMs = now;
    if (this.hasVideoFrameCallback) {
      this.lastScannedVideoSeq = this.videoFrameSeq;
    }

    // Opportunistic native BarcodeDetector search (never blocks worker fallback!)
    if (!this.trackedRoi && this.barcodeDetector && !this.barcodeBusy) {
      this.barcodeBusy = true;
      this.barcodeDetector
        .detect(this.videoEl)
        .then((codes) => {
          this.barcodeBusy = false;
          if (!codes || codes.length === 0) return;
          for (const c of codes) {
            if (!this._matchesExpectedUrl(c.rawValue)) continue;
            if (Array.isArray(c.cornerPoints) && c.cornerPoints.length === 4) {
              this._updateTrackedRoiFromCorners({
                topLeft: c.cornerPoints[0],
                topRight: c.cornerPoints[1],
                bottomRight: c.cornerPoints[2],
                bottomLeft: c.cornerPoints[3],
              });
              break;
            }
          }
        })
        .catch(() => {
          this.barcodeBusy = false;
        });
      this.searchSkipToggle = (this.searchSkipToggle + 1) % 2;
      if (this.searchSkipToggle === 1) return;
    }

    this.workerBusy = true;

    let sx = 0;
    let sy = 0;
    let sw = this.videoSize.width;
    let sh = this.videoSize.height;
    let dw = this.fullDetectW;
    let dh = this.fullDetectH;

    if (this.trackedRoi) {
      const maxRoi = this.config.tracking?.roiSizePx ?? 260;
      sx = this.trackedRoi.sx;
      sy = this.trackedRoi.sy;
      sw = this.trackedRoi.sw;
      sh = this.trackedRoi.sh;
      const roiScale = Math.min(1.0, maxRoi / Math.max(sw, sh));
      dw = Math.max(96, Math.round(sw * roiScale));
      dh = Math.max(96, Math.round(sh * roiScale));
    }

    if (this.detectCanvas.width !== dw || this.detectCanvas.height !== dh) {
      this.detectCanvas.width = dw;
      this.detectCanvas.height = dh;
    }

    const tRead0 = performance.now();
    this.detectCtx.drawImage(this.videoEl, sx, sy, sw, sh, 0, 0, dw, dh);
    const imgData = this.detectCtx.getImageData(0, 0, dw, dh);
    this.pendingReadbackMs = performance.now() - tRead0;
    this.pendingCrop = { sx, sy, sw, sh, dw, dh };

    const attemptInvert = !this.trackedRoi && this.missedFrames > 0 && this.missedFrames % 4 === 0;
    if (this.useInlineQrFallback) {
      import('jsqr').then(({ default: jsQR }) => {
        const t0 = performance.now();
        const code = jsQR(imgData.data, dw, dh, {
          inversionAttempts: attemptInvert ? 'attemptBoth' : 'dontInvert',
        });
        this.workerBusy = false;
        if (!code || !code.location) {
          this._handleQRResult({ found: false, urlMatched: false, detectMs: performance.now() - t0 });
          return;
        }
        this._handleQRResult({
          found: true,
          urlMatched: this._matchesExpectedUrl(code.data),
          payload: code.data,
          detectMs: performance.now() - t0,
          corners: {
            topLeft: code.location.topLeftCorner,
            topRight: code.location.topRightCorner,
            bottomRight: code.location.bottomRightCorner,
            bottomLeft: code.location.bottomLeftCorner,
          },
        });
      }).catch(() => {
        this.workerBusy = false;
      });
      return;
    }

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

    // Re-sync camera projection if iOS/Android dynamically updates stream dimensions
    if (
      this.videoEl.videoWidth > 0 &&
      (this.videoEl.videoWidth !== this.videoSize.width ||
        this.videoEl.videoHeight !== this.videoSize.height)
    ) {
      this.videoSize = { width: this.videoEl.videoWidth, height: this.videoEl.videoHeight };
      this.trackedRoi = null;
      this._syncViewportProjection();
    }

    const dtSec = Math.max(0, (now - this.lastFrameMs) * 0.001);
    this.lastFrameMs = now;

    const usePersistentWorldAnchor = this.config.tracking?.persistentWorldAnchor !== false;

    if (usePersistentWorldAnchor) {
      if (!this.worldAnchor && this.qrScannedForSurface) {
        this._updateSurfaceDetectionLoop(now);
      } else {
        // Lock world anchor permanently after initial 350ms settle window -> no QR needed ever again!
        if (this.worldAnchor && !this.anchorLocked && now - this.worldAnchor.spawnTimeMs >= this.spawnSettleWindowMs) {
          this.anchorLocked = true;
        }

        if (!this.anchorLocked) {
          this._dispatchQRFrame(now);
        }

        if (this.worldAnchor) {
          const fovDeg = this.config.tracking?.cameraFovDeg ?? 62;
          const sceneDepth = Math.max(
            0.24,
            this.worldAnchor.position.distanceTo(this.visualTracker.cameraWorldPos)
          );

          if (this.gyro.hasReading) {
            this.gyro.getCameraQuaternion(this._camWorldQuat, now);
            // If gyro started after pre-gyro spawn, align gyro to current visual frame without moving worldAnchor
            if (!this._hasGyroAlign) {
              this._gyroAlignQuat
                .copy(this.visualTracker.quat)
                .multiply(this._camWorldQuat.clone().invert());
              this._hasGyroAlign = true;
            }
            if (!this.worldAnchor.anchoredWithGyro) {
              this._camWorldQuat.premultiply(this._gyroAlignQuat).normalize();
            }

            // Visual-Inertial Odometry: shake-gated 3DoF camera translation + keyframe drift lock
            const vio = this.visualTracker.trackFrame(
              this.videoEl,
              {
                cameraWorldQuat: this._camWorldQuat,
                hasGyro: true,
                sceneDepthMeters: sceneDepth,
                fovDeg,
                isShaking: this.gyro.isShaking(),
              },
              now
            );
            this.arScene.adaptNaturalLighting(vio.meanLuma);
            this.arScene.setCameraWorldPose(vio.cameraWorldPos, this._camWorldQuat);
          } else {
            // Gyroless fallback: pyramidal sub-pixel visual orientation tracking (fixed pitch sign)
            const vio = this.visualTracker.trackFrame(
              this.videoEl,
              {
                hasGyro: false,
                sceneDepthMeters: sceneDepth,
                fovDeg,
              },
              now
            );
            this._camWorldQuat.copy(vio.quat);
            this.arScene.adaptNaturalLighting(vio.meanLuma);
            this.arScene.setCameraWorldPose(vio.cameraWorldPos, this._camWorldQuat);
          }

          this.arScene.applyAnchorPose(this.worldAnchor.position, this.worldAnchor.quaternion);
        } else {
          // Pre-spawn: keep visual tracker synced to baseline
          if (!this.gyro.hasReading) {
            this.visualTracker.updateFromVideo(
              this.videoEl,
              this.config.tracking?.cameraFovDeg ?? 62,
              now
            );
          }
        }
      }
    } else {
      this._dispatchQRFrame(now);

      const baseLostMs = this.config.tracking?.lostTimeoutMs ?? 2200;
      const activeState = this.stateMachine.activeSequenceState;
      const inReveal =
        activeState === AR_STATES.QR_FOUND ||
        activeState === AR_STATES.CARD_GROW ||
        activeState === AR_STATES.CARD_OPEN ||
        activeState === AR_STATES.COUPLE_RISE ||
        activeState === AR_STATES.CELEBRATION;
      const lostTimeoutMs = inReveal ? Math.max(baseLostMs, 3800) : baseLostMs;
      const sinceDetect = this.lastValidQrMs > 0 ? now - this.lastValidQrMs : Infinity;

      if (this.stateMachine.hasStartedExperience) {
        if (sinceDetect > lostTimeoutMs) {
          this.stateMachine.onTargetLost();
        } else if (sinceDetect > 16) {
          const gyroDelta = this.gyro.enabled ? this.gyro.consumeDeltaQuaternion() : null;
          this.smoother.predict(now, gyroDelta);
        }
      }

      if (this.smoother.hasPose) {
        this.arScene.applyAnchorPose(this.smoother.position, this.smoother.quaternion);
      }
    }

    const snap = this.stateMachine.update(
      dtSec,
      this.config.animations?.coupleRotateDegPerSec ?? 20.0
    );
    this.arScene.update(dtSec, now * 0.001, snap);
  }

  _startDemoLoop() {
    const demoStep = this.params.get('step');
    const demoPos = new THREE.Vector3(0.025, -0.01, -0.48);
    const demoQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.76, 0.10, 0.0));

    if (demoStep === 'surface') {
      this.qrScannedForSurface = true;
      this.scannedSurfaceDistance = 0.45;
      this.surfaceDetector.reset();
      this.surfaceEstimator.reset(0.45);
      this.stateMachine.enterSurfaceScan();
    } else {
      this.arScene.applyAnchorPose(demoPos, demoQuat);
    }

    const tick = (now) => {
      this.rafId = requestAnimationFrame(tick);
      const dtSec = Math.min((now - this.lastFrameMs) * 0.001, 0.1);
      this.lastFrameMs = now;

      if (demoStep === 'surface' && !this.worldAnchor && this.qrScannedForSurface) {
        this._updateSurfaceDetectionLoop(now);
      } else if (demoStep === 'page3' && this.assetsReady && !this.stateMachine.hasStartedExperience) {
        this.stateMachine.jumpToPage3();
      } else if (demoStep === 'page2' && this.assetsReady && !this.stateMachine.hasStartedExperience) {
        this.stateMachine.jumpToPage2();
      } else if (demoStep !== 'surface' && demoStep !== 'page2' && demoStep !== 'page3' && this.assetsReady && !this.stateMachine.hasStartedExperience) {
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
    const isSurface =
      nextState === AR_STATES.SURFACE_SCAN || nextState === AR_STATES.SURFACE_READY;
    const isLost = nextState === AR_STATES.LOST;

    this.scanOverlayEl.classList.toggle('hidden', !isScanning);
    this.surfaceOverlayEl?.classList.toggle('hidden', !isSurface);
    const estimated = this.config.tracking?.continuity?.enabled && this.mindarCtrl?.continuity?.isEstimated;
    this.lostOverlayEl.classList.toggle('hidden', !isLost && !estimated);
    this.brandPillEl.classList.toggle(
      'locked',
      (this.stateMachine.hasStartedExperience || nextState === AR_STATES.SURFACE_READY) && !isLost && !estimated
    );
    this.btnReplayEl.classList.toggle('hidden', !this.stateMachine.hasStartedExperience);
    this.btnRescanEl?.classList.toggle(
      'hidden',
      (!this.stateMachine.hasStartedExperience && !isSurface) || this.isDemoMode
    );

    if (nextState === AR_STATES.CARD_OPEN && prevState === AR_STATES.CARD_GROW) {
      // Pop 360-degree party poppers immediately in every direction as the book page opens!
      this.arScene.celebration.triggerBurst();
      this.audio.playCardOpenChime();
      this.audio.playPopperBurst();
    }

    if (nextState === AR_STATES.PAGE2_OPEN || nextState === AR_STATES.PAGE3_OPEN) {
      this.arScene.celebration.triggerBurst();
      this.audio.playCardOpenChime();
      this.audio.playPopperBurst();
      if (!this.isDemoMode) {
        this.showToast(nextState === AR_STATES.PAGE2_OPEN ? 'Haldi Ceremony • 11 AM' : 'Chapter Three • Jungle Celebration', 3200);
      }
    }

    if (nextState === AR_STATES.ROTATE_LOOP && !this.hasShownPinchHint && !this.isDemoMode) {
      this.hasShownPinchHint = true;
      this.showToast('Use 2 fingers to pinch-resize or circle-rotate', 3600);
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
    this.worldSession?.stop().catch(()=>{}); this.xrTarget?.image.close();
    cancelAnimationFrame(this.rafId);
    if (this.vfcHandle && typeof this.videoEl?.cancelVideoFrameCallback === 'function') {
      this.videoEl.cancelVideoFrameCallback(this.vfcHandle);
    }
    if (this._onPointerDown) document.removeEventListener('pointerdown', this._onPointerDown);
    if (this._onPointerUp) document.removeEventListener('pointerup', this._onPointerUp);
    if (this._onPointerCancel) document.removeEventListener('pointercancel', this._onPointerCancel);
    this.qrWorker?.terminate();
    this.xr8Ctrl?.stop();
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
