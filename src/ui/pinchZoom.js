/**
 * Bounded two-finger pinch-to-zoom handler (+/-20% scale on the QR-anchored stage).
 * Never detaches content from the QR code.
 */
export class PinchZoomController {
  constructor(targetEl, options = {}) {
    this.targetEl = targetEl;
    this.minScale = options.minScale ?? 0.8;
    this.maxScale = options.maxScale ?? 1.2;
    this.scale = 1.0;
    this.onScaleChange = options.onScaleChange || null;

    this._activeDist = null;
    this._startScale = 1.0;

    this._onTouchStart = this._onTouchStart.bind(this);
    this._onTouchMove = this._onTouchMove.bind(this);
    this._onTouchEnd = this._onTouchEnd.bind(this);

    targetEl.addEventListener('touchstart', this._onTouchStart, { passive: true });
    targetEl.addEventListener('touchmove', this._onTouchMove, { passive: false });
    targetEl.addEventListener('touchend', this._onTouchEnd, { passive: true });
    targetEl.addEventListener('touchcancel', this._onTouchEnd, { passive: true });
  }

  _dist(t0, t1) {
    return Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY);
  }

  _onTouchStart(e) {
    if (e.touches.length === 2) {
      this._activeDist = this._dist(e.touches[0], e.touches[1]);
      this._startScale = this.scale;
    }
  }

  _onTouchMove(e) {
    if (e.touches.length === 2 && this._activeDist && this._activeDist > 10) {
      e.preventDefault();
      const dist = this._dist(e.touches[0], e.touches[1]);
      const ratio = dist / this._activeDist;
      this.scale = Math.min(this.maxScale, Math.max(this.minScale, this._startScale * ratio));
      this.onScaleChange?.(this.scale);
    }
  }

  _onTouchEnd(e) {
    if (e.touches.length < 2) {
      this._activeDist = null;
    }
  }

  dispose() {
    this.targetEl.removeEventListener('touchstart', this._onTouchStart);
    this.targetEl.removeEventListener('touchmove', this._onTouchMove);
    this.targetEl.removeEventListener('touchend', this._onTouchEnd);
    this.targetEl.removeEventListener('touchcancel', this._onTouchEnd);
  }
}
