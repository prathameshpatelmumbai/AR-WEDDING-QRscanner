export const AR_STATES = {
  IDLE: 'IDLE',
  CAMERA_READY: 'CAMERA_READY',
  SCANNING: 'SCANNING',
  SURFACE_SCAN: 'SURFACE_SCAN',
  SURFACE_READY: 'SURFACE_READY',
  QR_FOUND: 'QR_FOUND',
  CARD_GROW: 'CARD_GROW',
  CARD_OPEN: 'CARD_OPEN',
  COUPLE_RISE: 'COUPLE_RISE',
  CELEBRATION: 'CELEBRATION',
  ROTATE_LOOP: 'ROTATE_LOOP',
  PAGE2_OPEN: 'PAGE2_OPEN',
  PAGE2_ACTIVE: 'PAGE2_ACTIVE',
  PAGE3_OPEN: 'PAGE3_OPEN',
  PAGE3_ACTIVE: 'PAGE3_ACTIVE',
  PAGE3_SETTLED: 'PAGE3_SETTLED',
  LOST: 'LOST',
};

const SEQUENCE_ORDER = [
  AR_STATES.QR_FOUND,
  AR_STATES.CARD_GROW,
  AR_STATES.CARD_OPEN,
  AR_STATES.COUPLE_RISE,
  AR_STATES.CELEBRATION,
  AR_STATES.ROTATE_LOOP,
  AR_STATES.PAGE2_OPEN,
  AR_STATES.PAGE2_ACTIVE,
  AR_STATES.PAGE3_OPEN,
  AR_STATES.PAGE3_ACTIVE,
  AR_STATES.PAGE3_SETTLED,
];

/**
 * Deterministic WebAR Experience State Machine.
 * Supports seamless pause/resume across LOST tracking intervals without resetting progress,
 * plus two 15-second page intervals and a final wildlife celebration.
 */
export class InvitationStateMachine {
  constructor(durations = {}, onStateChange = null) {
    this.durations = {
      qrFoundHold: 0.18,
      cardGrow: durations.cardGrowDurationSec ?? 1.2,
      cardOpen: durations.cardOpenDurationSec ?? 1.5,
      coupleRise: durations.coupleRiseDurationSec ?? 1.0,
      celebration: durations.celebrationDurationSec ?? 3.2,
      page2Delay: durations.page2DelaySec ?? 15,
      page3Delay: durations.page3DelaySec ?? 15,
      page2Open: durations.page2OpenDurationSec ?? 1.25,
      wildlifeDuration: durations.page2WildlifeDurationSec ?? 10.0,
    };
    this.onStateChange = onStateChange;

    this.state = AR_STATES.IDLE;
    this.activeSequenceState = AR_STATES.QR_FOUND;
    this.stateElapsed = 0;
    this.page1OpenElapsed = 0;
    this.hasStartedExperience = false;
    this.celebrationTriggered = false;
    this.lostFade = 0; // 0 = fully visible, 1 = faded out
    this.coupleSpinAngleRad = 0;
  }

  setState(nextState) {
    if (this.state === nextState) return;
    const prev = this.state;
    this.state = nextState;
    if (SEQUENCE_ORDER.includes(nextState)) {
      this.activeSequenceState = nextState;
    }
    this.onStateChange?.(nextState, prev);
  }

  onCameraReady() {
    this.setState(AR_STATES.CAMERA_READY);
  }

  startScanning() {
    this.setState(AR_STATES.SCANNING);
  }

  enterSurfaceScan() {
    this.hasStartedExperience = false;
    this.stateElapsed = 0;
    this.page1OpenElapsed = 0;
    this.celebrationTriggered = false;
    this.lostFade = 0;
    this.coupleSpinAngleRad = 0;
    this.activeSequenceState = AR_STATES.QR_FOUND;
    this.setState(AR_STATES.SURFACE_SCAN);
  }

  setSurfaceLocked(locked) {
    if (this.hasStartedExperience) return;
    if (this.state !== AR_STATES.SURFACE_SCAN && this.state !== AR_STATES.SURFACE_READY) {
      return;
    }
    this.setState(locked ? AR_STATES.SURFACE_READY : AR_STATES.SURFACE_SCAN);
  }

