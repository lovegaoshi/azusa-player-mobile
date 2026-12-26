import TrackPlayer, {
  Event,
  State,
  RepeatMode,
  PlaybackErrorEvent,
  Track,
} from 'react-native-track-player';
import { DeviceEventEmitter } from 'react-native';

import { NULL_TRACK } from '../objects/Song';
import { parseSongR128gain, resolveUrl } from '../utils/songOperations';
import { initBiliHeartbeat } from '../utils/network/like/bilibili';
import { logger } from '../utils/logger';
import noxPlayingList, { getNextSong } from '../stores/playingList';
import { NoxRepeatMode } from '../enums/RepeatMode';
import appStore, { resetResolvedURL, setCrossfaded } from '@stores/appStore';
import {
  fadePause,
  cycleThroughPlaymode,
  resolveAndCache,
  fadePlay,
} from '@utils/RNTPUtils';
import { performSkipToNext, performSkipToPrevious } from '@hooks/useTPControls';
import { consumeAwaitingTrackEnd } from '@hooks/useTimer';
import { useNoxSetting } from '@stores/useApp';
import { appStartupInit } from '@hooks/useSetupPlayer';
import { playFromMediaId, playFromSearch } from '@hooks/usePlayback.migrate';
import { isAndroid, isIOS } from '@utils/RNUtils';
import { increasePlaybackCount } from '@utils/db/sqlStorage';
import { TPSeek, TPPlay } from '@stores/RNObserverStore';
import APMWidgetModule from '@specs/NativeWidgetModule';
import {
  APMPlaybackActiveTrackChangedCallback,
  APMProgressCallback,
  isSourceReplacement,
  onAPMReady,
} from './APMPlayback';
import { eventListeners, Events } from './events';
import {
  iosLocalOnly,
  isSameSource,
  loadIOSReplacement,
  onIOSActiveTrackChanged,
  onIOSPlaybackLoading,
  onIOSPlaybackProgress,
  onIOSPlaybackReady,
  recoverIOSPlayback,
} from './iosPlaybackRecovery';
import { startupMark } from '@utils/startupProfile';

// This module (and its whole import graph) has now been evaluated. Reaching
// here via index.js means useSetupPlayer's top-level appStartupInit is
// already running concurrently.
startupMark('playback_service_module_loaded');

const { getState } = noxPlayingList;
const { setState } = appStore;
const getAppStoreState = appStore.getState;
const lastBiliHeartBeat: string[] = ['', ''];
const lastPlayedDuration: { val?: number } = { val: 0 };
/** Last song this service saw active, to tell a track change from a load. */
let lastSeenSongId = '';
let refetchThrottleGuard = 0;

const refreshFailedTrack = async (track: Track, now: number) => {
  const progress = await TrackPlayer.getProgress();
  logger.debug(`[ResolveURL] re-resolving track ${track.title}`);
  const metadata = await resolveAndCache({ song: track.song });
  if (isIOS && (!metadata.url || metadata.url === NULL_TRACK.url))
    throw new Error('No playable URL after refresh');
  if (isIOS && (await TrackPlayer.getPlaybackState()).state !== State.Error)
    return;
  const active = await TrackPlayer.getActiveTrack();
  if (!active || !isSameSource(active, track)) return;
  const refreshed = { ...active, ...metadata, urlRefreshTimeStamp: now };
  if (isIOS) {
    const loaded = await loadIOSReplacement(
      { track: refreshed, position: progress.position },
      active,
    );
    if (!loaded) return;
  } else {
    await TrackPlayer.load(refreshed);
    await TPSeek(progress.position);
    TPPlay();
  }
  refetchThrottleGuard = now;
};

const onPlaybackError = async (error: PlaybackErrorEvent) => {
  const track = await TrackPlayer.getActiveTrack();
  if (!track?.song) return;
  const now = Date.now();
  if (
    (!isIOS || !track.url.startsWith('file://')) &&
    now - track.urlRefreshTimeStamp > 3600000 &&
    track.urlRefreshTimeStamp - refetchThrottleGuard > 10000 &&
    (!isIOS || !(await iosLocalOnly()))
  ) {
    try {
      await refreshFailedTrack(track, now);
      return;
    } catch {
      logger.warn(`[ResolveURL] failed to refresh ${track.song.id}`);
    }
  } else if (error.message?.toLowerCase().includes('ffmpeg')) {
    TPPlay();
    return;
  }
  if (isIOS) await recoverIOSPlayback(track, error.code);
};

