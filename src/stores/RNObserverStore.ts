import { create } from 'zustand';
import TrackPlayer from 'react-native-track-player';

interface Store {
  RNTPPlay: number;
  RNTPSeek: number;
}

const store = create<Store>(() => ({ RNTPPlay: 0, RNTPSeek: 0 }));

export default store;

const recordSeek = () => store.setState(v => ({ RNTPSeek: v.RNTPSeek + 1 }));

const seekItem = async (position: number, id: string) => {
  const accepted = await TrackPlayer.seekTo(position, id);
  if (accepted) recordSeek();
  return accepted;
};

export const TPSeek = (position: number, iosItemId?: string) => {
  if (iosItemId) return seekItem(position, iosItemId);
  recordSeek();
  return TrackPlayer.seekTo(position);
};
export const TPPlay = () => {
  store.setState(v => ({ RNTPPlay: v.RNTPPlay + 1 }));
  return TrackPlayer.play();
};
