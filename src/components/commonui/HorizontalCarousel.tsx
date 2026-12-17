import { View, ImageStyle } from 'react-native';
import Animated, {
  SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useEffect, useState } from 'react';
import { Image, type ImageProps } from 'expo-image';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';

const AnimatedExpoImage = Animated.createAnimatedComponent(Image);

const incIndex = (index: number, len: number, next = true) => {
  'worklet';
  const nextIndex = index + (next ? 1 : -1);
  if (nextIndex >= len) {
    return 0;
  }
  if (nextIndex < 0) {
    return len - 1;
  }
  return nextIndex;
};

export type CarouselImageSource = ImageProps['source'];

interface Props {
  images: CarouselImageSource[];
  getImgSource?: (i: number, arr: CarouselImageSource[]) => CarouselImageSource;
  imgStyle?: ImageStyle;
  paddingVertical?: number;
  callback?: (direction: number, prevIndex: number) => void;
  active?: boolean;
  throttle?: boolean;
  opacity?: SharedValue<number>;
}

/**
 * carousel is made up by 3 animated.View;
 * carouselIndex tracks which one is active
 */
export default function HorizontalCarousel({
  images,
  getImgSource,
  imgStyle,
  paddingVertical = 0,
  callback = () => undefined,
  active = true,
  throttle = true,
  opacity,
}: Props) {
  // this number is contrained to 0, 1, 2
  const carouselIndex = useSharedValue(1);
  const [mImages, setMImages] = useState(images);
  const [throttling, setThrottling] = useState(false);

  const imgWidth = (imgStyle?.width as number) + paddingVertical;
  const activeCarouselX = useSharedValue(0);
  const activeCarouselTX = useSharedValue(0);
  const carouselXs = useSharedValue([-imgWidth, 0, imgWidth]);
  const [activeHiddenState, setActiveHiddenState] = useState(false);
  const fallbackOpacity = useSharedValue(1);
  const artworkOpacity = opacity ?? fallbackOpacity;
  const actualArtworkOpacity = useDerivedValue(() =>
    activeHiddenState || throttling ? 1 : artworkOpacity.value,
  );

  // HACK: opacity === 0 stops rendering the component, disabling the gesture. this is applicable to both
  // setting opacity to Animated.view in the parent component or the refactored, applied to AnimatedExpoImage.
  // the hack is thus react to opacity and hack the source to be null when opacity === 0, but then set the
  // actual opacity = 1; this way the empty image component with the given imgStyle can still react to gestures
  useAnimatedReaction(
    () => artworkOpacity.value,
    curr => {
      !throttling && scheduleOnRN(setActiveHiddenState, curr === 0);
    },
  );

  const resolveImgSource = (i: number, arr = images) => {
    if (i === carouselIndex.value && activeHiddenState) {
      return null;
    }
    if (getImgSource) {
      return getImgSource(i, arr);
    }
    return arr[i];
  };

  const toggleThrottle = (to = true) => {
    if (throttle) {
      setThrottling(to);
    }
  };

  const snapToCarousel = () => {
    'worklet';
    if (Math.abs(activeCarouselTX.value) > imgWidth * 0.2) {
      const direction = Math.sign(activeCarouselTX.value);
      const prevIndex = incIndex(carouselIndex.value, 3, direction === 1);
      carouselIndex.value = incIndex(carouselIndex.value, 3, direction === -1);
      activeCarouselTX.value = withTiming(
        imgWidth * direction,
        { duration: 100 },
        () => {
          activeCarouselX.value += activeCarouselTX.value;
          activeCarouselTX.value = 0;
          carouselXs.modify(v => {
            v[prevIndex] = v[carouselIndex.value] - imgWidth * direction;
            return v;
          });
          scheduleOnRN(callback, direction, prevIndex);
          scheduleOnRN(toggleThrottle, true);
          scheduleOnRN(setActiveHiddenState, false);
        },
      );
      return;
    }
    activeCarouselTX.value = withTiming(0, { duration: 100 });
  };

  const scrollDragGesture = usePanGesture({
    enabled: active && !throttling,
    // swipe left and right
    activeOffsetX: [-5, 5],
    failOffsetY: [-5, 5],
    onUpdate: e => {
      activeCarouselTX.value = e.translationX;
    },
    onDeactivate: snapToCarousel,
  });

  const carousel1Style = useAnimatedStyle(() => ({
    transform: [
      {
        translateX:
          activeCarouselX.value + activeCarouselTX.value + carouselXs.value[0],
      },
    ],
    position: 'absolute',
    opacity: carouselIndex.value === 0 ? actualArtworkOpacity.value : 1,
  }));
  const carousel2Style = useAnimatedStyle(() => ({
    transform: [
      {
        translateX:
          activeCarouselX.value + activeCarouselTX.value + carouselXs.value[1],
      },
    ],
    position: 'absolute',
    opacity: carouselIndex.value === 1 ? actualArtworkOpacity.value : 1,
  }));
  const carousel3Style = useAnimatedStyle(() => ({
    transform: [
      {
        translateX:
          activeCarouselX.value + activeCarouselTX.value + carouselXs.value[2],
      },
    ],
    position: 'absolute',
    opacity: carouselIndex.value === 2 ? actualArtworkOpacity.value : 1,
  }));

  useEffect(() => {
    const newImages: CarouselImageSource[] = [];
    newImages[carouselIndex.value] = images[1];
    newImages[incIndex(carouselIndex.value, 3)] = images[2];
    newImages[incIndex(carouselIndex.value, 3, false)] = images[0];
    setMImages(newImages);
    toggleThrottle(false);
  }, [images]);

  return (
    <GestureDetector gesture={scrollDragGesture}>
      <View>
        <AnimatedExpoImage
          style={[imgStyle, carousel1Style]}
          source={resolveImgSource(0, mImages)}
        />
        <AnimatedExpoImage
          style={[imgStyle, carousel2Style]}
          source={resolveImgSource(1, mImages)}
        />
        <AnimatedExpoImage
          style={[imgStyle, carousel3Style]}
          source={resolveImgSource(2, mImages)}
        />
      </View>
    </GestureDetector>
  );
}
