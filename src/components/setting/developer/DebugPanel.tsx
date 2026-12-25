import { useEffect } from 'react';
import TrackPlayer from 'react-native-track-player';
import { View, StyleSheet, ScrollView } from 'react-native';
import Slider from '@react-native-community/slider';
import { useTranslation } from 'react-i18next';
import { useStore } from 'zustand';

import { PaperText as Text } from '@components/commonui/ScaledText';
import { startupProfileStore } from '@utils/startupProfile';
import NativeNoxModule from '@specs/NativeNoxModule';
import BeatEnergyPlot from '../debug/BeatEnergyPlot';

/**
 * Unified cold-start timeline from the in-memory startupProfileStore. JS
 * marks are recorded in the store as they happen; native marks (Android
 * onCreate / system splashscreen dismissal, stored in StartupProfile.kt)
 * are fetched here via NativeNoxModule.getStartupMarks() and merged in.
 * Rows are sorted by wall clock and shown relative to the earliest mark,
 * which is the first native mark (MainApplication.onCreate).
 */
const StartupTimeline = () => {
  const marks = useStore(startupProfileStore, state => state.marks);
  const mergeNativeMarks = useStore(
    startupProfileStore,
    state => state.mergeNativeMarks,
  );

  useEffect(() => {
    NativeNoxModule?.getStartupMarks?.()
      .then(mergeNativeMarks)
      .catch(() => undefined);
  }, [mergeNativeMarks]);

  const sorted = [...marks].sort((a, b) => a.wallMs - b.wallMs);
  const base = sorted[0]?.wallMs ?? 0;
  return (
    <View>
      <Text>
        Startup timeline (+ms since first native mark, delta from previous)
      </Text>
      {sorted.map((m, i) => (
        <Text key={`${m.source}:${m.event}`}>
          {`+${m.wallMs - base}ms (+${m.wallMs - (sorted[i - 1]?.wallMs ?? m.wallMs)}ms) [${m.source}] ${m.event}`}
        </Text>
      ))}
    </View>
  );
};

export default () => {
  const { t } = useTranslation();
  return (
    <ScrollView>
      <BeatEnergyPlot />
      <Text>{t('DeveloperSettings.tpVolumeSlider')}</Text>
      <Slider
        style={styles.volumeSlider}
        onValueChange={volume => TrackPlayer.setAnimatedVolume({ volume })}
      />
      <StartupTimeline />
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  volumeSlider: { width: '100%', height: 30 },
});
