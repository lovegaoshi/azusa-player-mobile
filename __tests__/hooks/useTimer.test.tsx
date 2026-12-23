import React from 'react';
import renderer, { act } from 'react-test-renderer';

import useTimer, {
  cancelAwaitingTrackEnd,
  consumeAwaitingTrackEnd,
} from '../../src/hooks/useTimer';

type TimerApi = ReturnType<typeof useTimer>;

describe('useTimer pause-at-track-end', () => {
  const onTimerUp = jest.fn();
  const onTimerAwaitingTrackEnd = jest.fn();
  let api: TimerApi;

  const Probe = () => {
    api = useTimer({ onTimerUp, onTimerAwaitingTrackEnd });
    return null;
  };

  const startAt = (minutes: number, seconds: number) => {
    act(() => {
      api.setMinutes(minutes);
      api.setSeconds(seconds);
    });
    act(() => api.timerStart());
  };

  // Tick a 0:01 timer to expiry (first tick reaches 0:00, second expires).
  const tickToExpiry = () => {
    act(() => {
      api.runTimer();
    });
    act(() => {
      api.runTimer();
    });
  };

  beforeEach(() => {
    onTimerUp.mockClear();
    onTimerAwaitingTrackEnd.mockClear();
    act(() => {
      renderer.create(<Probe />);
    });
    // Reset to a known state, then clear any callbacks the reset fired.
    act(() => {
      api.setPauseAtTrackEnd(false);
    });
    act(() => {
      api.timerRestart();
    });
    onTimerUp.mockClear();
    onTimerAwaitingTrackEnd.mockClear();
  });

  it('expires immediately (pause now) when pauseAtTrackEnd is off', () => {
    startAt(0, 1);
    tickToExpiry();

    expect(onTimerUp).toHaveBeenCalledTimes(1);
    expect(onTimerAwaitingTrackEnd).not.toHaveBeenCalled();
    expect(api.awaitingTrackEnd).toBe(false);
    // Restarted to the originally set duration.
    expect([api.minutes, api.seconds]).toEqual([0, 1]);
  });

  it('parks at 00:00 instead of pausing when pauseAtTrackEnd is on', () => {
    act(() => {
      api.setPauseAtTrackEnd(true);
    });
    startAt(0, 1);
    tickToExpiry();

    expect(onTimerUp).not.toHaveBeenCalled();
    expect(onTimerAwaitingTrackEnd).toHaveBeenCalledTimes(1);
    expect(api.awaitingTrackEnd).toBe(true);
    expect(api.startTimer).toBe(false);
    expect([api.minutes, api.seconds]).toEqual([0, 0]);
  });

  it('consumeAwaitingTrackEnd pauses once and resets the timer', () => {
    act(() => {
      api.setPauseAtTrackEnd(true);
    });
    startAt(0, 1);
    tickToExpiry();

    let consumed = false;
    act(() => {
      consumed = consumeAwaitingTrackEnd();
    });
    expect(consumed).toBe(true);
    expect(api.awaitingTrackEnd).toBe(false);
    expect([api.minutes, api.seconds]).toEqual([0, 1]);

    act(() => {
      consumed = consumeAwaitingTrackEnd();
    });
    expect(consumed).toBe(false);
  });

  it('cancelAwaitingTrackEnd drops the pending pause and resets', () => {
    act(() => {
      api.setPauseAtTrackEnd(true);
    });
    startAt(0, 1);
    tickToExpiry();

    act(() => {
      cancelAwaitingTrackEnd();
    });
    expect(api.awaitingTrackEnd).toBe(false);
    expect([api.minutes, api.seconds]).toEqual([0, 1]);
    expect(onTimerUp).not.toHaveBeenCalled();
  });

  it('unchecking while parked pauses immediately', () => {
    act(() => {
      api.setPauseAtTrackEnd(true);
    });
    startAt(0, 1);
    tickToExpiry();
    onTimerUp.mockClear();

    act(() => {
      api.setPauseAtTrackEnd(false);
    });
    expect(onTimerUp).toHaveBeenCalledTimes(1);
    expect(api.awaitingTrackEnd).toBe(false);
    expect(api.pauseAtTrackEnd).toBe(false);
  });
});
