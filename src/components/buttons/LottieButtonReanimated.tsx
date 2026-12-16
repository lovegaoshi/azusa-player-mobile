import React, { useRef, useEffect } from 'react';
import { Pressable, Animated, Easing, ViewStyle } from 'react-native';
import LottieView, { AnimationObject } from 'lottie-react-native';

import { useNoxSetting } from '@stores/useApp';
import ShadowedElement from './ShadowedElement';

const clickedStatesMap = Array.from(new Array(10).keys()).map(curr =>
  Array.from(new Array(curr + 1).keys()).map(val => val / curr + 1),
);

interface Props<T> {
  src: AnimationObject;
  onPress: (clickState?: T) => void;
  strokes?: string[];
  size: number;
  clickState: T;
  clickStates: T[];
  clickedLottieProgress?: number[];
  duration?: number;
  accessibilityLabel?: string;
  style?: ViewStyle;
}

const AnimatedLottieView = Animated.createAnimatedComponent(LottieView);

const LottieButtonAnimated = <T,>({
  src,
  onPress,
  strokes = [],
  size,
  clickState,
  clickStates,
  clickedLottieProgress = clickedStatesMap[clickStates.length],
  duration = 340,
  accessibilityLabel,
  style,
}: Props<T>) => {
  const playerStyle = useNoxSetting(state => state.playerStyle);
  const managedState = useRef(clickState);
  const managedProgress = useRef(Math.max(0, clickStates.indexOf(clickState)));
  const animationProgress = useRef(
    new Animated.Value(clickedLottieProgress[managedProgress.current]),
  );

  const onPressBtn = () => {
    const nextProgress = managedProgress.current + 1;
    Animated.timing(animationProgress.current, {
      toValue: clickedLottieProgress[nextProgress],
      duration,
      easing: Easing.linear,
      useNativeDriver: false,
    }).start(() => {
      if (nextProgress >= clickedLottieProgress.length - 1) {
        animationProgress.current.setValue(0);
      }
    });
    managedProgress.current =
      nextProgress >= clickedLottieProgress.length - 1 ? 0 : nextProgress;
    managedState.current = clickStates[managedProgress.current];
    onPress(managedState.current);
  };

  useEffect(() => {
    if (clickState === managedState.current) return;
    managedProgress.current = Math.max(0, clickStates.indexOf(clickState));
    animationProgress.current.setValue(
      clickedLottieProgress[managedProgress.current],
    );
    managedState.current = clickState;
  }, [clickState]);

  return (
    <ShadowedElement
      style={{
        backgroundColor: playerStyle.customColors.btnBackgroundColor,
        width: size + 16,
        height: size + 16,
        borderRadius: size / 2 + 8,
        ...style,
      }}
    >
      <Pressable onPress={onPressBtn} accessibilityLabel={accessibilityLabel}>
        <AnimatedLottieView
          source={src}
          progress={animationProgress.current}
          style={{ width: size, height: size, marginLeft: 8, marginTop: 8 }}
          colorFilters={strokes.map(keypath => ({
            keypath,
            color: playerStyle.colors.primary,
          }))}
        />
      </Pressable>
    </ShadowedElement>
  );
};

export default LottieButtonAnimated;
