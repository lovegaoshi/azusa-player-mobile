import { FFmpegKit } from 'ffmpeg-kit-react-native';

import { validateFile } from '../../src/utils/RNUtils';
import {
  cacheAlbumArt,
  getAlbumArtCachePath,
} from '../../src/utils/ffmpeg/ffmpeg';

jest.mock('ffmpeg-kit-react-native', () => ({
  FFmpegKit: { execute: jest.fn() },
  FFprobeKit: { execute: jest.fn() },
}));

jest.mock('react-native-track-player', () => ({
  __esModule: true,
  default: { setAnimatedVolume: jest.fn() },
}));

jest.mock('../../src/utils/RNUtils', () => ({
  validateFile: jest.fn(),
}));

jest.mock('react-native-blob-util', () => ({
  __esModule: true,
  default: {
    fs: {
      dirs: { CacheDir: '/tmp/cache' },
      readFile: jest.fn(),
      unlink: jest.fn(() => Promise.resolve(true)),
      exists: jest.fn(),
    },
  },
}));

const mockExecute = FFmpegKit.execute as jest.Mock;
const mockValidateFile = validateFile as jest.Mock;

const FP = 'file:///storage/emulated/0/Music/song.flac';

beforeEach(() => {
  jest.clearAllMocks();
});

describe('getAlbumArtCachePath', () => {
  test('percent-encodes song.id into a single filename component', () => {
    const p = getAlbumArtCachePath('local-/storage/emulated/0/Music/a b.flac');
    expect(p).toBe(
      '/tmp/cache/local-%2Fstorage%2Femulated%2F0%2FMusic%2Fa%20b.flac.jpg',
    );
    expect(p.split('/').pop()).not.toContain("'");
  });

  test('same id maps to same path, different ids to different paths', () => {
    expect(getAlbumArtCachePath('a', FP)).toBe(getAlbumArtCachePath('a', FP));
    expect(getAlbumArtCachePath('a', FP)).not.toBe(
      getAlbumArtCachePath('b', FP),
    );
  });

  test('falls back to fpath when songId is omitted', () => {
    expect(getAlbumArtCachePath(undefined, FP)).toBe(
      getAlbumArtCachePath(FP, FP),
    );
    expect(getAlbumArtCachePath(undefined, FP)).toContain(
      encodeURIComponent(FP),
    );
  });

  test('long/unicode ids stay within filename limits and remain unique', () => {
    const prefix = `local-${'音楽ファイル'.repeat(40)}`;
    const p1 = getAlbumArtCachePath(`${prefix}-a`);
    const p2 = getAlbumArtCachePath(`${prefix}-b`);
    expect(p1.split('/').pop()!.length).toBeLessThanOrEqual(255);
    expect(p1).not.toBe(p2);
  });
});

describe('cacheAlbumArt', () => {
  test('cache hit returns existing file without running ffmpeg', async () => {
    mockValidateFile.mockResolvedValue(true);
    const result = await cacheAlbumArt(FP, 'local-song1');
    expect(result).toBe(getAlbumArtCachePath('local-song1', FP));
    expect(mockExecute).not.toHaveBeenCalled();
  });

  test('cache miss extracts once to the per-song path', async () => {
    mockValidateFile
      .mockResolvedValueOnce(false) // probe before limiter
      .mockResolvedValueOnce(false) // re-check inside limiter
      .mockResolvedValueOnce(true); // post-extract validation
    const result = await cacheAlbumArt(FP, 'local-song1');
    const artPath = getAlbumArtCachePath('local-song1', FP);
    expect(result).toBe(artPath);
    expect(mockExecute).toHaveBeenCalledTimes(1);
    expect(mockExecute.mock.calls[0][0]).toContain(artPath);
    expect(mockExecute.mock.calls[0][0]).toContain('-vcodec copy -y');
  });

  test('returns undefined when ffmpeg produces no file', async () => {
    mockValidateFile.mockResolvedValue(false);
    await expect(cacheAlbumArt(FP, 'local-song1')).resolves.toBeUndefined();
    expect(mockExecute).toHaveBeenCalledTimes(1);
  });

  test('concurrent calls for the same song extract only once', async () => {
    let extracted = false;
    mockValidateFile.mockImplementation(async () => extracted);
    mockExecute.mockImplementation(async () => {
      extracted = true;
    });
    const [r1, r2] = await Promise.all([
      cacheAlbumArt(FP, 'local-song1'),
      cacheAlbumArt(FP, 'local-song1'),
    ]);
    const artPath = getAlbumArtCachePath('local-song1', FP);
    expect(mockExecute).toHaveBeenCalledTimes(1);
    expect(r1).toBe(artPath);
    expect(r2).toBe(artPath);
  });
});
