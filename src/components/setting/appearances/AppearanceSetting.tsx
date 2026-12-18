import * as React from 'react';
import { ScrollView } from 'react-native';

import { SelectDialogChildren } from '../SelectDialogWrapper';
import { RenderSetting } from '../helpers/RenderSetting';
import SettingListItem from '../helpers/SettingListItem';
import SelectDarkModeButton from './SelectDarkModeButton';
import NoWeebButton from './NoWeebButton';
import SelectPhotoButton from './SelectPhotoButton';
import { isAndroid } from '@utils/RNUtils';
import CropArtworkButton from './CropArtworkButton';
import SetFontSizeButton from './SetFontSizeButton';

export enum VIEW {
  HOME = 'AppearanceHome',
  SKIN = 'SkinSetting',
}

interface Props
  extends NoxComponent.StackNavigationProps, SelectDialogChildren<any> {}

export default function AppearanceSettings({
  navigation,
  setCurrentSelectOption,
  setSelectVisible,
}: Props) {
  return (
    <ScrollView>
      <SettingListItem
        icon={'palette-swatch-variant'}
        settingName="SkinSetting"
        onPress={() => navigation.navigate(VIEW.SKIN)}
        settingCategory="Settings"
      />
      <RenderSetting
        item={{
          settingName: 'hideCoverInMobile',
          settingCategory: 'AppearanceSettings',
        }}
        delayedLoading={false}
      />
      <RenderSetting
        item={{
          settingName: 'trackCoverArtCard',
          settingCategory: 'AppearanceSettings',
        }}
        delayedLoading={false}
      />
      <RenderSetting
        item={{
          settingName: 'wavyProgressBar',
          settingCategory: 'AppearanceSettings',
        }}
        delayedLoading={false}
      />
      <RenderSetting
        item={{
          settingName: 'accentColor',
          settingCategory: 'AppearanceSettings',
        }}
        delayedLoading={false}
      />
      <SelectDarkModeButton />
      <NoWeebButton />
      <SelectPhotoButton />
      <SetFontSizeButton
        setCurrentSelectOption={setCurrentSelectOption}
        setSelectVisible={setSelectVisible}
      />
      <RenderSetting
        item={{
          settingName: 'alwaysShowBottomTab',
          settingCategory: 'AppearanceSettings',
        }}
        delayedLoading={false}
      />
      <RenderSetting
        item={{
          settingName: 'nativeBottomTab',
          settingCategory: 'AppearanceSettings',
        }}
        delayedLoading={false}
      />
      <RenderSetting
        item={{
          settingName: 'artworkCarousel',
          settingCategory: 'GeneralSettings',
        }}
        delayedLoading={false}
      />
      {isAndroid && (
        <RenderSetting
          item={{
            settingName: 'md3slider',
            settingCategory: 'AppearanceSettings',
          }}
          delayedLoading={false}
        />
      )}
      <CropArtworkButton
        setCurrentSelectOption={setCurrentSelectOption}
        setSelectVisible={setSelectVisible}
      />
    </ScrollView>
  );
}
