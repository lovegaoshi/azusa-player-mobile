import React from 'react';
import TrackPlayer, {
  PlaybackProgressUpdatedEvent,
  PlaybackActiveTrackChangedEvent,
  Track,
} from 'react-native-track-player';

import { useNoxSetting } from '@stores/useApp';
import { performSkipToNext, prepareSkipToNext } from '@hooks/useTPControls';
import { consumeAwaitingTrackEnd } from '@hooks/useTimer';
import { saveLastPlayDuration } from '@utils/ChromeStorage';
import { logger } from 'utils/logger';
import appStore, { setCurrentPlaying, setCrossfaded } from '@stores/appStore';
import noxPlayingList, { playNextIndex } from '@stores/playingList';
import { NoxRepeatMode } from '@enums/RepeatMode';
import {
  getR128Gain,
  getABRepeatNormalized,
  getSongBeat,
} from '@utils/db/sqlAPI';
import { planBeatCrossfade } from '@utils/ffmpeg/beatmatching';
import { r128gain2Volume } from 'utils/utils';
import { getNextSong } from '@utils/RNTPUtils';
import { TPSeek } from '@stores/RNObserverStore';
import { setResumePlayback } from '@utils/db/sqlStorage';
import { eventListeners, Events } from './events';

const { getState } = noxPlayingList;

interface OnAPMProgress {
  event: PlaybackProgressUpdatedEvent;
  playmode: NoxRepeatMode;
  playingList: NoxMedia.Song[];

