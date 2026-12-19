import { ClientType } from 'youtubei.js';
import i18n from 'i18next';

import { LrcSource } from '@enums/LyricFetch';
import logger from '../logger';
import { Source } from '@enums/MediaFetch';
import { ytwebClient } from '@utils/mediafetch/ytbi';
import bfetch from '@utils/BiliFetch';

const getLrc = async (mid: string, noFetch = false) => {
  const ytc = await ytwebClient();
  const info = await ytc.getBasicInfo(mid, { client: ClientType.ANDROID });
  if (info.captions?.caption_tracks?.[0].base_url === undefined) {
    throw new Error('no captions');
  }
  if (noFetch) return info.captions.caption_tracks[0].base_url;
  const res = await bfetch(info.captions.caption_tracks[0].base_url),
    text = await res.text();
  return text;
};

const getLrcOptions = async (
  song?: NoxMedia.Song,
): Promise<NoxLyric.NoxFetchedLyric[]> => {
  try {
    if (song?.source !== Source.ytbvideo) return [];
    await getLrc(song.bvid, true);
    return [
      {
        key: song.bvid,
        songMid: song.bvid,
        source: LrcSource.YT,
        label: `[YT] ${i18n.t('Lyric.closedCaptions')}`,
      },
    ];
  } catch {
    logger.warn(`[YT] transcirpt fetch failed (could be it DNE tho)`);
  }
  return [];
};

const getLyric = async (songMid: string) => {
  logger.debug(`[Lrc] calling YT gettranscript : ${songMid}`);
  const transcript = await getLrc(songMid);
  return transcript;
};

export default {
  getLrcOptions,
  getLyric,
};
