import React, { useEffect } from 'react';
import { View, Dimensions, BackHandler } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
  Easing,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import MiniControls from './MiniControls';
import { getArtworkMaxHeight, MinPlayerHeight } from './Constants';
import TrackAlbumArt from './Artwork';
import PlayerTopInfo from './PlayerTopInfo';
import { styles } from '../style';
import TrackInfo from './TrackInfo';
import PlayerControls from '../player/controls/PlayerProgressControls';
import Lrc from './Lrc';
import ProgressBar from './ProgressBar';
import { useNoxSetting } from '@stores/useApp';
import { useMiniplayerHeight } from '@contexts/MiniPlayerHeightContext';
import { startupMark } from '@utils/startupProfile';

const SnapToRatio = 0.15;

interface Props extends NoxComponent.NavigationProps2 {
  viewWidth?: number;
  draggingEnabled?: boolean;
}

export default function MiniplayerView({
  navigation,
  viewWidth,
  draggingEnabled = true,
}: Props) {
  startupMark('miniplayer_first_render');
  const [lrcVisible, setLrcVisible] = React.useState(false);
  const insets = useSafeAreaInsets();
  const dim = Dimensions.get('window');
  const width = viewWidth ?? dim.width;
  const height = dim.height + insets.top + insets.bottom;
  // When the artwork height is clamped (see Artwork.tsx), everything below
  // it shifts up by the clamped amount so it stays just under the artwork
  // instead of under where the full-height artwork would have ended. Zero
  // when unclamped (artworkMaxHeight === artworkBaseHeight).
  const artworkBaseHeight = width + insets.top;
  const artworkMaxHeight = getArtworkMaxHeight(dim.height, artworkBaseHeight);
  const artworkClampDelta = artworkBaseHeight - artworkMaxHeight;
  const miniplayerHeight = useMiniplayerHeight();
  const artworkOpacity = useSharedValue(1);
  const initHeight = useSharedValue(0);
  const expandCounter = useNoxSetting(state => state.expandCounter);

  const miniplayerVisibleCounter = useNoxSetting(
    state => state.miniplayerVisibleCounter,
  );
  const sliding = useNoxSetting(state => state.miniProgressSliding);

  const opacityVisible = useDerivedValue(() => {
    // Keyed off the (possibly clamped) artwork height rather than the full
    // width, so the controls/track info fade in as soon as the clamped
    // artwork is passed instead of waiting for the full-height point.
    // Identical to the original width-based values when unclamped, since
    // artworkMaxHeight - insets.top === width then.
    const artworkSize = artworkMaxHeight - insets.top;
    const opacityLevel = artworkSize + 50;
    if (miniplayerHeight.value > opacityLevel) {
      return Math.min(
        1,
        ((miniplayerHeight.value - opacityLevel) / (height - artworkSize)) * 2,
      );
    }
    return 0;
  });

  const lrcOpacity = useDerivedValue(() => 1 - artworkOpacity.value);

  const dragPlayerHeight = (translationY: number) => {
    'worklet';
    const newHeight = initHeight.value - translationY;
    miniplayerHeight.value = Math.max(0, Math.min(newHeight, height));
  };

  const transitionHeight = (toHeight: number, animation = true) => {
    'worklet';
    miniplayerHeight.value = animation
      ? withTiming(toHeight, {
          duration: 250,
          easing: Easing.out(Easing.exp),
        })
      : toHeight;
    artworkOpacity.value = withTiming(1);
  };

  const expand = (animation = true, toHeight = -1) => {
    'worklet';
    if (toHeight === -1) {
      toHeight = height;
    }
    transitionHeight(toHeight, animation);
    scheduleOnRN(setLrcVisible, false);
  };

  const collapse = (animation = true, toHeight = -1) => {
    'worklet';
    if (toHeight === -1) {
      toHeight = MinPlayerHeight;
    }
    transitionHeight(toHeight, animation);
    scheduleOnRN(setLrcVisible, false);
  };

  const hide = (animation = true) => {
    'worklet';
    transitionHeight(0, animation);
  };

  const show = (animation = true) => {
    'worklet';
    miniplayerHeight.value === 0 &&
      transitionHeight(MinPlayerHeight, animation);
  };

  const hideLrc = () => {
    setLrcVisible(false);
    artworkOpacity.value = withTiming(1, { duration: 100 });
  };

  const onArtworkPress = () => {
    if (artworkOpacity.value === 1) {
      artworkOpacity.value = withTiming(0, { duration: 100 }, () => {
        scheduleOnRN(setLrcVisible, true);
      });
      return;
    }
    if (artworkOpacity.value === 0) {
      return hideLrc();
    }
  };

  const snapPlayerHeight = (translationY: number) => {
    'worklet';
    if (miniplayerHeight.value < MinPlayerHeight * 0.7) {
      return hide();
    }
    if (translationY > height * SnapToRatio) {
      return collapse();
    }
    if (translationY < -height * SnapToRatio) {
      return expand();
    }
    miniplayerHeight.value = withTiming(initHeight.value, {
      duration: 250,
    });
    return;
  };

  const scrollDragGesture = usePanGesture({
    enabled: draggingEnabled && !(lrcVisible || sliding),
    activeOffsetY: [-5, 5],
    onActivate: () => (initHeight.value = miniplayerHeight.value),
    onUpdate: e => dragPlayerHeight(e.translationY),
    onDeactivate: e => snapPlayerHeight(e.translationY),
  });

  const animatedStyle = useAnimatedStyle(() => {
    return {
      height: miniplayerHeight.value,
      opacity: Math.min(1, miniplayerHeight.value / MinPlayerHeight),
    };
  });

  useEffect(() => {
    expand();
  }, [expandCounter]);

  useEffect(() => {
    show();
  }, [miniplayerVisibleCounter]);

  useEffect(() => {
    // Runs after commit, unlike the render-body mark above.
    startupMark('miniplayer_first_commit_effect');
    useNoxSetting.setState({ collapse, expand });
  }, []);

  useEffect(() => {
    if (!lrcVisible) return;

    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        hideLrc();
        return true;
      },
    );

    return () => subscription.remove();
  }, [lrcVisible]);

  return (
    <GestureDetector gesture={scrollDragGesture}>
      <Animated.View style={[{ width: '100%' }, animatedStyle]}>
        <View style={styles.rowView}>
          <PlayerTopInfo
            opacity={opacityVisible}
            collapse={collapse}
            navigation={navigation}
            draggingEnabled={draggingEnabled}
          />
          <TrackAlbumArt
            miniplayerHeight={miniplayerHeight}
            opacity={artworkOpacity}
            onPress={onArtworkPress}
            expand={expand}
            viewWidth={width}
            lrcVisible={lrcVisible}
          />
          <MiniControls miniplayerHeight={miniplayerHeight} expand={expand} />
        </View>
        <ProgressBar miniplayerHeight={miniplayerHeight} />
        <Lrc
          visible={lrcVisible}
          opacity={lrcOpacity}
          onPress={onArtworkPress}
        />
        <View style={{ height: insets.top }} />
        <TrackInfo
          opacity={opacityVisible}
          artworkOpacity={artworkOpacity}
          style={{ width: '100%', top: width + 33 - artworkClampDelta }}
        />
        <PlayerControls
          opacity={opacityVisible}
          style={{ width: '100%', top: width + 28 - artworkClampDelta }}
        />
      </Animated.View>
    </GestureDetector>
  );
}
