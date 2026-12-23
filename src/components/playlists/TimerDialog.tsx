import React, { memo, useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, Text as RNText } from 'react-native';
import { IconButton, Dialog, Portal } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  Extrapolation,
  interpolate,
  SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { colord } from 'colord';

import useTimer from './useTimerRN';
import { useNoxSetting } from '@stores/useApp';
import useDialogBackHandler from '@hooks/useDialogBackHandler';

interface Props {
  visible: boolean;
  onClose?: () => void;
}

const VISIBLE_COUNT = 5;
/**
 * Rows rendered around the centre. The viewport shows ±2 rows; rendering
 * ±4 (9 rows, vs. the full 60/100) keeps the scroll worklet count tiny
 * while leaving headroom for the window to lag a frame behind a fling.
 * Rows at |offset| >= 3 are fully faded, so window shifts never pop.
 */
const WINDOW_RADIUS = 4;
const MAX_MINUTES = 99;
const MAX_SECONDS = 59;
/** Seconds of finger travel projected past release, for wheel fling. */
const FLING_PROJECTION_SEC = 0.18;

const clamp = (value: number, min: number, max: number) => {
  'worklet';
  return Math.min(max, Math.max(min, value));
};

const pad2 = (value: number) => String(value).padStart(2, '0');

interface WheelItemProps {
  value: number;
  /** Fractional wheel position (the centred value when settled). */
  scroll: SharedValue<number>;
  itemHeight: number;
  /** Y of the centre row; the item is laid out there and translated. */
  centreOffset: number;
  fontSize: number;
  color: string;
}

/**
 * One row of the wheel, absolutely positioned at the centre and moved by
 * `(value - scroll) * itemHeight`. The outer view only translates; the
 * inner view carries the drum effect — distance from the centre shrinks,
 * fades and tilts the row (rotateX) like a physical picker wheel.
 * Memoised: when the render window shifts, persisting rows skip render.
 */
const WheelItem = memo(function WheelItem({
  value,
  scroll,
  itemHeight,
  centreOffset,
  fontSize,
  color,
}: WheelItemProps) {
  const translateStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (value - scroll.value) * itemHeight }],
  }));

  const style = useAnimatedStyle(() => {
    const distance = scroll.value - value;
    const absDistance = Math.abs(distance);
    return {
      opacity: interpolate(
        absDistance,
        [0, 1, 2, 3],
        [1, 0.45, 0.12, 0],
        Extrapolation.CLAMP,
      ),
      transform: [
        { perspective: 1200 },
        {
          rotateX: `${interpolate(
            distance,
            [-3, 3],
            [45, -45],
            Extrapolation.CLAMP,
          )}deg`,
        },
        {
          scale: interpolate(
            absDistance,
            [0, 1, 2, 3],
            [1, 0.82, 0.66, 0.55],
            Extrapolation.CLAMP,
          ),
        },
      ],
    };
  });

  return (
    <Animated.View
      style={[
        styles.wheelItemOuter,
        { top: centreOffset, height: itemHeight },
        translateStyle,
      ]}
    >
      <Animated.View style={[styles.wheelItem, style]}>
        {/* RNText (not PaperText) so the capped font scale above is not applied twice. */}
        <RNText
          style={[
            styles.wheelItemText,
            { fontSize, lineHeight: itemHeight, color },
          ]}
        >
          {pad2(value)}
        </RNText>
      </Animated.View>
    </Animated.View>
  );
});

interface WheelPickerProps {
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  /** Locked while the countdown is running (the wheel then only rolls). */
  disabled?: boolean;
  itemHeight: number;
  fontSize: number;
  textColor: string;
  highlightColor: string;
  highlightBorderColor: string;
  accessibilityLabel: string;
}

/**
 * Vertical picker wheel.
 *
 * Editing: drag to spin (with rubber-banding at the ends), release with
 * a fling to snap to the nearest value with a spring.
 *
 * Countdown: `value` ticks down once per second from the timer store;
 * each tick animates the wheel one row, so the new number drops in from
 * the top (rolling down) — including the minutes wheel on a `:00` borrow.
 */
