import TrackPlayer, { State, Track } from 'react-native-track-player';
import { fetch as getNetwork } from '@react-native-community/netinfo';

import { customReqHeader } from '@utils/BiliFetch';
import NoxCache from '@utils/Cache';
import { fetchVideoPlayUrlPromise } from '@utils/mediafetch/bilivideo';
import { logger } from '@utils/logger';
import appStore from '@stores/appStore';
import { useNoxSetting } from '@stores/useApp';
import { getDirectSeekRevision, TPSeek } from '@stores/RNObserverStore';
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
  seekSent?: boolean;
  seekRevision?: number;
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

export const iosLocalOnly = async () => {
  if (!useNoxSetting.getState().playerSetting.dataSaver) return false;
  try {
    return (await getNetwork()).type === 'cellular';
  } catch {
    // A failed network lookup must not prevent local recovery.
    return true;
  }
};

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

const withSource = (
  track: Track,
  source: NoxNetwork.PlaybackSource,
): Track => ({
  ...track,
  url: source.url,
  headers: source.url.startsWith('file://') ? {} : customReqHeader(source.url),
  contentType: source.contentType,
  biliBackupUrls: source.biliBackupUrls,
  iosBiliCache: undefined,
  urlRefreshTimeStamp: Date.now(),
});

// A download that finished during the lookup is no longer in the map,
// but its published file is still available. Never start a new download.
const localAfterNetworkChange = async (
  expected: Track,
  options: Alternatives,
) => {
  if (options.triedCache || !expected.song) return;
  const pending = appStore.getState().downloadPromiseMap[expected.song.id];
  if (pending) await pending.catch(() => undefined);
  const source = await cachedSource(expected.song, options);
  if (!source?.url.startsWith('file://') || source.url === expected.url) return;
  const [active, { state }] = await Promise.all([
    TrackPlayer.getActiveTrack(),
    TrackPlayer.getPlaybackState(),
  ]);
  if (active && state === State.Error && isSameSource(active, expected))
    return withSource(active, source);
};

export const loadIOSReplacement = async (
  { track, position, alternatives }: Replacement,
  expected: Track,
) => {
  if (!expected.iosItemId) return false;
  // A manifest request may outlive the Wi-Fi connection or the failed item.
  const previous = replacement;
  const seekRevision = getDirectSeekRevision();
  if (!track.url.startsWith('file://') && (await iosLocalOnly())) {
    const cached = await localAfterNetworkChange(
      expected,
      alternatives ?? alternativesFor(expected),
    );
    if (!cached) return false;
    track = cached;
  }
  if (previous !== replacement) return false;
  const local = track.url.startsWith('file://');
  const next: Replacement = {
    seekRevision,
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
    if (loaded) {
      const remoteType = track.biliBackupUrls ? 'DASH' : 'MP4';
      logger.warn(
        `[iOS playback] ${track.song?.id} → ${local ? 'cache' : remoteType}`,
      );
    }
    return loaded;
  } finally {
    if (!loaded && replacement === next) replacement = undefined;
  }
};

export const onIOSPlaybackReady = coalesceReadyEvents(async () => {
  // load() resolves before AVPlayer has installed an item. Seeking during
  // that gap would let SwiftAudioEx apply the position to the next song.
  const pending = replacement;
  if (
    !pending ||
    pending.seekSent ||
    !validPosition(pending.position) ||
    pending.seekRevision !== getDirectSeekRevision()
  )
    return;
  const [{ state }, active] = await Promise.all([
    TrackPlayer.getPlaybackState(),
    TrackPlayer.getActiveTrack(),
  ]);
  if (
    pending !== replacement ||
    pending.seekRevision !== getDirectSeekRevision() ||
    !active?.iosItemId ||
    (state !== State.Ready && state !== State.Playing) ||
    !isSameSource(active, pending.track)
  )
    return;
  const accepted = await TPSeek(pending.position, active.iosItemId);
  if (accepted && replacement === pending) pending.seekSent = true;
});

// Dispatch prevents duplicate seeks. Until playback actually reaches the
// checkpoint, another failing mirror may still report position zero.
export const onIOSPlaybackProgress = async ({
  position,
}: {
  position: number;
}) => {
  const current = replacement;
  if (!current?.seekSent) return onIOSPlaybackReady();
  if (
    current.position > 0 &&
    position >= current.position &&
    isSameSource(await TrackPlayer.getActiveTrack(), current.track)
  ) {
    current.position = 0;
  }
};

// A subsequent load of the same queue entry belongs to repeat-one again.
// The native metadata describes the original load, not this new cycle.
export const onIOSPlaybackLoading = () => {
  if (
    !replacement ||
    (!replacement.seekSent &&
      replacement.seekRevision === getDirectSeekRevision())
  )
    return;
  replacement.position = 0;
  replacement.seekSent = false;
};

export const ownsIOSRestore = (track: Track) =>
  !!replacement &&
  (replacement.seekSent || validPosition(replacement.position)) &&
  isSameSource(track, replacement.track);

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
      if (await iosLocalOnly()) return;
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
  if (!(await iosLocalOnly())) {
    const source = await remoteSource(song, options);
    // An HTML5 response can repeat the original progressive URL.
    if (source && source.url !== failedUrl) return source;
  }
  if (download && !options.triedCache) {
    await download;
    return cachedSource(song, options);
  }
};

const resumePosition = (attempt: Replacement, measured: number) => {
  if (attempt.seekRevision !== getDirectSeekRevision()) {
    return validPosition(measured) ? measured : 0;
  }
  if (!validPosition(measured)) return attempt.position;
  // A replacement can start at zero and fail while the seek is in flight.
  return attempt.seekSent ? Math.max(attempt.position, measured) : measured;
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

  await loadIOSReplacement(
    {
      track: withSource(active, source),
      position: resumePosition(attempt, progress.position),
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
