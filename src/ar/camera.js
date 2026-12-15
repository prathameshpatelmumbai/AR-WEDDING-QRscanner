/**
 * Mobile-first rear camera manager with torch support and friendly diagnostics.
 */
export class CameraManager {
  constructor(videoEl) {
    this.videoEl = videoEl;
    this.stream = null;
    this.track = null;
    this.torchSupported = false;
    this.torchOn = false;
  }

  async start() {
    if (!window.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
      throw createCameraError('INSECURE_CONTEXT', 'Camera access requires HTTPS. Please open this invitation over a secure link.');
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw createCameraError('UNSUPPORTED', 'Your browser does not support camera access. Try iOS Safari 16+ or Android Chrome.');
    }

    this.stop();

    const constraintTiers = [
      {
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30 },
        },
      },
      {
        audio: false,
        video: { facingMode: { ideal: 'environment' } },
      },
      {
        audio: false,
        video: true,
      },
    ];

    let lastErr = null;
    for (const constraints of constraintTiers) {
      try {
        this.stream = await navigator.mediaDevices.getUserMedia(constraints);
        break;
      } catch (err) {
        lastErr = err;
        // Do not retry on explicit permission denial or missing hardware
        if (
          err?.name === 'NotAllowedError' ||
          err?.name === 'PermissionDeniedError' ||
          err?.name === 'SecurityError' ||
          err?.name === 'NotFoundError' ||
          err?.name === 'DevicesNotFoundError'
        ) {
          throw mapGetUserMediaError(err);
        }
      }
    }

    if (!this.stream) {
      throw mapGetUserMediaError(lastErr);
    }

    this.videoEl.setAttribute('playsinline', '');
    this.videoEl.setAttribute('webkit-playsinline', '');
    this.videoEl.setAttribute('muted', '');
    this.videoEl.setAttribute('autoplay', '');
    this.videoEl.muted = true;
    this.videoEl.playsInline = true;
    this.videoEl.autoplay = true;
    this.videoEl.srcObject = this.stream;

    // Trigger play immediately for iOS Safari, then wait for valid video dimensions
    const playPromise = this.videoEl.play().catch((e) => e);

    await new Promise((resolve, reject) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.videoEl.removeEventListener('loadedmetadata', checkReady);
        this.videoEl.removeEventListener('canplay', checkReady);
        this.videoEl.removeEventListener('playing', checkReady);
        this.videoEl.removeEventListener('error', onErr);
        resolve();
      };
      const checkReady = () => {
        if (this.videoEl.videoWidth > 0 && this.videoEl.videoHeight > 0) {
          finish();
        }
      };
      const onErr = (e) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(createCameraError('VIDEO_ERROR', 'Unable to start camera preview.', e));
      };
      const timer = setTimeout(() => {
        if (this.videoEl.videoWidth > 0) finish();
        else finish(); // Allow main loop to pick up dimensions once decoded
      }, 2200);

      if (this.videoEl.readyState >= 1 && this.videoEl.videoWidth > 0) {
        finish();
        return;
      }
      this.videoEl.addEventListener('loadedmetadata', checkReady);
      this.videoEl.addEventListener('canplay', checkReady);
      this.videoEl.addEventListener('playing', checkReady);
      this.videoEl.addEventListener('error', onErr, { once: true });
    });

    const playResult = await playPromise;
    if (playResult instanceof Error && this.videoEl.paused) {
      try {
        await this.videoEl.play();
      } catch (playErr) {
        throw createCameraError('PLAYBACK_BLOCKED', 'Tap Start Camera to allow video playback.', playErr);
      }
    }

    this.track = this.stream.getVideoTracks()[0] || null;
    this.torchSupported = false;
    this.torchOn = false;

    if (this.track && typeof this.track.getCapabilities === 'function') {
      try {
        const caps = this.track.getCapabilities();
        this.torchSupported = Boolean(caps && caps.torch);
        if (caps && caps.zoom && typeof caps.zoom.min === 'number' && typeof caps.zoom.max === 'number') {
          const targetZoom = Math.max(caps.zoom.min, Math.min(caps.zoom.max, 1.0));
          await this.track.applyConstraints({ advanced: [{ zoom: targetZoom }] }).catch(() => {});
        }
      } catch {
        this.torchSupported = false;
      }
    }

    return {
      width: this.videoEl.videoWidth || 720,
      height: this.videoEl.videoHeight || 1280,
      torchSupported: this.torchSupported,
    };
  }

  async setTorch(enabled) {
    if (!this.track || !this.torchSupported) return false;
    try {
      await this.track.applyConstraints({
        advanced: [{ torch: Boolean(enabled) }],
      });
      this.torchOn = Boolean(enabled);
      return this.torchOn;
    } catch {
      return false;
    }
  }

  stop() {
    if (this.torchOn) {
      this.setTorch(false).catch(() => {});
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
    }
    this.stream = null;
    this.track = null;
    this.torchSupported = false;
    this.torchOn = false;
    if (this.videoEl) {
      this.videoEl.srcObject = null;
    }
  }
}

function createCameraError(code, message, cause = null) {
  const err = new Error(message);
  err.code = code;
  err.cause = cause;
  return err;
}

function mapGetUserMediaError(err) {
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return createCameraError(
      'PERMISSION_DENIED',
      'Camera permission was denied. Please enable camera access in your browser settings and tap Retry.',
      err
    );
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return createCameraError(
      'NO_CAMERA',
      'No rear camera was detected on this device.',
      err
    );
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return createCameraError(
      'CAMERA_BUSY',
      'Your camera is currently used by another app. Close it and tap Retry.',
      err
    );
  }
  return createCameraError(
    'UNKNOWN',
    err?.message || 'Could not access the camera.',
    err
  );
}
