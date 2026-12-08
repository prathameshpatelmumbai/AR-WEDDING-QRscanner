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

    const constraints = {
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280, max: 1280 },
        height: { ideal: 720, max: 720 },
        frameRate: { ideal: 30, max: 30 },
      },
    };

    try {
      this.stream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch (err) {
      // Fallback if strict constraints failed on older devices
      if (err?.name === 'OverconstrainedError') {
        this.stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: 'environment' },
        });
      } else {
        throw mapGetUserMediaError(err);
      }
    }

    this.videoEl.setAttribute('playsinline', '');
    this.videoEl.setAttribute('muted', '');
    this.videoEl.muted = true;
    this.videoEl.playsInline = true;
    this.videoEl.srcObject = this.stream;

    await new Promise((resolve, reject) => {
      const onMeta = () => {
        cleanup();
        resolve();
      };
      const onErr = (e) => {
        cleanup();
        reject(createCameraError('VIDEO_ERROR', 'Unable to start camera preview.', e));
      };
      const cleanup = () => {
        this.videoEl.removeEventListener('loadedmetadata', onMeta);
        this.videoEl.removeEventListener('error', onErr);
      };

      if (this.videoEl.readyState >= 1 && this.videoEl.videoWidth > 0) {
        resolve();
        return;
      }
      this.videoEl.addEventListener('loadedmetadata', onMeta, { once: true });
      this.videoEl.addEventListener('error', onErr, { once: true });
    });

    try {
      await this.videoEl.play();
    } catch (playErr) {
      throw createCameraError('PLAYBACK_BLOCKED', 'Tap Start Camera to allow video playback.', playErr);
    }

    this.track = this.stream.getVideoTracks()[0] || null;
    this.torchSupported = false;
    this.torchOn = false;

    if (this.track && typeof this.track.getCapabilities === 'function') {
      try {
        const caps = this.track.getCapabilities();
        this.torchSupported = Boolean(caps && caps.torch);
      } catch {
        this.torchSupported = false;
      }
    }

    return {
      width: this.videoEl.videoWidth,
      height: this.videoEl.videoHeight,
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