  confirmSurfacePlacement() {
    this.onTargetFound();
  }

  onTargetFound() {
    if (!this.hasStartedExperience) {
      this.hasStartedExperience = true;
      this.stateElapsed = 0;
      this.page1OpenElapsed = 0;
      this.celebrationTriggered = false;
      this.lostFade = 0;
      this.coupleSpinAngleRad = 0;
      this.setState(AR_STATES.QR_FOUND);
      return;
    }

    if (this.state === AR_STATES.LOST || this.state === AR_STATES.SCANNING) {
      // Resume exactly where we left off!
      this.setState(this.activeSequenceState);
    }
  }

  onTargetLost() {
    if (!this.hasStartedExperience) return;
    if (this.state !== AR_STATES.LOST) {
      this.setState(AR_STATES.LOST);
    }
  }

  replay() {
    if (!this.hasStartedExperience) return;
    this.stateElapsed = 0;
    this.page1OpenElapsed = 0;
    this.celebrationTriggered = false;
    this.coupleSpinAngleRad = 0;
    this.activeSequenceState = AR_STATES.CARD_GROW;
    this.setState(AR_STATES.CARD_GROW);
  }

  jumpToPage2() {
    this.hasStartedExperience = true;
    this.stateElapsed = 0;
    this.page1OpenElapsed = this.durations.page2Delay;
    this.celebrationTriggered = true;
    this.lostFade = 0;
    this.setState(AR_STATES.PAGE2_OPEN);
  }

  jumpToPage3() {
    this.jumpToPage2();
    this.setState(AR_STATES.PAGE3_OPEN);
  }

  resetToScanning() {
    this.hasStartedExperience = false;
    this.stateElapsed = 0;
    this.page1OpenElapsed = 0;
    this.celebrationTriggered = false;
    this.lostFade = 0;
    this.coupleSpinAngleRad = 0;
    this.activeSequenceState = AR_STATES.QR_FOUND;
    this.setState(AR_STATES.SCANNING);
  }

  /**
   * Advance sequence clock. When in LOST, freezes animation sequence progress
   * and fades visibility smoothly; resumes seamlessly upon re-detection.
   */
  update(dtSec, rotateDegPerSec = 20.0) {
    const elapsed = Math.max(dtSec, 0);
    const dt = Math.min(elapsed, 0.1);

    if (this.state === AR_STATES.LOST) {
      this.lostFade = Math.min(1, this.lostFade + dt * 3.5);
      return this.getSnapshot();
    }

    this.lostFade = Math.max(0, this.lostFade - dt * 5.0);

    if (!this.hasStartedExperience) {
      return this.getSnapshot();
    }

    this.stateElapsed += this.state === AR_STATES.PAGE2_ACTIVE ? elapsed : dt;

    switch (this.state) {
      case AR_STATES.QR_FOUND:
        if (this.stateElapsed >= this.durations.qrFoundHold) {
          this.stateElapsed = 0;
          this.setState(AR_STATES.CARD_GROW);
        }
        break;

      case AR_STATES.CARD_GROW:
        if (this.stateElapsed >= this.durations.cardGrow) {
          this.stateElapsed = 0;
          this.setState(AR_STATES.CARD_OPEN);
        }
        break;

      case AR_STATES.CARD_OPEN:
        if (this.stateElapsed >= this.durations.cardOpen) {
          this.stateElapsed = 0;
          this.setState(AR_STATES.COUPLE_RISE);
        }
        break;

      case AR_STATES.COUPLE_RISE:
        this.page1OpenElapsed += elapsed;
        if (this.stateElapsed >= this.durations.coupleRise) {
          this.stateElapsed = 0;
          this.celebrationTriggered = true;
          this.setState(AR_STATES.CELEBRATION);
        }
        break;

      case AR_STATES.CELEBRATION:
        this.page1OpenElapsed += elapsed;
        if (this.stateElapsed >= this.durations.celebration) {
          this.stateElapsed = 0;
          this.setState(AR_STATES.ROTATE_LOOP);
        }
        break;

      case AR_STATES.ROTATE_LOOP:
        this.page1OpenElapsed += elapsed;
        this.coupleSpinAngleRad += (rotateDegPerSec * Math.PI / 180.0) * dt;
        if (this.page1OpenElapsed >= this.durations.page2Delay) {
          this.stateElapsed = 0;
          this.setState(AR_STATES.PAGE2_OPEN);
        }
        break;

      case AR_STATES.PAGE2_OPEN:
        if (this.stateElapsed >= this.durations.page2Open) {
          this.stateElapsed = 0;
          this.setState(AR_STATES.PAGE2_ACTIVE);
        }
        break;

      case AR_STATES.PAGE2_ACTIVE:
        if (this.stateElapsed >= this.durations.page3Delay) {
          this.stateElapsed = 0;
          this.setState(AR_STATES.PAGE3_OPEN);
        }
        break;

      case AR_STATES.PAGE3_OPEN:
        if (this.stateElapsed >= this.durations.page2Open) {
          this.stateElapsed = 0;
          this.setState(AR_STATES.PAGE3_ACTIVE);
        }
        break;

      case AR_STATES.PAGE3_ACTIVE:
        if (this.stateElapsed >= this.durations.wildlifeDuration) {
          this.stateElapsed = 0;
          this.setState(AR_STATES.PAGE3_SETTLED);
        }
        break;

      default:
        break;
    }

    return this.getSnapshot();
  }

