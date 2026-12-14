import {
  ScrollView,
  StyleSheet,
  View,
  Dimensions,
  Linking,
  RefreshControl,
} from 'react-native';
import { useCallback } from 'react';
import { Image } from 'expo-image';
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { IconButton } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PaperText as Text } from '@components/commonui/ScaledText';
import { NoxRoutes } from '@enums/Routes';
import useArtist from '@stores/explore/artist';
import { YTSongRow } from '../explore/SongRow';
import { BiliSongsArrayTabCard } from '../explore/SongTab';
import { useNoxSetting } from '@stores/useApp';
import { goToArtistExternalPage } from '@utils/artistfetch/fetch';
import { styles, ItemSelectStyles } from '../style';
import AutoUnmountNavView from '../commonui/AutoUnmountNavView';
import ActivityIndicator from '@components/commonui/ActivityIndicator';

export default function ArtistView({
  navigation,
}: NoxComponent.StackNavigationProps) {
  return (
    <AutoUnmountNavView>
      <Artist navigation={navigation} />
    </AutoUnmountNavView>
  );
}

const Artist = ({ navigation }: NoxComponent.StackNavigationProps) => {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const dimension = Dimensions.get('window');
  const loading = useArtist(state => state.loading);
  const song = useArtist(state => state.song);
  const result = useArtist(state => state.result);
  const fetch = useArtist(state => state.fetch);
  const playerStyle = useNoxSetting(state => state.playerStyle);
  const setExternalSearchText = useNoxSetting(
    state => state.setExternalSearchText,
  );

  const scrollYOffset = useSharedValue(0);
  const scrollYHeight = useSharedValue(0);
  const hideAt = useDerivedValue(() => scrollYHeight.value / 2.5);

  const animatedHeaderStyle = useAnimatedStyle(() => {
    const visibleOffsetRange =
      scrollYOffset.value -
      hideAt.value +
      (scrollYHeight.value === 0 ? 0 : 130);
    return {
      opacity: visibleOffsetRange > 0 ? withTiming(1) : withTiming(0),
    };
  });

  const animatedArtistTitleOpacity = useDerivedValue(() => {
    // at 1 at scrollYHeight.value / 4
    // at 0 at scrollYHeight.value / 3
    const showAt = 30;
    if (scrollYOffset.value > hideAt.value) {
      return 0;
    }
    if (scrollYOffset.value < showAt) {
      return 1;
    }
    return 1 - (scrollYOffset.value - showAt) / (hideAt.value - showAt) || 1;
  });

  const animatedArtistHeaderStyle = useAnimatedStyle(() => ({
    opacity: animatedArtistTitleOpacity.value,
  }));

  const backgroundStyle = {
    flex: 1,
  };

  const onRefresh = useCallback(() => {
    if (song === undefined) return;
    fetch(song);
  }, []);

  if (loading) {
    return (
      <View style={backgroundStyle}>
        <View style={mStyles.indicatorContainer} />
        <Text variant="titleLarge" style={styles.centerText}>
          {t('Artist.loading', { name: song?.singer })}
        </Text>
        <View style={mStyles.indicatorContainer} />
        <ActivityIndicator size={100} />
      </View>
    );
  }

  if (result === undefined) {
    return (
      <ScrollView
        style={[{ paddingLeft: 10 }, backgroundStyle]}
        refreshControl={
          <RefreshControl refreshing={false} onRefresh={onRefresh} />
        }
      >
        <View style={mStyles.indicatorContainer} />
        <Text variant="titleLarge">{t('Artist.errorTitle')}</Text>
        <Text variant="bodyLarge">{t('Artist.errorContent')}</Text>
      </ScrollView>
    );
  }

  return (
    <View style={backgroundStyle}>
      <View style={[mStyles.headerContainer, { paddingTop: insets.top }]}>
        <Animated.View
          style={[
            {
              width: dimension.width,
              height: 60 + insets.top,
              position: 'absolute',
              backgroundColor: playerStyle.colors.primaryContainer,
            },
            animatedHeaderStyle,
          ]}
        />
        <IconButton
          iconColor={playerStyle.colors.primary}
          icon={'arrow-left'}
          onPress={() =>
            navigation.navigate(NoxRoutes.Playlist, undefined, { pop: true })
          }
          size={30}
        />
        <Animated.View
          style={[{ justifyContent: 'center' }, animatedHeaderStyle]}
        >
          <Text variant="titleLarge">{result.artistName}</Text>
        </Animated.View>
        <View style={styles.flex} />
        <View style={styles.topBarIcons}>
          <IconButton
            iconColor={playerStyle.colors.primary}
            icon={'playlist-plus'}
            onPress={() =>
              setExternalSearchText(
                result.playURL ?? goToArtistExternalPage(song)!,
              )
            }
            size={30}
          />
          <IconButton
            iconColor={playerStyle.colors.primary}
            icon={'share'}
            onPress={() =>
              Linking.openURL(result.shareURL ?? goToArtistExternalPage(song)!)
            }
            size={30}
          />
        </View>
      </View>
      <ScrollView
        onScroll={e => {
          scrollYOffset.value = e.nativeEvent.contentOffset.y;
          scrollYHeight.value = e.nativeEvent.layoutMeasurement.height;
        }}
      >
        <Animated.View style={animatedArtistHeaderStyle}>
          <Image
            style={{
              width: dimension.width,
              height: Math.max(hideAt.value, 200),
            }}
            source={result.profilePicURL}
          />
          <View style={mStyles.titleTextContainer}>
            <Text variant="headlineLarge">{result.artistName}</Text>
            {result.subscribers.length > 0 && (
              <Text>{t('Artist.subscribers', { c: result.subscribers })}</Text>
            )}
          </View>
        </Animated.View>
        {result.ProfilePlaySongs.length > 0 && (
          <BiliSongsArrayTabCard
            songs={result.ProfilePlaySongs}
            title={t('Artist.latest')}
          />
        )}
        {result.topSongs.length > 0 && (
          <BiliSongsArrayTabCard
            songs={result.topSongs}
            title={t('Artist.top')}
          />
        )}
        {result.albums
          .filter(v => v.data[0])
          .map(v => (
            <YTSongRow
              key={v.data[0].cover}
              playlists={v.data}
              title={v.name || t('Artist.albums')}
            />
          ))}
        <View style={ItemSelectStyles.skinItemTextContainer}>
          <Text>{result.sign}</Text>
          <Text>{result.aboutString}</Text>
        </View>
      </ScrollView>
    </View>
  );
};

const mStyles = StyleSheet.create({
  indicatorContainer: {
    height: 40,
  },
  titleTextContainer: {
    paddingLeft: 5,
    paddingBottom: 15,
  },
  headerContainer: {
    position: 'absolute',
    flexDirection: 'row',
    zIndex: 1,
  },
});