  track?: Track;
  sbSkip?: number;
  resumePlayback: boolean;
  playerSetting: NoxStorage.PlayerSettingDict;
  crossfadeId: string;
  setCrossfadeId: (id: string) => void;
  setBRepeatDuration: (val: number) => void;
  abRepeat: [number, number, number?, number?];
  setSkipARepeat: (val: boolean) => void;
  bRepeatDuration: number;
  crossfadingId: string;
  setCrossfadingId: (id: string) => void;
  prepareSkipToNext: (set?: boolean) => Promise<NoxMedia.Song | undefined>;
  performSkipToNext: (auto?: boolean) => void;
}
export const onAPMProgress = async ({
  event,
  sbSkip,
  track,
  playmode,
  playingList,
  resumePlayback,
  playerSetting,
  crossfadeId,
  setCrossfadeId,
  setBRepeatDuration,
  abRepeat,
  setSkipARepeat,
  bRepeatDuration,
  crossfadingId,
  setCrossfadingId,
  prepareSkipToNext,
  performSkipToNext,
}: OnAPMProgress) => {
  const { fadeIntervalMs, fadeIntervalSec } = appStore.getState();
  saveLastPlayDuration(event.position);
  const currentSongId = track?.song?.id ?? '';
  resumePlayback && setResumePlayback(currentSongId, event.position);
  if (sbSkip) {
    return TPSeek(sbSkip);
  }

  // prepare for cross fading if enabled, playback is > 50% done and crossfade preparation isnt done
  if (
    playerSetting.crossfade > 0 &&
    event.position > event.duration * 0.5 &&
    crossfadeId !== currentSongId
  ) {
    logger.debug(
      `[crossfade] preparing crossfade at ${event.position}/${event.duration}`,
    );
    setCrossfadeId(currentSongId);
    const effEnd1 = event.duration * abRepeat[1];
    setBRepeatDuration(effEnd1);
    const nextSong = await prepareSkipToNext(false);

    let arepeat = 0;
    if (nextSong) {
      const newABRepeat = await getABRepeatNormalized(nextSong.id);
      const absARepeat = Number(newABRepeat.aAbs);
      arepeat = Number.isNaN(absARepeat)
        ? newABRepeat.a * nextSong.duration
        : absARepeat;
      setSkipARepeat(true);
      logger.debug(`[crossfade] priming the fading player to ${arepeat}...`);

      // snap-only beat crossfade (no tempo adjustment): move track 1's
      // effective end onto its last beat and track 2's entry onto the beat
      // that coincides with it. Falls back to the ABRepeat points above.
      if (playerSetting.beatMatchCrossfade) {
        const beatPlan = planBeatCrossfade({
          song1Beats: getSongBeat(currentSongId) ?? [],
          song2Beats: getSongBeat(nextSong.id) ?? [],
          crossfadeInterval: playerSetting.crossfade,
          bRepeat: effEnd1,
          aRepeat: arepeat,
          searchInSec: playerSetting.beatMatchCrossfadeIn,
          searchOutSec: playerSetting.beatMatchCrossfadeOut,
        });
        if (beatPlan) {
          logger.debug(
            `[crossfade] beatmatched: fade ends ${beatPlan.outPoint}s (was ${effEnd1}s), entering next at ${beatPlan.inPoint}s (was ${arepeat}s) bpm ${60 / beatPlan.period1Sec}/${60 / beatPlan.period2Sec} ratio=${beatPlan.ratio} drift=${beatPlan.driftMs.toFixed(1)}ms`,
          );
          setBRepeatDuration(beatPlan.outPoint);
          arepeat = beatPlan.inPoint;
        } else {
          logger.debug(
            '[crossfade] beatmatch unavailable, using ABRepeat points',
          );
        }
      }
    }
    await TrackPlayer.crossFadePrepare(false, arepeat);
    return;
  }

  // if fade or crossfade should be triggered
  if (event.duration > 0 && playmode !== NoxRepeatMode.RepeatTrack) {
    const trueDuration = Math.min(bRepeatDuration, event.duration);
    if (
      // crossfade req: position is at crossfade interval,
      // crossfade song prepared, not in crossfading
      playerSetting.crossfade > 0 &&
      event.position > trueDuration - playerSetting.crossfade &&
      crossfadeId === currentSongId &&
      // enable crossfade on playlist size = 1 (repeatTrack without repeatTrack)
      (crossfadingId !== currentSongId || playingList.length === 1)
    ) {
      // Sleep timer parked at track end: pause out instead of crossfading.
      if (consumeAwaitingTrackEnd()) {
        logger.debug('[timer] pausing at track end instead of crossfading');
        await TrackPlayer.pause();
        return;
      }
      const nextSong = await getNextSong();
      const r128gain = await getR128Gain(nextSong.id);
      logger.debug(
        `[crossfade] crossfading: ${event.position}, ${trueDuration}, ${playerSetting.crossfade} to ${nextSong.name} @ ${r128gain}`,
      );
      setCrossfadingId(currentSongId);
      setCrossfadeId('');
      setCrossfaded(true);
      // HACK: manually update playing index.
      // this needs to be refactored at some point (eg setting index hooked inside useActiveTrack)
      playNextIndex({});
      resumePlayback && setResumePlayback(currentSongId, 0);
      return TrackPlayer.crossFade(
        playerSetting.crossfade * 1000,
        20,
        r128gain2Volume(r128gain ?? 0),
      );
    }
    if (
      // fade req: position is at fade interval, not in crossfading
      fadeIntervalSec > 0 &&
      event.position > trueDuration - fadeIntervalSec &&
      crossfadeId !== currentSongId
    ) {
      logger.debug(
        `[FADEOUT] fading out....${event.position} / ${event.duration}`,
      );
      TrackPlayer.setAnimatedVolume({
        volume: 0,
        duration: fadeIntervalMs,
      });
    }
  }
  if (abRepeat[1] === 1) {
    // Repeat-one loops inside RNTP (no queue-end / track-change event),
    // so a parked sleep timer has to consume on the progress ticks near
    // the loop point. Progress updates arrive ~1s apart, so the window
    // is widened to end-of-track minus 2s (pause lands up to ~2s early).
    if (
      playmode === NoxRepeatMode.RepeatTrack &&
      event.duration > 2 &&
      event.position >= event.duration - 2 &&
      consumeAwaitingTrackEnd()
    ) {
      logger.debug('[timer] pausing at repeat-track loop point');
      await TrackPlayer.pause();
    }
    return;
  }
  if (event.position > bRepeatDuration) {
    if (playmode === NoxRepeatMode.RepeatTrack) {
      if (consumeAwaitingTrackEnd()) {
        logger.debug('[timer] pausing at AB-loop point');
        await TrackPlayer.pause();
        return;
      }
      TPSeek(abRepeat[0] * event.duration);
      return;
    }
    logger.debug(`[ABRepeat] duration ${event.duration} > ${bRepeatDuration}.`);
    performSkipToNext(true);
  }
};

// Loading can fail before AVPlayer ever publishes a duration. Keep at most
// one seek, and let readiness/progress complete it instead of polling.
let trackChange = 0;
let pendingRepeat:
  | { songId: string; iosItemId?: string; apply: (duration: number) => void }
  | undefined;

export const onAPMReady = async () => {
  const repeat = pendingRepeat;
  if (!repeat) return;
  const [{ duration }, active] = await Promise.all([
    TrackPlayer.getProgress(),
    TrackPlayer.getActiveTrack(),
  ]);
  if (
    repeat !== pendingRepeat ||
    active?.song?.id !== repeat.songId ||
    active?.iosItemId !== repeat.iosItemId ||
    !Number.isFinite(duration) ||
    duration <= 0
  )
    return;
  pendingRepeat = undefined;
  repeat.apply(duration);
};

