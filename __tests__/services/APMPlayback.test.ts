import TrackPlayer from 'react-native-track-player';

import {
  isSourceReplacement,
  onAPMPlaybackActiveTrackChanged,
  onAPMReady,
  onRepeatTrackReady,
} from '../../src/services/APMPlayback';
import { coalesceReadyEvents } from '../../src/services/playbackReady';
import { ownsIOSRestore } from '../../src/services/iosPlaybackRecovery';
import { getABRepeatNormalized } from '../../src/utils/db/sqlAPI';
import { TPSeek } from '../../src/stores/RNObserverStore';

jest.mock('react-native-track-player', () => ({
  getProgress: jest.fn(),
  getActiveTrack: jest.fn(),
}));
jest.mock('../../src/services/iosPlaybackRecovery', () => ({
  ownsIOSRestore: jest.fn(),
}));
jest.mock('../../src/stores/useApp', () => ({}));
jest.mock('../../src/stores/appStore', () => ({
  getState: () => ({ setCurrentPlayingId: jest.fn() }),
  setCurrentPlaying: jest.fn(),
}));
jest.mock('../../src/stores/playingList', () => ({ getState: jest.fn() }));
jest.mock('../../src/stores/RNObserverStore', () => ({ TPSeek: jest.fn() }));
jest.mock('../../src/utils/ChromeStorage', () => ({}));
jest.mock('../../src/utils/RNTPUtils', () => ({}));
jest.mock('../../src/utils/utils', () => ({}));
jest.mock('../../src/utils/db/sqlAPI', () => ({
  getABRepeatNormalized: jest.fn(),
}));
jest.mock('../../src/utils/ffmpeg/beatmatching', () => ({}));
jest.mock('../../src/hooks/useTPControls', () => ({}));
jest.mock('../../src/hooks/useTimer', () => ({}));
jest.mock('../../src/utils/logger', () => ({ logger: { debug: jest.fn() } }));

const getRepeat = getABRepeatNormalized as jest.Mock;
const progress = TrackPlayer.getProgress as jest.Mock;
const setABRepeat = jest.fn();
const setBRepeatDuration = jest.fn();
const change = (id?: string, resumePlayback = false) => {
  const track = id ? { song: { id }, url: id } : undefined;
  jest.mocked(TrackPlayer.getActiveTrack).mockResolvedValue(track);
  return onAPMPlaybackActiveTrackChanged({
    event: {
      lastPosition: 0,
      track,
    },
    resumePlayback,
    setABRepeat,
    setBRepeatDuration,
  });
};

beforeEach(() => {
  jest.resetAllMocks();
  getRepeat.mockResolvedValue({ a: 0, b: 1, resumePlayback: -1 });
  progress.mockResolvedValue({ duration: 0 });
});

it('does not poll for a duration on unplayable tracks without an AB selection', async () => {
  await change('1242580337');
  await onAPMReady();
  expect(progress).not.toHaveBeenCalled();
  expect(TPSeek).not.toHaveBeenCalled();
  expect(setBRepeatDuration).toHaveBeenLastCalledWith(Infinity);
});

it('applies a deferred A/B range once, when a valid duration arrives', async () => {
  getRepeat.mockResolvedValue({ a: 0.25, b: 0.75, resumePlayback: -1 });
  await change('first');
  expect(TPSeek).not.toHaveBeenCalled();
  progress.mockResolvedValueOnce({ duration: NaN });
  await onAPMReady();
  expect(TPSeek).not.toHaveBeenCalled();
  progress.mockResolvedValue({ duration: 200 });
  await Promise.all([onAPMReady(), onAPMReady()]);
  expect(setBRepeatDuration).toHaveBeenLastCalledWith(150);
  expect(TPSeek).toHaveBeenCalledTimes(1);
  expect(TPSeek).toHaveBeenCalledWith(50);
});

it('uses a saved position when already ready and resume is enabled', async () => {
  getRepeat.mockResolvedValue({ a: 0.25, b: 1, resumePlayback: 76 });
  progress.mockResolvedValue({ duration: 200 });
  await change('first', true);
  await onAPMReady();
  expect(TPSeek).toHaveBeenCalledTimes(1);
  expect(TPSeek).toHaveBeenCalledWith(76);
});

it('cancels a pending seek on queue reset', async () => {
  getRepeat.mockResolvedValue({ a: 0.5, b: 1, resumePlayback: -1 });
  await change('first');
  await change();
  progress.mockResolvedValue({ duration: 200 });
  await onAPMReady();
  expect(TPSeek).not.toHaveBeenCalled();
});

const queueRepeat = async (id: string) => {
  const track = { song: { id }, url: id, iosItemId: id };
  jest.mocked(TrackPlayer.getActiveTrack).mockResolvedValue(track);
  getRepeat.mockResolvedValue({ a: 0.25, b: 0.75, resumePlayback: -1 });
  await onAPMPlaybackActiveTrackChanged({
    event: { track, lastPosition: 0 },
    setABRepeat,
    setBRepeatDuration,
    resumePlayback: false,
  });
};

