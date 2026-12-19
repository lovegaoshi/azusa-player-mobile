import { useState } from 'react';
import i18n from 'i18next';

import { reExtractSongName } from '@stores/regexStore';
import { LrcSource } from '@enums/LyricFetch';
import { searchLyricOptions, searchLyric } from '../utils/lrcfetch/lyricFetch';
import { rankLrcOptions } from '@utils/lrcfetch/ranking';
import { logger } from '@utils/Logger';
import { getLyric } from '@utils/db/sqlAPI';
import { setLyricMapping } from '../utils/db/sqlStorage';

export interface FetchedLocalLrc {
  lrcDetail: NoxMedia.LyricDetail;
  localLrc?: string;
}

export default function useLyric<T>(
  currentSong?: NoxMedia.Song,
  parseLrc?: (t: string) => T,
) {
  const [lrc, setLrc] = useState(i18n.t('Lyric.loading'));
  const [parsedLrc, setParsedLrc] = useState<T>();
  const [loading, setLoading] = useState(false);
  const [lrcOptions, setLrcOptions] = useState<NoxLyric.NoxFetchedLyric[]>([]);
  const [lrcOption, setLrcOption] = useState<NoxLyric.NoxFetchedLyric>();
  const [searchText, setSearchText] = useState('');
  const [currentTimeOffset, setCurrentTimeOffset] = useState(0);

  const setLyric = (lyric: string) => {
    setLrc(lyric);
    setParsedLrc(parseLrc?.(lyric));
  };

  const loadingWrapper = async (fn: () => Promise<unknown>) => {
    setLoading(true);
    const result = await fn();
    setLoading(false);
    return result;
  };

  const hasLrcFromLocal = async (song = currentSong) => {
    const res = await getLyric(song?.id);
    return res !== undefined;
  };

  const getLrcFromLocal = (song = currentSong) => {
    logger.log('[lrc] Loading Lrc from localStorage...');
    return getLyric(song?.id);
  };

  const _searchAndSetCurrentLyric = async ({
    updateLyricMapping,
    index = 0,
    resolvedLrcOptions = lrcOptions,
    resolvedLyric,
    song = currentSong,
  }: NoxLyric.SearchLyric) => {
    if (
      !song ||
      (resolvedLyric === undefined && resolvedLrcOptions.length === 0)
    )
      setLrc(i18n.t('Lyric.notFound'));
    else {
      const resolvedLrc = resolvedLrcOptions[index];
      const lyric = resolvedLyric
        ? await searchLyric(resolvedLyric.lyricKey, resolvedLyric.source)
        : (resolvedLrc.lrc ??
          (await searchLyric(resolvedLrc?.songMid, resolvedLrc?.source)));
      setLyric(lyric);
      setLrcOption(resolvedLrc);
      updateLyricMapping({
        resolvedLrc,
        song,
        currentTimeOffset: resolvedLyric?.lyricOffset ?? 0,
        lrc: lyric,
      });
    }
  };

  const searchAndSetCurrentLyric = (p: NoxLyric.SearchLyric) =>
    loadingWrapper(() => _searchAndSetCurrentLyric(p));

  const fetchAndSetLyricOptions = async (
    adhocTitle?: string,
    lrcSources: LrcSource[] = [],
    artist = currentSong?.singerId,
  ) => {
    if (currentSong?.name === undefined) return [];
    try {
      const titleToFetch = reExtractSongName(adhocTitle ?? '', artist ?? 0);
      const options = await Promise.all(
        lrcSources.map(source =>
          searchLyricOptions({
            searchKey: titleToFetch,
            source,
            song: currentSong,
          }),
        ),
      );
      // rank so that index 0 (the default loaded lyric) prefers a
      // name-matched kugou lyric, then netease, lrclib and qq, falling
      // back to bilibili subtitles if nothing matches well enough.
      const flattenedOptions = rankLrcOptions(options.flat(), {
        title: titleToFetch,
        artist: currentSong?.singer,
      });
      setLrcOptions(flattenedOptions);
      return flattenedOptions;
    } catch (error) {
      logger.error(`[lrc] Error fetching lyric options:${error}`);
      setLrcOptions([]);
    }
    return [];
  };

  const initTrackLrcLoad = async (
    fetchAndSetLyricOptions: () => Promise<NoxLyric.NoxFetchedLyric[]>,
    loadLocalLrc: (
      lyricPromise: Promise<NoxLyric.NoxFetchedLyric[]>,
    ) => Promise<boolean>,
    searchAndSetCurrentLyric: (p: NoxLyric.SearchLyricL) => unknown,
  ) => {
    logger.debug('[lrc] Initiating Lyric with new track...');
    // HACK: UX is too bad if this is not always fetched
    const lrcOptionPromise = fetchAndSetLyricOptions();
    setCurrentTimeOffset(0);
    setLrcOption(undefined);
    setLrc(i18n.t('Lyric.loading'));
    setSearchText(currentSong?.name ?? '');
    // if failed to init from local,
    if (!(await loadLocalLrc(lrcOptionPromise))) {
      // search from resolved lrc options
      lrcOptionPromise.then(v =>
        searchAndSetCurrentLyric({ resolvedLrcOptions: v }),
      );
    }
  };

  const loadLocalLrc = async (
    localLrcPromise: Promise<FetchedLocalLrc | undefined>,
    fetchNewLrc: () => void,
  ) => {
    const localLrcColle = await localLrcPromise;
    if (localLrcColle === undefined) return false;
    const lrcKey = localLrcColle.lrcDetail.lyricKey;
    setLrcOption({ key: lrcKey, songMid: lrcKey, label: lrcKey });
    setCurrentTimeOffset(localLrcColle.lrcDetail.lyricOffset);
    if (localLrcColle.localLrc) {
      setLyric(localLrcColle.localLrc);
    } else {
      logger.debug('[lrc] local lrc no longer exists, fetching new...');
      logger.debug(
        `[lrc] old lrc key: ${localLrcColle.lrcDetail.source} - ${localLrcColle.lrcDetail.lyricKey}`,
      );
      fetchNewLrc();
    }
    return true;
  };

  const onLrcOffsetChange = (lyricOffset: number) => {
    if (!currentSong?.id) return;
    setCurrentTimeOffset(lyricOffset);
    setLyricMapping({
      songId: currentSong?.id,
      lyricOffset,
      lyric: lrc,
    });
  };

  return {
    getLrcFromLocal,
    hasLrcFromLocal,
    setLyricMapping,
    searchAndSetCurrentLyric,
    initTrackLrcLoad,
    fetchAndSetLyricOptions,
    loadLocalLrc,
    onLrcOffsetChange,

    loading,
    lrc,
    setLrc,
    parsedLrc,
    lrcOption,
    setLrcOption,
    lrcOptions,
    searchText,
    setSearchText,
    currentTimeOffset,
    setCurrentTimeOffset,
  };
}
