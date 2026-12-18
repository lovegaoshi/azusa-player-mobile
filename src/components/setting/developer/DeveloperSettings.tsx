import * as React from 'react';
import { View, ScrollView, Alert } from 'react-native';
import { useTranslation } from 'react-i18next';

// eslint-disable-next-line import/no-unresolved
import { APPSTORE, LOCKHASH } from '@env';
import { RenderSetting } from '../helpers/RenderSetting';
import SettingListItem from '../helpers/SettingListItem';
import useVersionCheck from '@hooks/useVersionCheck';
import { SettingEntry } from '../helpers/SettingEntry';
import NoxCache from '@utils/Cache';
import useCleanCache from '@hooks/useCleanCache';
import showLog from '../debug/Log';
import { showDebugLog } from '../debug/DebugConsole';
import {
  getTakanaDesc,
  disableTanaka,
  enableTanaka,
} from '@hooks/useTanakaAmazingCommodities';
import { isAndroid, selfDestruct } from '@utils/RNUtils';
import { SelectDialogChildren } from '../SelectDialogWrapper';
import { Route, Icons } from './enums';
import OTA from './OTA';
import PlayerSettingItems from './PlayerSettingItems';
import SetLogButton from './SetLogButton';

const developerSettings: { [key: string]: SettingEntry } = {
  parseEmbeddedArtwork: {
    settingName: 'parseEmbeddedArtwork',
    settingCategory: 'GeneralSettings',
  },
  memoryEfficiency: {
    settingName: 'memoryEfficiency',
    settingCategory: 'GeneralSettings',
    callback: selfDestruct,
  },
  resumeOnPause: {
    settingName: 'resumeOnPause',
    settingCategory: 'GeneralSettings',
  },
  crossfadeRetry: {
    settingName: 'crossfadeRetry',
    settingCategory: 'GeneralSettings',
  },
  inityt: {
    settingName: 'inityt',
    settingCategory: 'GeneralSettings',
  },
  /**
  chatGPTSongName: {
    settingName: 'chatGPTResolveSongName',
    settingCategory: 'GeneralSettings',
  },
   */
};

interface HomeProps
  extends NoxComponent.StackNavigationProps, SelectDialogChildren<any> {}

export const Home = ({
  navigation,
  setCurrentSelectOption,
  setSelectVisible,
}: HomeProps) => {
  const { t } = useTranslation();
  const { checkVersion } = useVersionCheck();
  const { orphanedCache, cleanOrphanedCache } = useCleanCache();

  return (
    <ScrollView>
      <View>
        {isAndroid && (
          <RenderSetting
            item={developerSettings.parseEmbeddedArtwork}
            delayedLoading={false}
          />
        )}
        {isAndroid && (
          <RenderSetting
            item={developerSettings.resumeOnPause}
            delayedLoading={false}
          />
        )}
        {isAndroid && (
          <RenderSetting
            item={developerSettings.crossfadeRetry}
            delayedLoading={false}
          />
        )}
        <RenderSetting
          item={developerSettings.memoryEfficiency}
          delayedLoading={false}
        />
      </View>
      <SettingListItem
        icon={Icons.plugins}
        settingName="PluginsSetting"
        onPress={() => navigation.navigate(Route.PLUGINS)}
        settingCategory="Settings"
      />
      <SettingListItem
        icon={Icons.debugPanel}
        settingName="DebugPanel"
        onPress={() => navigation.navigate(Route.DEBUGPANEL)}
        settingCategory="Settings"
      />
      {!APPSTORE && (
        <SettingListItem
          icon={Icons.update}
          settingName="VersionCheck"
          onPress={() => checkVersion(false)}
          settingCategory="DeveloperSettings"
        />
      )}
      <SettingListItem
        icon={Icons.showlog}
        settingName="DebugLog"
        onPress={showDebugLog}
        settingCategory="DeveloperSettings"
      />
      <SettingListItem
        icon={Icons.showlog}
        settingName="Log"
        onPress={() => showLog()}
        settingCategory="DeveloperSettings"
      />
      <SetLogButton
        setCurrentSelectOption={setCurrentSelectOption}
        setSelectVisible={setSelectVisible}
      />
      <PlayerSettingItems
        setCurrentSelectOption={setCurrentSelectOption}
        setSelectVisible={setSelectVisible}
      />
      <SettingListItem
        icon={Icons.clearcache}
        settingName="ClearCache"
        onPress={NoxCache.noxMediaCache.clearCache}
        settingCategory="DeveloperSettings"
        modifyDescription={() =>
          t('DeveloperSettings.ClearCacheDesc2', {
            val: NoxCache.noxMediaCache.cacheSize() || 0,
          })
        }
      />
      <SettingListItem
        icon={Icons.clearOrphanCache}
        settingName="ClearOrphanedCache"
        onPress={cleanOrphanedCache}
        settingCategory="DeveloperSettings"
        modifyDescription={() =>
          t('DeveloperSettings.ClearOrphanedCacheDesc2', {
            val: orphanedCache.length,
          })
        }
      />
      <SettingListItem
        icon={Icons.Tanaka}
        settingName="Tanaka"
        onPress={async () =>
          Alert.alert(
            t('DeveloperSettings.TanakaName'),
            await getTakanaDesc(),
            [
              { text: t('Dialog.nullify'), onPress: disableTanaka },
              { text: t('Dialog.ok'), onPress: enableTanaka },
            ],
            { cancelable: true },
          )
        }
        settingCategory="DeveloperSettings"
      />
      {LOCKHASH && <OTA />}
    </ScrollView>
  );
};
