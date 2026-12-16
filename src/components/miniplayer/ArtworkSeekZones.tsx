import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import {
  GestureDetector,
  useLongPressGesture,
} from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import TrackPlayer from 'react-native-track-player';
import LottieView from 'lottie-react-native';

import { TPSeek } from '@stores/RNObserverStore';
import logger from '@utils/Logger';
import { NativeText as Text } from '@components/commonui/ScaledText';

// Hold-to-seek zones on the left/right thirds of the expanded artwork.
// Long-pressing a zone nudges +/-SEEK_STEP_SECONDS immediately, then keeps
// ticking every SEEK_TICK_MS while the finger is held, clamped to the
// track. Each tick refreshes the ripple + rewind/fast-forward flash and
// the accumulated label. The centre third is untouched and keeps the
// artwork's existing tap behaviour.
const SEEK_STEP_SECONDS = 5;
const SEEK_TICK_MS = 500;
const SEEK_LONG_PRESS_MS = 400;
const SEEK_RIPPLE_SIZE = 140;
const SEEK_ICON_SIZE = 64;
const SEEK_ICON_BOX = 96;

type SeekSide = 'left' | 'right';

interface SeekHold {
  side: SeekSide;
  /** Seek target in seconds, accumulated locally from the position read
   *  at hold start so ticks don't compound async getProgress lag. */
  target: number;
  duration: number;
  ticks: number;
  interval: ReturnType<typeof setInterval> | null;
}

interface Props {
  /** Artwork width (the zones are thirds of it). */
  width: number;
  /** Artwork scale shared value; zones only go live at scale >= ~1. */
  artworkScale: SharedValue<number>;
  /** Caller gate, e.g. disabled while the artwork carousel is on. */
  enabled?: boolean;
}