it('keeps A and B when the duration arrives before the item accepts seeks', async () => {
  progress.mockResolvedValue({ duration: 200 });
  jest.mocked(TPSeek).mockResolvedValueOnce(false).mockResolvedValue(true);
  await queueRepeat('early');
  expect(setBRepeatDuration).toHaveBeenLastCalledWith(150);
  expect(TPSeek).toHaveBeenCalledTimes(1);
  await Promise.all([onAPMReady(), onAPMReady()]);
  await onAPMReady();
  expect(TPSeek).toHaveBeenCalledTimes(2);
  expect(TPSeek).toHaveBeenLastCalledWith(50, 'early');
});

it('does not restore a rejected seek over the next song', async () => {
  await queueRepeat('old');
  progress.mockResolvedValue({ duration: 200 });
  jest
    .mocked(TPSeek)
    .mockImplementationOnce(async () => {
      await queueRepeat('next');
      return false;
    })
    .mockResolvedValue(true);
  await onAPMReady();
  await onAPMReady();
  expect(TPSeek).toHaveBeenCalledTimes(2);
  expect(TPSeek).toHaveBeenLastCalledWith(50, 'next');
});

it('does not let the repeat-one Ready handler replace a recovery seek', async () => {
  const track = {
    song: { id: 'first' },
    url: 'new',
    iosItemId: 'new',
    iosRestoresPosition: true,
  };
  jest.mocked(TrackPlayer.getActiveTrack).mockResolvedValue(track);
  getRepeat.mockResolvedValue({ a: 0.25, b: 0.75, resumePlayback: -1 });
  progress.mockResolvedValue({ duration: 200 });
  const loadingTracker = { current: true };
  jest.mocked(ownsIOSRestore).mockReturnValueOnce(true);
  jest.mocked(TPSeek).mockResolvedValue(true);
  await onRepeatTrackReady({
    currentPlayingId: 'first',
    loadingTracker,
    skipARepeat: false,
    setSkipARepeat: jest.fn(),
    setBRepeatDuration,
    resumePlayback: false,
  });
  expect(loadingTracker.current).toBe(false);
  expect(TPSeek).not.toHaveBeenCalled();
  // The same track still carries its historical iosRestoresPosition marker.
  loadingTracker.current = true;
  await onRepeatTrackReady({
    currentPlayingId: 'first',
    loadingTracker,
    skipARepeat: false,
    setSkipARepeat: jest.fn(),
    setBRepeatDuration,
    resumePlayback: false,
  });
  expect(TPSeek).toHaveBeenCalledWith(50, 'new');
});

it('preserves repeat-one seeking and crossfade suppression on ordinary loads', async () => {
  const track = { song: { id: 'first' }, url: 'normal', iosItemId: 'normal' };
  jest.mocked(TrackPlayer.getActiveTrack).mockResolvedValue(track);
  getRepeat.mockResolvedValue({ a: 0.25, b: 0.75, resumePlayback: -1 });
  progress.mockResolvedValue({ duration: 200 });
  const setSkipARepeat = jest.fn();
  const settings = {
    currentPlayingId: 'first',
    setSkipARepeat,
    setBRepeatDuration,
    resumePlayback: false,
  };
  await onRepeatTrackReady({
    ...settings,
    skipARepeat: true,
    loadingTracker: { current: true },
  });
  expect(setSkipARepeat).toHaveBeenCalledWith(false);
  expect(TPSeek).not.toHaveBeenCalled();
  await onRepeatTrackReady({
    ...settings,
    skipARepeat: false,
    loadingTracker: { current: true },
  });
  expect(TPSeek).toHaveBeenCalledTimes(1);
  expect(TPSeek).toHaveBeenCalledWith(50, 'normal');
});

it('distinguishes a source replacement from a repeat or another queue slot', () => {
  const track = { song: { id: 'first' }, url: 'original' };
  const event = {
    index: 3,
    lastIndex: 3,
    lastPosition: 45,
    track,
    lastTrack: track,
  };
  expect(isSourceReplacement(event)).toBe(false);
  const next = { ...event, track: { ...track, url: 'backup' } };
  expect(isSourceReplacement(next)).toBe(true);
  expect(isSourceReplacement({ ...next, index: 4 })).toBe(false);
});

it('restores the B cutoff without overriding an in-progress replacement seek', async () => {
  const song = { id: 'first' };
  const track = { song, url: 'backup', iosRestoresPosition: true };
  jest.mocked(TrackPlayer.getActiveTrack).mockResolvedValue(track);
  getRepeat.mockResolvedValue({ a: 0.25, b: 0.75, resumePlayback: 55 });
  progress.mockResolvedValue({ duration: 200 });
  await onAPMPlaybackActiveTrackChanged({
    event: { track, lastTrack: { song, url: 'original' }, lastPosition: 85 },
    setABRepeat,
    setBRepeatDuration,
    resumePlayback: true,
  });
  expect(setBRepeatDuration).toHaveBeenLastCalledWith(150);
  expect(TPSeek).not.toHaveBeenCalled();
});

