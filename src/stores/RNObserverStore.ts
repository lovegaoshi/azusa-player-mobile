import { create } from 'zustand';
import TrackPlayer from 'react-native-track-player';

interface Store {
  RNTPPlay: number;
  RNTPSeek: number;
}

const store = create<Store>(() => ({ RNTPPlay: 0, RNTPSeek: 0 }));

export default store;

// A direct seek (slider, lyrics or a remote control) supersedes any
// item-bound restore that was scheduled before it.
let directSeekRevision = 0;
export const getDirectSeekRevision = () => directSeekRevision;

const recordSeek = () => store.setState(v => ({ RNTPSeek: v.RNTPSeek + 1 }));

const seekItem = async (position: number, id: string) => {
  const accepted = await TrackPlayer.seekTo(position, id);
  if (accepted) recordSeek();
  return accepted;
};

export const TPSeek = (position: number, iosItemId?: string) => {
  if (iosItemId) return seekItem(position, iosItemId);
  directSeekRevision++;
  recordSeek();
  return TrackPlayer.seekTo(position);
};
export const TPPlay = () => {
  store.setState(v => ({ RNTPPlay: v.RNTPPlay + 1 }));
  return TrackPlayer.play();
};
