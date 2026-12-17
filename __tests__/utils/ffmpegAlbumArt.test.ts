import { FFmpegKit } from 'ffmpeg-kit-react-native';
import RNFetchBlob from 'react-native-blob-util';

import NativeNoxModule from '../../specs/NativeNoxModule';
import { validateFile } from '../../src/utils/RNUtils';
import {
  albumArtCacheDir,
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

jest.mock('../../specs/NativeNoxModule', () => ({
  __esModule: true,
  default: { getEmbeddedArtwork: jest.fn() },
}));

jest.mock('react-native-blob-util', () => ({
  __esModule: true,
  default: {
    fs: {
      dirs: { CacheDir: '/tmp/cache' },
      readFile: jest.fn(),
      unlink: jest.fn(() => Promise.resolve(true)),
      exists: jest.fn(),
      mkdir: jest.fn(() => Promise.resolve(true)),
    },
  },
}));

const mockExecute = FFmpegKit.execute as jest.Mock;
const mockValidateFile = validateFile as jest.Mock;
const mockFsExists = RNFetchBlob.fs.exists as jest.Mock;
const mockMkdir = RNFetchBlob.fs.mkdir as unknown as jest.Mock;
const mockNativeArtwork = NativeNoxModule?.getEmbeddedArtwork as jest.Mock;

const FP = 'file:///storage/emulated/0/Music/song.flac';

beforeEach(() => {
  jest.clearAllMocks();
});

describe('getAlbumArtCachePath', () => {
  test('names the file by md5(song.id) inside APMAlbumCoverCache', () => {
    const p = getAlbumArtCachePath('local-/storage/emulated/0/Music/a b.flac');
    expect(albumArtCacheDir).toBe('/tmp/cache/APMAlbumCoverCache');
    expect(p.startsWith(`${albumArtCacheDir}/`)).toBe(true);
    const fileName = p.split('/').pop()!;
    expect(fileName).toMatch(/^[0-9a-f]{32}\.jpg$/);
    // a percent-decoding URI parser must resolve the file:// URI back to p
    expect(new URL(`file://${p}`).pathname).toBe(p);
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
    expect(getAlbumArtCachePath(undefined, FP)).not.toBe(
      getAlbumArtCachePath('local-song1', FP),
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
  test('cache hit returns existing file without running ffmpeg or native', async () => {
    mockValidateFile.mockResolvedValue(true);
    const result = await cacheAlbumArt(FP, 'local-song1');
    expect(result).toBe(getAlbumArtCachePath('local-song1', FP));
    expect(mockExecute).not.toHaveBeenCalled();
    expect(mockNativeArtwork).not.toHaveBeenCalled();
  });

  test('native extraction hit returns the cached path without ffmpeg', async () => {
    const artPath = getAlbumArtCachePath('local-song1', FP);
    mockValidateFile.mockResolvedValue(false);
    mockNativeArtwork.mockResolvedValue(artPath);
    await expect(cacheAlbumArt(FP, 'local-song1')).resolves.toBe(artPath);
    expect(mockNativeArtwork).toHaveBeenCalledWith(FP, artPath);
    expect(mockExecute).not.toHaveBeenCalled();
  });

  test('native extraction failure falls back to ffmpeg', async () => {
    mockNativeArtwork.mockRejectedValue(new Error('boom'));
    mockValidateFile
      .mockResolvedValueOnce(false) // probe before native/limiter
      .mockResolvedValueOnce(false) // re-check inside limiter
      .mockResolvedValueOnce(true); // post-extract validation
    const result = await cacheAlbumArt(FP, 'local-song1');
    expect(result).toBe(getAlbumArtCachePath('local-song1', FP));
    expect(mockExecute).toHaveBeenCalledTimes(1);
  });

  test('cache miss extracts once to the per-song path', async () => {
    mockNativeArtwork.mockResolvedValue(null);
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

  test('creates APMAlbumCoverCache on a miss when it does not exist', async () => {
    mockNativeArtwork.mockResolvedValue(null);
    mockFsExists.mockResolvedValue(false);
    mockValidateFile
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    await cacheAlbumArt(FP, 'local-song1');
    expect(mockMkdir).toHaveBeenCalledTimes(1);
    expect(mockMkdir).toHaveBeenCalledWith(albumArtCacheDir);
    expect(mockExecute).toHaveBeenCalledTimes(1);
  });

  test('skips mkdir on a miss when APMAlbumCoverCache already exists', async () => {
    mockNativeArtwork.mockResolvedValue(null);
    mockFsExists.mockResolvedValue(true);
    mockValidateFile
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    await cacheAlbumArt(FP, 'local-song1');
    expect(mockMkdir).not.toHaveBeenCalled();
    expect(mockExecute).toHaveBeenCalledTimes(1);
  });

  test('returns undefined when ffmpeg produces no file', async () => {
    mockNativeArtwork.mockResolvedValue(null);
    mockValidateFile.mockResolvedValue(false);
    await expect(cacheAlbumArt(FP, 'local-song1')).resolves.toBeUndefined();
    expect(mockExecute).toHaveBeenCalledTimes(1);
  });

  test('concurrent calls for the same song extract only once', async () => {
    mockNativeArtwork.mockResolvedValue(null);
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
