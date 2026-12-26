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

const nextSource = async (
  song: NoxMedia.Song,
  backups?: string[],
): Promise<NoxNetwork.PlaybackSource | undefined> => {
  const cache = NoxCache.noxMediaCache;
  // The entry is removed as soon as conversion finishes, even if a cache
  // lookup or a request for an alternative URL is still in flight.
  const download = appStore.getState().downloadPromiseMap[song.id];
  // A missing or unreadable cache must not prevent network failover.
  const cached = await cache.loadCacheMedia(song).catch(() => undefined);
  if (cached) return { url: cached };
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
  // A conversion can finish before or after AVFoundation reports the error.
  if (download) {
    await download;
    const url = await cache.loadCacheMedia(song);
    if (url) return { url };
  }
};

export const recoverIOSPlayback = async (track: Track, code: string) => {
  const song: NoxMedia.Song | undefined = track.song;
  if (
    !song ||
    song.isLive ||
    !recoverable.has(code) ||
    !/^https?:\/\//i.test(track.url)
  ) {
    return;
  }
  const key = `${song.bvid}|${song.id}|${track.urlRefreshTimeStamp}|${track.url}`;
  if (recovering.has(key)) return;
  recovering.add(key);
  try {
    const source = await nextSource(song, track.biliBackupUrls);
    if (!source || source.url === track.url) return;
    const [progress, playback, active] = await Promise.all([
      TrackPlayer.getProgress(),
      TrackPlayer.getPlaybackState(),
      TrackPlayer.getActiveTrack(),
    ]);
    if (
      playback.state !== State.Error ||
      active?.song?.id !== song.id ||
      active.song.bvid !== song.bvid ||
      active?.url !== track.url ||
      active.urlRefreshTimeStamp !== track.urlRefreshTimeStamp
    )
      return;

    const local = source.url.startsWith('file://');
    const dash = !!source.biliBackupUrls;
    logger.warn(
      `[iOS playback] ${song.id} ${code} → ${local ? 'cache' : dash ? 'backup' : 'HTML5'}`,
    );
    // iOS load() replaces only the active item and keeps playWhenReady.
    // Calling play() here would undo a pause while resolving a fallback.
    await TrackPlayer.load({
      ...active,
      url: source.url,
      headers: local ? {} : customReqHeader(source.url),
      contentType: dash ? active.contentType : undefined,
      biliBackupUrls: source.biliBackupUrls,
      urlRefreshTimeStamp: dash ? track.urlRefreshTimeStamp : Date.now(),
    });
    if (progress.position > 0) {
      const replacement = await TrackPlayer.getActiveTrack();
      if (
        replacement?.url === source.url &&
        replacement.song?.id === song.id &&
        replacement.song.bvid === song.bvid
      )
        await TPSeek(progress.position);
    }
  } catch {
    logger.warn(`[iOS playback] ${song.id} recovery failed (${code})`);
  } finally {
    recovering.delete(key);
  }
};
