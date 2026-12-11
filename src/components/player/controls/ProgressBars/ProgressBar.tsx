import React from 'react';
import { Platform, StyleSheet } from 'react-native';
import { useProgress } from 'react-native-track-player';
import { Slider } from '@react-native-assets/slider';
import { useSharedValue } from 'react-native-reanimated';
import { ProgressBar as PaperProgressBar } from 'react-native-paper';

import { useNoxSetting } from '@stores/useApp';
import { TPSeek } from '@stores/RNObserverStore';
import {
  ProgressBarContainerProps,
  ProgressBarProps,
} from './ProgressBarProps';
import { isIOS } from '@utils/RNUtils';

/**
 * rn-paper progress bar; @rn-assets/slider shows artifacts in iOS
 * used spefifically for the miniplayer
 */
const SimplerProgressBar = ({
  progressInterval,
  trackHeight,
}: ProgressBarProps) => {
  const { position, duration } = useProgress(progressInterval, false);

  return (
    <PaperProgressBar
      progress={position / duration}
      style={[{ height: trackHeight }, styles.transparent]}
    />
  );
};

export const SimpleProgressBar = ({
  thumbSize,
  progressThumbImage,
  trackHeight,
  style,
  trackStyle,
  enabled = true,
  progressInterval = 200,
  progressThumbImageRight,
  progressThumbImageLeft,
  onValueChange,
}: ProgressBarProps) => {
  const { position, duration } = useProgress(progressInterval, false);
  const playerStyle = useNoxSetting(state => state.playerStyle);
  const enterSliding = useNoxSetting(state => state.enableMiniProgressSliding);
  const exitSliding = useNoxSetting(state => state.disableMiniProgressSliding);
  const [thumbImage, setThumbImage] = React.useState(progressThumbImage);
  const slidingAtPosition = useSharedValue(0);

  React.useEffect(() => {
    setThumbImage(progressThumbImage);
  }, [progressThumbImage]);

  return (
    <Slider
      onValueChange={v => {
        // Report 0..1 like the native/MD3 bars: the store consumer
        // (miniProgress -> ProgressText) multiplies by duration.
        onValueChange?.(duration ? v / duration : 0);
        if (v > slidingAtPosition.value) {
          setThumbImage(progressThumbImageRight);
        } else {
          setThumbImage(progressThumbImageLeft);
        }
        slidingAtPosition.value = v;
      }}
      onSlidingStart={() => {
        enterSliding();
        slidingAtPosition.value = position;
      }}
      trackStyle={trackStyle}
      trackHeight={trackHeight}
      style={[styles.progressBar, style]}
      value={position}
      minimumValue={0}
      maximumValue={duration}
      thumbTintColor={
        progressThumbImage
          ? undefined
          : playerStyle.customColors.progressThumbTintColor
      }
      enabled={enabled}
      minimumTrackTintColor={playerStyle.colors.primary}
      maximumTrackTintColor={playerStyle.colors.secondaryContainer}
      onSlidingComplete={v => {
        TPSeek(v);
        exitSliding();
        setThumbImage(progressThumbImage);
      }}
      thumbImage={thumbImage ? { uri: thumbImage } : undefined}
      thumbSize={thumbSize ?? (progressThumbImage ? 40 : undefined)}
      thumbStyle={{
        backgroundColor: progressThumbImage
          ? 'transparent'
          : playerStyle.colors.primary,
        elevation: 0,
      }}
      maxTrackStyle={styles.transparent}
    />
  );
};

export default function ProgressBar(p: ProgressBarContainerProps) {
  const playerStyle = useNoxSetting(state => state.playerStyle);
  return (
    <SimpleProgressBar
      {...p}
      progressThumbImage={playerStyle.progressThumbImage}
      progressThumbImageLeft={
        playerStyle.progressThumbImageLeftDrag ?? playerStyle.progressThumbImage
      }
      progressThumbImageRight={
        playerStyle.progressThumbImageRightDrag ??
        playerStyle.progressThumbImage
      }
    />
  );
}

export const MiniProgressBar =
  // @ts-expect-error android doesnt have isPad, but its fine here
  isIOS && Platform.isPad ? SimplerProgressBar : SimpleProgressBar;

export const styles = StyleSheet.create({
  progressBar: {
    width: '100%',
    marginTop: 10,
    flexDirection: 'row',
    zIndex: 2,
  },
  transparent: { backgroundColor: 'transparent' },
});
