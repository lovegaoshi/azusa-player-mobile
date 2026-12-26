import TrackPlayer, { State, Track } from 'react-native-track-player';
import { fetch as getNetwork } from '@react-native-community/netinfo';

import { customReqHeader } from '@utils/BiliFetch';
import NoxCache from '@utils/Cache';
import { fetchVideoPlayUrlPromise } from '@utils/mediafetch/bilivideo';
import { logger } from '@utils/logger';
import appStore from '@stores/appStore';
import { useNoxSetting } from '@stores/useApp';
import { TPSeek } from '@stores/RNObserverStore';
import { Source } from '@enums/MediaFetch';
import { coalesceReadyEvents } from './playbackReady';

const recoverable = new Set([
  'ios_track_unplayable',
  'ios_failed_to_load_resource',
  'ios_playback_failed',
]);
const recovering = new Set<string>();

// Keep retry state separate from the loaded file. A cache hit can be
// evicted before AVPlayer opens it, even after a failed HTML5 lookup.
interface Alternatives {
  backups?: string[];
  contentType?: string;
  triedCache: boolean;
  tryHTML5: boolean;
  resolveRemote?: boolean;
}

interface Replacement {
  track: Track;
  position: number;
  alternatives?: Alternatives;
}
let replacement: Replacement | undefined;

export const isSameSource = (current: Track | undefined, expected: Track) =>
  !!current &&
  (!expected.iosItemId || current.iosItemId === expected.iosItemId) &&
  current.url === expected.url &&
  current.song?.id === expected.song?.id &&
  current.song?.bvid === expected.song?.bvid &&
  current.urlRefreshTimeStamp === expected.urlRefreshTimeStamp;

export const onIOSActiveTrackChanged = (track?: Track) => {
  if (!replacement) return;
  // Bind the pending item to the identity assigned by the native queue.
  if (track && isSameSource(track, replacement.track))
    replacement.track = track;
  else replacement = undefined;
};

const alternativesFor = (track: Track, triedCache = false): Alternatives => ({
  backups: track.biliBackupUrls,
  contentType: track.contentType,
  triedCache,
  tryHTML5: track.song?.source === Source.bilivideo || !!track.biliBackupUrls,
});

const validPosition = (position: number) =>
  Number.isFinite(position) && position > 0;

export const loadIOSReplacement = async (
  { track, position, alternatives }: Replacement,
  expected: Track,
) => {
  if (!expected.iosItemId) return false;
  const local = track.url.startsWith('file://');
  const next: Replacement = {
    // A cache hit during URL refresh must retain the failed entry's mirrors.
    alternatives:
      alternatives ?? alternativesFor(local ? expected : track, local),
    position,
    track: {
      ...track,
      iosItemId: undefined,
      iosRestoresPosition: validPosition(position),
    },
  };
  // Register before load(): the native change event may precede its promise.
  // The iOS patch checks the expected ID under the queue lock and removes
  // the request field. A stale request returns -1 without changing the queue.
  replacement = next;
  let loaded = false;
  try {
    const index = await TrackPlayer.load({
      ...next.track,
      iosExpectedItemId: expected.iosItemId,
    });
    loaded = index !== -1;
    return loaded;
  } finally {
    if (!loaded && replacement === next) replacement = undefined;
  }
};

export const onIOSPlaybackReady = coalesceReadyEvents(async () => {
  // load() resolves before AVPlayer has installed an item. Seeking during
  // that gap would let SwiftAudioEx apply the position to the next song.
  const pending = replacement;
  if (!pending || !validPosition(pending.position)) return;
  const [{ state }, active] = await Promise.all([
    TrackPlayer.getPlaybackState(),
    TrackPlayer.getActiveTrack(),
  ]);
  if (
    pending !== replacement ||
    !active?.iosItemId ||
    (state !== State.Ready && state !== State.Playing) ||
    !isSameSource(active, pending.track)
  )
    return;
  const accepted = await TPSeek(pending.position, active.iosItemId);
  if (accepted && replacement === pending) pending.position = 0;
});

const cachedSource = async (
  song: NoxMedia.Song,
  options: Alternatives,
): Promise<NoxNetwork.PlaybackSource | undefined> => {
  if (options.triedCache) return;
  const url = await NoxCache.noxMediaCache
    .loadCacheMedia(song)
    .catch(() => undefined);
  if (!url) return;
  options.triedCache = true;
  return { url };
};

