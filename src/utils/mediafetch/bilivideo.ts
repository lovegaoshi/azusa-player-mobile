/* eslint-disable @typescript-eslint/no-explicit-any */

import { biliApiLimiter } from './throttle';
import { shazamOnSonglist } from '../shazam/shazam';
import { logger } from '../logger';
import { wbiQuery } from '@stores/wbi';
import { fetchBVIDRaw } from '@utils/mediafetch/biliVideoInfo';
import { fetchCID } from './biliCID';
import { isAndroid, isIOS } from '@utils/RNUtils';

export enum FieldEnum {
  AudioUrl = 'AudioUrl',
  VideoUrl = 'VideoUrl',
  AudioInfo = 'AudioInfo',
}

const URL_PLAY_URL =
  'https://api.bilibili.com/x/player/wbi/playurl?cid={cid}&bvid={bvid}&qn=64&fnval=16&try_look=1&voice_balance=1';
const URL_PLAY_URL_IOS =
  'https://api.bilibili.com/x/player/wbi/playurl?cid={cid}&bvid={bvid}&qn=6&fnval=16&platform=html5&voice_balance=1';

export const fetchBVID = (
  bvid: string,
  progressEmitter: () => void = () => undefined,
) =>
  biliApiLimiter.schedule(() => {
    progressEmitter();
    return fetchBVIDRaw(bvid);
  });

export const fetchBiliBVIDs = async (
  BVids: string[],
  progressEmitter: NoxUtils.ProgressEmitter = () => undefined,
  useBiliTag = false,
) => {
  const BVidLen = BVids.length;
  const BVidPromises = BVids.map((bvid, index) =>
    fetchBVID(bvid, () => progressEmitter((100 * (index + 1)) / BVidLen)),
  );
  const songs = (await Promise.all(BVidPromises)).flat();
  return useBiliTag
    ? shazamOnSonglist({ songList: songs, forced: false, progressEmitter })
    : songs;
};

interface BVRegFetchProps extends NoxNetwork.RegexFetchProps {
  bvids: string[];
}

export const bvFetch = async ({
  bvids,
  useBiliTag,
  progressEmitter = () => undefined,
}: BVRegFetchProps): Promise<NoxNetwork.NoxRegexFetch> => ({
  songList: await fetchBiliBVIDs(bvids, progressEmitter, useBiliTag),
});

const regexFetch = ({ reExtracted, useBiliTag }: NoxNetwork.RegexFetchProps) =>
  bvFetch({
    reExtracted,
    useBiliTag,
    bvids: [reExtracted[1]],
  });

interface FetchPlayURL {
  bvid: string;
  cid?: string;
  extractType?: string;
  // Explicitly request a progressive MP4 (also used after DASH fails).
  iOS?: boolean;
  noBiliR128Gain?: boolean;
}

export const fetchVideoPlayUrl = (bvid: string, iOS = false) =>
  fetchVideoPlayUrlPromise({ bvid, extractType: FieldEnum.VideoUrl, iOS }).then(
    v => v.url,
  );
export const fetchVideoPlayUrlPromise = async ({
  bvid,
  cid,
  extractType = FieldEnum.AudioUrl,
  iOS = false,
  noBiliR128Gain = false,
}: FetchPlayURL): Promise<NoxNetwork.ParsedNoxMediaURL> => {
  logger.debug(
    `fethcVideoPlayURL: ${URL_PLAY_URL.replace('{bvid}', bvid).replace(
      '{cid}',
      String(cid),
    )} with ${extractType}`,
  );
  try {
    // HACK:  this should be a breaking change that stringified cid
    // will never be not true.
    if (!cid || cid.includes('null')) {
      cid = await fetchCID(bvid);
      logger.debug(`[resolveURL] cid resolved to be: ${cid}`);
    }
    if (iOS) {
      const res = await wbiQuery(
        URL_PLAY_URL_IOS.replace('{bvid}', bvid).replace('{cid}', String(cid)),
        {
          method: 'GET',
          headers: {},
          credentials: 'omit',
        },
      );
      const json = await res.json();
      const url = json.data?.durl?.[0]?.url;
      if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
        throw new Error('No HTML5 playback URL');
      }
      return { url };
    }
    const res = await wbiQuery(
      URL_PLAY_URL.replace('{bvid}', bvid).replace('{cid}', String(cid)),
      // to resolve >480p video sources
      {
        method: 'GET',
        headers: {},
        credentials: extractType === FieldEnum.AudioUrl ? 'omit' : 'include',
      },
    );
    const json = await res.json();
    const volume = json.data?.volume;
    return {
      ...extractResponseJson(json, extractType),
      loudness:
        noBiliR128Gain || !volume
          ? undefined
          : volume.target_i - volume.measured_i,
    };
  } catch (e) {
    logger.error(`[resolveURL] error: ${e} of bvid:${bvid}, cid:${cid}`);
    throw e;
  }
};

