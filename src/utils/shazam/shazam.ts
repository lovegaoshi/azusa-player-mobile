import { Source } from '@enums/MediaFetch';
import { setSongBiliShazamed } from '@objects/Song';
import { fetchVideoTagPromise } from './bilishazam';
import { legalizeSongCID } from '../mediafetch/biliCID';

const shazam = async (song: NoxMedia.Song, emitProgress?: () => void) => {
  try {
    switch (song.source) {
      case Source.bilivideo:
        // eslint-disable-next-line no-case-declarations
        const legalizedSong = await legalizeSongCID(song);
        return await new Promise<NoxMedia.Song>(resolve =>
          fetchVideoTagPromise({
            bvid: legalizedSong.bvid,
            cid: legalizedSong.id,
          })
            // getBiliShazamedSongname({ bvid: song.bvid, cid: song.id, name: null })
            .then(val => {
              emitProgress?.();
              resolve(setSongBiliShazamed(legalizedSong, val));
            }),
        );
      default:
        return song;
    }
  } catch {
    return song;
  }
};

interface ShazamOnSonglist {
  songList: NoxMedia.Song[];
  forced?: boolean;
  progressEmitter?: NoxUtils.ProgressEmitter;
}
export const shazamOnSonglist = ({
  songList,
  forced = false,
  progressEmitter,
}: ShazamOnSonglist) => {
  const newSongList = songList.map((song, index) => {
    if (song.biliShazamedName === undefined || forced) {
      return shazam(song, () =>
        progressEmitter?.((index / songList.length) * 100),
      );
    }
    return song;
  });
  return Promise.all(newSongList);
};
