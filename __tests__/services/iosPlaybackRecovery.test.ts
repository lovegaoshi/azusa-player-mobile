import TrackPlayer, { State, Track } from 'react-native-track-player';

import {
  loadIOSReplacement,
  onIOSActiveTrackChanged,
  onIOSPlaybackLoading,
  onIOSPlaybackProgress,
  onIOSPlaybackReady,
  ownsIOSRestore,
  recoverIOSPlayback,
} from '../../src/services/iosPlaybackRecovery';
import { TPSeek } from '../../src/stores/RNObserverStore';
import appStore, { addDownloadPromise } from '../../src/stores/appStore';
import { wbiQuery } from '../../src/stores/wbi';
import cache from '../../src/utils/Cache';
import { resolveUrl } from '../../src/utils/songOperations';

jest.mock('react-native-track-player', () => ({
  __esModule: true,
  State: {
    Error: 'error',
    Ready: 'ready',
    Playing: 'playing',
    Loading: 'loading',
  },
  default: {
    getActiveTrack: jest.fn(),
    getPlaybackState: jest.fn(),
    getProgress: jest.fn(),
    load: jest.fn(),
    play: jest.fn(),
    seekTo: jest.fn(),
  },
}));
jest.mock('@react-native-community/netinfo', () => ({ fetch: jest.fn() }));
jest.mock('../../src/stores/wbi', () => ({ wbiQuery: jest.fn() }));
jest.mock('../../src/stores/useApp', () => ({
  useNoxSetting: { getState: jest.fn() },
}));
jest.mock('../../src/utils/RNUtils', () => ({ isIOS: true, isAndroid: false }));
jest.mock('../../src/utils/Cache', () => ({
  noxMediaCache: { loadCacheMedia: jest.fn() },
}));
jest.mock('../../src/utils/ChromeStorage', () => ({}));
jest.mock('../../src/utils/ffmpeg/ffmpeg', () => ({}));
jest.mock('../../src/utils/shazam/shazam', () => ({}));
jest.mock('../../src/utils/mediafetch/biliVideoInfo', () => ({}));
jest.mock('../../src/utils/mediafetch/resolveURL', () => ({
  fetchPlayUrlPromise: ({ song }: { song: NoxMedia.Song }) =>
    require('../../src/utils/mediafetch/bilivideo').fetchVideoPlayUrlPromise({
      bvid: song.bvid,
      cid: song.id,
    }),
}));
jest.mock('../../src/utils/logger', () => ({
  logger: { debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const primary = 'https://primary.bilivideo.com/1242580337-1-30280.m4s';
const backup = 'https://other.bilivideo.com/1242580337-1-30280.m4s';
const mp4 = 'https://video.bilivideo.com/1242580337.mp4';
const song = {
  bvid: 'BV1Zu4y1Q79Q',
  id: '1242580337',
  source: 'bilivideo',
  duration: 261,
} as NoxMedia.Song;
const track: Track = {
  song,
  title: 'Test',
  mediaId: song.id,
  iosItemId: 'original-item',
  url: primary,
  contentType: 'audio/mp4',
  biliBackupUrls: [backup],
  urlRefreshTimeStamp: 123,
};
const { useNoxSetting } = jest.requireMock('../../src/stores/useApp');
const network = jest.requireMock('@react-native-community/netinfo');
const enableDataSaver = (type = 'cellular') => {
  useNoxSetting.getState.mockReturnValue({
    playerSetting: { dataSaver: true },
  });
  network.fetch.mockResolvedValue({ type });
};
const player = jest.mocked(TrackPlayer);
const loadCache = jest.mocked(cache.noxMediaCache.loadCacheMedia);
const query = wbiQuery as jest.Mock;
const error = 'ios_track_unplayable';
const response = (data: unknown) => ({ json: async () => ({ data }) });

// The native queue consumes the expected ID and gives every replacement
// its own identity, even if its URL is the same as another entry.
const acceptReplacement = () => {
  const index = player.load.mock.calls.length - 1;
  const { iosExpectedItemId, ...source } = player.load.mock.calls[index][0];
  expect(iosExpectedItemId).toBe(
    index === 0 ? 'original-item' : `entry-${index - 1}`,
  );
  const active = { ...source, iosItemId: `entry-${index}` };
  onIOSActiveTrackChanged(active);
  player.getActiveTrack.mockResolvedValue(active);
  return active;
};

beforeEach(() => {
  jest.resetAllMocks();
  useNoxSetting.getState.mockReturnValue({ playerSetting: {} });
  player.seekTo.mockResolvedValue(true);
  onIOSActiveTrackChanged();
  loadCache.mockResolvedValue(undefined);
  appStore.setState({ cachedResolveURLMap: {}, downloadPromiseMap: {} });
  player.getActiveTrack.mockResolvedValue(track);
  player.getPlaybackState.mockResolvedValue({
    state: State.Error,
    error: { code: error, message: 'The track could not be played' },
  });
  player.getProgress.mockResolvedValue({
    position: 0,
    buffered: 0,
    duration: 0,
  });
});

it.each(['camel', 'snake'])(
  'passes the best DASH MIME type and distinct backups to RNTP (%s)',
  async style => {
    const backups = [primary, backup, backup, null, 'file:///bad', ''];
    const source =
      style === 'camel'
        ? { baseUrl: primary, backupUrl: backups, mimeType: 'audio/mp4' }
        : { base_url: primary, backup_url: backups, mime_type: 'audio/mp4' };
    query.mockResolvedValue(
      response({
        dash: {
          audio: [
            { baseUrl: 'https://low.bilivideo.com/low.m4s', bandwidth: 64 },
            { ...source, bandwidth: 192 },
          ],
        },
      }),
    );
    const resolved = await resolveUrl({ song });
    expect(resolved).toMatchObject({
      url: primary,
      contentType: 'audio/mp4',
      biliBackupUrls: [backup],
      headers: { referer: 'https://www.bilibili.com/' },
    });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).not.toContain('platform=html5');
  },
);

it.each([undefined, 'application/octet-stream'])(
  'falls back to an MP4 without a usable DASH MIME hint (%s)',
  async mimeType => {
    query
      .mockResolvedValueOnce(
        response({ dash: { audio: [{ baseUrl: primary, mimeType }] } }),
      )
      .mockResolvedValueOnce(response({ durl: [{ url: mp4 }] }));
    const resolved = await resolveUrl({ song });
    expect(resolved.contentType).toBeUndefined();
    expect(resolved.biliBackupUrls).toEqual([]);
    const active = { ...track, ...resolved };
    player.getActiveTrack.mockResolvedValue(active);
    await recoverIOSPlayback(active, error);
    expect(player.load).toHaveBeenCalledWith(
      expect.objectContaining({ url: mp4, contentType: undefined }),
    );
    expect(query).toHaveBeenCalledTimes(2);
  },
);

it('preserves the Android source without any iOS retry data', async () => {
  const platform = jest.requireMock('../../src/utils/RNUtils');
  const ios = jest.replaceProperty(platform, 'isIOS', false);
  const android = jest.replaceProperty(platform, 'isAndroid', true);
  try {
    query.mockResolvedValue(
      response({
        dash: {
          audio: [
            { baseUrl: primary, mimeType: 'audio/mp4', backupUrl: [backup] },
          ],
        },
      }),
    );
    const resolved = await resolveUrl({ song });
    expect(resolved.url).toBe(primary);
    expect(resolved.contentType).toBeUndefined();
    expect(resolved.biliBackupUrls).toBeUndefined();
  } finally {
    ios.restore();
    android.restore();
  }
});

it('keeps the current song and playback position, then tries HTML5 only once', async () => {
  player.getProgress.mockResolvedValue({
    position: 23,
    duration: 261,
    buffered: 50,
  });
  await recoverIOSPlayback(track, error);
  const next = acceptReplacement();
  expect(next).toMatchObject({
    song,
    url: backup,
    contentType: 'audio/mp4',
    biliBackupUrls: [],
  });
  expect(player.seekTo).not.toHaveBeenCalled();
  expect(query).not.toHaveBeenCalled();
  query.mockResolvedValue(response({ durl: [{ url: mp4 }] }));
  await recoverIOSPlayback(next, 'ios_failed_to_load_resource');
  expect(query.mock.calls[0][0]).toContain('platform=html5');
  expect(query.mock.calls[0][0]).toContain('cid=1242580337');
  expect(query.mock.calls[0][0]).toContain('bvid=BV1Zu4y1Q79Q');
  const last = acceptReplacement();
  expect(last.url).toBe(mp4);
  expect(last.contentType).toBeUndefined();
  expect(last.biliBackupUrls).toBeUndefined();
  await recoverIOSPlayback(last, error);
  expect(player.load).toHaveBeenCalledTimes(2);
  expect(query).toHaveBeenCalledTimes(1);
  expect(player.play).not.toHaveBeenCalled();
});

it('continues past a rejected cached file without retrying it or losing the original position', async () => {
  loadCache.mockResolvedValue('file:///cache/old.mp3');
  player.getProgress.mockResolvedValueOnce({
    position: 23,
    duration: 261,
    buffered: 50,
  });
  await recoverIOSPlayback(track, error);
  const file = acceptReplacement();
  expect(file.url).toBe('file:///cache/old.mp3');
  expect(file.contentType).toBeUndefined();
  await recoverIOSPlayback(file, 'ios_failed_to_load_resource');
  const mirror = acceptReplacement();
  expect(mirror).toMatchObject({ url: backup, contentType: 'audio/mp4' });
  query.mockResolvedValue(response({ durl: [{ url: mp4 }] }));
  await recoverIOSPlayback(mirror, error);
  expect(acceptReplacement().url).toBe(mp4);
  expect(loadCache).toHaveBeenCalledTimes(1);
  expect(player.seekTo).not.toHaveBeenCalled();
  player.getPlaybackState.mockResolvedValue({ state: State.Playing });
  await onIOSPlaybackReady();
  expect(player.seekTo).toHaveBeenCalledWith(23, 'entry-2');
});

it('restores the position only once when the replacement is actually ready', async () => {
  player.getProgress.mockResolvedValue({
    position: 23,
    duration: 261,
    buffered: 30,
  });
  await recoverIOSPlayback(track, error);
  acceptReplacement();
  player.getPlaybackState.mockResolvedValue({ state: State.Loading });
  await onIOSPlaybackReady();
  expect(player.seekTo).not.toHaveBeenCalled();
  player.getPlaybackState.mockResolvedValue({ state: State.Ready });
  await Promise.all([onIOSPlaybackReady(), onIOSPlaybackReady()]);
  expect(player.seekTo).toHaveBeenCalledTimes(1);
  expect(player.seekTo).toHaveBeenCalledWith(23, 'entry-0');
});

it.each([NaN, Infinity, -1])(
  'ignores an invalid position (%s)',
  async position => {
    await loadIOSReplacement({ track, position }, track);
    acceptReplacement();
    player.getPlaybackState.mockResolvedValue({ state: State.Ready });
    await onIOSPlaybackReady();
    expect(player.seekTo).not.toHaveBeenCalled();
  },
);

it('discards a deferred position when skipping away and back before readiness', async () => {
  player.getProgress.mockResolvedValue({
    position: 23,
    duration: 261,
    buffered: 30,
  });
  await recoverIOSPlayback(track, error);
  const next = acceptReplacement();
  onIOSActiveTrackChanged({ ...next, song: { id: 'other' } });
  onIOSActiveTrackChanged(next);
  player.getActiveTrack.mockResolvedValue(next);
  player.getPlaybackState.mockResolvedValue({ state: State.Ready });
  await onIOSPlaybackReady();
  expect(player.seekTo).not.toHaveBeenCalled();
});

it('uses the next Ready event if native playback cannot accept a restore yet', async () => {
  await loadIOSReplacement(
    { track: { ...track, url: backup }, position: 12 },
    track,
  );
  acceptReplacement();
  player.getPlaybackState.mockResolvedValue({ state: State.Ready });
  player.seekTo.mockResolvedValueOnce(false);
  await onIOSPlaybackReady();
  await Promise.all([onIOSPlaybackReady(), onIOSPlaybackReady()]);
  expect(player.seekTo).toHaveBeenCalledTimes(2);
  expect(player.seekTo).toHaveBeenLastCalledWith(12, 'entry-0');
});

it('keeps a newer restore when a stale seek acknowledgement arrives late', async () => {
  await loadIOSReplacement(
    { track: { ...track, url: backup }, position: 12 },
    track,
  );
  const active = acceptReplacement();
  player.getPlaybackState.mockResolvedValue({ state: State.Ready });
  player.seekTo.mockImplementationOnce(async () => {
    await loadIOSReplacement(
      { track: { ...active, url: mp4 }, position: 23 },
      active,
    );
    acceptReplacement();
    return true;
  });
  await onIOSPlaybackReady();
  await onIOSPlaybackReady();
  expect(player.seekTo).toHaveBeenLastCalledWith(23, 'entry-1');
});

it('uses the completed file for this song, never a raw path with an audio/mp4 override', async () => {
  loadCache.mockResolvedValue('file:///cache/ready.mp3');
  await recoverIOSPlayback(track, error);
  expect(player.load).toHaveBeenCalledWith(
    expect.objectContaining({
      url: 'file:///cache/ready.mp3',
      headers: {},
      contentType: undefined,
      biliBackupUrls: undefined,
      song,
    }),
  );
});

it('handles a conversion that finishes during the cache lookup', async () => {
  const local = 'file:///cache/ready.mp3';
  const pending = addDownloadPromise(song, Promise.resolve('/cache/ready.mp3'));
  loadCache
    .mockImplementationOnce(async () => {
      await pending;
      return undefined;
    })
    .mockResolvedValueOnce(local);
  await recoverIOSPlayback({ ...track, biliBackupUrls: undefined }, error);
  expect(appStore.getState().downloadPromiseMap).toEqual({});
  expect(player.load).toHaveBeenCalledWith(
    expect.objectContaining({ url: local, song }),
  );
});

it('clears previous DASH hints when re-resolving a cached MP3', async () => {
  const url = 'file:///cache/ready.mp3';
  loadCache.mockResolvedValue(url);
  const refreshed = { ...track, ...(await resolveUrl({ song })) };
  expect(refreshed.url).toBe(url);
  expect(refreshed.contentType).toBeUndefined();
  expect(refreshed.biliBackupUrls).toBeUndefined();
  expect(query).not.toHaveBeenCalled();
});

it.each([{ song: { id: 'changed' } }, { urlRefreshTimeStamp: 456 }])(
  'does not seek after a change or refresh during load (%#)',
  async change => {
    player.getProgress.mockResolvedValue({
      position: 10,
      buffered: 12,
      duration: 261,
    });
    player.load.mockImplementation(async replacement => {
      player.getActiveTrack.mockResolvedValue({
        ...replacement,
        ...change,
      });
    });
    await recoverIOSPlayback(track, error);
    expect(player.load).toHaveBeenCalledTimes(1);
    player.getPlaybackState.mockResolvedValue({ state: State.Ready });
    await onIOSPlaybackReady();
    expect(player.seekTo).not.toHaveBeenCalled();
  },
);

it('ignores duplicate failures while the first retry is in flight', async () => {
  await Promise.all([
    recoverIOSPlayback(track, error),
    recoverIOSPlayback(track, error),
  ]);
  expect(player.load).toHaveBeenCalledTimes(1);
});

it('can still use a mirror when the cache cannot be read', async () => {
  loadCache.mockRejectedValueOnce(new Error('file was removed'));
  await recoverIOSPlayback(track, 'ios_playback_failed');
  expect(player.load).toHaveBeenCalledWith(
    expect.objectContaining({ url: backup }),
  );
});

it.each([
  { ...track, song: { ...song, id: 'another' } },
  { ...track, song: { ...song, bvid: 'another' } },
  { ...track, url: 'https://new.example/song' },
  { ...track, urlRefreshTimeStamp: 456 },
  { ...track, iosItemId: 'identical-item-in-another-slot' },
  undefined,
])(
  'does not replace a changed, refreshed or removed item (%#)',
  async active => {
    player.getActiveTrack.mockResolvedValue(active);
    await recoverIOSPlayback(track, error);
    expect(player.load).not.toHaveBeenCalled();
    expect(player.seekTo).not.toHaveBeenCalled();
  },
);

it('does nothing if the player already recovered or a different error occurred', async () => {
  player.getPlaybackState.mockResolvedValue({ state: State.Playing });
  await recoverIOSPlayback(track, error);
  await recoverIOSPlayback(track, 'ios_not_connected_to_internet');
  await recoverIOSPlayback({ ...track, url: 'file:///offline.mp3' }, error);
  await recoverIOSPlayback(
    { ...track, song: { ...song, isLive: true } },
    error,
  );
  expect(player.load).not.toHaveBeenCalled();
  expect(loadCache).toHaveBeenCalledTimes(1);
});

it('does not retry an invalid HTML5 response or an unrelated source', async () => {
  query.mockResolvedValue(response({ durl: [] }));
  await recoverIOSPlayback({ ...track, biliBackupUrls: [] }, error);
  await recoverIOSPlayback({ ...track, biliBackupUrls: undefined }, error);
  expect(query).toHaveBeenCalledTimes(1);
  expect(player.load).not.toHaveBeenCalled();
});

it('reports a failed explicit download and permits a retry', async () => {
  await expect(
    addDownloadPromise(song, Promise.reject(new Error('offline'))),
  ).rejects.toThrow('offline');
  expect(appStore.getState().downloadPromiseMap[song.id]).toBeUndefined();
  await expect(
    addDownloadPromise(song, Promise.resolve('/tmp/file.mp3')),
  ).resolves.toBe('/tmp/file.mp3');
  expect(appStore.getState().downloadPromiseMap).toEqual({});
});

it('does not keep finished downloads for a large playlist', async () => {
  for (let i = 0; i < 1350; i++) {
    await addDownloadPromise({ ...song, id: String(i) }, Promise.resolve());
  }
  expect(appStore.getState().downloadPromiseMap).toEqual({});
});

const highQuality = {
  baseUrl: primary,
  backupUrl: [backup],
  mimeType: 'audio/mp4',
  bandwidth: 192,
};

it('uses the best playable DASH audio when the highest bitrate has no valid URL', async () => {
  query.mockResolvedValue(
    response({
      dash: {
        audio: [
          { bandwidth: 64, baseUrl: 'https://low.bilivideo.com/low.m4s' },
          { bandwidth: 320, baseUrl: '', backupUrl: ['file:///bad'] },
          highQuality,
        ],
      },
    }),
  );
  expect(await resolveUrl({ song })).toMatchObject({
    url: primary,
    contentType: 'audio/mp4',
    biliBackupUrls: [backup],
  });
  expect(query).toHaveBeenCalledTimes(1);
});

it.each([
  { flac: { audio: highQuality } },
  { dolby: { audio: [highQuality] } },
  { dash: { flac: { audio: highQuality } } },
  { dash: { dolby: { audio: [highQuality] } } },
  { flac: { audio: true }, dash: { flac: { audio: [highQuality] } } },
  { dolby: { audio: true }, dash: { audio: [highQuality] } },
])('keeps MIME and mirrors for alternate DASH shapes (%#)', async data => {
  query.mockResolvedValue(response(data));
  expect(await resolveUrl({ song })).toMatchObject({
    url: primary,
    contentType: 'audio/mp4',
    biliBackupUrls: [backup],
  });
});

it('drops the pending seek if the native queue rejects a stale load', async () => {
  const next = { ...track, url: backup };
  player.load.mockResolvedValue(-1);
  await expect(
    loadIOSReplacement({ track: next, position: 85 }, track),
  ).resolves.toBe(false);
  expect(player.load).toHaveBeenCalledWith(
    expect.objectContaining({
      iosExpectedItemId: track.iosItemId,
      iosRestoresPosition: true,
    }),
  );
  player.getActiveTrack.mockResolvedValue(next);
  player.getPlaybackState.mockResolvedValue({ state: State.Ready });
  await onIOSPlaybackReady();
  expect(player.seekTo).not.toHaveBeenCalled();
});

it('retains the previous DASH alternatives when URL refresh returns a bad file', async () => {
  const refreshed = {
    ...track,
    url: 'file:///cache/unreadable.mp3',
    contentType: undefined,
    biliBackupUrls: undefined,
  };
  await loadIOSReplacement({ track: refreshed, position: 85 }, track);
  const file = acceptReplacement();
  await recoverIOSPlayback(file, error);
  const mirror = acceptReplacement();
  expect(mirror).toMatchObject({
    url: backup,
    contentType: 'audio/mp4',
    iosRestoresPosition: true,
  });
  expect(loadCache).not.toHaveBeenCalled();
  expect(query).not.toHaveBeenCalled();
  player.getPlaybackState.mockResolvedValue({ state: State.Ready });
  await onIOSPlaybackReady();
  expect(player.seekTo).toHaveBeenCalledWith(85, 'entry-1');
});

it('will not issue an unguarded restore if the native ID is missing', async () => {
  await loadIOSReplacement(
    { track: { ...track, url: backup }, position: 85 },
    track,
  );
  player.getActiveTrack.mockResolvedValue({
    ...track,
    url: backup,
    iosItemId: undefined,
  });
  player.getPlaybackState.mockResolvedValue({ state: State.Ready });
  await onIOSPlaybackReady();
  expect(player.seekTo).not.toHaveBeenCalled();
});

it.each([true, false])(
  'tries HTML5 once after a progressive Bilibili response (initial cache %s)',
  async cached => {
    const direct = 'https://video.bilivideo.com/direct.mp4';
    query
      .mockResolvedValueOnce(response({ durl: [{ url: direct }] }))
      .mockResolvedValueOnce(response({ durl: [{ url: mp4 }] }));
    if (cached) loadCache.mockResolvedValueOnce('file:///cache/missing.mp3');
    const initial = { ...track, ...(await resolveUrl({ song })) };
    player.getActiveTrack.mockResolvedValue(initial);
    if (cached) await recoverIOSPlayback(initial, error);
    const progressive = cached ? acceptReplacement() : initial;
    expect(progressive.url).toBe(direct);
    expect(progressive.biliBackupUrls).toBeUndefined();
    await recoverIOSPlayback(progressive, error);
    expect(query.mock.calls[1]?.[0]).toContain('platform=html5');
    const final = acceptReplacement();
    expect(final.url).toBe(mp4);
    await recoverIOSPlayback(final, error);
    expect(query).toHaveBeenCalledTimes(2);
  },
);

it('does not send an unrelated progressive source to the Bilibili API', async () => {
  const other = {
    ...track,
    song: { ...song, source: 'other' },
    biliBackupUrls: undefined,
  };
  player.getActiveTrack.mockResolvedValue(other);
  await recoverIOSPlayback(other, error);
  expect(query).not.toHaveBeenCalled();
  expect(player.load).not.toHaveBeenCalled();
});

it('recognizes the selected cache even when a deleted download path remains', async () => {
  const stale = { ...song, localPath: 'file:///documents/gone.mp3' };
  loadCache.mockResolvedValue('file:///cache/selected.mp3');
  const initial = {
    ...track,
    song: stale,
    ...(await resolveUrl({ song: stale })),
  };
  expect(initial.iosBiliCache).toBe(true);
  query.mockResolvedValue(response({ dash: { audio: [highQuality] } }));
  player.getActiveTrack.mockResolvedValue(initial);
  await recoverIOSPlayback(initial, error);
  expect(acceptReplacement().url).toBe(primary);
});

it('resolves a fresh manifest for a rejected initial Bilibili cache hit', async () => {
  loadCache.mockResolvedValue('file:///cache/missing.mp3');
  const initial = { ...track, ...(await resolveUrl({ song })) };
  expect(initial.iosBiliCache).toBe(true);
  player.getActiveTrack.mockResolvedValue(initial);
  query.mockResolvedValue(response({ dash: { audio: [highQuality] } }));
  await recoverIOSPlayback(initial, error);
  const remote = acceptReplacement();
  expect(remote).toMatchObject({ url: primary, contentType: 'audio/mp4' });
  await recoverIOSPlayback(remote, error);
  expect(acceptReplacement().url).toBe(backup);
  expect(loadCache).toHaveBeenCalledTimes(1);
  expect(query).toHaveBeenCalledTimes(1);
});

it('never fetches a remote fallback for an explicit local file', async () => {
  const localPath = 'file:///documents/download.mp3';
  loadCache.mockResolvedValue(localPath);
  const localSong = { ...song, localPath };
  const initial = {
    ...track,
    ...(await resolveUrl({ song: localSong })),
    song: localSong,
  };
  expect(initial.iosBiliCache).toBe(false);
  player.getActiveTrack.mockResolvedValue(initial);
  await recoverIOSPlayback(initial, error);
  expect(query).not.toHaveBeenCalled();
  expect(player.load).not.toHaveBeenCalled();
});

it('honors data saver on cellular when an initial cache entry is lost', async () => {
  enableDataSaver();
  const local = {
    ...track,
    url: 'file:///cache/old.mp3',
    iosBiliCache: true,
  };
  player.getActiveTrack.mockResolvedValue(local);
  await recoverIOSPlayback(local, error);
  expect(query).not.toHaveBeenCalled();
  expect(player.load).not.toHaveBeenCalled();
});

it('uses an existing download under cellular data saver without fetching a mirror', async () => {
  enableDataSaver();
  const pending = addDownloadPromise(song, Promise.resolve('/cache/done.mp3'));
  loadCache
    .mockResolvedValueOnce(undefined)
    .mockResolvedValue('file:///cache/done.mp3');
  await recoverIOSPlayback(track, error);
  await pending;
  expect(query).not.toHaveBeenCalled();
  expect(acceptReplacement().url).toBe('file:///cache/done.mp3');
});

it('consumes a failed HTML5 attempt even if a late download is also rejected', async () => {
  const expired = { ...track, biliBackupUrls: [] };
  player.getActiveTrack.mockResolvedValue(expired);
  const pending = addDownloadPromise(song, Promise.resolve('/cache/late.mp3'));
  loadCache
    .mockResolvedValueOnce(undefined)
    .mockResolvedValue('file:///cache/late.mp3');
  query.mockRejectedValue(new Error('expired'));
  await recoverIOSPlayback(expired, error);
  await pending;
  const file = acceptReplacement();
  expect(file.url).toBe('file:///cache/late.mp3');
  await recoverIOSPlayback(file, error);
  await recoverIOSPlayback(file, error);
  expect(query).toHaveBeenCalledTimes(1);
  expect(player.load).toHaveBeenCalledTimes(1);
});

it('waits for a pending cache when HTML5 returns the failed URL again', async () => {
  const progressive = { ...track, url: mp4, biliBackupUrls: undefined };
  player.getActiveTrack.mockResolvedValue(progressive);
  const pending = addDownloadPromise(
    song,
    Promise.resolve('/cache/finished.mp3'),
  );
  loadCache
    .mockResolvedValueOnce(undefined)
    .mockResolvedValue('file:///cache/finished.mp3');
  query.mockResolvedValue(response({ durl: [{ url: mp4 }] }));
  await recoverIOSPlayback(progressive, error);
  await pending;
  expect(player.load).toHaveBeenCalledTimes(1);
  const file = acceptReplacement();
  expect(file.url).toBe('file:///cache/finished.mp3');
  await recoverIOSPlayback(file, error);
  expect(query).toHaveBeenCalledTimes(1);
  expect(player.load).toHaveBeenCalledTimes(1);
});

it.each([0, 0.2])(
  'keeps the checkpoint if a mirror fails at %s after seek dispatch',
  async position => {
    player.getProgress.mockResolvedValueOnce({
      position: 23,
      duration: 261,
      buffered: 30,
    });
    const failed = await player.getPlaybackState();
    await recoverIOSPlayback(track, error);
    const mirror = acceptReplacement();
    player.getPlaybackState.mockResolvedValue({ state: State.Ready });
    await onIOSPlaybackReady();
    await onIOSPlaybackReady();
    expect(player.seekTo).toHaveBeenCalledTimes(1);
    await onIOSPlaybackProgress({ position });
    player.getProgress.mockResolvedValue({
      position,
      duration: 261,
      buffered: 10,
    });
    player.getPlaybackState.mockResolvedValue(failed);
    query.mockResolvedValue(response({ durl: [{ url: mp4 }] }));
    await recoverIOSPlayback(mirror, error);
    acceptReplacement();
    player.getPlaybackState.mockResolvedValue({ state: State.Playing });
    await onIOSPlaybackReady();
    expect(player.seekTo).toHaveBeenLastCalledWith(23, 'entry-1');
  },
);

it('blocks the selected remote source if the connection became cellular during the HTML5 request', async () => {
  enableDataSaver('wifi');
  query.mockImplementation(async () => {
    network.fetch.mockResolvedValue({ type: 'cellular' });
    return response({ durl: [{ url: mp4 }] });
  });
  await recoverIOSPlayback({ ...track, biliBackupUrls: [] }, error);
  expect(query).toHaveBeenCalledTimes(1);
  expect(player.load).not.toHaveBeenCalled();
});

it('retires a completed checkpoint before a later failure at zero', async () => {
  player.getProgress.mockResolvedValueOnce({
    position: 23,
    duration: 261,
    buffered: 30,
  });
  const failed = await player.getPlaybackState();
  await recoverIOSPlayback(track, error);
  const mirror = acceptReplacement();
  player.getPlaybackState.mockResolvedValue({ state: State.Ready });
  onIOSPlaybackLoading();
  expect(ownsIOSRestore(mirror)).toBe(true);
  await onIOSPlaybackReady();
  await onIOSPlaybackProgress({ position: 23.5 });
  expect(ownsIOSRestore(mirror)).toBe(true);
  expect(ownsIOSRestore(track)).toBe(false);
  player.getPlaybackState.mockResolvedValue(failed);
  query.mockResolvedValue(response({ durl: [{ url: mp4 }] }));
  await recoverIOSPlayback(mirror, error);
  const next = acceptReplacement();
  expect(next.iosRestoresPosition).toBe(false);
  expect(ownsIOSRestore(next)).toBe(false);
});

it('returns a same-item reload to repeat-one once the recovery seek was sent', async () => {
  await loadIOSReplacement(
    { track: { ...track, url: backup }, position: 12 },
    track,
  );
  const mirror = acceptReplacement();
  player.getPlaybackState.mockResolvedValue({ state: State.Ready });
  await onIOSPlaybackReady();
  expect(ownsIOSRestore(mirror)).toBe(true);
  onIOSPlaybackLoading();
  expect(ownsIOSRestore(mirror)).toBe(false);
  await onIOSPlaybackReady();
  expect(player.seekTo).toHaveBeenCalledTimes(1);
});

it('checks data saver when loading a refreshed URL but permits a file on the same connection', async () => {
  enableDataSaver();
  await expect(
    loadIOSReplacement(
      { track: { ...track, url: backup }, position: 12 },
      track,
    ),
  ).resolves.toBe(false);
  expect(player.load).not.toHaveBeenCalled();
  await expect(
    loadIOSReplacement(
      { track: { ...track, url: 'file:///ready.mp3' }, position: 12 },
      track,
    ),
  ).resolves.toBe(true);
  expect(acceptReplacement().url).toBe('file:///ready.mp3');
});

it('keeps remote fallback disabled when data saver cannot read the network', async () => {
  enableDataSaver();
  network.fetch.mockRejectedValue(new Error('unavailable'));
  await recoverIOSPlayback(track, error);
  expect(query).not.toHaveBeenCalled();
  expect(player.load).not.toHaveBeenCalled();
});

it('blocks a pending fallback if the user turns on data saver on cellular', async () => {
  query.mockImplementation(async () => {
    enableDataSaver();
    return response({ durl: [{ url: mp4 }] });
  });
  await recoverIOSPlayback({ ...track, biliBackupUrls: [] }, error);
  expect(query).toHaveBeenCalledTimes(1);
  expect(player.load).not.toHaveBeenCalled();
});

it('uses a file published while a pending HTML5 request moved to cellular', async () => {
  enableDataSaver('wifi');
  let publish!: (value: string) => void;
  const saved = addDownloadPromise(
    song,
    new Promise<string>(resolve => {
      publish = resolve;
    }),
  );
  query.mockImplementation(async () => {
    network.fetch.mockResolvedValue({ type: 'cellular' });
    loadCache.mockResolvedValue('file:///cache/completed.mp3');
    publish('/cache/completed.mp3');
    await saved;
    return response({ durl: [{ url: mp4 }] });
  });
  await recoverIOSPlayback({ ...track, biliBackupUrls: [] }, error);
  expect(query).toHaveBeenCalledTimes(1);
  expect(appStore.getState().downloadPromiseMap).toEqual({});
  expect(player.load).toHaveBeenCalledTimes(1);
  expect(acceptReplacement()).toMatchObject({
    url: 'file:///cache/completed.mp3',
    headers: {},
    contentType: undefined,
    biliBackupUrls: undefined,
  });
});

it.each([0, 5])(
  'respects an explicit seek to %s before recovery progress is observed',
  async position => {
    const failed = await player.getPlaybackState();
    await loadIOSReplacement(
      { track: { ...track, url: backup, biliBackupUrls: [] }, position: 23 },
      track,
    );
    const mirror = acceptReplacement();
    player.getPlaybackState.mockResolvedValue({ state: State.Ready });
    await onIOSPlaybackReady();
    expect(player.seekTo).toHaveBeenCalledWith(23, 'entry-0');
    await TPSeek(position);
    await onIOSPlaybackProgress({ position });
    player.getProgress.mockResolvedValue({
      position,
      duration: 261,
      buffered: 40,
    });
    player.getPlaybackState.mockResolvedValue(failed);
    query.mockResolvedValue(response({ durl: [{ url: mp4 }] }));
    await recoverIOSPlayback(mirror, error);
    const next = acceptReplacement();
    expect(next.iosRestoresPosition).toBe(position > 0);
    player.getPlaybackState.mockResolvedValue({ state: State.Ready });
    await onIOSPlaybackReady();
    if (position)
      expect(player.seekTo).toHaveBeenLastCalledWith(position, 'entry-1');
    else expect(player.seekTo).toHaveBeenCalledTimes(2);
  },
);

it.each(['failed', 'skipped', 'playing'])(
  'rechecks the failed item after a refresh waits for a pending local file (%s)',
  async status => {
    enableDataSaver();
    let publish!: (value: string) => void;
    const pending = addDownloadPromise(
      song,
      new Promise<string>(resolve => {
        publish = resolve;
      }),
    );
    const loading = loadIOSReplacement(
      { track: { ...track, url: backup }, position: 23 },
      track,
    );
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    expect(player.load).not.toHaveBeenCalled();
    expect(loadCache).not.toHaveBeenCalled();
    if (status === 'skipped')
      player.getActiveTrack.mockResolvedValue({
        ...track,
        iosItemId: 'other-slot',
      });
    if (status === 'playing')
      player.getPlaybackState.mockResolvedValue({ state: State.Playing });
    loadCache.mockResolvedValue('file:///cache/done.mp3');
    publish('/cache/done.mp3');
    await pending;
    await expect(loading).resolves.toBe(status === 'failed');
    if (status === 'failed')
      expect(acceptReplacement()).toMatchObject({
        url: 'file:///cache/done.mp3',
        iosRestoresPosition: true,
      });
    else expect(player.load).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  },
);

it('does not issue a pending restore after an explicit seek while waiting for Ready', async () => {
  await loadIOSReplacement(
    { track: { ...track, url: backup }, position: 23 },
    track,
  );
  const mirror = acceptReplacement();
  player.getPlaybackState.mockResolvedValue({ state: State.Ready });
  await TPSeek(5);
  player.getPlaybackState.mockClear();
  await onIOSPlaybackReady();
  await onIOSPlaybackProgress({ position: 5 });
  expect(player.getPlaybackState).not.toHaveBeenCalled();
  expect(player.seekTo).toHaveBeenCalledTimes(1);
  expect(player.seekTo).toHaveBeenCalledWith(5);
  onIOSPlaybackLoading();
  expect(ownsIOSRestore(mirror)).toBe(false);
});
