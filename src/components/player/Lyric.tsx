/* eslint-disable react-hooks/exhaustive-deps */
import React, { useState } from 'react';
import {
  Modal,
  View,
  StyleSheet,
  Button,
  ViewStyle,
  Pressable,
} from 'react-native';
import { Lrc as Lyric, KaraokeMode } from 'react-native-lyric';
import { Track, useProgress } from 'react-native-track-player';
import { IconButton } from 'react-native-paper';
import { TrueSheet } from '@lodev09/react-native-true-sheet';
import { LinearGradient } from 'expo-linear-gradient';
import MaskedView from '@react-native-masked-view/masked-view';

import { useNoxSetting } from '@stores/useApp';
import useLyric from '@hooks/useLyricRN';
import { NativeText as Text } from '@components/commonui/ScaledText';
import LyricBottomSheet from './LyricBottomSheet';
import { NoxSheetRoutes } from '@enums/Routes';
import { useIsLandscape } from '@hooks/useOrientation';
import { TPSeek } from '@stores/RNObserverStore';
import ActivityIndicator from '@components/commonui/ActivityIndicator';

interface LyricViewProps {
  track?: Track;
  artist: string;
  height?: number;
  showUI?: boolean;
  noScrollThrottle?: boolean;
  onPress?: () => void;
  visible?: boolean;
  style?: ViewStyle;
  fadeEffect?: boolean;
  usedLyric: ReturnType<typeof useLyric>;
  scrollToViewPosition?: number;
  PIP?: boolean;
}

interface FadingMaskedViewProps extends React.PropsWithChildren {
  fade?: boolean;
  range?: number;
}

const SpotifyLyricStyle = {
  align: 'left',
  fontSize: 20,
  activeFontSize: 20,
  lapsedAsActiveColor: true,
  lyricPaddingHorizontal: 0,
};

const FadingMaskedView = ({
  children,
  range = 0.2,
  fade = true,
}: FadingMaskedViewProps) => {
  if (!fade) {
    return <>{children}</>;
  }
  return (
    <MaskedView
      maskElement={
        <LinearGradient
          // Background Linear Gradient
          colors={['transparent', 'black', 'black', 'transparent']}
          locations={[0, range, 1 - range, 1]}
          style={styles.container}
        />
      }
    >
      {children}
    </MaskedView>
  );
};

export const LyricView = ({
  height,
  showUI = true,
  noScrollThrottle = true,
  onPress = () => undefined,
  visible = true,
  style = styles.container,
  fadeEffect = true,
  usedLyric,
  scrollToViewPosition = 0.46,
  PIP,
}: LyricViewProps) => {
  const isLandscape = useIsLandscape();
  const playerSetting = useNoxSetting(state => state.playerSetting);
  const { position } = useProgress(
    playerSetting.karaokeLyrics ? 50 : undefined,
    false,
    {
      position: -1,
      duration: 0,
      buffered: 0,
    },
  );
  const [offsetModalVisible, setOffsetModalVisible] = useState(false);
  const playerStyle = useNoxSetting(state => state.playerStyle);
  const { loading, addSubtractOffset, lrc, currentTimeOffset } = usedLyric;
  const spotifyLyricStyle = playerSetting.spotifyLyricStyle
    ? SpotifyLyricStyle
    : {};

  if (!visible) return null;

  return (
    <View style={style}>
      <View style={styles.lrcSpacer} />
      <LyricBottomSheet
        showLyricOffsetModal={() => setOffsetModalVisible(true)}
        usedLyric={usedLyric}
      />

      {loading ? (
        <Pressable onPress={onPress} style={[styles.lrcView, styles.center]}>
          <ActivityIndicator size={70} />
        </Pressable>
      ) : (
        <FadingMaskedView fade={fadeEffect}>
          <Lyric
            spring={PIP ? false : playerSetting.springyLyrics}
            scrollToViewPosition={scrollToViewPosition}
            fontScale={
              (playerSetting.lyricFontScale || playerSetting.fontScale) ?? 1
            }
            style={styles.lrcView}
            lrc={lrc}
            currentTime={
              position === -1 ? -1 : (position + currentTimeOffset) * 1000
            }
            height={height}
            noScrollThrottle={noScrollThrottle}
            onPress={onPress}
            // HACK: this is NOT any. this is LrcLine. need to fix with ts
            onLinePress={
              playerSetting.lyricTap
                ? (v: any) => TPSeek(v.millisecond / 1000)
                : onPress
            }
            karaokeOnColor={
              playerStyle.colors.karaokeOn ?? playerStyle.colors.onSurface
            }
            karaokeOffColor={
              playerStyle.colors.karaokeOff ??
              playerStyle.colors.onSurfaceVariant
            }
            karaokeMode={
              playerSetting.karaokeLyrics
                ? KaraokeMode.OnlyRealKaraoke
                : undefined
            }
            fontSize={18}
            activeFontSize={20}
            {...spotifyLyricStyle}
          />
        </FadingMaskedView>
      )}
      {showUI && (
        <>
          <View
            style={[
              isLandscape
                ? styles.optionsButtonLandscape
                : styles.optionsButton,
              loading && { top: 5 },
            ]}
          >
            <IconButton
              icon="more"
              onPress={() => TrueSheet.present(NoxSheetRoutes.LyricSheet)}
            />
          </View>
          <Modal
            animationType="fade"
            transparent={true}
            visible={offsetModalVisible}
            onRequestClose={() => setOffsetModalVisible(false)}
          >
            <View style={styles.offsetModalView}>
              <Button
                title="+"
                onPress={() => addSubtractOffset(true)}
                color={playerStyle.colors.primaryContainer}
              />
              <Text
                style={[
                  styles.lyricOffsetText,
                  {
                    backgroundColor: playerStyle.colors.primaryContainer,
                    color: playerStyle.colors.secondary,
                  },
                ]}
              >
                {currentTimeOffset}
              </Text>
              <Button
                title="-"
                onPress={() => addSubtractOffset(false)}
                color={playerStyle.colors.primaryContainer}
              />
              <Button
                title="X"
                onPress={() => setOffsetModalVisible(false)}
                color={playerStyle.colors.primaryContainer}
              />
            </View>
          </Modal>
        </>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  lrcView: { height: 500, paddingHorizontal: 20 },
  lrcSpacer: {
    height: 20,
  },
  center: { alignItems: 'center', justifyContent: 'center' },
  container: {
    flex: 1,
  },
  optionsButton: {
    position: 'absolute',
    top: 15,
    left: 10,
    zIndex: 1, // add this line
  },
  optionsButtonLandscape: {
    position: 'absolute',
    top: 50,
    zIndex: 1, // add this line
    opacity: 0.5,
  },
  offsetModalView: {
    position: 'absolute',
    top: 120,
    right: 10,
    width: '10%',
    backgroundColor: 'rgba(255, 255, 255, 0.8)',
    borderRadius: 10,
    alignItems: 'stretch',
    justifyContent: 'center',
  },
  lyricOffsetText: {
    fontSize: 12,
    color: 'black',
    textAlign: 'center',
    paddingVertical: 5,
  },
});