it('uses A on a manual reload even if the failed item stopped at 85 seconds', async () => {
  const song = { id: 'first' };
  const track = { song, url: 'manual', iosItemId: 'new-item' };
  jest.mocked(TrackPlayer.getActiveTrack).mockResolvedValue(track);
  getRepeat.mockResolvedValue({ a: 0.25, b: 0.75, resumePlayback: -1 });
  progress.mockResolvedValue({ duration: 200 });
  await onAPMPlaybackActiveTrackChanged({
    event: { track, lastTrack: { song, url: 'original' }, lastPosition: 85 },
    setABRepeat,
    setBRepeatDuration,
    resumePlayback: false,
  });
  expect(setBRepeatDuration).toHaveBeenLastCalledWith(150);
  expect(TPSeek).toHaveBeenCalledWith(50, 'new-item');
});

it('does not apply a pending seek to a newly active item before its change event arrives', async () => {
  getRepeat.mockResolvedValue({ a: 0.5, b: 1, resumePlayback: -1 });
  await change('first');
  progress.mockResolvedValue({ duration: 200 });
  jest.mocked(TrackPlayer.getActiveTrack).mockResolvedValue({
    song: { id: 'second' },
    url: 'second',
  });
  await onAPMReady();
  expect(TPSeek).not.toHaveBeenCalled();
});

it('ignores the duration of an identical song in a different iOS queue entry', async () => {
  const track = { song: { id: 'first' }, url: 'same', iosItemId: 'old' };
  jest.mocked(TrackPlayer.getActiveTrack).mockResolvedValue(track);
  getRepeat.mockResolvedValue({ a: 0.5, b: 1, resumePlayback: -1 });
  await onAPMPlaybackActiveTrackChanged({
    event: { track, lastPosition: 0 },
    setABRepeat,
    setBRepeatDuration,
    resumePlayback: false,
  });
  progress.mockResolvedValue({ duration: 200 });
  jest
    .mocked(TrackPlayer.getActiveTrack)
    .mockResolvedValue({ ...track, iosItemId: 'new' });
  await onAPMReady();
  expect(TPSeek).not.toHaveBeenCalled();
});

it('ignores a late AB lookup after a rapid track change', async () => {
  let finish!: (value: unknown) => void;
  getRepeat.mockReturnValueOnce(
    new Promise(resolve => {
      finish = resolve;
    }),
  );
  const first = change('first');
  await change('second');
  finish({ a: 0.5, b: 0.8, resumePlayback: -1 });
  await first;
  progress.mockResolvedValue({ duration: 200 });
  await onAPMReady();
  expect(setABRepeat).toHaveBeenCalledTimes(1);
  expect(setABRepeat).toHaveBeenCalledWith([0, 1]);
  expect(TPSeek).not.toHaveBeenCalled();
});

it.each([true, false])(
  'preserves the B cutoff after a zero-position intermediate failure (restoring %s)',
  async iosRestoresPosition => {
    const song = { id: 'first' };
    const track = { song, url: 'backup', iosRestoresPosition };
    jest.mocked(TrackPlayer.getActiveTrack).mockResolvedValue(track);
    getRepeat.mockResolvedValue({ a: 0.25, b: 0.75, resumePlayback: -1 });
    progress.mockResolvedValue({ duration: 200 });
    await onAPMPlaybackActiveTrackChanged({
      event: {
        track,
        lastTrack: { song, url: 'file:///cache/missing.mp3' },
        lastPosition: 0,
      },
      setABRepeat,
      setBRepeatDuration,
      resumePlayback: false,
    });
    expect(setBRepeatDuration).toHaveBeenLastCalledWith(150);
    if (iosRestoresPosition) expect(TPSeek).not.toHaveBeenCalled();
    else expect(TPSeek).toHaveBeenCalledWith(50);
  },
);

it('drains a queued Ready even if the first native read rejects', async () => {
  const failed = new Error('interrupted');
  const attempt = jest
    .fn()
    .mockRejectedValueOnce(failed)
    .mockResolvedValue(undefined);
  const ready = coalesceReadyEvents(attempt);
  const first = ready();
  await ready();
  await expect(first).rejects.toBe(failed);
  expect(attempt).toHaveBeenCalledTimes(2);
  await ready();
  expect(attempt).toHaveBeenCalledTimes(3);
});

it.each([false, true])(
  'consumes the crossfade skip on a Ready without an A seek (recovery %s)',
  async restoring => {
    jest
      .mocked(TrackPlayer.getActiveTrack)
      .mockResolvedValue({
        song: { id: 'same' },
        url: 'file:///same',
        iosItemId: 'slot',
      });
    jest.mocked(ownsIOSRestore).mockReturnValue(restoring);
    const setSkipARepeat = jest.fn();
    await onRepeatTrackReady({
      currentPlayingId: 'same',
      loadingTracker: { current: true },
      skipARepeat: true,
      setSkipARepeat,
      setBRepeatDuration,
      resumePlayback: false,
    });
    expect(setSkipARepeat).toHaveBeenCalledWith(false);
    expect(TPSeek).not.toHaveBeenCalled();
  },
);