export default function ArtworkSeekZones({
  width,
  artworkScale,
  enabled = true,
}: Props) {
  // Zones are only live once the artwork is fully expanded (scale === 1);
  // while collapsed, touches must keep expanding the player as before.
  const [artworkExpanded, setArtworkExpanded] = useState(false);
  useAnimatedReaction(
    () => artworkScale.value >= 0.999,
    (expanded, prev) => {
      if (expanded !== prev) {
        scheduleOnRN(setArtworkExpanded, expanded);
      }
    },
  );

  const [seekFlash, setSeekFlash] = useState<{
    side: SeekSide;
    amount: number;
    counter: number;
  }>({ side: 'left', amount: 0, counter: 0 });
  const seekRippleScale = useSharedValue(0);
  const seekRippleOpacity = useSharedValue(0);
  const seekIconOpacity = useSharedValue(0);
  const seekLottieRef = useRef<LottieView>(null);
  const holdRef = useRef<SeekHold | null>(null);
  // Side owning the hold, set synchronously at hold start (even while
  // TrackPlayer.getProgress is still resolving) so a finalize from the
  // other zone can't cancel it.
  const pendingSideRef = useRef<SeekSide | null>(null);
  // Invalidates an in-flight startHold when the finger lifts (or the
  // component unmounts) before TrackPlayer.getProgress resolves.
  const sessionRef = useRef(0);

  useEffect(() => {
    if (seekFlash.counter === 0) return;
    seekRippleScale.value = 0.4;
    seekRippleOpacity.value = 0.4;
    seekRippleScale.value = withTiming(1.6, { duration: 450 });
    seekRippleOpacity.value = withTiming(0, { duration: 450 });
    seekIconOpacity.value = 1;
    seekIconOpacity.value = withTiming(0, { duration: 800 });
    seekLottieRef.current?.play();
  }, [seekFlash]);

  useEffect(
    () => () => {
      const hold = holdRef.current;
      if (hold?.interval) {
        clearInterval(hold.interval);
      }
      holdRef.current = null;
      pendingSideRef.current = null;
      sessionRef.current += 1;
    },
    [],
  );

  const tick = () => {
    const hold = holdRef.current;
    if (!hold) return;
    const delta = hold.side === 'left' ? -SEEK_STEP_SECONDS : SEEK_STEP_SECONDS;
    const next = Math.min(hold.duration, Math.max(0, hold.target + delta));
    if (next === hold.target) return;
    hold.target = next;
    hold.ticks += 1;
    TPSeek(next);
    setSeekFlash(cur => ({
      side: hold.side,
      amount: hold.ticks * SEEK_STEP_SECONDS,
      counter: cur.counter + 1,
    }));
  };

  // onFinalize also fires for failed/quick taps, so only the zone that
  // owns the hold (or a pending start) may stop it.
  const stopHold = (side: SeekSide) => {
    if (pendingSideRef.current !== side) return;
    pendingSideRef.current = null;
    sessionRef.current += 1;
    const hold = holdRef.current;
    if (!hold) return;
    if (hold.interval) {
      clearInterval(hold.interval);
    }
    holdRef.current = null;
    logger.debug(
      `[ArtworkSeek] hold ${hold.side} released after ${hold.ticks} tick(s) at ${hold.target.toFixed(1)}s`,
    );
  };

  const startHold = async (side: SeekSide) => {
    if (holdRef.current || pendingSideRef.current) return;
    pendingSideRef.current = side;
    const session = ++sessionRef.current;
    const { position, duration } = await TrackPlayer.getProgress();
    if (session !== sessionRef.current) return;
    if (!duration || duration <= 0) {
      pendingSideRef.current = null;
      logger.debug('[ArtworkSeek] no duration (live stream?), ignoring hold');
      return;
    }
    const hold: SeekHold = {
      side,
      target: Math.min(Math.max(position, 0), duration),
      duration,
      ticks: 0,
      interval: null,
    };
    holdRef.current = hold;
    logger.debug(
      `[ArtworkSeek] hold ${side} started at ${hold.target.toFixed(1)}s / ${duration.toFixed(1)}s`,
    );
    tick();
    hold.interval = setInterval(tick, SEEK_TICK_MS);
  };

  const zonesEnabled = enabled && artworkExpanded;
  const leftHoldGesture = useLongPressGesture({
    enabled: zonesEnabled,
    minDuration: SEEK_LONG_PRESS_MS,
    maxDistance: 24,
    onActivate: () => {
      scheduleOnRN(startHold, 'left');
    },
    onFinalize: () => {
      scheduleOnRN(stopHold, 'left');
    },
  });
  const rightHoldGesture = useLongPressGesture({
    enabled: zonesEnabled,
    minDuration: SEEK_LONG_PRESS_MS,
    maxDistance: 24,
    onActivate: () => {
      scheduleOnRN(startHold, 'right');
    },
    onFinalize: () => {
      scheduleOnRN(stopHold, 'right');
    },
  });

  const seekRippleAnimatedStyle = useAnimatedStyle(() => ({
    opacity: seekRippleOpacity.value,
    transform: [{ scale: seekRippleScale.value }],
  }));

  const seekIconAnimatedStyle = useAnimatedStyle(() => ({
    opacity: seekIconOpacity.value,
  }));

  // Flash centred in the held zone: rewind on the left third,
  // fast-forward on the right third.
  const flashLeft = seekFlash.side === 'left' ? width / 6 : (width * 5) / 6;

  return (
    <>
      {zonesEnabled && (
        <>
          <GestureDetector gesture={leftHoldGesture}>
            <View style={[styles.seekZone, { left: 0, width: width / 3 }]} />
          </GestureDetector>
          <GestureDetector gesture={rightHoldGesture}>
            <View style={[styles.seekZone, { right: 0, width: width / 3 }]} />
          </GestureDetector>
        </>
      )}
      <View pointerEvents="none" style={styles.seekOverlay}>
        <Animated.View
          style={[
            styles.seekRipple,
            { left: flashLeft },
            seekRippleAnimatedStyle,
          ]}
        />
        <Animated.View
          style={[
            styles.seekIconBox,
            { left: flashLeft },
            seekIconAnimatedStyle,
          ]}
        >
          <LottieView
            key={`${seekFlash.side}-${seekFlash.counter}`}
            ref={seekLottieRef}
            source={
              seekFlash.side === 'left'
                ? require('@assets/lottie/rewind-5.json')
                : require('@assets/lottie/fast-forward-5.json')
            }
            style={{ width: SEEK_ICON_SIZE, height: SEEK_ICON_SIZE }}
            colorFilters={[
              { keypath: 'Arrow', color: '#FFFFFF' },
              { keypath: '5', color: '#FFFFFF' },
            ]}
            loop={false}
            autoPlay={false}
          />
          <Text style={styles.seekLabel}>
            {seekFlash.side === 'left' ? '-' : '+'}
            {seekFlash.amount}s
          </Text>
        </Animated.View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  seekZone: {
    position: 'absolute',
    top: 0,
    bottom: 0,
  },
  seekOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
  },
  seekRipple: {
    position: 'absolute',
    top: '50%',
    marginTop: -SEEK_RIPPLE_SIZE / 2,
    marginLeft: -SEEK_RIPPLE_SIZE / 2,
    width: SEEK_RIPPLE_SIZE,
    height: SEEK_RIPPLE_SIZE,
    borderRadius: SEEK_RIPPLE_SIZE / 2,
    backgroundColor: '#FFFFFF',
  },
  seekIconBox: {
    position: 'absolute',
    top: '50%',
    marginTop: -SEEK_ICON_SIZE / 2,
    marginLeft: -SEEK_ICON_BOX / 2,
    width: SEEK_ICON_BOX,
    alignItems: 'center',
  },
  seekLabel: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: 'bold',
    textAlign: 'center',
    textShadowColor: 'rgba(0, 0, 0, 0.6)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
});
