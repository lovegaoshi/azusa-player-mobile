import TrackPlayer, { State, Track } from 'react-native-track-player';

import {
  loadIOSReplacement,
  onIOSActiveTrackChanged,
  onIOSPlaybackReady,
  recoverIOSPlayback,
} from '../../src/services/iosPlaybackRecovery';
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
jest.mock('../../src/stores/wbi', () => ({ wbiQuery: jest.fn() }));
jest.mock('../../src/stores/useApp', () => ({
  useNoxSetting: { getState: () => ({ playerSetting: {} }) },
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
  url: primary,
  contentType: 'audio/mp4',
  biliBackupUrls: [backup],
  urlRefreshTimeStamp: 123,
};
const player = jest.mocked(TrackPlayer);
const loadCache = jest.mocked(cache.noxMediaCache.loadCacheMedia);
const query = wbiQuery as jest.Mock;
const error = 'ios_track_unplayable';
const response = (data: unknown) => ({ json: async () => ({ data }) });

beforeEach(() => {
  jest.resetAllMocks();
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
  player.load.mockImplementation(async replacement => {
    player.getActiveTrack.mockResolvedValue(replacement);
  });
  await recoverIOSPlayback(track, error);
  const next = player.load.mock.calls[0][0];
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
  const last = player.load.mock.calls[1][0];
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
  player.load.mockImplementation(async replacement => {
    onIOSActiveTrackChanged(replacement);
    player.getActiveTrack.mockResolvedValue(replacement);
  });
  await recoverIOSPlayback(track, error);
  const file = player.load.mock.calls[0][0];
  expect(file.url).toBe('file:///cache/old.mp3');
  expect(file.contentType).toBeUndefined();
  await recoverIOSPlayback(file, 'ios_failed_to_load_resource');
  const mirror = player.load.mock.calls[1][0];
  expect(mirror).toMatchObject({ url: backup, contentType: 'audio/mp4' });
  query.mockResolvedValue(response({ durl: [{ url: mp4 }] }));
  await recoverIOSPlayback(mirror, error);
  expect(player.load.mock.calls[2][0].url).toBe(mp4);
  expect(loadCache).toHaveBeenCalledTimes(1);
  expect(player.seekTo).not.toHaveBeenCalled();
  player.getPlaybackState.mockResolvedValue({ state: State.Playing });
  await onIOSPlaybackReady();
  expect(player.seekTo).toHaveBeenCalledWith(23);
});

it('restores the position only once when the replacement is actually ready', async () => {
  player.getProgress.mockResolvedValue({
    position: 23,
    duration: 261,
    buffered: 30,
  });
  await recoverIOSPlayback(track, error);
  const next = player.load.mock.calls[0][0];
  player.getActiveTrack.mockResolvedValue(next);
  onIOSActiveTrackChanged(next);
  player.getPlaybackState.mockResolvedValue({ state: State.Loading });
  await onIOSPlaybackReady();
  expect(player.seekTo).not.toHaveBeenCalled();
  player.getPlaybackState.mockResolvedValue({ state: State.Ready });
  await Promise.all([onIOSPlaybackReady(), onIOSPlaybackReady()]);
  expect(player.seekTo).toHaveBeenCalledTimes(1);
  expect(player.seekTo).toHaveBeenCalledWith(23);
});

it.each([NaN, Infinity, -1])(
  'ignores an invalid position (%s)',
  async position => {
    await loadIOSReplacement({ track, position });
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
  const next = player.load.mock.calls[0][0];
  onIOSActiveTrackChanged(next);
  onIOSActiveTrackChanged({ ...next, song: { id: 'other' } });
  onIOSActiveTrackChanged(next);
  player.getActiveTrack.mockResolvedValue(next);
  player.getPlaybackState.mockResolvedValue({ state: State.Ready });
  await onIOSPlaybackReady();
  expect(player.seekTo).not.toHaveBeenCalled();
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
