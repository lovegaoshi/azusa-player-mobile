import * as React from 'react';
import { StyleSheet, BackHandler } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';

import { useNoxSetting } from '@stores/useApp';
import BiliExplore from './Bilibili';
import YTMExplore from './YTMusic.ytbi';
import YTMChartExplore from './YTMChart';
import SiteSelector from '../login/SiteSelector';
import { Site } from '@enums/Network';
import { NoxRoutes } from '@enums/Routes';
import { useAPM } from '@stores/usePersistStore';
import FlexView from '@components/commonui/FlexViewNewArch';
import AutoUnmountNavView from '../commonui/AutoUnmountNavView';
import { useIsLandscape } from '@hooks/useOrientation';
import useNavigation from '@hooks/useNavigation';

const LoginComponent = ({ loginSite }: { loginSite: Site }) => {
  switch (loginSite) {
    case Site.YTM:
      return <YTMExplore />;
    case Site.YTMChart:
      return <YTMChartExplore />;
    default:
      return <BiliExplore />;
  }
};

const Explore = () => {
  const insets = useSafeAreaInsets();
  const isLandscape = useIsLandscape();
  const playerStyle = useNoxSetting(state => state.playerStyle);
  const { explorePage, setExplorePage } = useAPM();

  return (
    <FlexView noFlex mkey={'explore'}>
      <SiteSelector
        containerStyle={{
          backgroundColor: playerStyle.customColors.maskedBackgroundColor,
          flex: 1,
          paddingTop: isLandscape ? 0 : insets.top,
        }}
        iconSize={30}
        iconTabStyle={styles.iconTab}
        LoginComponent={LoginComponent}
        defaultSite={explorePage}
        onSiteChange={setExplorePage}
      />
    </FlexView>
  );
};

export default function ExploreView() {
  const noxNavigation = useNavigation();

  useFocusEffect(
    React.useCallback(() => {
      const onBackPress = () => {
        if (noxNavigation.getState()?.routeNames.includes(NoxRoutes.Playlist)) {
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
    <AutoUnmountNavView>
      <Explore />
    </AutoUnmountNavView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  iconTab: {
    paddingTop: 5,
    flexDirection: 'row',
  },
});
