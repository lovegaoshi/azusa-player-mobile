import bfetch from '@utils/BiliFetch';

export const fetchCID = async (bvid: string) => {
  const res = await bfetch(
    `https://api.bilibili.com/x/player/pagelist?bvid=${bvid}&jsonp=jsonp`,
  );
  const json = await res.json();
  return String(json.data[0].cid);
};

export const legalizeSongCID = async (song: NoxMedia.Song) => {
  if (song.id.includes('null')) {
    const cid = await fetchCID(song.bvid);
    return { ...song, id: cid, metadataOnLoad: false };
  }
  return song;
};