function WheelPicker({
  value,
  min,
  max,
  onChange,
  disabled = false,
  itemHeight,
  fontSize,
  textColor,
  highlightColor,
  highlightBorderColor,
  accessibilityLabel,
}: WheelPickerProps) {
  const scroll = useSharedValue(clamp(value, min, max));
  const dragStart = useSharedValue(0);
  const dragging = useSharedValue(false);

  const wheelHeight = itemHeight * VISIBLE_COUNT;
  const centreOffset = ((VISIBLE_COUNT - 1) / 2) * itemHeight;

  // Only the rows near the centre are mounted (see WINDOW_RADIUS). The
  // window follows the rounded scroll position, updated from the UI
  // thread whenever it crosses into a new row — at most once per row
  // scrolled, and local to this component (no dialog-wide re-render).
  const [centre, setCentre] = useState(() =>
    clamp(Math.round(value), min, max),
  );
  useAnimatedReaction(
    () => clamp(Math.round(scroll.value), min, max),
    (cur, prev) => {
      if (cur !== prev) {
        scheduleOnRN(setCentre, cur);
      }
    },
  );
  const windowValues = useMemo(() => {
    const from = clamp(centre - WINDOW_RADIUS, min, max);
    const to = clamp(centre + WINDOW_RADIUS, min, max);
    return Array.from({ length: to - from + 1 }, (_, i) => from + i);
  }, [centre, min, max]);

  // External changes (countdown ticks, restart, presets) roll the wheel
  // to the new value. Single steps get a slow "drop" so every second of
  // the countdown is readable; big jumps (restart) roll faster.
  useEffect(() => {
    if (dragging.value) {
      return;
    }
    const target = clamp(value, min, max);
    const distance = Math.abs(target - scroll.value);
    if (distance < 0.001) {
      return;
    }
    scroll.value = withTiming(target, {
      duration: distance <= 1 ? 520 : Math.min(900, 300 + distance * 25),
      easing: Easing.out(Easing.cubic),
    });
  }, [value, min, max, scroll, dragging]);

  const select = (target: number) => {
    'worklet';
    scroll.value = withSpring(target, {
      damping: 20,
      stiffness: 180,
      mass: 0.7,
      overshootClamping: true,
    });
    scheduleOnRN(onChange, target);
  };

  const commit = (target: number) => {
    scroll.value = withSpring(target, {
      damping: 20,
      stiffness: 180,
      mass: 0.7,
      overshootClamping: true,
    });
    onChange(target);
  };

  const panGesture = usePanGesture({
    enabled: !disabled,
    activeOffsetY: [-8, 8],
    failOffsetX: [-16, 16],
    onBegin: () => {
      cancelAnimation(scroll);
      dragging.value = true;
      dragStart.value = scroll.value;
    },
    onUpdate: e => {
      const raw = dragStart.value - e.translationY / itemHeight;
      // Rubber-band past the ends so the wheel feels like it resists.
      scroll.value =
        raw < min
          ? min - (min - raw) * 0.4
          : raw > max
            ? max + (raw - max) * 0.4
            : raw;
    },
    onDeactivate: e => {
      dragging.value = false;
      // Project the release velocity so a fling spins several rows.
      const projected =
        scroll.value - (e.velocityY * FLING_PROJECTION_SEC) / itemHeight;
      select(clamp(Math.round(projected), min, max));
    },
  });

  return (
    <GestureDetector gesture={panGesture}>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={accessibilityLabel}
        accessibilityValue={{ text: pad2(clamp(value, min, max)) }}
        onAccessibilityAction={e => {
          if (disabled) {
            return;
          }
          if (e.nativeEvent.actionName === 'increment') {
            commit(clamp(value + 1, min, max));
          } else if (e.nativeEvent.actionName === 'decrement') {
            commit(clamp(value - 1, min, max));
          }
        }}
        style={[styles.wheelContainer, { height: wheelHeight }]}
      >
        <View
          style={[
            styles.highlight,
            {
              top: centreOffset,
              height: itemHeight,
              backgroundColor: highlightColor,
              borderColor: highlightBorderColor,
            },
          ]}
        />
        {windowValues.map(v => (
          <WheelItem
            key={v}
            value={v}
            scroll={scroll}
            itemHeight={itemHeight}
            centreOffset={centreOffset}
            fontSize={fontSize}
            color={textColor}
          />
        ))}
      </View>
    </GestureDetector>
  );
}

