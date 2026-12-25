import React, { useEffect, useMemo, useState } from 'react';
import { LayoutChangeEvent, StyleSheet, View } from 'react-native';
import {
  State,
  usePlaybackState,
  useProgress,
} from 'react-native-track-player';
import { Canvas, Path, Rect, Skia, useClock } from 'react-native-skia';
import { useDerivedValue, useSharedValue } from 'react-native-reanimated';
import { colord } from 'colord';

import WavyProgressBar from '@components/player/controls/ProgressBars/ProgressWavy';
import {
  extrapolatePosition,
  normalizedEnergyAtPosition,
  WAVE_SPEED_MAX,
  WAVE_SPEED_MEAN,
  WAVE_SPEED_MIN,
  waveSpeedAtEnergyPosition,
} from '@components/player/controls/ProgressBars/waveMath';
import { PaperText as Text } from '@components/commonui/ScaledText';
import { useTrackStore } from '@hooks/useActiveTrack';
import { useNoxSetting } from '@stores/useApp';
import { getSongBeat, getSongEnergy } from '@utils/db/sqlAPI';
import { seconds2MMSS } from 'utils/utils';

/**
 * Debug plot of the playing song's beat/energy series (DeveloperSettings ->
 * DebugPanel). x is time in seconds for both series:
 * - energy: per-second RMS bucket i covers [i, i+1)s and is plotted at its
 *   centre i+0.5 (same convention as waveMath.normalizedEnergyAtPosition),
 *   as a single Skia polyline, normalised by the song's max RMS.
 * - beat: a timestamp in seconds, plotted as a filled circle (never joined
 *   up) on the energy curve at that time - y is the energy value at the
 *   beat, or the plot midline when the song has no energy series.
 *
 * Performance: the energy/beat/grid paths are static, built once per
 * (song, width, domain) into single Skia paths via PathBuilder. The only
 * per-frame element is the playhead bar: a Rect whose x is a derived shared
 * value extrapolated on the UI thread from the last useProgress tick
 * (same anchor+clock pattern as WavyAnimation), so playback ticks never
 * rebuild a path.
 *
 * The ProgressWavy bar at the bottom is the real bar, not the simple
 * slider: its wave speed is driven by this same energy series via
 * waveSpeedAtEnergyPosition, so the readout above it shows the exact
 * speed WavyAnimation is using at the playhead (re-derived per tick,
 * like the bar itself). With no usable energy series the bar falls
 * back to its oscillating speed and the readout says so instead of
 * inventing a number.
 */

const PLOT_HEIGHT = 220;
const PAD_LEFT = 6;
const PAD_RIGHT = 6;
const PAD_TOP = 12;
const PAD_BOTTOM = 12;
const BEAT_RADIUS = 3.5;
const PLAYHEAD_WIDTH = 2.5;