const chooseUrl = (data: any, choice?: string) => {
  if (!choice) return data.baseUrl;
  return (
    (data.backupUrl ?? [])
      .concat(data.baseUrl)
      .find((url: string) => url.includes(choice)) ?? data.baseUrl
  );
};

interface DashAudio {
  bandwidth?: number;
  baseUrl?: string;
  base_url?: string;
  backupUrl?: string[];
  backup_url?: string[];
  mimeType?: string;
  mime_type?: string;
}

// Some CDNs label .m4s as application/octet-stream. Prefer the manifest's
// media type, even when the user has disabled disk caching.
const iosDashSource = (
  audio: DashAudio,
): NoxNetwork.PlaybackSource | undefined => {
  const backups = audio.backupUrl ?? audio.backup_url;
  const candidates = [
    audio.baseUrl ?? audio.base_url,
    ...(Array.isArray(backups) ? backups : []),
  ];
  const [url, ...biliBackupUrls] = [...new Set(candidates)].filter(
    (value): value is string =>
      typeof value === 'string' && /^https:\/\//i.test(value),
  );
  if (!url) return;
  const mime = audio.mimeType ?? audio.mime_type;
  return {
    url,
    contentType:
      typeof mime === 'string' && /^audio\//i.test(mime) ? mime : undefined,
    biliBackupUrls,
  };
};

// Some responses carry a single lossless representation, others an array.
// Preserve the existing priority when a top-level format was requested,
// and accept DASH-only FLAC/Dolby as a last resort on iOS.
const audioGroups = (data: any) => {
  const { dash, flac, dolby } = data;
  return [
    flac?.audio && (dash?.flac?.audio ?? flac.audio),
    dolby?.audio && (dash?.dolby?.audio ?? dolby.audio),
    dash?.audio,
    ...(isIOS ? [dash?.flac?.audio, dash?.dolby?.audio] : []),
  ];
};

const bestDashSource = (
  group: unknown,
): NoxNetwork.PlaybackSource | undefined => {
  const items = (Array.isArray(group) ? group : [group])
    .filter((item): item is DashAudio => !!item && typeof item === 'object')
    .sort((a, b) => (b.bandwidth ?? 0) - (a.bandwidth ?? 0));
  if (!items.length) return;
  if (!isIOS) {
    const url = chooseUrl(items[0], isAndroid ? undefined : 'bilivideo');
    return url ? { url } : undefined;
  }
  // A malformed top representation need not discard the whole manifest.
  for (const item of items) {
    const source = iosDashSource(item);
    if (source) return source;
  }
};

const audioSource = (data: any): NoxNetwork.PlaybackSource => {
  if (!data) throw new Error('[extractResponseJson] no audio data');
  for (const group of audioGroups(data)) {
    const source = bestDashSource(group);
    if (source) return source;
  }
  if (data.durl?.[0]?.url) return { url: data.durl[0].url };
  throw new Error('[extractResponseJson] no audio url');
};
/**
 * Private Util to extract json, see https://github.com/SocialSisterYi/bilibili-API-collect
 */
const extractResponseJson = (
  json: any,
  field: string,
): NoxNetwork.ParsedNoxMediaURL => {
  switch (field) {
    case FieldEnum.AudioUrl:
      return audioSource(json.data);
    case FieldEnum.VideoUrl:
      return { url: chooseUrl(json.data.dash.video[0], 'bilivideo.com') };
    case FieldEnum.AudioInfo:
      return { url: '' };
    default:
      throw new Error(
        `invalid field type: ${field} to parse JSON response from ${json}`,
      );
  }
};

const resolveURL = () => undefined;

const refreshSong = (song: NoxMedia.Song) => song;

const export2URL = (song: NoxMedia.Song) =>
  `https://www.bilibili.com/video/${song.bvid}${
    song.page ? `?p=${song.page}` : ''
  }`;
export default {
  regexSearchMatch: /(BV[^/?]+)/,
  regexFetch,
  regexResolveURLMatch: /^null-/,
  regexResolveURLMatch2: /^bilivideo/,
  resolveURL,
  refreshSong,
  export2URL,
};
