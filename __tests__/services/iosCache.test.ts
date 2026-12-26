import RNFetchBlob from 'react-native-blob-util';
import TrackPlayer from 'react-native-track-player';

import cache, { initCache } from '../../src/utils/Cache';
import { probeMetadata, ffmpegToMP3 } from '../../src/utils/ffmpeg/ffmpeg';

jest.mock('react-native-blob-util', () => ({
  config: jest.fn(),
  fs: { unlink: jest.fn(async () => undefined) },
}));
jest.mock('react-native-track-player', () => ({
  load: jest.fn(),
  play: jest.fn(),
}));
jest.mock('../../src/stores/useApp', () => ({
  useNoxSetting: { getState: () => ({ playerSetting: {} }) },
}));
jest.mock('../../src/stores/appStore', () => ({
  addDownloadProgress: jest.fn(),
  setFetchProgress: jest.fn(),
}));
jest.mock('../../src/utils/ChromeStorage', () => ({
  saveCachedMediaMapping: jest.fn(),
}));
jest.mock('../../src/utils/ffmpeg/ffmpeg', () => ({
  probeMetadata: jest.fn(),
  ffmpegToMP3: jest.fn(),
}));
jest.mock('../../src/utils/ffmpeg/skipSilence', () => ({}));
jest.mock('../../src/utils/ffmpeg/beatmatching', () => ({}));
jest.mock('../../src/utils/ffmpeg/r128RN', () => ({}));
jest.mock('../../src/utils/download/notification', () => ({}));
jest.mock('../../src/utils/RNUtils', () => ({
  isIOS: true,
  validateFile: async (path?: string) => Boolean(path),
}));
jest.mock('../../src/utils/logger', () => ({
  logger: { debug: jest.fn(), warn: jest.fn() },
}));

const song = { bvid: 'BV1Zu4y1Q79Q', id: '1242580337' } as NoxMedia.Song;
const resolvedURL = {
  url: 'https://test.bilivideo.com/test.m4s',
} as NoxNetwork.ResolvedNoxMediaURL;
const save = () => cache.noxMediaCache.saveCacheMedia({ song, resolvedURL });
const mockResponse = (status: number) => {
  (RNFetchBlob.config as jest.Mock).mockReturnValue({
    fetch: () => ({
      progress: async () => ({
        path: () => '/cache/file.m4s',
        info: () => ({ status }),
      }),
    }),
  });
};

beforeEach(async () => {
  jest.clearAllMocks();
  await initCache({ max: 2 }, []);
  mockResponse(206);
  jest.mocked(probeMetadata).mockResolvedValue({ duration: '261.1' });
  jest.mocked(ffmpegToMP3).mockResolvedValue('/cache/file.m4s.mp3');
});

it('exposes only the verified MP3 and does not switch tracks from a prefetch', async () => {
  jest.mocked(ffmpegToMP3).mockImplementationOnce(async () => {
    expect(cache.noxMediaCache.peekCache(song)).toBeUndefined();
    return '/cache/file.m4s.mp3';
  });
  await save();
  expect(await cache.noxMediaCache.loadCacheMedia(song)).toBe(
    'file:///cache/file.m4s.mp3',
  );
  expect(TrackPlayer.load).not.toHaveBeenCalled();
  expect(TrackPlayer.play).not.toHaveBeenCalled();
});

it('does not publish an HTTP error page to the cache', async () => {
  mockResponse(403);
  await expect(save()).rejects.toThrow('HTTP 403');
  expect(probeMetadata).not.toHaveBeenCalled();
  expect(cache.noxMediaCache.peekCache(song)).toBeUndefined();
  expect(RNFetchBlob.fs.unlink).toHaveBeenCalledWith('/cache/file.m4s');
});

it('rejects missing duration and failed MP3 conversion', async () => {
  jest.mocked(probeMetadata).mockResolvedValueOnce(undefined);
  await expect(save()).rejects.toThrow('Invalid duration');
  expect(ffmpegToMP3).not.toHaveBeenCalled();
  jest
    .mocked(probeMetadata)
    .mockResolvedValueOnce({ duration: '261.1' })
    .mockResolvedValueOnce({ duration: 'N/A' });
  await expect(save()).rejects.toThrow('Invalid converted audio');
  expect(cache.noxMediaCache.peekCache(song)).toBeUndefined();
  expect(RNFetchBlob.fs.unlink).toHaveBeenCalledWith('/cache/file.m4s.mp3');
});
