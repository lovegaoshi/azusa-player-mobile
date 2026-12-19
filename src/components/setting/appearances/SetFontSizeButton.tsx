import * as React from 'react';
import { useTranslation } from 'react-i18next';

import { useNoxSetting } from '@stores/useApp';
import SettingListItem from '../helpers/SettingListItem';
import { SelectSettingEntry } from '../helpers/SettingEntry';
import { SelectDialogChildren } from '../SelectDialogWrapper';

// XS - S - M -L - XL - XXL - XXXL
const fontScaleOptions = [0.8, 0.9, 1, 1.1, 1.2, 1.4, 2];

// Auto - M -L - XL - XXL
const lyricFontScaleOptions = [0, 1, 1.2, 1.5, 2];

// refactors anything depends on playerSetting out into its own component
export default function SetFontSizeButton({
  setCurrentSelectOption,
  setSelectVisible,
}: SelectDialogChildren<any>) {
  const setPlayerSetting = useNoxSetting(state => state.setPlayerSetting);
  const { t } = useTranslation();
  const fontScaleString = fontScaleOptions.map((_, index) =>
    t(`AppearanceSettings.fontScale${index}`),
  );
  const lyricFontScaleString = lyricFontScaleOptions.map((_, index) =>
    t(`AppearanceSettings.lyricFontScale${index}`),
  );

  const selectFontScale = () => {
    setSelectVisible(true);
    setCurrentSelectOption({
      options: fontScaleOptions,
      renderOption: (_, index) => fontScaleString[index],
      defaultIndex: 2,
      onClose: () => setSelectVisible(false),
      onSubmit: (index: number) => {
        setPlayerSetting({ fontScale: fontScaleOptions[index] });
        setSelectVisible(false);
      },
      title: t('AppearanceSettings.fontScaleName'),
    } as SelectSettingEntry<number>);
  };

  const selectLyricFontScale = () => {
    setSelectVisible(true);
    setCurrentSelectOption({
      options: lyricFontScaleOptions,
      renderOption: (_, index) => lyricFontScaleString[index],
      defaultIndex: 0,
      onClose: () => setSelectVisible(false),
      onSubmit: (index: number) => {
        setPlayerSetting({ lyricFontScale: lyricFontScaleOptions[index] });
        setSelectVisible(false);
      },
      title: t('AppearanceSettings.lyricFontScaleName'),
    } as SelectSettingEntry<number>);
  };

  return (
    <>
      <SettingListItem
        icon={'format-size'}
        settingName="fontScale"
        onPress={selectFontScale}
        settingCategory="AppearanceSettings"
      />
      <SettingListItem
        icon={'format-size'}
        settingName="lyricFontScale"
        onPress={selectLyricFontScale}
        settingCategory="AppearanceSettings"
      />
    </>
  );
}