export default function BeatEnergyPlot() {
  const playerStyle = useNoxSetting(state => state.playerStyle);
  const songId = useTrackStore(state => state.track?.song?.id);
  const songName = useTrackStore(state => state.track?.song?.name);
  const songSinger = useTrackStore(state => state.track?.song?.singer);
  const songDuration = useTrackStore(state => state.track?.song?.duration);
  const playback = usePlaybackState();

  const [width, setWidth] = useState(0);

  // Both series come from the songBeat table, keyed by song id; a failed
  // lookup (no row, DB not ready) must never break the debug page.
  const { beats, energies, energyMax } = useMemo(() => {
    if (songId === undefined) {
      return { beats: [] as number[], energies: [] as number[], energyMax: 0 };
    }
    try {
      const rawBeats = getSongBeat(songId) ?? [];
      const rawEnergies = getSongEnergy(songId) ?? [];
      return {
        beats: rawBeats.filter(b => Number.isFinite(b) && b >= 0),
        energies: rawEnergies.filter(v => Number.isFinite(v) && v >= 0),
        energyMax: rawEnergies.reduce(
          (max, v) => (Number.isFinite(v) && v > max ? v : max),
          0,
        ),
      };
    } catch {
      return { beats: [] as number[], energies: [] as number[], energyMax: 0 };
    }
  }, [songId]);

  // Position/duration are read here only to (a) size the x domain and
  // (b) re-anchor the UI-thread playhead extrapolation; the bar itself
  // moves every frame without waiting for these ticks.
  const { position, duration } = useProgress(250, false);
  const domainMax = useMemo(() => {
    if (duration > 0) return duration;
    const lastBeat = beats.length > 0 ? beats[beats.length - 1] : 0;
    return Math.max(energies.length, lastBeat, songDuration ?? 0, 1);
  }, [duration, beats, energies.length, songDuration]);

  const { energyPath, beatPath, gridPath } = useMemo(() => {
    if (width <= 0) {
      return { energyPath: null, beatPath: null, gridPath: null };
    }
    const plotW = width - PAD_LEFT - PAD_RIGHT;
    const plotH = PLOT_HEIGHT - PAD_TOP - PAD_BOTTOM;
    const xForTime = (t: number) => PAD_LEFT + (t / domainMax) * plotW;
    const yForEnergy = (v: number) =>
      PLOT_HEIGHT - PAD_BOTTOM - (energyMax > 0 ? v / energyMax : 0.5) * plotH;
    const energyAtTime = (t: number) => {
      if (energies.length === 0) return undefined;
      const i = Math.min(energies.length - 1, Math.max(0, Math.floor(t)));
      return energies[i];
    };

    const gridBuilder = Skia.PathBuilder.Make();
    [0, 0.5, 1].forEach(norm => {
      const y = PLOT_HEIGHT - PAD_BOTTOM - norm * plotH;
      gridBuilder.moveTo(PAD_LEFT, y);
      gridBuilder.lineTo(width - PAD_RIGHT, y);
    });

    let energyPath = null;
    if (energies.length > 0) {
      const energyBuilder = Skia.PathBuilder.Make();
      energies.forEach((v, i) => {
        const x = xForTime(i + 0.5);
        const y = yForEnergy(v);
        if (i === 0) {
          energyBuilder.moveTo(x, y);
        } else {
          energyBuilder.lineTo(x, y);
        }
      });
      energyPath = energyBuilder.detach();
    }

    let beatPath = null;
    if (beats.length > 0) {
      const beatBuilder = Skia.PathBuilder.Make();
      beats.forEach(beat => {
        const x = xForTime(beat);
        const energy = energyAtTime(beat);
        const y =
          energy === undefined
            ? PLOT_HEIGHT - PAD_BOTTOM - 0.5 * plotH
            : yForEnergy(energy);
        beatBuilder.addCircle(x, y, BEAT_RADIUS);
      });
      beatPath = beatBuilder.detach();
    }

    return { energyPath, beatPath, gridPath: gridBuilder.detach() };
  }, [width, domainMax, beats, energies, energyMax]);

  // Playhead extrapolation anchors (see WavyAnimation): JS reports a fresh
  // position every tick, the derived value below advances it every frame
  // on the UI thread while playing.
  const clock = useClock();
  const widthSV = useSharedValue(0);
  const anchorPosSV = useSharedValue(0);
  const anchorClockSV = useSharedValue(0);
  const durationSV = useSharedValue(0);
  const playingSV = useSharedValue(false);
  const domainMaxSV = useSharedValue(1);
  const isPlaying = playback.state === State.Playing;

  useEffect(() => {
    anchorPosSV.value = position;
    anchorClockSV.value = clock.value;
    durationSV.value = duration;
    domainMaxSV.value = domainMax;
    playingSV.value = isPlaying;
  }, [position, duration, domainMax, isPlaying]);

  const playheadXSV = useDerivedValue(() => {
    'worklet';
    const pos = extrapolatePosition(
      anchorPosSV.value,
      anchorClockSV.value,
      playingSV.value ? clock.value : anchorClockSV.value,
      playingSV.value,
      durationSV.value,
    );
    const w = widthSV.value;
    const d = domainMaxSV.value;
    if (w <= 0 || d <= 0) return 0;
    const clamped = Math.min(Math.max(pos, 0), d);
    const plotW = w - PAD_LEFT - PAD_RIGHT;
    return PAD_LEFT + (clamped / d) * plotW - PLAYHEAD_WIDTH / 2;
  });

  const energyColor = playerStyle.colors.primary;
  const beatColor = playerStyle.colors.tertiary;
  const gridColor = colord(playerStyle.colors.onSurfaceVariant)
    .alpha(0.25)
    .toRgbString();
  const playheadColor = playerStyle.colors.onSurface;

  const onLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    widthSV.value = w;
    setWidth(prev => (prev === w ? prev : w));
  };

  const hasData = beats.length > 0 || energies.length > 0;

  // The exact speed ProgressWavy/WavyAnimation derives for the current
  // position: per-song-normalized (dB, smoothed, p10-p90) local energy
  // mapped onto [WAVE_SPEED_MIN, WAVE_SPEED_MAX]. Undefined = no usable
  // energy series, in which case the bar oscillates instead.
  const waveSpeed = waveSpeedAtEnergyPosition(energies, position);
  const normalizedEnergy = normalizedEnergyAtPosition(energies, position);

  return (
    <View style={styles.container}>
      <Text variant="titleSmall">
        {songId === undefined
          ? 'No track playing'
          : `${songName ?? songId}${songSinger ? ` — ${songSinger}` : ''}`}
      </Text>
      <View style={styles.legendRow}>
        <Text variant="bodySmall" style={{ color: energyColor }}>
          {'— energy'}
        </Text>
        <Text variant="bodySmall" style={{ color: beatColor }}>
          {'● beat'}
        </Text>
        <Text variant="bodySmall">
          {`${beats.length} beats · ${energies.length} energy buckets` +
            (energies.length > 0 ? ` · max ${energyMax.toFixed(3)}` : '')}
        </Text>
      </View>
      <View
        style={[
          styles.plotContainer,
          {
            height: PLOT_HEIGHT,
            backgroundColor: colord(playerStyle.colors.surfaceVariant)
              .alpha(0.35)
              .toRgbString(),
          },
        ]}
        onLayout={onLayout}
      >
        <Canvas style={styles.canvas}>
          {gridPath && (
            <Path
              path={gridPath}
              style="stroke"
              strokeWidth={1}
              color={gridColor}
            />
          )}
          {energyPath && (
            <Path
              path={energyPath}
              style="stroke"
              strokeWidth={1.5}
              strokeCap="round"
              strokeJoin="round"
              color={energyColor}
            />
          )}
          {beatPath && (
            <Path
              path={beatPath}
              style="fill"
              color={beatColor}
              opacity={0.9}
            />
          )}
          <Rect
            x={playheadXSV}
            y={PAD_TOP}
            width={PLAYHEAD_WIDTH}
            height={PLOT_HEIGHT - PAD_TOP - PAD_BOTTOM}
            color={playheadColor}
            opacity={0.9}
          />
        </Canvas>
      </View>
      <View style={styles.axisRow}>
        <Text variant="bodySmall">{seconds2MMSS(0)}</Text>
        <Text variant="bodySmall">
          {`${seconds2MMSS(position)} / ${seconds2MMSS(duration)}`}
        </Text>
        <Text variant="bodySmall">{seconds2MMSS(domainMax)}</Text>
      </View>
      {songId !== undefined && !hasData && (
        <Text variant="bodySmall">
          No beat/energy data stored for this song.
        </Text>
      )}
      <Text variant="bodySmall">
        {waveSpeed !== undefined
          ? `wave speed: ${waveSpeed.toFixed(2)}×` +
            (normalizedEnergy !== undefined
              ? ` (normalized energy ${normalizedEnergy.toFixed(2)})`
              : '') +
            ` · range ${WAVE_SPEED_MIN.toFixed(2)}–${WAVE_SPEED_MAX.toFixed(2)}×`
          : `wave speed: oscillating ${WAVE_SPEED_MIN.toFixed(2)}–${WAVE_SPEED_MAX.toFixed(2)}×` +
            ` (mean ${WAVE_SPEED_MEAN.toFixed(2)}×, no energy series)`}
        {!isPlaying ? ' · paused' : ''}
      </Text>
      <WavyProgressBar progressInterval={250} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 12,
    gap: 4,
  },
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  plotContainer: {
    width: '100%',
    borderRadius: 4,
    overflow: 'hidden',
  },
  canvas: {
    flex: 1,
  },
  axisRow: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
});