  getSnapshot() {
    const seqIdx = SEQUENCE_ORDER.indexOf(this.activeSequenceState);

    const growProgress =
      seqIdx > 1 ? 1 :
      seqIdx === 1 ? Math.min(1, this.stateElapsed / this.durations.cardGrow) : 0;

    const openProgress =
      seqIdx > 2 ? 1 :
      seqIdx === 2 ? Math.min(1, this.stateElapsed / this.durations.cardOpen) : 0;

    const riseProgress =
      seqIdx > 3 ? 1 :
      seqIdx === 3 ? Math.min(1, this.stateElapsed / this.durations.coupleRise) : 0;

    const celebrationProgress =
      seqIdx > 4 ? 1 :
      seqIdx === 4 ? Math.min(1, this.stateElapsed / this.durations.celebration) : 0;

    const page2FlipProgress =
      seqIdx > 6 ? 1 :
      seqIdx === 6 ? Math.min(1, this.stateElapsed / this.durations.page2Open) : 0;

    const page3FlipProgress =
      seqIdx > 8 ? 1 :
      seqIdx === 8 ? Math.min(1, this.stateElapsed / this.durations.page2Open) : 0;
    const wildlifeElapsedSec =
      seqIdx === 9 ? this.stateElapsed :
      seqIdx > 9 ? this.durations.wildlifeDuration : 0;

    const page1CoupleOpacity =
      seqIdx < 6 ? 1.0 :
      seqIdx === 6 ? Math.max(0, 1.0 - page2FlipProgress * 1.6) : 0.0;

    return {
      state: this.state,
      activeSequenceState: this.activeSequenceState,
      isSurfacePhase:
        this.state === AR_STATES.SURFACE_SCAN || this.state === AR_STATES.SURFACE_READY,
      isSurfaceReady: this.state === AR_STATES.SURFACE_READY,
      isVisible: this.hasStartedExperience && this.lostFade < 0.99,
      opacity: this.hasStartedExperience ? 1 - this.lostFade : 0,
      growProgress,
      openProgress,
      riseProgress,
      celebrationProgress,
      page2FlipProgress,
      page3FlipProgress,
      wildlifeElapsedSec,
      wildlifeDurationSec: this.durations.wildlifeDuration,
      isPage2: seqIdx >= 6,
      isPage3: seqIdx >= 8,
      pageNumber: seqIdx >= 8 ? 3 : seqIdx >= 6 ? 2 : 1,
      page1CoupleOpacity,
      isCelebrating: this.activeSequenceState === AR_STATES.CELEBRATION && this.state !== AR_STATES.LOST,
      isRotatingLoop: this.activeSequenceState === AR_STATES.ROTATE_LOOP,
      coupleSpinAngleRad: this.coupleSpinAngleRad,
    };
  }
}