const prefetchNextSong = async (current: NoxMedia.Song) => {
  const index = await TrackPlayer.getActiveTrackIndex();
  const queue = await TrackPlayer.getQueue();
  if (index !== queue.length - 1 || queue[index]?.song?.id !== current.id)
    return;
  const nextSong = getNextSong(current);
  if (!nextSong) return;
  const { prefetchTrack, cacheSize } = useNoxSetting.getState().playerSetting;
  logger.debug(`[ResolveURL] prefetching ${nextSong.name}`);
  resolveAndCache({
    song: nextSong,
    dry: !(prefetchTrack && cacheSize > 2),
    resolver: ({ song }) => resolveUrl({ song, prefetch: true, iOS: isIOS }),
  });
};

export async function additionalPlaybackService({
  noInterruption = false,
  lastPlayDuration,
  currentPlayingID,
}: Partial<NoxStorage.PlayerSettingDict>) {
  if (isAndroid) {
    TrackPlayer.addEventListener(Event.RemotePlayId, e =>
      playFromMediaId(e.id),
    );
    TrackPlayer.addEventListener(Event.RemotePlaySearch, e =>
      playFromSearch(e.query.toLowerCase()),
    );
    TrackPlayer.addEventListener(Event.RemotePlayPause, async () => {
      if ((await TrackPlayer.getPlaybackState()).state === State.Playing) {
        fadePause();
      } else {
        TPPlay();
      }
    });
  }
  TrackPlayer.addEventListener(Event.PlaybackQueueEnded, async () =>
    performSkipToNext(true),
  );

  TrackPlayer.addEventListener(Event.RemoteNext, async () =>
    performSkipToNext(),
  );

  TrackPlayer.addEventListener(Event.RemotePrevious, async () =>
    performSkipToPrevious(),
  );

  TrackPlayer.addEventListener(Event.RemoteDuck, async event => {
    console.log('Event.RemoteDuck', event);
    if (noInterruption && event.paused) return;
    if (event.paused) return TrackPlayer.pause();
    if (event.permanent) return TrackPlayer.stop();
  });

  lastPlayedDuration.val = lastPlayDuration;
  // Duration can become available after Ready. This is a no-op unless an
  // A/B or resume seek is pending, including when the UI is not mounted.
  TrackPlayer.addEventListener(Event.PlaybackProgressUpdated, onAPMReady);
  if (isIOS) {
    TrackPlayer.addEventListener(
      Event.PlaybackProgressUpdated,
      onIOSPlaybackProgress,
    );
    TrackPlayer.addEventListener(Event.PlaybackActiveTrackChanged, event =>
      onIOSActiveTrackChanged(event.track),
    );
  }
  TrackPlayer.addEventListener(Event.PlaybackState, async event => {
    APMWidgetModule?.updateWidget?.();
    if (event.state === State.Playing) {
      useNoxSetting.getState().setImmediateShowPause(false);
      fadePlay();
    } else {
      useNoxSetting.getState().setImmediateShowPause(true);
    }
    if (isIOS && event.state === State.Loading) onIOSPlaybackLoading();
    if (isIOS && (event.state === State.Ready || event.state === State.Playing))
      await onIOSPlaybackReady();
    if (event.state === State.Ready || event.state === State.Playing)
      await onAPMReady();
    if (lastPlayedDuration.val && event.state === State.Ready) {
      if ((await TrackPlayer.getActiveTrack())?.song?.id === currentPlayingID) {
        logger.debug(
          `[Playback] initalized last played duration to ${lastPlayDuration}`,
        );
        TPSeek(lastPlayedDuration.val);
      }
      lastPlayedDuration.val = undefined;
    }
    if (event.state === State.Error) await onPlaybackError(event.error);
  });
}

