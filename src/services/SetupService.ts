import TrackPlayer, {
  RepeatMode,
  IOSCategoryOptions,
} from 'react-native-track-player';

import { initRNTPOptions } from '../utils/RNTPUtils';
import appStore from '@stores/appStore';
import { initAA } from '@stores/useAndroidAuto';
import { startupMark } from '@utils/startupProfile';

const { setState } = appStore;

const setupPlayer = async (
  options: Parameters<typeof TrackPlayer.setupPlayer>[0],
) => {
  const setup = async () => {
    try {
      await TrackPlayer.setupPlayer(options, true);
    } catch (error) {
      return (error as Error & { code?: string }).code;
    }
  };
  while ((await setup()) === 'android_cannot_setup_player_in_background') {
    // A timeout will mostly only execute when the app is in the foreground,
    // and even if we were in the background still, it will reject the promise
    // and we'll try again:
    await new Promise<void>(resolve => setTimeout(resolve, 1));
  }
};

export const SetupService = async ({
  noInterruption = false,
  audioOffload = true,
  skipSilence = false,
  parseEmbeddedArtwork = false,
  crossfade = 0,
  eqPreset = 0,
  loudnessEnhance = 0,
  cropArtwork = 1,
}: Partial<NoxStorage.PlayerSettingDict>) => {
  startupMark('setup_service_start');
  await setupPlayer({
    crossfade: crossfade !== 0,
    autoHandleInterruptions: noInterruption ? false : true,
    androidSkipSilence: skipSilence,
    maxCacheSize: 0,
    iosCategoryOptions: [
      IOSCategoryOptions.AllowAirPlay,
      // fix: ios nowplaying wont register with this option
      // IOSCategoryOptions.AllowBluetooth,
      IOSCategoryOptions.AllowBluetoothA2DP,
    ],
    androidCropSquare: cropArtwork,
  });
  const RNTPOptions = initRNTPOptions({
    audioOffload,
    androidSkipSilence: skipSilence,
    androidParseEmbeddedArtwork: parseEmbeddedArtwork,
  });
  setState({ RNTPOptions });
  await TrackPlayer.updateOptions(RNTPOptions);
  await TrackPlayer.setRepeatMode(RepeatMode.Off);
  await TrackPlayer.setLoudnessEnhance(loudnessEnhance);
  await TrackPlayer.setEqualizerPreset(eqPreset);
  initAA();
  startupMark('setup_service_end');
};
