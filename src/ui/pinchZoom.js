/**
 * Universal real-time two-finger pinch-to-resize controller for iOS Safari & Android Chrome.
 * - Prevents iOS Safari native page-zoom via gesturestart/gesturechange prevention
 * - Tracks simultaneous 2-finger Euclidean distance cleanly across touchstart/touchmove/touchend
 * - Scales the QR-anchored 3D stage in real time within [minScale, maxScale]
 */
export class PinchZoomController {
  constructor(targetEl, options = {}) {
    this.targetEl = targetEl;
    this.minScale = options.minScale ?? 0.45;
    this.maxScale = options.maxScale ?? 2.4;
    this.scale = 1.0;
    this.enabled = true;
    this.onScaleChange = options.onScaleChange || null;
    this.shouldIgnoreEvent = options.shouldIgnoreEvent || null;

    this._activeDist = null;
    this._startScale = 1.0;
    this._isPinching = false;

    this._onTouchStart = this._onTouchStart.bind(this);
    this._onTouchMove = this._onTouchMove.bind(this);
    this._onTouchEnd = this._onTouchEnd.bind(this);
    this._onGesture = this._onGesture.bind(this);

    // Attach to document so 2-finger pinch works anywhere over video/HUD on iOS & Android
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
    return Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY);
  }

  _canHandle(e) {
    if (!this.enabled) return false;
    if (this.shouldIgnoreEvent && this.shouldIgnoreEvent(e)) return false;
    return true;
  }

  _onGesture(e) {
    if (!this._canHandle(e)) return;
    if (e.cancelable) e.preventDefault();
  }

  _onTouchStart(e) {
    if (!this._canHandle(e)) return;
    if (e.touches.length === 2) {
      if (e.cancelable) e.preventDefault();
      this._activeDist = Math.max(12, this._dist(e.touches[0], e.touches[1]));
      this._startScale = this.scale;
      this._isPinching = true;
    } else if (e.touches.length > 2) {
      this._isPinching = false;
      this._activeDist = null;
    }
  }

  _onTouchMove(e) {
    if (!this._canHandle(e)) return;
    if (e.touches.length === 2) {
      if (e.cancelable) e.preventDefault();
      const dist = this._dist(e.touches[0], e.touches[1]);
      if (!this._isPinching || !this._activeDist) {
        this._activeDist = Math.max(12, dist);
        this._startScale = this.scale;
        this._isPinching = true;
        return;
      }
      const ratio = dist / this._activeDist;
      const next = Math.min(this.maxScale, Math.max(this.minScale, this._startScale * ratio));
      if (Math.abs(next - this.scale) > 0.002) {
        this.scale = next;
        this.onScaleChange?.(this.scale);
      }
    }
  }

  _onTouchEnd(e) {
    if (e.touches.length < 2) {
      this._activeDist = null;
      this._isPinching = false;
    } else if (e.touches.length === 2) {
      // Dropped from 3+ fingers down to 2 -> re-anchor baseline cleanly
      this._activeDist = Math.max(12, this._dist(e.touches[0], e.touches[1]));
      this._startScale = this.scale;
      this._isPinching = true;
    }
  }

  reset() {
    this.scale = 1.0;
    this._activeDist = null;
    this._isPinching = false;
    this.onScaleChange?.(this.scale);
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
