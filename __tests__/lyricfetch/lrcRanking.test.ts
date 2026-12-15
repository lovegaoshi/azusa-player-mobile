import { LrcSource } from '../../src/enums/LyricFetch';
import {
  LRC_MATCH_THRESHOLD,
  lrcTextSimilarity,
  normalizeLrcText,
  pickDefaultLrcOption,
  rankLrcOptions,
  scoreLrcOption,
} from '../../src/utils/lrcfetch/ranking';

const opt = (
  source: LrcSource,
  name?: string,
  artist?: string,
): NoxLyric.NoxFetchedLyric => ({
  key: `${source}:${name ?? 'subtitle'}:${artist ?? ''}`,
  songMid: 'mid',
  source,
  name,
  artist,
  label: `[${source}] ${name ?? 'subtitle'}${artist ? ` - ${artist}` : ''}`,
});

const query = { title: 'Wake', artist: 'Hillsong Young' };

describe('normalizeLrcText', () => {
  test('folds case, width, diacritics and punctuation', () => {
    expect(normalizeLrcText('Wake (Live)')).toBe('wake');
    expect(normalizeLrcText('ＷＡＫＥ')).toBe('wake');
    expect(normalizeLrcText('Beyoncé — Halo!')).toBe('beyonce halo');
    expect(normalizeLrcText('【稻香】')).toBe('稻香');
    expect(normalizeLrcText('稻香【Live】')).toBe('稻香');
  });

  test('drops feat. suffixes', () => {
    expect(normalizeLrcText('Song feat. Someone')).toBe('song');
    expect(normalizeLrcText('Song (feat. Someone)')).toBe('song');
  });
});

describe('lrcTextSimilarity', () => {
  test('exact, fuzzy and unrelated strings', () => {
    expect(lrcTextSimilarity('Wake', 'wake')).toBe(1);
    expect(lrcTextSimilarity('稻香', '稻香')).toBe(1);
    expect(lrcTextSimilarity('Wake', 'Wake - Live')).toBeGreaterThanOrEqual(
      LRC_MATCH_THRESHOLD,
    );
    expect(lrcTextSimilarity('Wake', 'Completely Different Song')).toBeLessThan(
      LRC_MATCH_THRESHOLD,
    );
    expect(
      lrcTextSimilarity('突然好想你', '五月天 - 突然好想你'),
    ).toBeGreaterThanOrEqual(LRC_MATCH_THRESHOLD);
  });

  test('empty strings', () => {
    expect(lrcTextSimilarity('', '')).toBe(1);
    expect(lrcTextSimilarity('Wake', '')).toBe(0);
  });
});

describe('scoreLrcOption', () => {
  test('matches on title and on artist+title', () => {
    expect(scoreLrcOption(opt(LrcSource.Kugou, 'Wake'), query)).toBe(1);
    expect(
      scoreLrcOption(opt(LrcSource.Netease, 'Wake', 'Hillsong Young'), {
        title: 'Hillsong Young Wake',
      }),
    ).toBeGreaterThanOrEqual(LRC_MATCH_THRESHOLD);
    expect(scoreLrcOption(opt(LrcSource.QQ, 'Unrelated'), query)).toBeLessThan(
      LRC_MATCH_THRESHOLD,
    );
  });

  test('video-native subtitles are unscored', () => {
    expect(scoreLrcOption(opt(LrcSource.BiliBili), query)).toBe(0);
    expect(scoreLrcOption(opt(LrcSource.YT), query)).toBe(0);
  });

  test('falls back to matching the display label', () => {
    const legacy: NoxLyric.NoxFetchedLyric = {
      key: 'legacy',
      songMid: 'mid',
      source: LrcSource.Kugou,
      label: '[kugou] Hillsong Young - Wake',
    };
    expect(scoreLrcOption(legacy, { title: 'Wake' })).toBe(1);
  });
});

