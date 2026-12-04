import { Source } from '@enums/MediaFetch';
import { setSongBiliShazamed } from '@objects/Song';
import { fetchVideoTagPromise } from './bilishazam';

const shazam = async (song: NoxMedia.Song, emitProgress?: () => void) => {
  switch (song.source) {
    case Source.bilivideo:
      return new Promise<NoxMedia.Song>(resolve =>
        fetchVideoTagPromise({ bvid: song.bvid, cid: song.id })
          // getBiliShazamedSongname({ bvid: song.bvid, cid: song.id, name: null })
          .then(val => {
            emitProgress?.();
            resolve(setSongBiliShazamed(song, val));
          }),
      );
    default:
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
