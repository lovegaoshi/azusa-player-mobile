import { Dimensions } from 'react-native';
import Animated, {
  interpolate,
  SharedValue,
  useAnimatedStyle,
  useDerivedValue,
} from 'react-native-reanimated';
import { useEffect, useState } from 'react';
import { Image, useImage } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GestureDetector, useTapGesture } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';

import { useTrackStore } from '@hooks/useActiveTrack';
import { getArtworkMaxHeight, MinPlayerHeight } from './Constants';
import { useNoxSetting } from '@stores/useApp';
import { songResolveArtwork } from '@utils/mediafetch/resolveURL';
import logger from 'utils/logger';
import HorizontalCarousel, {
  type CarouselImageSource,
} from '@components/commonui/HorizontalCarousel';
import { performSkipToNext, performSkipToPrevious } from '@hooks/useTPControls';
import { playNextSong } from '@stores/playingList';
import { styles } from '../style';
import ArtworkSeekZones from './ArtworkSeekZones';

const AnimatedExpoImage = Animated.createAnimatedComponent(Image);

interface Props extends NoxComponent.MiniplayerProps {
  opacity: SharedValue<number>;
  onPress: () => void;
  expand: () => void;
  viewWidth?: number;
  lrcVisible: boolean;
}

export default function MiniplayerArtwork({
  miniplayerHeight,
  opacity,
  onPress,
  expand,
  viewWidth,
  lrcVisible,
}: Props) {
  const track = useTrackStore(s => s.track);
  const [trackCarousel, setTrackCarousel] = useState<CarouselImageSource[]>([]);
  const playerSetting = useNoxSetting(state => state.playerSetting);
  const [albumArt, setAlbumArt] = useState<string | void>();
  const dim = Dimensions.get('window');
  const width = viewWidth ?? dim.width;
  const insets = useSafeAreaInsets();
  // Height cap for the artwork; the width cap stays at the full view width.
  // Equals the base height when the screen is tall enough (no clamp).
  const artworkBaseHeight = width + insets.top;
  const artworkMaxHeight = getArtworkMaxHeight(dim.height, artworkBaseHeight);
  const imgURI = playerSetting.hideCoverInMobile ? '' : (albumArt ?? '');
  const img = useImage(imgURI, {
    maxHeight:
      playerSetting.artworkRes === 0 ? undefined : playerSetting.artworkRes,
    maxWidth:
      playerSetting.artworkRes === 0 ? undefined : playerSetting.artworkRes,
    onError: () =>
      logger.warn(`[artwork] failed to load ${track?.mediaId} artwork`),
  });

  const artworkWidth = useDerivedValue(() => {
    return Math.min(
      Math.max(miniplayerHeight.value, MinPlayerHeight) - 15,
      width,
    );
  });

  const artworkOpacity = useDerivedValue(() => {
    if (!track?.song?.MVHide || !track?.song?.backgroundOverride) {
      return opacity.value;
    }
    return interpolate(
      artworkWidth.value,
      [MinPlayerHeight - 15, width],
      [opacity.value, 0],
    );
  });

  const imageOpacityStyle = useAnimatedStyle(() => ({
    opacity: artworkOpacity.value,
  }));

  const artworkScale = useDerivedValue(() => {
    return artworkWidth.value / width;
  });

  // Vertical scale of the artwork container: follows the width scale until
  // the scaled height reaches maxHeight, then stays capped while the width
  // keeps growing to the full view width. Equals artworkScale when
  // unclamped. Deliberately transform-only (no animated layout height):
  // animating height relayouts the image every drag frame and it flashes.
  const artworkScaleY = useDerivedValue(() => {
    return Math.min(artworkScale.value, artworkMaxHeight / artworkBaseHeight);
  });

  const expandDiff = useDerivedValue(
    () => miniplayerHeight.value - MinPlayerHeight,
  );

  const borderRadius = useDerivedValue(() => {
    /**
    round until miniplayerHeight > width:
    if (miniplayerHeight.value < width) return 40;
    return Math.max(0, 40 - (miniplayerHeight.value - width) / 4);
     */
    return interpolate(
      width + MinPlayerHeight - miniplayerHeight.value,
      [0, width],
      [0, 30],
    );
  });

  // The width-based term anchors the artwork's top while it grows. Under a
  // height clamp the container is scaled by artworkScaleY instead of
  // artworkScale about its centre, which lowers its top by
  // baseHeight * (artworkScale - artworkScaleY) / 2 compared to the
  // unclamped position. Subtracting that offset keeps the top on exactly
  // its unclamped trajectory for every miniplayerHeight. The offset is 0
  // while unclamped.
  const artworkTranslateY = useDerivedValue(() => {
    const heightClampOffset =
      (artworkBaseHeight * (artworkScaleY.value - artworkScale.value)) / 2;
    return (
      Math.min(
        95,
        32 + (Math.max(0, expandDiff.value) - width - insets.top * 3) / 2,
      ) + heightClampOffset
    );
  });
  const artworkTranslateX = useDerivedValue(() => {
    const halfTranslation = (artworkWidth.value - width) / 2;
    if (expandDiff.value < 6) {
      return 5 - Math.max(0, expandDiff.value) + halfTranslation;
    }
    return halfTranslation;
  });

  const animatedStyle = useAnimatedStyle(() => {
    return {
      transform: [
        { translateX: artworkTranslateX.value },
        { translateY: artworkTranslateY.value },
        { scaleX: artworkScale.value },
        { scaleY: artworkScaleY.value },
      ],
      borderRadius: borderRadius.value,
    };
  });

  // Counteracts the container's capped scaleY on the image content alone,
  // so the image is cropped by the container's overflow: 'hidden' into the
  // wide banner instead of being squashed vertically. (The seek zones stay
  // outside this wrapper so their hit area remains the banner bounds.)
  const artworkContentStyle = useAnimatedStyle(() => ({
    transform: [{ scaleY: artworkScale.value / artworkScaleY.value }],
  }));

  const onImagePress = () => {
    if (miniplayerHeight.value === MinPlayerHeight) {
      return expand();
    }
    if (artworkScale.value >= 1 && !lrcVisible) {
      return onPress();
    }
  };

  // RNGH tap instead of TouchableWithoutFeedback: the RN touchable becomes
  // the responder for the whole artwork and swallows touches before the
  // long-press seek zones (ArtworkSeekZones) can recognize. Keeping the
  // press as a gesture too means a quick tap fires onImagePress while a
  // hold lets the zones' long press win the race.
  const artworkTapGesture = useTapGesture({
    onActivate: () => {
      scheduleOnRN(onImagePress);
    },
  });

  const refreshImageCarousel = async () => {
    const [uri0, uri1, uri2] = await Promise.all([
      songResolveArtwork(playNextSong(-1, false)),
      playerSetting.hideCoverInMobile ? '' : songResolveArtwork(track?.song),
      songResolveArtwork(playNextSong(1, false)),
    ]);
    setTrackCarousel([
      { uri: uri0 ?? '' },
      { uri: uri1 ?? '' },
      { uri: uri2 ?? '' },
    ]);
  };

  useEffect(() => {
    songResolveArtwork(track?.song)
      ?.then(setAlbumArt)
      .catch(() => setAlbumArt(''));
  }, [track]);

  useEffect(() => {
    playerSetting.artworkCarousel && refreshImageCarousel();
  }, [track, playerSetting.artworkCarousel]);

  return (
    <GestureDetector gesture={artworkTapGesture}>
      <Animated.View
        style={[
          {
            width,
            marginTop: insets.top,
            height: width + insets.top,
            position: 'absolute',
            overflow: 'hidden',
            zIndex: 1,
          },
          animatedStyle,
        ]}
      >
        <Animated.View style={[styles.flex, artworkContentStyle]}>
          {playerSetting.artworkCarousel ? (
            <HorizontalCarousel
              images={trackCarousel}
              imgStyle={{ width, height: width + 50 }}
              paddingVertical={50}
              callback={i =>
                i === -1 ? performSkipToNext() : performSkipToPrevious()
              }
              active={track !== undefined && !lrcVisible}
              opacity={artworkOpacity}
            />
          ) : (
            !playerSetting.hideCoverInMobile && (
              <AnimatedExpoImage
                style={[styles.flex, imageOpacityStyle]}
                source={img}
                transition={500}
              />
            )
          )}
        </Animated.View>
        <ArtworkSeekZones
          width={width}
          artworkScale={artworkScale}
          enabled={!playerSetting.artworkCarousel}
        />
      </Animated.View>
    </GestureDetector>
  );
}