describe('rankLrcOptions', () => {
  test('prefers a fuzzy-matched kugou over a perfect netease', () => {
    const kugou = opt(LrcSource.Kugou, 'Wake - Live');
    const netease = opt(LrcSource.Netease, 'Wake', 'Hillsong Young');
    expect(scoreLrcOption(kugou, query)).toBeGreaterThanOrEqual(
      LRC_MATCH_THRESHOLD,
    );
    expect(rankLrcOptions([netease, kugou], query)).toEqual([kugou, netease]);
    expect(pickDefaultLrcOption([netease, kugou], query)).toBe(kugou);
  });

  test('skips kugou when its name does not match, then netease wins', () => {
    const kugou = opt(LrcSource.Kugou, 'Some Other Song');
    const netease = opt(LrcSource.Netease, 'Wake', 'Hillsong Young');
    const ranked = rankLrcOptions([kugou, netease], query);
    expect(ranked[0]).toBe(netease);
  });

  test('falls through netease to lrclib, then to qq', () => {
    const netease = opt(LrcSource.Netease, 'Some Other Song');
    const lrclib = opt(LrcSource.LrcLib, 'Wake', 'Hillsong Young');
    const qq = opt(LrcSource.QQ, 'Wake', 'Hillsong Young');
    expect(rankLrcOptions([netease, qq, lrclib], query)).toEqual([
      lrclib,
      qq,
      netease,
    ]);
  });

  test('prefers bilibili when nothing matches over the threshold', () => {
    const bili = opt(LrcSource.BiliBili);
    const kugou = opt(LrcSource.Kugou, 'Wake Up Call Everybody');
    const netease = opt(LrcSource.Netease, 'Another Song Entirely');
    expect(scoreLrcOption(kugou, query)).toBeLessThan(LRC_MATCH_THRESHOLD);
    expect(scoreLrcOption(netease, query)).toBeLessThan(LRC_MATCH_THRESHOLD);
    const ranked = rankLrcOptions([kugou, bili, netease], query);
    expect(ranked[0]).toBe(bili);
  });

  test('without bilibili, the best below-threshold score wins', () => {
    const longQuery = { title: 'One Two Three Four Five Six' };
    const kugou = opt(LrcSource.Kugou, 'One Xyz Abc Def Ghi Jkl');
    const netease = opt(LrcSource.Netease, 'One Two Xyz Abc Def Ghi');
    const kugouScore = scoreLrcOption(kugou, longQuery);
    const neteaseScore = scoreLrcOption(netease, longQuery);
    expect(kugouScore).toBeLessThan(LRC_MATCH_THRESHOLD);
    expect(neteaseScore).toBeLessThan(LRC_MATCH_THRESHOLD);
    expect(neteaseScore).toBeGreaterThan(kugouScore);
    expect(rankLrcOptions([kugou, netease], longQuery)).toEqual([
      netease,
      kugou,
    ]);
  });

  test('picks the best fuzzy match within the preferred source', () => {
    const live = opt(LrcSource.Kugou, 'Wake - Live');
    const exact = opt(LrcSource.Kugou, 'Wake', 'Hillsong Young');
    expect(rankLrcOptions([live, exact], query)).toEqual([exact, live]);
  });

  test('youtube captions are a fallback like bilibili subtitles', () => {
    const yt = opt(LrcSource.YT);
    const netease = opt(LrcSource.Netease, 'Wake', 'Hillsong Young');
    const kugou = opt(LrcSource.Kugou, 'Wake Up Call Everybody');
    expect(rankLrcOptions([yt, netease], query)[0]).toBe(netease);
    expect(rankLrcOptions([kugou, yt], query)[0]).toBe(yt);
  });

  test('matched sources still outrank bilibili', () => {
    const bili = opt(LrcSource.BiliBili);
    const qq = opt(LrcSource.QQ, 'Wake', 'Hillsong Young');
    expect(rankLrcOptions([bili, qq], query)).toEqual([qq, bili]);
  });

  test('empty options', () => {
    expect(rankLrcOptions([], query)).toEqual([]);
    expect(pickDefaultLrcOption([], query)).toBeUndefined();
  });

  test('does not mutate the input order', () => {
    const netease = opt(LrcSource.Netease, 'Wake', 'Hillsong Young');
    const kugou = opt(LrcSource.Kugou, 'Wake - Live');
    const options = [netease, kugou];
    rankLrcOptions(options, query);
    expect(options).toEqual([netease, kugou]);
  });
});
