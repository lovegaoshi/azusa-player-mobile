import React from 'react';
import { StyleSheet, View } from 'react-native';

import WavyProgressBar from './ProgressWavy';
import ProgressBarAPM from './ProgressBar';
import ProgressFetchBar from './ProgressFetchBar';
import NativeProgressBarAPM from './NativeProgressBar';
import NativeProgressFetchBar from './NativeProgressFetchBar';
import MD3NativeProgressBar from './MD3NativeProgressBar';
import { useNoxSetting } from '@stores/useApp';
import { isAndroid } from '@utils/RNUtils';
import { ProgressBarContainerProps } from './ProgressBarProps';

const Progress = (p: ProgressBarContainerProps) => (
  <View style={styles.progressContainer}>
    <ProgressBarAPM {...p} />
    <ProgressFetchBar />
  </View>
);

const NativeProgress = (p: ProgressBarContainerProps) => (
  <View
    style={
      isAndroid
        ? styles.progressContainerAndroidNative
        : styles.progressContainer
    }
  >
    <NativeProgressBarAPM {...p} />
    <NativeProgressFetchBar />
  </View>
);

export default function ProgressContainer(p: ProgressBarContainerProps) {
  const playerSetting = useNoxSetting(state => state.playerSetting);

  if (playerSetting.wavyProgressBar) {
    return <WavyProgressBar {...p} />;
  }

  if (playerSetting.md3slider && playerSetting.nativeBottomTab && isAndroid) {
    return <MD3NativeProgressBar {...p} />;
  }
  // The wavy bar is a complete slider (track/thumb/scrubbing drawn in
  // Skia), so - like the MD3 branch above - it replaces the underlying
  // bar and its fetch bar instead of overlaying them.
  if (playerSetting.wavyProgressBar) {
    return <WavyProgressBar {...p} />;
  }
  return (
    <View>
      {/* Spacer preserving the vertical space the old wavy overlay
          container occupied, so the classic/native layout below it
          (which overlaps it with marginTop: -22) is unchanged. */}
      <View style={styles.wavySpacer} />
      {playerSetting.nativeBottomTab ? (
        <NativeProgress {...p} />
      ) : (
        <Progress {...p} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  progressContainer: {
    width: '100%',
    // for android native bar, set this to 0
    paddingHorizontal: 25,
    marginTop: -22,
  },
  progressContainerAndroidNative: {
    width: '100%',
    marginTop: -22,
  },
  wavySpacer: {
    width: '100%',
    height: 30,
  },
});
