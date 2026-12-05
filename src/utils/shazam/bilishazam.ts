import bfetch from '@utils/BiliFetch';
import { biliTagApiLimiter } from '../mediafetch/throttle';
import { logger } from '../Logger';
import { extractSongName } from '../re';
import { fetchCID } from '../mediafetch/biliCID';

/**
 *  API that gets the tag of a video. sometimes bilibili identifies the BGM used.
 * https://api.bilibili.com/x/web-interface/view/detail/tag?bvid=BV1sY411i7jP&cid=1005921247
 */
const URL_VIDEO_TAGS =
  'https://api.bilibili.com/x/web-interface/view/detail/tag?bvid={bvid}&cid={cid}';

interface Ids {
  bvid: string;
  cid: string;
}
export const fetchVideoTagPromise = ({ bvid, cid }: Ids) => {
  return biliTagApiLimiter.schedule(() =>
    fetchVideoTagPromiseRaw({ bvid, cid }),
  );
};

const fetchVideoTagPromiseRaw = async ({ bvid, cid }: Ids) => {
  const legalCID = cid.includes('null-') ? await fetchCID(bvid) : cid;
  const req = await bfetch(
    URL_VIDEO_TAGS.replace('{bvid}', bvid).replace('{cid}', legalCID),
  );
  const json = await req.json();
  try {
    if (json.data[0].tag_type === 'bgm') {
      // its like this now?? 发现《Kiss Me More》
      return extractSongName(json.data[0].tag_name);
    }
    return null;
  } catch (e) {
    logger.error(e);
    logger.warn(
      `fetching videoTag for ${bvid}, ${cid} failed. if ${cid} is a special tag its expected.`,
    );
    return null;
  }
};
