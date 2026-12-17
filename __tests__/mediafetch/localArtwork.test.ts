import localFetch from '../../src/utils/mediafetch/local';
import { cacheAlbumArt } from '../../src/utils/ffmpeg/ffmpeg';

jest.mock('../../src/utils/ffmpeg/ffmpeg', () => ({
  cacheAlbumArt: jest.fn(),
}));

jest.mock('../../specs/NativeNoxModule', () => ({
  __esModule: true,
  default: {},
}));

jest.mock('../../src/utils/RNUtils', () => ({
  isAndroid: true,
}));

const mockCacheAlbumArt = cacheAlbumArt as jest.Mock;

const song = {
  id: 'local-/storage/emulated/0/Music/song.flac',
  bvid: 'file:///storage/emulated/0/Music/song.flac',
} as NoxMedia.Song;

beforeEach(() => {
  jest.clearAllMocks();
});

describe('local resolveArtwork', () => {
  test('returns the cached artwork as a file:// uri, keyed by song.id', async () => {
    mockCacheAlbumArt.mockResolvedValue('/tmp/cache/abc123.jpg');
    await expect(localFetch.resolveArtwork(song)).resolves.toBe(
      'file:///tmp/cache/abc123.jpg',
    );
    expect(mockCacheAlbumArt).toHaveBeenCalledWith(song.bvid, song.id);
  });

  test('returns undefined when no artwork could be cached', async () => {
    mockCacheAlbumArt.mockResolvedValue(undefined);
    await expect(localFetch.resolveArtwork(song)).resolves.toBeUndefined();
  });
});
