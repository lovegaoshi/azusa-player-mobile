import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { usePlayWhenReady, useProgress } from 'react-native-track-player';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import { useStore } from 'zustand';
import { useSharedValue } from 'react-native-reanimated';
import { colord } from 'colord';

import WaveAnimation from './WavyAnimation';
import { WAVE_HEAD_INSET, xToProgress } from './waveMath';
import { useNoxSetting } from '@stores/useApp';
import { TPSeek } from '@stores/RNObserverStore';
import { ProgressBarProps } from './ProgressBarProps';
import appStore from '@stores/appStore';

/**
 * The wavy progress bar as a standalone slider (the Skia counterpart of
 * MD3NativeProgressBar): it draws the track, buffered segment, wave and
 * thumb itself, and owns scrubbing. Container selection lives in
 * ProgressContainer (`playerSetting.wavyProgressBar`).
 *
 * Scrubbing is handled entirely on the UI thread: the gesture writes the
 * scrub shared values that WaveAnimation reads every frame, so the head
 * follows the finger with no JS round-trip. JS is only notified for the
 * time readout (`onValueChange` -> store) while dragging and for the
 * seek + sliding-state exit on release, mirroring the other bars.
 * Custom thumb images are not supported here (same as the MD3 bar);
 * the thumb is a drawn circle that grows while scrubbing.
 */

/** Horizontal padding of the bar content (kept in sync with the style). */
const BAR_HORIZONTAL_PADDING = 25;
const BAR_HEIGHT = 30;

export default function WavyProgressBar({
  style,
  enabled = true,
  progressInterval = 250,
  onValueChange,
}: ProgressBarProps) {
  const playWhenReady = usePlayWhenReady();
  const { position, duration } = useProgress(progressInterval, false);
  const playerStyle = useNoxSetting(state => state.playerStyle);
  const enterSliding = useNoxSetting(state => state.enableMiniProgressSliding);
  const exitSliding = useNoxSetting(state => state.disableMiniProgressSliding);
  const fetchProgress = useStore(appStore, state => state.fetchProgress);

  const widthSV = useSharedValue(0);
  const durationSV = useSharedValue(duration);
  const scrubbingSV = useSharedValue(false);
  const scrubProgressSV = useSharedValue(0);
  const lastSentScrubSV = useSharedValue(-1);

  useEffect(() => {
    durationSV.value = duration;
  }, [duration]);

  /** Touch x -> scrub progress, and returns it. Gesture callbacks are
   *  worklets; this helper is called from them. `e.x` is relative to the
   *  gesture view, which includes the horizontal padding. */
  const updateScrub = (x: number) => {
    'worklet';
    const contentWidth = Math.max(
      0,
      widthSV.value - BAR_HORIZONTAL_PADDING * 2,
    );
    const p = xToProgress(
      x - BAR_HORIZONTAL_PADDING,
      contentWidth,
      WAVE_HEAD_INSET,
    );
    scrubProgressSV.value = p;
    // Throttle the JS-side readout: only report meaningful movements.
    if (Math.abs(p - lastSentScrubSV.value) > 0.0005) {
      lastSentScrubSV.value = p;
      if (onValueChange) {
        scheduleOnRN(onValueChange, p);
      }
    }
    return p;
  };

  const finishScrub = () => {
    'worklet';
    if (!scrubbingSV.value) {
      return;
    }
    scrubbingSV.value = false;
    scheduleOnRN(TPSeek, scrubProgressSV.value * durationSV.value);
    scheduleOnRN(exitSliding);
  };

  // minDistance 0: the pan activates on touch-down, so taps seek too
  // (activate + deactivate with the tapped position) and drags track the
  // finger absolutely - no accumulated-delta drift.
  const scrubGesture = usePanGesture({
    minDistance: 0,
    enabled,
    onActivate: e => {
      scrubbingSV.value = true;
      lastSentScrubSV.value = -1;
      updateScrub(e.x);
      scheduleOnRN(enterSliding);
    },
    onUpdate: e => {
      updateScrub(e.x);
    },
    onDeactivate: () => {
      finishScrub();
    },
    // Cancelled gestures (finger slid off, incoming call, ...) may skip
    // onDeactivate; finalize always runs, guarded by the flag above.
    onFinalize: () => {
      finishScrub();
    },
  });

  // MD3/native precedent for the unplayed and buffered colours; the played
  // wave keeps the customisable minimum-track tint this bar always used,
  // as does the thumb (falling back to the primary colour).
  const trackColor = colord(playerStyle.colors.primaryContainer)
    .alpha(0.5)
    .toRgbString();
  const bufferedProgress = Math.min(100, Math.max(0, fetchProgress)) / 100;

  return (
    <GestureDetector gesture={scrubGesture}>
      <View
        style={[styles.progressBar, style]}
        onLayout={e => {
          widthSV.value = e.nativeEvent.layout.width;
        }}
      >
        <WaveAnimation
          playing={playWhenReady}
          progress={duration > 0 ? position / duration : 0}
          position={position}
          duration={duration}
          scrubbingSV={scrubbingSV}
          scrubProgressSV={scrubProgressSV}
          color={playerStyle.customColors.progressMinimumTrackTintColor}
          thumbColor={
            playerStyle.customColors.progressThumbTintColor ??
            playerStyle.colors.primary
          }
          trackColor={trackColor}
          bufferedColor={playerStyle.colors.primaryContainer}
          bufferedProgress={bufferedProgress}
          height={BAR_HEIGHT}
        />
        {/* Transparent touch surface above the canvas: guarantees the
            gesture detector receives touches even where the Skia canvas
            would otherwise consume them. */}
        <View style={styles.touchSurface} />
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  progressBar: {
    width: '100%',
    paddingHorizontal: BAR_HORIZONTAL_PADDING,
    marginTop: 10,
    zIndex: 2,
    height: BAR_HEIGHT,
  },
  touchSurface: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
});
