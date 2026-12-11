/**
 * Universal real-time two-finger pinch-to-resize & twist-to-rotate controller
 * for iOS Safari & Android Chrome.
 * - Prevents iOS Safari native page-zoom via gesturestart/gesturechange prevention
 * - Tracks simultaneous 2-finger Euclidean distance (scale) and circular angle delta (rotation)
 */
export class PinchZoomController {
  constructor(targetEl, options = {}) {
    this.targetEl = targetEl;
    this.minScale = options.minScale ?? 0.45;
    this.maxScale = options.maxScale ?? 2.4;
    this.rotationSensitivity = options.rotationSensitivity ?? 1.25;
    this.scale = 1.0;
    this.rotationRad = 0;
    this.enabled = true;
    this.onScaleChange = options.onScaleChange || null;
    this.onRotationChange = options.onRotationChange || null;
    this.onTransformChange = options.onTransformChange || null;
    this.shouldIgnoreEvent = options.shouldIgnoreEvent || null;

    this._activeDist = null;
    this._startScale = 1.0;
    this._prevAngle = null;
    this._accumAngle = 0;
    this._angleActivated = false;
    this._isPinching = false;

    this._onTouchStart = this._onTouchStart.bind(this);
    this._onTouchMove = this._onTouchMove.bind(this);
    this._onTouchEnd = this._onTouchEnd.bind(this);
    this._onGesture = this._onGesture.bind(this);

    document.addEventListener('touchstart', this._onTouchStart, { passive: false });
    document.addEventListener('touchmove', this._onTouchMove, { passive: false });
    document.addEventListener('touchend', this._onTouchEnd, { passive: true });
    document.addEventListener('touchcancel', this._onTouchEnd, { passive: true });

    // iOS Safari proprietary gesture events: must call preventDefault() to stop browser zoom
    document.addEventListener('gesturestart', this._onGesture, { passive: false });
    document.addEventListener('gesturechange', this._onGesture, { passive: false });
    document.addEventListener('gestureend', this._onGesture, { passive: false });
  }

  _dist(t0, t1) {
    return Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
  }

  _angle(t0, t1) {
    return Math.atan2(t1.clientY - t0.clientY, t1.clientX - t0.clientX);
  }

  _wrapDeltaAngle(delta) {
    let d = delta;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return d;
  }

  _canHandle(e) {
    if (!this.enabled) return false;
    if (this.shouldIgnoreEvent && this.shouldIgnoreEvent(e)) return false;
    return true;
  }

  _initTwoFingerBaseline(t0, t1) {
    this._activeDist = Math.max(12, this._dist(t0, t1));
    this._startScale = this.scale;
    this._prevAngle = this._angle(t0, t1);
    this._accumAngle = 0;
    this._angleActivated = false;
    this._isPinching = true;
  }

  _onGesture(e) {
    if (!this._canHandle(e)) return;
    if (e.cancelable) e.preventDefault();
  }

  _onTouchStart(e) {
    if (!this._canHandle(e)) return;
    if (e.touches.length === 2) {
      if (e.cancelable) e.preventDefault();
      this._initTwoFingerBaseline(e.touches[0], e.touches[1]);
    } else if (e.touches.length > 2) {
      this._isPinching = false;
      this._activeDist = null;
      this._prevAngle = null;
    }
  }

  _onTouchMove(e) {
    if (!this._canHandle(e)) return;
    if (e.touches.length === 2) {
      if (e.cancelable) e.preventDefault();
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = this._dist(t0, t1);
      const currAngle = this._angle(t0, t1);

      if (!this._isPinching || !this._activeDist || this._prevAngle === null) {
        this._initTwoFingerBaseline(t0, t1);
        return;
      }

      let changedScale = false;
      let changedRot = false;

      // 1. Real-time pinch scale
      const ratio = dist / this._activeDist;
      const nextScale = Math.min(this.maxScale, Math.max(this.minScale, this._startScale * ratio));
      if (Math.abs(nextScale - this.scale) > 0.002) {
        this.scale = nextScale;
        changedScale = true;
      }

      // 2. Real-time 2-finger circular motion rotation around vertical model axis
      const dAngle = this._wrapDeltaAngle(currAngle - this._prevAngle);
      this._prevAngle = currAngle;
      this._accumAngle += dAngle;

      if (!this._angleActivated && Math.abs(this._accumAngle) >= 0.035) {
        this._angleActivated = true;
      }

      if (this._angleActivated && Math.abs(dAngle) > 0.001) {
        // Screen clockwise (dAngle > 0) turns Three.js tabletop model clockwise (-Z)
        this.rotationRad -= dAngle * this.rotationSensitivity;
        changedRot = true;
      }

      if (changedScale) {
        this.onScaleChange?.(this.scale);
      }
      if (changedRot) {
        this.onRotationChange?.(this.rotationRad);
      }
      if (changedScale || changedRot) {
        this.onTransformChange?.({ scale: this.scale, rotationRad: this.rotationRad });
      }
    }
  }

  _onTouchEnd(e) {
    if (e.touches.length < 2) {
      this._activeDist = null;
      this._prevAngle = null;
      this._accumAngle = 0;
      this._angleActivated = false;
      this._isPinching = false;
    } else if (e.touches.length === 2) {
      this._initTwoFingerBaseline(e.touches[0], e.touches[1]);
    }
  }

  applyTouchDelta(prevTouches, currTouches) {
    if (!prevTouches || !currTouches || prevTouches.length < 2 || currTouches.length < 2) return;
    const prevDist = Math.max(12, this._dist(prevTouches[0], prevTouches[1]));
    const currDist = this._dist(currTouches[0], currTouches[1]);
    const nextScale = Math.min(this.maxScale, Math.max(this.minScale, this.scale * (currDist / prevDist)));
    const dAngle = this._wrapDeltaAngle(
      this._angle(currTouches[0], currTouches[1]) - this._angle(prevTouches[0], prevTouches[1])
    );

    let changedScale = false;
    let changedRot = false;
    if (Math.abs(nextScale - this.scale) > 0.002) {
      this.scale = nextScale;
      changedScale = true;
      this.onScaleChange?.(this.scale);
    }
    if (Math.abs(dAngle) > 0.001) {
      this.rotationRad -= dAngle * this.rotationSensitivity;
      changedRot = true;
      this.onRotationChange?.(this.rotationRad);
    }
    if (changedScale || changedRot) {
      this.onTransformChange?.({ scale: this.scale, rotationRad: this.rotationRad });
    }
  }

  isTwoFingerActive() {
    return this._isPinching;
  }

  reset() {
    this.scale = 1.0;
    this.rotationRad = 0;
    this._activeDist = null;
    this._prevAngle = null;
    this._accumAngle = 0;
    this._angleActivated = false;
    this._isPinching = false;
    this.onScaleChange?.(this.scale);
    this.onRotationChange?.(this.rotationRad);
    this.onTransformChange?.({ scale: this.scale, rotationRad: this.rotationRad });
  }

  dispose() {
    document.removeEventListener('touchstart', this._onTouchStart);
    document.removeEventListener('touchmove', this._onTouchMove);
    document.removeEventListener('touchend', this._onTouchEnd);
    document.removeEventListener('touchcancel', this._onTouchEnd);
    document.removeEventListener('gesturestart', this._onGesture);
    document.removeEventListener('gesturechange', this._onGesture);
    document.removeEventListener('gestureend', this._onGesture);
  }
}
