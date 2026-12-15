import { LrcSource } from '@enums/LyricFetch';

/**
 * Ranking for choosing the default lyric when a track starts playing.
 *
 * Dedicated lyric sources (kugou/netease/lrclib/qq) are matched against the
 * song name fuzzily. A source only wins if its best candidate clears
 * {@link LRC_MATCH_THRESHOLD}; among the sources that clear it, preference
 * is kugou > netease > lrclib > qq. If none of them clears the threshold,
 * the video-native subtitles (bilibili for bilivideo songs, captions for
 * ytbvideo songs) are preferred, and only then the best-scoring
 * below-threshold candidate overall.
 */

export const LRC_MATCH_THRESHOLD = 0.6;

export interface LrcRankQuery {
  title: string;
  artist?: string;
}

// dedicated lyric sources in preference order.
const SCORED_SOURCE_PRIORITY: Partial<Record<LrcSource, number>> = {
  [LrcSource.Kugou]: 0,
  [LrcSource.Netease]: 1,
  [LrcSource.LrcLib]: 2,
  [LrcSource.QQ]: 3,
  [LrcSource.QQQrc]: 4,
};

// subtitles/captions shipping with the played video. they carry no song
// name to match against, so they never outrank a name-matched lyric.
const VIDEO_NATIVE_SOURCES = new Set([LrcSource.BiliBili, LrcSource.YT]);

const BUCKET_MATCHED = 0;
const BUCKET_VIDEO_NATIVE = 1;
const BUCKET_UNMATCHED = 2;

/**
 * Normalizes a song/artist string for fuzzy comparison: folds width and
 * case, strips diacritics, bracketed annotations like "(Live)", "feat. x"
 * suffixes and punctuation.
 */
export const normalizeLrcText = (text: string): string => {
  const lowered = text
    .normalize('NFKC')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .toLowerCase();
  // drop bracketed annotations like "(Live)", but keep the bracketed
  // content when it is the whole title (e.g. "【稻香】").
  const stripped = lowered.replace(/[([【（][^\])】）]*[)\]】）]/g, ' ');
  const hasContent =
    stripped.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().length > 0;
  const base = hasContent
    ? stripped
    : lowered.replace(/[([【（]([^\])】）]*)[)\]】）]/g, ' $1 ');
  return base
    .replace(/\b(?:feat|ft|featuring)\b.*$/, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

const levenshteinRatio = (a: string, b: string): number => {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  const aChars = [...a];
  const bChars = [...b];
  let prev = Array.from({ length: bChars.length + 1 }, (_, j) => j);
  for (let i = 1; i <= aChars.length; i++) {
    const curr = [i];
    for (let j = 1; j <= bChars.length; j++) {
      curr[j] = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + (aChars[i - 1] === bChars[j - 1] ? 0 : 1),
      );
    }
    prev = curr;
  }
  return 1 - prev[bChars.length] / Math.max(aChars.length, bChars.length);
};

const diceCoefficient = (a: Set<string>, b: Set<string>): number => {
  if (!a.size || !b.size) return 0;
  let common = 0;
  a.forEach(feature => {
    if (b.has(feature)) common++;
  });
  return (2 * common) / (a.size + b.size);
};

const tokenFeatures = (normalized: string) =>
  new Set(normalized.split(' ').filter(Boolean));

const bigramFeatures = (normalized: string) => {
  const compact = normalized.replaceAll(' ', '');
  const features = new Set<string>();
  for (let i = 0; i + 1 < compact.length; i++) {
    features.add(compact.slice(i, i + 2));
  }
  return features;
};

/**
 * Fuzzy similarity in [0, 1] between two song/artist strings, taking the
 * best of edit-distance ratio, word dice, character-bigram dice (for
 * spaceless CJK titles) and containment.
 */
export const lrcTextSimilarity = (aRaw: string, bRaw: string): number => {
  const a = normalizeLrcText(aRaw);
  const b = normalizeLrcText(bRaw);
  if (!a || !b) return a === b ? 1 : 0;
  if (a === b) return 1;
  const aCompact = a.replaceAll(' ', '');
  const bCompact = b.replaceAll(' ', '');
  const containment =
    aCompact.includes(bCompact) || bCompact.includes(aCompact)
      ? Math.min(aCompact.length, bCompact.length) /
        Math.max(aCompact.length, bCompact.length)
      : 0;
  return Math.max(
    levenshteinRatio(a, b),
    diceCoefficient(tokenFeatures(a), tokenFeatures(b)),
    diceCoefficient(bigramFeatures(a), bigramFeatures(b)),
    containment,
  );
};