export async function PlaybackService() {
  // Invoked by TrackPlayer native when the playback service binds (during
  // TrackPlayer.setupPlayer in SetupService), not at registerPlaybackService
  // time in index.js.
  startupMark('playback_service_fn_start');
  DeviceEventEmitter.addListener(
    'APMVolume',
    (e: { volume: number }) =>
      e.volume === 0 &&
      useNoxSetting.getState().playerSetting.pausePlaybackOnMute &&
      TrackPlayer.pause(),
  );
  DeviceEventEmitter.addListener('APMEnterPIP', (e: boolean) =>
    setState({ pipMode: e }),
  );
  DeviceEventEmitter.addListener('APMNewIntent', (e: NoxComponent.AppProps) => {
    console.log('apm', e);
    if (
      e.intentAction === 'android.intent.action.MUSIC_PLAYER' ||
      e.intentCategories?.includes('android.intent.category.APP_MUSIC')
    ) {
      TPPlay();
    }
  });

  TrackPlayer.addEventListener(Event.RemotePause, () => {
    fadePause();
  });

  TrackPlayer.addEventListener(Event.RemotePlay, async () => {
    TPPlay();
  });

  TrackPlayer.addEventListener(Event.RemoteSeek, event => {
    TPSeek(event.position);
  });

  TrackPlayer.addEventListener(
    Event.PlaybackActiveTrackChanged,
    async event => {
      APMWidgetModule?.updateWidget?.();
      const playerErrored =
        (await TrackPlayer.getPlaybackState()).state === State.Error;
      await TrackPlayer.setVolume(0);
      if (event.track?.song === undefined) return;
      const prevSongId = lastSeenSongId;
      lastSeenSongId = event.track.song.id;
      // Replacing an unplayable URL in place isn't another play or a skip.
      const sameItem = isIOS && isSourceReplacement(event);
      if (!sameItem) await increasePlaybackCount(event.track.song.id);
      await useNoxSetting.getState().setCurrentPlayingId(event.track.song.id);
      if (playerErrored) {
        resetResolvedURL(
          event.track.song,
          !isIOS || event.track.url.startsWith('file://'),
        );
      }
      setState({ activeTrackPlayingId: event.track.song.id });
      if (!sameItem) await prefetchNextSong(event.track.song);
      // Backstop for advances that bypass performSkipToNext (RNTP moving
      // to an already-queued next track, crossfade): a parked sleep timer
      // pauses on the new track instead of fading it in. Manual skips
      // cancel the parked timer in performSkipToNext/Previous first, so
      // they never reach this. Bookkeeping above already ran; volume
      // stays 0 while paused and fadePlay restores it on resume.
      if (
        prevSongId &&
        event.track.song.id !== prevSongId &&
        consumeAwaitingTrackEnd()
      ) {
        logger.debug('[timer] pausing on track change (sleep timer is up)');
        await TrackPlayer.pause();
        return;
      }
      // r128gain support:
      // this is here to load existing R128Gain values or resolve new gain values from cached files only.
      // another setR128Gain is in Cache.saveCacheMedia where the file is fetched, which is never a scenario here
      if (event.track.url !== NULL_TRACK.url) {
        const { fadeIntervalMs, crossfaded } = getAppStoreState();
        if (crossfaded) {
          // use crossfade fading instead
          setCrossfaded(false);
        } else {
          // this is when song is first played.
          logger.debug(`[FADEIN] fading in of ${fadeIntervalMs}...`);
          await parseSongR128gain(event.track.song, fadeIntervalMs, 0);
        }
      }
      const heartBeatReq = [event.track.song.bvid, event.track.song.id];
      // HACK: what if cid needs to be resolved on the fly?
      // TODO: its too much of a hassle and I would like to just
      // ask users to refresh their lists instead, if they really care
      // about sending heartbeats.
      if (
        lastBiliHeartBeat[0] !== heartBeatReq[0] ||
        lastBiliHeartBeat[1] !== heartBeatReq[1]
      ) {
        initBiliHeartbeat({
          bvid: event.track.song.bvid,
          cid: event.track.song.id,
        });
        lastBiliHeartBeat[0] = heartBeatReq[0];
        lastBiliHeartBeat[1] = heartBeatReq[1];
      }
      if (getState().playmode === NoxRepeatMode.RepeatTrack) {
        TrackPlayer.setRepeatMode(RepeatMode.Track);
      }
    },
  );

  eventListeners[Events.ProgressUpdated] = TrackPlayer.addEventListener(
    Event.PlaybackProgressUpdated,
    APMProgressCallback,
  );
  eventListeners[Events.PlaybackActiveTrackChanged] =
    TrackPlayer.addEventListener(
      Event.PlaybackActiveTrackChanged,
      APMPlaybackActiveTrackChangedCallback,
    );

  if (isAndroid) {
    TrackPlayer.addEventListener(Event.RemoteCustomAction, async event => {
      if (event.customAction !== 'customPlaymode') return;
      cycleThroughPlaymode();
    });

    TrackPlayer.addEventListener(Event.PlaybackAnimatedVolumeChanged, e => {
      logger.debug(
        `animated volume finished event triggered: ${JSON.stringify(e)}`,
      );
      getAppStoreState().animatedVolumeChangedCallback();
      setState({ animatedVolumeChangedCallback: () => undefined });
    });
  }
  startupMark('playback_service_awaiting_appStartupInit');
  await appStartupInit;
  startupMark('playback_service_after_appStartupInit');
  logger.debug('[APM] default playback service initialized and registered');
  startupMark('playback_service_fn_end_listeners_registered');
  // Never resolves by design: keeps the service alive for the process life.
  return new Promise(() => {});
}
