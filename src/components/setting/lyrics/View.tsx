import { ScrollView, View } from 'react-native';

import SelectDialogWrapper from '../SelectDialogWrapper';
import { useNoxSetting } from '@stores/useApp';
import { SettingEntry } from '../helpers/SettingEntry';
import { RenderSetting } from '../helpers/RenderSetting';

const renderSettings: { [key: string]: SettingEntry } = {
  lyricTap: {
    settingName: 'lyricTap',
    settingCategory: 'GeneralSettings',
  },
  screenAlwaysWake: {
    settingName: 'screenAlwaysWake',
    settingCategory: 'GeneralSettings',
  },
  karaokeLyrics: {
    settingName: 'karaokeLyrics',
    settingCategory: 'GeneralSettings',
  },
  spotifyLyricStyle: {
    settingName: 'spotifyLyricStyle',
    settingCategory: 'AppearanceSettings',
  },
  springyLyrics: {
    settingName: 'springyLyrics',
    settingCategory: 'AppearanceSettings',
  },
};

const Home = () => {
  return (
    <ScrollView>
      <RenderSetting item={renderSettings.lyricTap} />
      <RenderSetting item={renderSettings.screenAlwaysWake} />
      <RenderSetting item={renderSettings.karaokeLyrics} />
      <RenderSetting item={renderSettings.spotifyLyricStyle} />
      <RenderSetting item={renderSettings.springyLyrics} />
    </ScrollView>
  );
};

export default function LyricsSetting() {
  const playerStyle = useNoxSetting(state => state.playerStyle);
  return (
    <View
      style={{
        backgroundColor: playerStyle.customColors.maskedBackgroundColor,
        flex: 1,
      }}
    >
      <SelectDialogWrapper Children={() => <Home />} />
    </View>
  );
}