// A second occurrence in the queue or a repeat of the same item still
// counts as a play. Only a change of source in the same slot is a retry.
export const isSourceReplacement = ({
  track,
  lastTrack,
  index,
  lastIndex,
}: PlaybackActiveTrackChangedEvent) =>
  !!track?.song &&
  !!lastTrack?.song &&
  index === lastIndex &&
  track.song.id === lastTrack.song.id &&
  track.song.bvid === lastTrack.song.bvid &&
  (track.url !== lastTrack.url ||
    track.urlRefreshTimeStamp !== lastTrack.urlRefreshTimeStamp);

interface OnAPMPlaybackActiveTrackChanged {
  event: PlaybackActiveTrackChangedEvent;
  initSponsorBlock?: (song?: NoxMedia.Song) => void;
  setABRepeat: (val: [number, number, number?, number?]) => void;
  loadingTracker?: React.RefObject<boolean>;
  resumePlayback: boolean;
  setBRepeatDuration: (val: number) => void;
}

export const onAPMPlaybackActiveTrackChanged = async ({
  event,
  initSponsorBlock,
  setABRepeat,
  loadingTracker,
  resumePlayback,
  setBRepeatDuration,
}: OnAPMPlaybackActiveTrackChanged) => {
  const change = ++trackChange;
  pendingRepeat = undefined;
  const song: NoxMedia.Song | undefined = event.track?.song;
  initSponsorBlock?.(song);
  if (!song) {
    appStore.getState().setCurrentPlayingId('');
    return;
  }
  const newABRepeat = await getABRepeatNormalized(song.id);
  if (change !== trackChange) return;
  logger.debug(
    `[SongReady] logging ABRepeat as ${JSON.stringify(newABRepeat)}`,
  );
  setABRepeat([newABRepeat.a, newABRepeat.b]);
  const replaced = isSourceReplacement(event);
  if (setCurrentPlaying(song) && !loadingTracker?.current && !replaced) return;
  if (loadingTracker) {
    loadingTracker.current = false;
  }
  setBRepeatDuration(Infinity);
  const resume =
    resumePlayback && newABRepeat.resumePlayback !== -1
      ? newABRepeat.resumePlayback
      : undefined;
  if (newABRepeat.b === 1 && !(resume ?? newABRepeat.a)) return;
  // The immediately preceding source can fail at zero while recovery
  // still owns the original position from an earlier source.
  const restoringPosition =
    replaced && (event.lastPosition > 0 || event.track?.iosRestoresPosition);
  pendingRepeat = {
    songId: song.id,
    iosItemId: event.track?.iosItemId,
    apply: trackDuration => {
      setBRepeatDuration(newABRepeat.b * trackDuration);
      const trackSeekTo = resume ?? trackDuration * newABRepeat.a;
      if (!trackSeekTo || restoringPosition) return;
      logger.debug(`[ABRepeat] skipping forward to ${trackSeekTo}`);
      TPSeek(trackSeekTo);
    },
  };
  // Ready may already have fired while reading the repeat settings.
  await onAPMReady();
};

export const APMProgressCallback = async (
  event: PlaybackProgressUpdatedEvent,
) => {
  const {
    resumePlayback,
    playerSetting,
    crossfadeId,
    setCrossfadeId,
    setBRepeatDuration,
    abRepeat,
    setSkipARepeat,
    bRepeatDuration,
    crossfadingId,
    setCrossfadingId,
    hookLoaded,
  } = useNoxSetting.getState();
  if (hookLoaded) {
    logger.debug(
      '[APMListener] hook is loaded. removing APMProgressCallback...',
    );
    return eventListeners[Events.ProgressUpdated]?.remove();
  }
  const { playmode, playingList } = getState();
  const track = await TrackPlayer.getActiveTrack();
  return onAPMProgress({
    event,
    playmode,
    playingList,
    track,
    resumePlayback,
    playerSetting,
    crossfadeId,
    setCrossfadeId,
    setBRepeatDuration,
    abRepeat,
    setSkipARepeat,
    bRepeatDuration,
    crossfadingId,
    setCrossfadingId,
    prepareSkipToNext: set => prepareSkipToNext(undefined, set),
    performSkipToNext: auto => performSkipToNext(undefined, auto),
  });
};

export const APMPlaybackActiveTrackChangedCallback = async (
  event: PlaybackActiveTrackChangedEvent,
) => {
  const { resumePlayback, setBRepeatDuration, setABRepeat, hookLoaded } =
    useNoxSetting.getState();
  if (hookLoaded) {
    logger.debug(
      '[APMListener] hook is loaded. removing APMPlaybackActiveTrackChangedCallback...',
    );
    return eventListeners[Events.PlaybackActiveTrackChanged]?.remove();
  }
  onAPMPlaybackActiveTrackChanged({
    event,
    setABRepeat,
    resumePlayback,
    setBRepeatDuration,
  });
};
