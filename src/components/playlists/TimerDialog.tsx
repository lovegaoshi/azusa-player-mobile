import React, { useEffect } from 'react';
import { View, StyleSheet } from 'react-native';
import { IconButton, Dialog, Portal } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { colord } from 'colord';

import useTimer from './useTimerRN';
import { useNoxSetting } from '@stores/useApp';
import useDialogBackHandler from '@hooks/useDialogBackHandler';
import WheelPicker from '../commonui/WheelPicker';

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
const MAX_MINUTES = 99;
const MAX_SECONDS = 59;

const clamp = (value: number, min: number, max: number) => {
  'worklet';
  return Math.min(max, Math.max(min, value));
};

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
  const itemHeight = 38 * fontScale;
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
