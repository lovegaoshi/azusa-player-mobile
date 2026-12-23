import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useCallback } from 'react';
import { View, StyleSheet, BackHandler } from 'react-native';
import { useTranslation } from 'react-i18next';
import { ScrollView } from 'react-native-gesture-handler';
import { useFocusEffect } from '@react-navigation/native';

import GeneralSettings from './GeneralSettings';
import AppearanceSettings from './appearances/View';
import AListSettings from './alist/View';
import DeveloperSettings from './developer/View';
import SyncSettings from './SyncSettings';
import { useNoxSetting } from '@stores/useApp';
import { NoxRoutes } from '@enums/Routes';
import useNavigation from '@hooks/useNavigation';
import SettingListItem from './helpers/SettingListItem';
import LanguageSettings from './LanguageSettings';
import AboutSettings from './AboutSettings';
import SplashSettings from './SplashSettings';
import DownloadSettings from './DownloadSettings';
import StorageSettings from './StorageSettings';
import LoginSettings from '../login/View';
import PremiumSettings from '../billing/View';
import SponsorBlockSettings from './sponsorblock/View';
import PlaybackSettings from './playback/View';
import LyricsSetting from './lyrics/View';
import { isAndroid, isIOS } from '@utils/RNUtils';
import FlexView from '@components/commonui/FlexViewNewArch';
import DefaultScreenOption from '@enums/ScreenOption';
import InsetsTopPadding from '@components/commonui/InsetsTopPadding';

enum NoxView {
  HOME = 'cog',
  SKIN = 'palette',
  PLAYBACK = 'play-circle',
  LYRICS = 'music-note',
  BACKUP = 'backup-restore',
  INFO = 'information',
  DEVELOPER = 'application-brackets',
  LANGUAGE = 'translate',
  LOGIN = 'login-variant',
  SPLASH_GALLARY = 'view-gallery',
  ALIST = 'google-cloud',
  DOWNLOAD = 'file-download',
  PREMIUM = 'cash',
  SPONSORBLOCK = 'google-ads',
  STORAGE = 'folder',

  DUMMY = 'Features not implemented',
  GENERAL = 'General',
}

const Stack = createNativeStackNavigator();

interface Props extends NoxComponent.StackNavigationProps {
  headerBackVisible?: boolean;
}

const HomeSettings = ({ navigation }: Props) => {
  const playerStyle = useNoxSetting(state => state.playerStyle);

  return (
    <View
      style={[
        styles.homeSettingsContainer,
        { backgroundColor: playerStyle.customColors.maskedBackgroundColor },
      ]}
    >
      <ScrollView showsVerticalScrollIndicator={false}>
        <SettingListItem
          icon={NoxView.HOME}
          settingName="GeneralSetting"
          onPress={() => navigation.navigate(NoxView.GENERAL)}
          settingCategory="Settings"
        />
        <SettingListItem
          icon={NoxView.PLAYBACK}
          settingName="GeneralSetting"
          onPress={() => navigation.navigate(NoxView.PLAYBACK)}
          settingCategory="PlaybackSettings"
        />
        <SettingListItem
          icon={NoxView.LYRICS}
          settingName="LyricsSetting"
          onPress={() => navigation.navigate(NoxView.LYRICS)}
          settingCategory="Settings"
        />
        <SettingListItem
          icon={NoxView.SKIN}
          settingName="AppearanceSetting"
          onPress={() => navigation.navigate(NoxView.SKIN)}
          settingCategory="Settings"
        />
        <SettingListItem
          icon={NoxView.LOGIN}
          settingName="Login"
          onPress={() => navigation.navigate(NoxView.LOGIN)}
          settingCategory="Settings"
        />
        <SettingListItem
          icon={NoxView.BACKUP}
          settingName="BackupSetting"
          onPress={() => navigation.navigate(NoxView.BACKUP)}
          settingCategory="Settings"
        />
        <LanguageSettings icon={NoxView.LANGUAGE} />
        <SettingListItem
          icon={NoxView.ALIST}
          settingName="AListOptions"
          onPress={() => navigation.navigate(NoxView.ALIST)}
          settingCategory="Settings"
        />
        <SettingListItem
          icon={NoxView.SPONSORBLOCK}
          settingName="SponsorBlockOptions"
          onPress={() => navigation.navigate(NoxView.SPONSORBLOCK)}
          settingCategory="SponsorBlock"
        />
        {isAndroid && isIOS && (
          <SettingListItem
            icon={NoxView.DOWNLOAD}
            settingName="DownloadOptions"
            onPress={() => navigation.navigate(NoxView.DOWNLOAD)}
            settingCategory="Settings"
          />
        )}
        <SettingListItem
          icon={NoxView.STORAGE}
          settingName="StorageOptions"
          onPress={() => navigation.navigate(NoxView.STORAGE)}
          settingCategory="StorageSettings"
        />
        <SettingListItem
          icon={NoxView.DEVELOPER}
          settingName="DeveloperOptions"
          onPress={() => navigation.navigate(NoxView.DEVELOPER)}
          settingCategory="Settings"
        />
        <SettingListItem
          icon={NoxView.PREMIUM}
          settingName="PremiumSetting"
          onPress={() => navigation.navigate(NoxView.PREMIUM)}
          settingCategory="Settings"
        />
        <SettingListItem
          icon={NoxView.SPLASH_GALLARY}
          settingName="SplashSetting"
          onPress={() => navigation.navigate(NoxView.SPLASH_GALLARY)}
          settingCategory="Settings"
        />
        <SettingListItem
          icon={NoxView.INFO}
          settingName="InfoSetting"
          onPress={() => navigation.navigate(NoxView.INFO)}
          settingCategory="Settings"
        />
      </ScrollView>
    </View>
  );
};