const remoteSource = async (
  song: NoxMedia.Song,
  options: Alternatives,
): Promise<NoxNetwork.PlaybackSource | undefined> => {
  const params = { bvid: song.bvid, cid: song.id };
  if (options.resolveRemote) {
    // This song was originally resolved from the disk cache. Bypass the
    // same cache entry to obtain a fresh DASH manifest just once.
    options.resolveRemote = false;
    try {
      const source = await fetchVideoPlayUrlPromise(params);
      options.backups = source.biliBackupUrls;
      options.contentType = source.contentType;
      return source;
    } catch {
      logger.warn(`[iOS playback] ${song.id} no DASH source`);
    }
  }
  if (options.backups?.length) {
    const [url, ...biliBackupUrls] = options.backups;
    options.backups = biliBackupUrls;
    return { url, biliBackupUrls, contentType: options.contentType };
  }
  if (options.tryHTML5) {
    // Consume the last attempt before the request, even if it rejects.
    // A progressive MP4 is also usable on iOS 16 without a MIME override.
    options.tryHTML5 = false;
    try {
      return await fetchVideoPlayUrlPromise({ ...params, iOS: true });
    } catch {
      logger.warn(`[iOS playback] ${song.id} no HTML5 alternative`);
    }
  }
};

const nextSource = async (
  song: NoxMedia.Song,
  options: Alternatives,
  failedUrl: string,
): Promise<NoxNetwork.PlaybackSource | undefined> => {
  // Capture the promise before awaiting the lookup: settled entries are removed.
  const download = appStore.getState().downloadPromiseMap[song.id];
  const cached = await cachedSource(song, options);
  if (cached) return cached;
  const localOnly =
    useNoxSetting.getState().playerSetting.dataSaver &&
    (await getNetwork()).type === 'cellular';
  if (!localOnly) {
    const source = await remoteSource(song, options);
    // An HTML5 response can repeat the original progressive URL.
    if (source && source.url !== failedUrl) return source;
  }
  if (download && !options.triedCache) {
    await download;
    return cachedSource(song, options);
  }
};

const applySource = async (
  track: Track,
  source: NoxNetwork.PlaybackSource,
  attempt: Replacement,
) => {
  const [progress, playback, active] = await Promise.all([
    TrackPlayer.getProgress(),
    TrackPlayer.getPlaybackState(),
    TrackPlayer.getActiveTrack(),
  ]);
  if (playback.state !== State.Error || !active || !isSameSource(active, track))
    return;

  const local = source.url.startsWith('file://');
  const remoteType = source.biliBackupUrls ? 'DASH' : 'HTML5';
  logger.warn(
    `[iOS playback] ${track.song.id} → ${local ? 'cache' : remoteType}`,
  );
  await loadIOSReplacement(
    {
      track: {
        ...active,
        url: source.url,
        headers: local ? {} : customReqHeader(source.url),
        contentType: source.contentType,
        biliBackupUrls: source.biliBackupUrls,
        iosBiliCache: undefined,
        urlRefreshTimeStamp: Date.now(),
      },
      position: validPosition(progress.position)
        ? progress.position
        : attempt.position,
      alternatives: attempt.alternatives,
    },
    active,
  );
};

const attemptFor = (track: Track) => {
  if (replacement && isSameSource(track, replacement.track)) return replacement;
  if (/^https?:\/\//i.test(track.url)) {
    return { track, position: 0, alternatives: alternativesFor(track) };
  }
  if (track.iosBiliCache && track.url.startsWith('file://')) {
    return {
      track,
      position: 0,
      alternatives: { triedCache: true, tryHTML5: true, resolveRemote: true },
    };
  }
};

export const recoverIOSPlayback = async (track: Track, code: string) => {
  const song: NoxMedia.Song | undefined = track.song;
  if (!song || song.isLive || !recoverable.has(code)) return;
  const attempt = attemptFor(track);
  if (
    !attempt?.alternatives ||
    !track.iosItemId ||
    recovering.has(track.iosItemId)
  )
    return;
  replacement = attempt;
  recovering.add(track.iosItemId);
  try {
    const source = await nextSource(song, attempt.alternatives, track.url);
    if (source && source.url !== track.url && replacement === attempt)
      await applySource(track, source, attempt);
  } catch {
    logger.warn(`[iOS playback] ${song.id} recovery failed (${code})`);
  } finally {
    recovering.delete(track.iosItemId);
  }
};
