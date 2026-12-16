import React from 'react';
import { useStore } from 'zustand';

import noxPlayingList from '@stores/playingList';
import { cycleThroughPlaymode } from '@utils/RNTPUtils';
import LottieButtonAnimated from '@components/buttons/LottieButtonReanimated';
import { NoxRepeatMode } from '@enums/RepeatMode';

interface Props {
  iconSize?: number;
}
export default function PlayerModeButton({ iconSize = 30 }: Props) {
  const playMode = useStore(noxPlayingList, state => state.playmode);

  return (
    <LottieButtonAnimated
      src={require('@assets/lottie/playmode-morph.json')}
      size={iconSize}
      onPress={() => cycleThroughPlaymode()}
      clickState={playMode}
      clickStates={[
        NoxRepeatMode.Shuffle,
        NoxRepeatMode.Repeat,
        NoxRepeatMode.RepeatTrack,
        NoxRepeatMode.Suggest,
        NoxRepeatMode.Shuffle,
      ]}
      clickedLottieProgress={[0, 0.25, 0.5, 0.75, 1]}
      strokes={['icon-morph']}
      style={{ backgroundColor: undefined }}
    />
  );
}