const Settings = ({ headerBackVisible = true }: Props) => {
  const { t } = useTranslation();
  const noxNavigation = useNavigation();

  useFocusEffect(
    useCallback(() => {
      const onBackPress = () => {
        const navigationState = noxNavigation.getState();
        const settingsRoute = navigationState?.routes.find(
          route => route.name === NoxRoutes.Settings,
        );
        if ((settingsRoute?.state?.index ?? 0) !== 0) {
          return false;
        }

        if (navigationState?.routeNames.includes(NoxRoutes.Playlist)) {
          noxNavigation.navigate({ route: NoxRoutes.Playlist });
        } else {
          noxNavigation.navigate({
            route: NoxRoutes.PlayerHome,
            params: { screen: NoxRoutes.Playlist, pop: true },
          });
        }
        return true;
      };

      const subscription = BackHandler.addEventListener(
        'hardwareBackPress',
        onBackPress,
      );

      return () => subscription.remove();
    }, [noxNavigation]),
  );

  return (
    <FlexView noFlex mkey={'setting'}>
      <View style={styles.homeSettingsContainer}>
        <InsetsTopPadding />
        <Stack.Navigator screenOptions={{ headerBackVisible }}>
          <Stack.Screen
            name={NoxView.HOME}
            component={HomeSettings}
            options={{
              title: t('Settings.HomeSettingName'),
              ...DefaultScreenOption,
            }}
          />
          <Stack.Screen
            name={NoxView.PLAYBACK}
            component={PlaybackSettings}
            options={{
              title: t('Settings.PlaybackSettingName'),
              ...DefaultScreenOption,
            }}
          />
          <Stack.Screen
            name={NoxView.LYRICS}
            component={LyricsSetting}
            options={{
              title: t('Settings.LyricsSettingName'),
              ...DefaultScreenOption,
            }}
          />
          <Stack.Screen
            name={NoxView.SPLASH_GALLARY}
            component={SplashSettings}
            options={{
              title: t('Settings.SplashSettingName'),
              ...DefaultScreenOption,
            }}
          />
          <Stack.Screen
            name={NoxView.INFO}
            component={AboutSettings}
            options={{
              title: t('Settings.InfoSettingName'),
              ...DefaultScreenOption,
            }}
          />
          <Stack.Screen
            name={NoxView.GENERAL}
            component={GeneralSettings}
            options={{
              title: t('Settings.GeneralSettingName'),
              ...DefaultScreenOption,
            }}
          />
          <Stack.Screen
            name={NoxView.SKIN}
            component={AppearanceSettings}
            options={{
              title: t('Settings.AppearanceSettingName'),
              ...DefaultScreenOption,
            }}
          />
          <Stack.Screen
            name={NoxView.DEVELOPER}
            component={DeveloperSettings}
            options={{
              title: t('Settings.DeveloperOptionsName'),
              ...DefaultScreenOption,
            }}
          />
          <Stack.Screen
            name={NoxView.ALIST}
            component={AListSettings}
            options={{
              title: t('Settings.AListOptionsName'),
              ...DefaultScreenOption,
            }}
          />
          <Stack.Screen
            name={NoxView.SPONSORBLOCK}
            component={SponsorBlockSettings}
            options={{
              title: t('SponsorBlock.SponsorBlockOptionsName'),
              ...DefaultScreenOption,
            }}
          />
          {isAndroid && (
            <Stack.Screen
              name={NoxView.DOWNLOAD}
              component={DownloadSettings}
              options={{
                title: t('Settings.DownloadOptionsName'),
                ...DefaultScreenOption,
              }}
            />
          )}
          <Stack.Screen
            name={NoxView.STORAGE}
            component={StorageSettings}
            options={{
              title: t('StorageSettings.StorageOptionsName'),
              ...DefaultScreenOption,
            }}
          />
          <Stack.Screen
            name={NoxView.BACKUP}
            component={SyncSettings}
            options={{
              title: t('Settings.BackupSettingName'),
              ...DefaultScreenOption,
            }}
          />
          <Stack.Screen
            name={NoxView.LOGIN}
            component={LoginSettings}
            options={{
              title: t('appDrawer.LoginName'),
              ...DefaultScreenOption,
            }}
          />
          <Stack.Screen
            name={NoxView.PREMIUM}
            component={PremiumSettings}
            options={{
              title: t('appDrawer.PremiumName'),
              ...DefaultScreenOption,
            }}
          />
        </Stack.Navigator>
      </View>
    </FlexView>
  );
};

export const SettingsLandscape = ({
  navigation,
  headerBackVisible = false,
}: Props) => Settings({ navigation, headerBackVisible });

export default Settings;

const styles = StyleSheet.create({
  homeSettingsContainer: {
    flex: 1,
  },
  menuButton: {
    width: 55,
    marginLeft: -5,
  },
});