interface CandidateName {
  name: string;
  artist?: string;
  // true when name/artist were recovered from the display label instead
  // of structured fetcher fields; the label is "Name - Artist" (or the
  // reverse), so individual segments get matched as well.
  fromLabel: boolean;
}

const getCandidateName = (option: NoxLyric.NoxFetchedLyric): CandidateName => {
  if (option.name) {
    return { name: option.name, artist: option.artist, fromLabel: false };
  }
  return {
    name: option.label.replace(/^\[[^\]]*\]\s*/, ''),
    artist: undefined,
    fromLabel: true,
  };
};

/**
 * How well an option's song name matches the query, in [0, 1]. Compares
 * title-against-title as well as artist+title against artist+title (the
 * search text may already contain the artist). Video-native subtitles
 * have no song name and score 0.
 */
export const scoreLrcOption = (
  option: NoxLyric.NoxFetchedLyric,
  query: LrcRankQuery,
): number => {
  const { source } = option;
  if (source && VIDEO_NATIVE_SOURCES.has(source)) return 0;
  const { name, artist, fromLabel } = getCandidateName(option);
  if (!name) return 0;
  const combinedQuery = [query.title, query.artist].filter(Boolean).join(' ');
  const combinedCandidate = [name, artist].filter(Boolean).join(' ');
  let score = Math.max(
    lrcTextSimilarity(query.title, name),
    lrcTextSimilarity(combinedQuery, combinedCandidate),
  );
  if (fromLabel) {
    name.split(/\s+-\s+|\s+\/\s+/).forEach(segment => {
      score = Math.max(score, lrcTextSimilarity(query.title, segment));
    });
  }
  return score;
};

interface RankedOption {
  option: NoxLyric.NoxFetchedLyric;
  index: number;
  score: number;
}

const sourcePriority = (source?: LrcSource): number =>
  source === undefined
    ? Number.MAX_SAFE_INTEGER
    : (SCORED_SOURCE_PRIORITY[source] ?? Number.MAX_SAFE_INTEGER);

const bucketOf = (ranked: RankedOption, threshold: number): number => {
  const { source } = ranked.option;
  if (source && VIDEO_NATIVE_SOURCES.has(source)) {
    return BUCKET_VIDEO_NATIVE;
  }
  const priority =
    source === undefined ? undefined : SCORED_SOURCE_PRIORITY[source];
  return priority !== undefined && ranked.score >= threshold
    ? BUCKET_MATCHED
    : BUCKET_UNMATCHED;
};

/**
 * Returns a copy of `options` sorted best-first for default selection:
 * name-matched dedicated sources (kugou > netease > lrclib > qq, best
 * fuzzy score first within a source), then video-native subtitles, then
 * the remaining candidates by fuzzy score. Ties keep the original
 * (search-result) order.
 */
export const rankLrcOptions = (
  options: NoxLyric.NoxFetchedLyric[],
  query: LrcRankQuery,
  threshold: number = LRC_MATCH_THRESHOLD,
): NoxLyric.NoxFetchedLyric[] => {
  const ranked: RankedOption[] = options.map((option, index) => ({
    option,
    index,
    score: scoreLrcOption(option, query),
  }));
  ranked.sort((x, y) => {
    const bucketX = bucketOf(x, threshold);
    const bucketY = bucketOf(y, threshold);
    if (bucketX !== bucketY) return bucketX - bucketY;
    if (bucketX === BUCKET_MATCHED) {
      const priorityX = sourcePriority(x.option.source);
      const priorityY = sourcePriority(y.option.source);
      if (priorityX !== priorityY) return priorityX - priorityY;
      if (x.score !== y.score) return y.score - x.score;
    } else if (bucketX === BUCKET_UNMATCHED) {
      if (x.score !== y.score) return y.score - x.score;
      const priorityX = sourcePriority(x.option.source);
      const priorityY = sourcePriority(y.option.source);
      if (priorityX !== priorityY) return priorityX - priorityY;
    }
    return x.index - y.index;
  });
  return ranked.map(({ option }) => option);
};

/** The option that should be loaded by default for a query, if any. */
export const pickDefaultLrcOption = (
  options: NoxLyric.NoxFetchedLyric[],
  query: LrcRankQuery,
  threshold: number = LRC_MATCH_THRESHOLD,
): NoxLyric.NoxFetchedLyric | undefined =>
  rankLrcOptions(options, query, threshold)[0];
