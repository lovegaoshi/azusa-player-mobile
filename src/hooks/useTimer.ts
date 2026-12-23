/**
 * this is the zustand version of timerContext in noxplayer. replace there to this.
 */

import { create } from 'zustand';

import logger from 'utils/logger';

interface TimerStore {
  minutes: number;
  setMinutes: (val: number) => void;
  seconds: number;
  setSeconds: (val: number) => void;
  originalMMSS: [number, number];
  startTimer: boolean;
  setStartTimer: (val: boolean) => void;
  /**
   * When on, expiry does not pause immediately: the timer stops at 00:00
   * and waits (awaitingTrackEnd) for the current track to end, then
   * pauses instead of advancing to the next track.
   */
  pauseAtTrackEnd: boolean;
  setPauseAtTrackEnd: (val: boolean) => void;
  /** Countdown reached zero and is waiting for the current track to end. */
  awaitingTrackEnd: boolean;
  timerStart: () => void;
  timerEnd: () => void;
  /**
   * Called when the countdown reaches zero. Returns true when the timer
   * was parked in awaitingTrackEnd (pauseAtTrackEnd on) instead of
   * expiring immediately; false means the caller should pause now.
   */
  timerExpire: () => boolean;
  countdown: () => boolean;
}

const timerStore = create<TimerStore>((set, get) => ({
  minutes: 30,
  setMinutes: (val: number) => set({ minutes: val }),
  seconds: 0,
  setSeconds: (val: number) => set({ seconds: val }),
  originalMMSS: [30, 0],
  startTimer: false,
  setStartTimer: (val: boolean) => set({ startTimer: val }),
  pauseAtTrackEnd: false,
  setPauseAtTrackEnd: (val: boolean) => set({ pauseAtTrackEnd: val }),
  awaitingTrackEnd: false,
  timerStart: () => {
    set(state => ({
      startTimer: true,
      awaitingTrackEnd: false,
      originalMMSS: [state.minutes, state.seconds],
    }));
  },
  timerEnd: () => {
    set(state => ({
      startTimer: false,
      awaitingTrackEnd: false,
      minutes: state.originalMMSS[0],
      seconds: state.originalMMSS[1],
    }));
  },
  timerExpire: () => {
    if (!get().pauseAtTrackEnd) {
      return false;
    }
    set({ awaitingTrackEnd: true, startTimer: false });
    return true;
  },
  countdown: () => {
    const seconds = get().seconds;
    const minutes = get().minutes;
    if (seconds > 0) set(() => ({ seconds: seconds - 1 }));
    if (seconds <= 0) {
      if (minutes > 0) {
        set({ seconds: 59 });
        set(() => ({ minutes: minutes - 1 }));
        return false;
      }
      return true;
    }
    return false;
  },
}));

/**
 * Vanilla-store helpers for playback code paths that run outside React
 * (playback service, skip controls). Consuming a parked timer resets it
 * exactly like a normal expiry/restart (timerEnd), so the wheels roll
 * back to the originally set duration.
 */
export const consumeAwaitingTrackEnd = (): boolean => {
  if (!timerStore.getState().awaitingTrackEnd) {
    return false;
  }
  logger.debug('[timer] consumed at track end; pausing playback');
  timerStore.getState().timerEnd();
  return true;
};

/** User took over playback (manual skip): drop the parked timer silently. */
export const cancelAwaitingTrackEnd = (): void => {
  if (!timerStore.getState().awaitingTrackEnd) {
    return;
  }
  logger.debug('[timer] awaiting-track-end cancelled by manual skip');
  timerStore.getState().timerEnd();
};

interface Props {
  onTimerPause?: () => void;
  onTimerRestart?: () => void;
  onTimerUp?: () => void;
  /** Countdown hit zero with pause-at-track-end on: stop ticking, don't pause yet. */
  onTimerAwaitingTrackEnd?: () => void;
}

export default function useTimer({
  onTimerPause = () => logger.debug('[timer] paused'),
  onTimerRestart = () => logger.debug('[timer] restarted'),
  onTimerUp = () => logger.debug('[timer] up'),
  onTimerAwaitingTrackEnd = () =>
    logger.debug('[timer] up, awaiting track end'),
}: Props) {
  const minutes = timerStore(state => state.minutes);
  const setMinutes = timerStore(state => state.setMinutes);
  const seconds = timerStore(state => state.seconds);
  const setSeconds = timerStore(state => state.setSeconds);
  const startTimer = timerStore(state => state.startTimer);
  const setStartTimer = timerStore(state => state.setStartTimer);
  const pauseAtTrackEnd = timerStore(state => state.pauseAtTrackEnd);
  const setPauseAtTrackEndStore = timerStore(state => state.setPauseAtTrackEnd);
  const awaitingTrackEnd = timerStore(state => state.awaitingTrackEnd);
  const timerStartStore = timerStore(state => state.timerStart);
  const timerEnd = timerStore(state => state.timerEnd);
  const timerExpire = timerStore(state => state.timerExpire);
  const countdown = timerStore(state => state.countdown);

  const timerStart = () => {
    timerStartStore();
    // Add countdown functions here, either a setInterval or RN.backgroundTimer.
  };

  const timerPause = () => {
    onTimerPause();
    setStartTimer(false);
  };

  const timerRestart = () => {
    onTimerRestart();
    timerEnd();
  };

  // Toggling off while parked means "pause now": consume the parked
  // timer (resets it via timerEnd) and pause playback immediately.
  const setPauseAtTrackEnd = (val: boolean) => {
    setPauseAtTrackEndStore(val);
    if (!val && consumeAwaitingTrackEnd()) {
      onTimerUp();
    }
  };

  const runTimer = () => {
    if (countdown()) {
      if (timerExpire()) {
        onTimerAwaitingTrackEnd();
        return true;
      }
      onTimerUp();
      timerRestart();
      return true;
    }
    return false;
  };

  return {
    minutes,
    seconds,
    startTimer,
    setMinutes,
    setSeconds,
    pauseAtTrackEnd,
    setPauseAtTrackEnd,
    awaitingTrackEnd,
    timerRestart,
    timerStart,
    timerPause,
    runTimer,
    timerStartStore,
  };
}