const TimerDialog = ({ visible, onClose = () => undefined }: Props) => {
  const { t } = useTranslation();
  const playerStyle = useNoxSetting(state => state.playerStyle);
  const playerSetting = useNoxSetting(state => state.playerSetting);
  const {
    minutes,
    seconds,
    startTimer,
    setMinutes,
    setSeconds,
    pauseAtTrackEnd,
    setPauseAtTrackEnd,
    awaitingTrackEnd,
    timerRestart,
    timerStart,
    timerPause,
  } = useTimer();

  const handleClose = () => {
    onClose();
  };

  useDialogBackHandler(visible, handleClose);

  // Keep the wheel's hit/line height in step with the app font scale,
  // capped so a supersized font doesn't blow the dialog off-screen.
  const fontScale = clamp(playerSetting.fontScale ?? 1, 0.8, 1.4);
  const itemHeight = 48 * fontScale;
  const fontSize = 30 * fontScale;
  const wheelHeight = itemHeight * VISIBLE_COUNT;

  const accent = playerStyle.colors.primary;
  const textColor = playerStyle.colors.onSurface ?? accent;
  const highlightColor = colord(accent).alpha(0.14).toRgbString();
  const highlightBorderColor = colord(accent).alpha(0.4).toRgbString();

  const isZero = minutes === 0 && seconds === 0;

  // The colon pulses while counting down (or parked at 00:00 awaiting
  // track end), steady otherwise.
  const counting = startTimer || awaitingTrackEnd;
  const colonOpacity = useSharedValue(1);
  useEffect(() => {
    if (counting) {
      colonOpacity.value = withRepeat(
        withTiming(0.25, { duration: 500, easing: Easing.inOut(Easing.ease) }),
        -1,
        true,
      );
    } else {
      cancelAnimation(colonOpacity);
      colonOpacity.value = withTiming(1, { duration: 200 });
    }
  }, [counting, colonOpacity]);
  const colonStyle = useAnimatedStyle(() => ({
    opacity: colonOpacity.value,
  }));

  // Toggling off while parked consumes the pending timer (see useTimer)
  // and pauses immediately instead of waiting for track end.
  const togglePauseAtTrackEnd = () => setPauseAtTrackEnd(!pauseAtTrackEnd);

  const pickerProps = {
    // Locked while counting and while parked at 00:00 awaiting track end.
    disabled: counting,
    itemHeight,
    fontSize,
    textColor,
    highlightColor,
    highlightBorderColor,
  };

  return (
    <Dialog visible={visible} onDismiss={handleClose} style={styles.dialog}>
      <Dialog.Title style={styles.dialogTitle}>
        {t('SleepTimer.Title')}
      </Dialog.Title>
      <Dialog.Content>
        <View style={styles.pickerContainer}>
          <View style={styles.pickerColumn}>
            <WheelPicker
              {...pickerProps}
              value={minutes}
              min={0}
              max={MAX_MINUTES}
              onChange={setMinutes}
              accessibilityLabel={t('SleepTimer.Minutes')}
            />
          </View>
          <View style={[styles.separator, { height: wheelHeight }]}>
            <Animated.Text
              style={[
                colonStyle,
                { color: textColor, fontSize, fontWeight: '600' },
              ]}
            >
              :
            </Animated.Text>
          </View>
          <View style={styles.pickerColumn}>
            <WheelPicker
              {...pickerProps}
              value={seconds}
              min={0}
              max={MAX_SECONDS}
              onChange={setSeconds}
              accessibilityLabel={t('SleepTimer.Seconds')}
            />
          </View>
        </View>
        <View style={styles.buttonsContainer}>
          <IconButton
            icon={startTimer ? 'pause' : 'play'}
            iconColor={textColor}
            disabled={isZero}
            onPress={() => {
              // eslint-disable-next-line no-unused-expressions
              startTimer ? timerPause() : timerStart();
            }}
            size={30}
          />
          <IconButton
            size={30}
            icon="refresh"
            iconColor={textColor}
            onPress={() => timerRestart()}
          />
          <IconButton
            size={30}
            icon={pauseAtTrackEnd ? 'timer-music' : 'timer-music-outline'}
            iconColor={textColor}
            onPress={togglePauseAtTrackEnd}
          />
        </View>
      </Dialog.Content>
    </Dialog>
  );
};

export default function TimerDialogPortal(p: Props) {
  return (
    <Portal>
      <TimerDialog {...p} />
    </Portal>
  );
}

const styles = StyleSheet.create({
  dialog: {
    width: '82%',
    maxWidth: 360,
    alignSelf: 'center',
  },
  dialogTitle: {
    textAlign: 'center',
  },
  pickerContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'flex-start',
  },
  pickerColumn: {
    alignItems: 'center',
  },
  separator: {
    justifyContent: 'center',
    paddingHorizontal: 2,
  },
  wheelContainer: {
    width: 88,
    overflow: 'hidden',
  },
  wheelItemOuter: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
  wheelItem: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  wheelItemText: {
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
  },
  highlight: {
    position: 'absolute',
    left: 4,
    right: 4,
    borderRadius: 12,
    borderWidth: 1,
  },
  buttonsContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 8,
  },
  pauseAtTrackEndRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
  },
  pauseAtTrackEndLabelPressable: {
    flexShrink: 1,
    paddingVertical: 8,
  },
  pauseAtTrackEndLabel: {
    flexShrink: 1,
  },
  pendingText: {
    textAlign: 'center',
    opacity: 0.6,
    marginTop: 2,
  },
});
