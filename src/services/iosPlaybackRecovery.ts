import TrackPlayer, { State, Track } from 'react-native-track-player';

import { customReqHeader } from '@utils/BiliFetch';
import NoxCache from '@utils/Cache';
import { fetchVideoPlayUrlPromise } from '@utils/mediafetch/bilivideo';
import { logger } from '@utils/logger';
import appStore from '@stores/appStore';
import { TPSeek } from '@stores/RNObserverStore';

// RNTP reports a rejected AVURLAsset separately from a failed network load.
const recoverable = new Set([
  'ios_track_unplayable',
  'ios_failed_to_load_resource',
  'ios_playback_failed',
]);
const recovering = new Set<string>();

interface Replacement {
  track: Track;
  position: number;
  // Keep the remaining mirrors off the local file. If the file is evicted
  // or rejected, continue with the remote source without retrying the file.
  cacheOrigin?: Track;
}
let replacement: Replacement | undefined;

// A new resolution of the same song is a different playback attempt.
export const isSameSource = (current: Track | undefined, expected: Track) =>
  !!current &&
  current.url === expected.url &&
  current.song?.id === expected.song?.id &&
  current.song?.bvid === expected.song?.bvid &&
  current.urlRefreshTimeStamp === expected.urlRefreshTimeStamp;

export const onIOSActiveTrackChanged = (track?: Track) => {
  if (replacement && !isSameSource(track, replacement.track))
    replacement = undefined;
};

export const loadIOSReplacement = async (next: Replacement) => {
  // load() keeps playWhenReady, including a pause during the request.
  // Register first in case the native state event precedes the promise.
  replacement = next;
  try {
    await TrackPlayer.load(next.track);
  } catch (error) {
    if (replacement === next) replacement = undefined;
    throw error;
  }
};

export const onIOSPlaybackReady = async () => {
  // load() resolves before AVPlayer has installed an item. Seeking during
  // that gap would let SwiftAudioEx apply the position to the next song.
  const pending = replacement;
  if (!pending || !Number.isFinite(pending.position) || pending.position <= 0)
    return;
  const [{ state }, active] = await Promise.all([
    TrackPlayer.getPlaybackState(),
    TrackPlayer.getActiveTrack(),
  ]);
  if (
    pending !== replacement ||
    (state !== State.Ready && state !== State.Playing) ||
    !isSameSource(active, pending.track)
  )
    return;
  // Invalidate any concurrent Ready/Playing handler that read the old value.
  replacement = { ...pending, position: 0 };
  await TPSeek(pending.position);
};

const nextSource = async (
  song: NoxMedia.Song,
  backups: string[] | undefined,
  triedCache: boolean,
): Promise<NoxNetwork.PlaybackSource | undefined> => {
  const cache = NoxCache.noxMediaCache;
  // Capture the promise before awaiting the lookup: settled entries are removed.
  const download = appStore.getState().downloadPromiseMap[song.id];
  if (!triedCache) {
    const cached = await cache.loadCacheMedia(song).catch(() => undefined);
    if (cached) return { url: cached };
  }
  if (backups?.length) {
    return { url: backups[0], biliBackupUrls: backups.slice(1) };
  }
  if (backups) {
    // On iOS 16 AVURLAsset has no MIME override. A progressive MP4 can
    // still play when every DASH origin returned application/octet-stream.
    // Omit the backup list so a failed MP4 cannot restart this chain.
    try {
      return await fetchVideoPlayUrlPromise({
        bvid: song.bvid,
        cid: song.id,
        iOS: true,
      });
    } catch {
      logger.warn(`[iOS playback] ${song.id} no HTML5 alternative`);
    }
  }
  if (!triedCache && download) {
    await download;
    const url = await cache.loadCacheMedia(song);
    if (url) return { url };
  }
};

const applySource = async (
  track: Track,
  origin: Track,
  source: NoxNetwork.PlaybackSource,
  previous?: Replacement,
) => {
  const [progress, playback, active] = await Promise.all([
    TrackPlayer.getProgress(),
    TrackPlayer.getPlaybackState(),
    TrackPlayer.getActiveTrack(),
  ]);
  if (playback.state !== State.Error || !active || !isSameSource(active, track))
    return;

  const local = source.url.startsWith('file://');
  const dash = !!source.biliBackupUrls;
  const remoteType = dash ? 'backup' : 'HTML5';
  logger.warn(
    `[iOS playback] ${track.song.id} → ${local ? 'cache' : remoteType}`,
  );
  await loadIOSReplacement({
    track: {
      ...active,
      url: source.url,
      headers: local ? {} : customReqHeader(source.url),
      contentType: dash ? origin.contentType : undefined,
      biliBackupUrls: source.biliBackupUrls,
      urlRefreshTimeStamp: dash ? origin.urlRefreshTimeStamp : Date.now(),
    },
    position: progress.position || previous?.position || 0,
    cacheOrigin: local ? track : previous?.cacheOrigin,
  });
};

export const recoverIOSPlayback = async (track: Track, code: string) => {
  const song: NoxMedia.Song | undefined = track.song;
  if (!song || song.isLive || !recoverable.has(code)) return;
  const previous =
    replacement && isSameSource(track, replacement.track)
      ? replacement
      : undefined;
  const origin = /^https?:\/\//i.test(track.url)
    ? track
    : previous?.cacheOrigin;
  if (!origin) return;
  const key = `${song.bvid}|${song.id}|${track.urlRefreshTimeStamp}|${track.url}`;
  if (recovering.has(key)) return;
  recovering.add(key);
  try {
    const source = await nextSource(
      song,
      origin.biliBackupUrls,
      !!previous?.cacheOrigin,
    );
    if (source && source.url !== track.url)
      await applySource(track, origin, source, previous);
  } catch {
    logger.warn(`[iOS playback] ${song.id} recovery failed (${code})`);
  } finally {
    recovering.delete(key);
  }
};
