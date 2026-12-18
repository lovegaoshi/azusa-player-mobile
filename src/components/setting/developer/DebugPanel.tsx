import TrackPlayer from 'react-native-track-player';
import { View, StyleSheet } from 'react-native';
import Slider from '@react-native-community/slider';
import { useTranslation } from 'react-i18next';

import { PaperText as Text } from '@components/commonui/ScaledText';
import BeatEnergyPlot from '../debug/BeatEnergyPlot';

export default () => {
  const { t } = useTranslation();
  return (
    <View>
      <BeatEnergyPlot />
      <Text>{t('DeveloperSettings.tpVolumeSlider')}</Text>
      <Slider
        style={styles.volumeSlider}
        onValueChange={volume => TrackPlayer.setAnimatedVolume({ volume })}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  volumeSlider: { width: '100%', height: 30 },
});
