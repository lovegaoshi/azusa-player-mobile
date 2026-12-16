import React, { useEffect } from 'react';
import { LayoutChangeEvent, StyleSheet, View } from 'react-native';
import {
  Canvas,
  Circle,
  Path,
  SkPathBuilder,
  useClock,
  usePathValue,
} from 'react-native-skia';
import {
  Easing,
  SharedValue,
  useAnimatedReaction,
  useDerivedValue,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { colord } from 'colord';

import {
  WAVE_HEAD_INSET,
  WAVE_LAYERS,
  WAVE_SEEK_TOLERANCE_SEC,
  WaveLayerSpec,
  extrapolatePosition,
  hasSeekCaughtUp,
  modulatedTime,
  progressToHeadX,
  progressToTrackX,
  scrubGrow,
  waveCrest,
  waveSpeedAtEnergyPosition,
  waveStepX,
} from './waveMath';

/**
 * Samsung One UI-style wavy media progress bar, drawn with Skia.
 *
 * What Samsung actually ships (One UI 8.5 QS / One UI 9 lock screen):
 * `AudioVisSeekBar` in SystemUI, rendered by `MultiWaveAreaTrackRenderer` -
 * a filled area under a sum of travelling sine waves, sampled every
 * `stepX = 2px` across the *played* portion only. The crest is enveloped to
 * zero at the playhead, wavelengths are fixed in px, and One UI 9 layers
 * several offset translucent waves in album-art colours. It flattens out
 * when paused. (The r/oneui thread this was inspired by is users asking why
 * the wave appears on the QS/lock-screen player but not other surfaces.)
 *
 * Why the previous attempt felt choppy, and what changed here:
 * 1. It built an SVG *string* per layer per frame and let Skia re-parse it.
 *    Now paths are built directly with Skia's PathBuilder (`usePathValue`),
 *    sampled every 6px - Samsung's own lag-fix shows 10px is visually
 *    indistinguishable from their 2px.
 * 2. It had 3-4 control points for the whole played width, spaced by
 *    `progress * width`, so the wavelength stretched as the song played and
 *    the shape jumped on every 1000ms progress tick. Now wavelengths are
 *    fixed in px and the playhead position is extrapolated every frame on
 *    the UI thread from a JS anchor (see `extrapolatePosition`).
 * 3. Its y was `sin^2 * amplitude`, i.e. only downward drips from a line,
 *    with an irregular per-point phase (`i + i % points`). Now each layer
 *    is a proper travelling multi-harmonic crest that stays above the
 *    baseline track, enveloped at the start and at the thumb.
 * 4. It unmounted when paused (pop + clock reset). Now amplitude eases to
 *    a flat track via `playAmount`, and when fully paused the builder
 *    takes a flat shortcut path.
 * 5. Width came from `Dimensions.get('window')` with a 0.9 fudge factor.
 *    Now the canvas is measured with onLayout, so the head tracks the
 *    real slider geometry at any size/rotation.
 *
 * This component now owns the whole bar geometry (it used to be an overlay
 * on top of a separate slider, with alignment fudges to match the foreign
 * track): the centreline is the canvas centre, the head inset equals the
 * resting thumb radius, and the unplayed/buffered track segments and the
 * thumb are drawn in the same canvas when their colours are supplied.
 * Scrub state can be driven externally via shared values (the standalone
 * wavy slider in ProgressWavy does this from its gesture, so the head
 * follows the finger with no JS round-trip).
 */

export interface WavyAnimationProps {
  playing?: boolean;
  /** 0..1 progress. Fallback used when position/duration are not given. */
  progress?: number;
  /** Playback position in seconds (preferred: enables per-frame
   *  extrapolation between JS progress ticks). */
  position?: number;
  /** Track duration in seconds. */
  duration?: number;
  /** Front wave colour. */
  color?: string;
  height?: number;
  /** True while the underlying slider is being dragged. Ignored when
   *  `scrubbingSV` is supplied. */
  scrubbing?: boolean;
  /** 0..1 scrub position while `scrubbing`. Ignored when
   *  `scrubProgressSV` is supplied. */
  scrubProgress?: number;
  /** External scrub state, written directly by a gesture on the UI thread. */
  scrubbingSV?: SharedValue<boolean>;
  scrubProgressSV?: SharedValue<number>;
  /** Optimistic seek target (0..1, -1 = inactive), written by the gesture
   *  on release: the head holds at the target until the reported position
   *  catches up (or a timeout clears it), instead of flashing back to the
   *  pre-seek position while RNTP.seekTo is in flight. */
  seekHoldSV?: SharedValue<number>;
  /** Counter incremented by the gesture on seek release to restart the
   *  speed-modulation cycle from its slowest rate (phase-continuous). */
  speedResetSV?: SharedValue<number>;
  /** Per-second RMS energy (linear amplitude, index = second) of the
   *  current song, from the native beat-detection pass. When usable,
   *  the speed follows the per-song-normalized local energy around
   *  the current position (loud part -> fast wave, spanning the full
   *  [WAVE_SPEED_MIN, WAVE_SPEED_MAX] range; see
   *  waveSpeedAtEnergyPosition), re-derived on every reported
   *  position; when missing/empty, the speed keeps oscillating
   *  between WAVE_SPEED_MIN and WAVE_SPEED_MAX. */
  energies?: number[];
  /** When given, a thumb is drawn at the playhead in this colour. */
  thumbColor?: string;
  /** When given, the full-width unplayed track is drawn in this colour. */
  trackColor?: string;
  /** When given (with `bufferedProgress`), the buffered segment between
   *  the playhead and the buffered position is drawn in this colour. */
  bufferedColor?: string;
  /** 0..1 buffered/fetch progress. */
  bufferedProgress?: number;
}

/** Centreline of the wave/track as a fraction of the canvas height. The bar
 *  owns its geometry now, so the track sits at the canvas centre. */
const CENTRELINE = 0.5;

/** Resting depth of the played fill from its crest base to its bottom
 *  edge (px @30h). The fill is anchored symmetrically to the animated
 *  track half-thickness (see buildWaveLayerPath): crest base at the
 *  track's top edge, bottom at the track's bottom edge plus a fringe of
 *  (BASELINE_HALF - 2*TRACK_HALF) px that fades out at full press. So
 *  increasing TRACK_HALF grows the played thickness both up and down,
 *  while BASELINE_HALF only adjusts that bottom fringe. */
const BASELINE_HALF = 6;

/** Half-thickness of the unplayed/buffered track capsules (px @30h):
 *  6px thick in total. */
const TRACK_HALF = 3;

/** Resting thumb radius (px @30h); also the head inset, so the thumb
 *  centre reaches both track ends. */
const THUMB_R = WAVE_HEAD_INSET;
/** Thumb radius while scrubbing (px @30h). */
const THUMB_R_SCRUB = 9;
/** Hold time (ms) before a press starts growing the bar thickness: a
 *  short tap (press + release within this window) seeks without any
 *  thickness change; only a long-press scrub grows the bar. */
const PRESS_GROW_DELAY_MS = 100;
interface WaveFrame {
  width: number;
  height: number;
  headX: number;
  tSec: number;
  amount: number;
  /** 0 = resting thickness, 1 = full press thickness (thumb diameter). */
  grow: number;
}

const buildWaveLayerPath = (
  builder: SkPathBuilder,
  layer: WaveLayerSpec,
  p: WaveFrame,
) => {
  'worklet';
  const heightScale = p.height / 30;
  // Vertical geometry anchored to the animated track half-thickness
  // (TRACK_HALF at rest -> THUMB_R_SCRUB at full press, via `grow` from
  // the thumb-radius animation): the crest base sits at the track's top
  // edge and the fill's bottom at the track's bottom edge plus a fringe
  // that fades out at full press. Increasing TRACK_HALF (or pressing)
  // therefore grows the played thickness both upward (crest base follows
  // the track top up) and downward (bottom follows the track bottom
  // down) - previously the crest base was pinned by a fixed -3 shift and
  // the bottom by BASELINE_HALF, so the played fill only ever grew
  // downward. The crest also calms down while pressing so the unscaled
  // peaks don't clip outside the canvas at full thickness.
  const trackHalf =
    (TRACK_HALF + (THUMB_R_SCRUB - TRACK_HALF) * p.grow) * heightScale;
  const centreY = p.height * CENTRELINE - trackHalf;
  const fringe = (BASELINE_HALF - TRACK_HALF * 2) * heightScale * (1 - p.grow);
  const bottomY = centreY + trackHalf * 2 + fringe;
  if (p.width <= 0 || p.headX <= 0.5) {
    builder.moveTo(0, centreY);
    builder.lineTo(0, bottomY);
    builder.close();
    return;
  }
  // Left end of the played fill: a full cap, not just a rounded bottom
  // corner. The crest envelope pinches to the centreline at x=0, so
  // without a cap only the bottom half (centreline -> bottomY) would be
  // rounded. Instead the fill starts at the crest point at capR and
  // wraps around the leftmost point back to the bottom edge - a
  // half-ellipse spanning the fill's full height at the left end. The
  // cap top must follow the crest there (not a fixed track-aligned
  // height): forcing it higher makes a horn protruding above the wave
  // whenever the crest near the left end is in a trough. Clamped for
  // tiny heads.
  const capRestHalf =
    (BASELINE_HALF + (THUMB_R_SCRUB - BASELINE_HALF) * p.grow) * heightScale;
  const capR = Math.min(capRestHalf, p.headX);
  const amplitude =
    layer.amplitude * heightScale * p.amount * (1 - 0.8 * p.grow);
  const capTopY = centreY - waveCrest(layer, capR, p.tSec, p.headX) * amplitude;
  const capMidY = (capTopY + bottomY) / 2;
  if (p.amount <= 0.001) {
    // Paused/flat: a plain filled track from 0 to the playhead.
    builder.moveTo(capR, capTopY);
    builder.lineTo(p.headX, centreY);
    builder.lineTo(p.headX, bottomY);
    builder.lineTo(capR, bottomY);
    builder.quadTo(0, bottomY, 0, capMidY);
    builder.quadTo(0, capTopY, capR, capTopY);
    builder.close();
    return;
  }
  builder.moveTo(capR, capTopY);
  // Adaptive step: denser sampling on short spans, where the fixed
  // WAVE_STEP_X would put only a handful of points on the squeezed
  // start/tail tapers and render them as angular points.
  const step = waveStepX(p.headX);
  for (let x = capR + step; x < p.headX; x += step) {
    builder.lineTo(
      x,
      centreY - waveCrest(layer, x, p.tSec, p.headX) * amplitude,
    );
  }
  // The envelope is exactly 0 at the head, so the crest lands on the
  // centreline and runs into the thumb instead of being cut by it.
  builder.lineTo(p.headX, centreY);
  builder.lineTo(p.headX, bottomY);
  builder.lineTo(capR, bottomY);
  builder.quadTo(0, bottomY, 0, capMidY);
  builder.quadTo(0, capTopY, capR, capTopY);
  builder.close();
};

/** Append a horizontal capsule (rounded rect) from x1 to x2 to the builder. */
const buildCapsulePath = (
  builder: SkPathBuilder,
  x1: number,
  x2: number,
  centreY: number,
  halfHeight: number,
) => {
  'worklet';
  const w = x2 - x1;
  if (w <= 0) {
    return;
  }
  const r = Math.min(halfHeight, w / 2);
  builder.addRRect({
    rect: { x: x1, y: centreY - halfHeight, width: w, height: halfHeight * 2 },
    rx: r,
    ry: r,
  });
};

export default function WaveAnimation({
  playing = false,
  progress = 0,
  position,
  duration,
  color = 'white',
  height = 30,
  scrubbing = false,
  scrubProgress = 0,
  scrubbingSV,
  scrubProgressSV,
  seekHoldSV,
  speedResetSV,
  energies,
  thumbColor,
  trackColor,
  bufferedColor,
  bufferedProgress,
}: WavyAnimationProps) {
  const clock = useClock();

  // Everything the path builders need lives in shared values (read inside
  // the builders), never in render-scope closures - otherwise a `usePathValue`
  // callback would keep painting with stale JS values between re-renders.
  const widthSV = useSharedValue(0);
  const heightSV = useSharedValue(height);
  const anchorPosSV = useSharedValue(position ?? 0);
  const anchorClockSV = useSharedValue(0);
  const durationSV = useSharedValue(duration ?? 0);
  const playingSV = useSharedValue(playing);
  const fallbackProgressSV = useSharedValue(progress);
  const internalScrubbingSV = useSharedValue(scrubbing);
  const internalScrubProgressSV = useSharedValue(scrubProgress);
  const bufferedSV = useSharedValue(bufferedProgress ?? 0);
  /** 0 = flat (paused), 1 = full wave (playing); eased on play/pause. */
  const playAmountSV = useSharedValue(playing ? 1 : 0);
  const thumbRSV = useSharedValue(THUMB_R);
  const internalSeekHoldSV = useSharedValue(-1);
  const internalSpeedResetSV = useSharedValue(0);
  // Speed-modulation phase state: effective wave time is
  // speedPhaseSV + modulatedTime((clock - speedAnchorSV)/1000). Resetting
  // folds the elapsed modulated time into speedPhaseSV and re-anchors, so
  // the rate returns to slowest with no phase jump.
  const speedAnchorSV = useSharedValue(0);
  const speedPhaseSV = useSharedValue(0);
  /** Wave speed at the current position: local-energy-derived when an
   *  energy series is stored, else -1 = oscillating speed. Re-derived
   *  on every anchor update (see below); switching folds the elapsed
   *  time at the old speed into speedPhaseSV first, so the wave phase
   *  never jumps when the speed changes. */
  const beatSpeedSV = useSharedValue(
    waveSpeedAtEnergyPosition(energies, position ?? 0) ?? -1,
  );
  // External scrub/seek state (from a gesture) wins over the internal copy.
  const effScrubbingSV = scrubbingSV ?? internalScrubbingSV;
  const effScrubProgressSV = scrubProgressSV ?? internalScrubProgressSV;
  const effSeekHoldSV = seekHoldSV ?? internalSeekHoldSV;
  const effSpeedResetSV = speedResetSV ?? internalSpeedResetSV;

  // Restart the speed-modulation cycle at its slowest rate, preserving
  // phase continuity: fold elapsed modulated time into speedPhaseSV and
  // re-anchor at `now`. Two versions: UI-thread (gesture reactions) and
  // JS-thread (anchor effect seek/track detection, same maths inline).
  const resetSpeedPhase = () => {
    'worklet';
    const now = clock.value;
    const u = Math.max(0, (now - speedAnchorSV.value) / 1000);
    speedPhaseSV.value += modulatedTime(
      u,
      beatSpeedSV.value >= 0 ? beatSpeedSV.value : undefined,
    );
    speedAnchorSV.value = now;
  };
  const resetSpeedPhaseJS = (now: number) => {
    const u = Math.max(0, (now - speedAnchorSV.value) / 1000);
    speedPhaseSV.value += modulatedTime(
      u,
      beatSpeedSV.value >= 0 ? beatSpeedSV.value : undefined,
    );
    speedAnchorSV.value = now;
  };

  // Re-anchor the UI-thread extrapolation whenever JS reports a fresh
  // playback position (every progress tick, seek, track change, and on
  // play/pause flips). Reading `clock.value` here is the sync point
  // between the two timelines; a frame of skew is ~0.01% of a track.
  // Seek/track detection runs BEFORE overwriting the anchor, using the
  // previous anchor + playing state: a reported position far from the
  // extrapolation is a seek (or a same-duration track change), and a
  // duration change is a track change - both restart the speed cycle at
  // its slowest, and a track change also drops any optimistic seek hold.
  useEffect(() => {
    if (position !== undefined && duration !== undefined && duration > 0) {
      const now = clock.value;
      if (durationSV.value !== duration) {
        effSeekHoldSV.value = -1;
        resetSpeedPhaseJS(now);
      } else {
        const elapsed = playingSV.value
          ? Math.max(0, now - anchorClockSV.value) / 1000
          : 0;
        const extrapolated = Math.min(duration, anchorPosSV.value + elapsed);
        if (Math.abs(position - extrapolated) > WAVE_SEEK_TOLERANCE_SEC) {
          resetSpeedPhaseJS(now);
        }
      }
      // Beat-synced speed follows the local energy at the new
      // position, re-derived every tick so it ramps between quiet
      // and loud parts of the song; a track change to a song with
      // different/no energy lands here too, on the next tick at the
      // latest. Fold at the old speed first - if a seek/track reset
      // above just re-anchored, this fold is ~0.
      const localSpeed = waveSpeedAtEnergyPosition(energies, position) ?? -1;
      if (localSpeed !== beatSpeedSV.value) {
        resetSpeedPhaseJS(now);
        beatSpeedSV.value = localSpeed;
      }
      anchorPosSV.value = position;
      durationSV.value = duration;
      anchorClockSV.value = now;
    } else {
      durationSV.value = 0;
    }
    playingSV.value = playing;
  }, [position, duration, playing]);

  useEffect(() => {
    fallbackProgressSV.value = progress;
  }, [progress]);

  useEffect(() => {
    internalScrubbingSV.value = scrubbing;
    internalScrubProgressSV.value = scrubProgress;
  }, [scrubbing, scrubProgress]);

  useEffect(() => {
    bufferedSV.value = bufferedProgress ?? 0;
  }, [bufferedProgress]);

  useEffect(() => {
    heightSV.value = height;
  }, [height]);

  // Pause = wave settles flat (no pop, no remount); play = it blooms back.
  // Because the crest is multiplied by this amount, the arbitrary clock
  // phase while paused never causes a visible jump on resume.
  useEffect(() => {
    playAmountSV.value = withTiming(playing ? 1 : 0, {
      duration: playing ? 500 : 380,
      easing: Easing.inOut(Easing.ease),
    });
  }, [playing]);

  // The thumb grows while scrubbing (resting radius otherwise) - and
  // with it the whole bar thickness, via `grow` derived from thumbRSV in
  // the frame. Growth is behind a hold timeout: on press the grow
  // animation is delayed by PRESS_GROW_DELAY_MS, so a short tap cancels
  // it on release (new assignment replaces the pending animation) and
  // never changes thickness, while a long-press scrub grows after the
  // delay. Release always shrinks immediately. Scrub/seek behaviour
  // itself (head following the finger, seek on release) is unaffected.
  useAnimatedReaction(
    () => effScrubbingSV.value,
    (cur, prev) => {
      if (cur !== prev) {
        thumbRSV.value = cur
          ? withDelay(
              PRESS_GROW_DELAY_MS,
              withTiming(THUMB_R_SCRUB, {
                duration: 200,
                easing: Easing.out(Easing.ease),
              }),
            )
          : withTiming(THUMB_R, {
              duration: 200,
              easing: Easing.out(Easing.ease),
            });
      }
    },
  );

  // Speed cycle restarts at its slowest on every play/resume (a no-op
  // phase-wise under the beat-synced speed, which the anchor effect
  // re-derives for the resume position)...
  useAnimatedReaction(
    () => playingSV.value,
    (cur, prev) => {
      if (cur && !prev) {
        resetSpeedPhase();
      }
    },
  );

  // ...and on every gesture seek release (external counter). Seeks that
  // bypass this bar's gesture are caught by the anchor-effect detection
  // above when the new position is reported.
  useAnimatedReaction(
    () => effSpeedResetSV.value,
    (cur, prev) => {
      if (prev !== null && cur !== prev) {
        resetSpeedPhase();
      }
    },
  );

  // One frame computation shared by every layer/track/thumb below, instead
  // of re-deriving the playhead per element per frame.
  //
  // IMPORTANT: the frame math must live directly in this updater, not in a
  // nested helper. Reanimated mappers subscribe only to shared values in
  // the updater's own closure (`updater.__closure`); a nested helper's
  // reads are invisible to the subscription list, so the derived value
  // would only recompute when a re-render restarts the mapper. That made
  // the wave freeze at its play-state shape on pause (no re-renders happen
  // while paused - useProgress bails out on unchanged position) and only
  // settle on seek. Inlining subscribes this mapper to every SV below,
  // including `clock` (every frame while mounted) and `playAmountSV`
  // (every frame of the pause/play ramp).
  const frameSV = useDerivedValue(() => {
    'worklet';
    const width = widthSV.value;
    let p: number;
    if (effScrubbingSV.value) {
      p = effScrubProgressSV.value;
    } else if (durationSV.value > 0) {
      const pos = extrapolatePosition(
        anchorPosSV.value,
        anchorClockSV.value,
        playingSV.value ? clock.value : anchorClockSV.value,
        playingSV.value,
        durationSV.value,
      );
      // Optimistic seek hold: keep the head at the seek target until the
      // extrapolated position catches up to it (RNTP.seekTo has landed),
      // instead of flashing back to the pre-seek position in between.
      // The holder clears the hold on timeout if the seek never lands.
      const hold = effSeekHoldSV.value;
      if (
        hold >= 0 &&
        !hasSeekCaughtUp(pos, hold * durationSV.value, WAVE_SEEK_TOLERANCE_SEC)
      ) {
        p = hold;
      } else {
        if (hold >= 0) {
          effSeekHoldSV.value = -1;
        }
        p = pos / durationSV.value;
      }
    } else if (effSeekHoldSV.value >= 0) {
      p = effSeekHoldSV.value;
    } else {
      p = fallbackProgressSV.value;
    }
    const amount = playAmountSV.value;
    const speedU = Math.max(0, (clock.value - speedAnchorSV.value) / 1000);
    return {
      width,
      height: heightSV.value,
      headX: progressToHeadX(p, width, WAVE_HEAD_INSET),
      // Bar thickness growth while pressing, in lockstep with the thumb
      // radius animation (thumbRSV is driven by the scrub reaction).
      grow: scrubGrow(thumbRSV.value, THUMB_R, THUMB_R_SCRUB),
      // Phase-continuous modulated wave time (see modulatedTime): starts
      // at the slowest rate after each reset, cycles faster/slower - or,
      // with energy, runs at the local-energy-derived rate for the
      // current position (beatSpeedSV >= 0, refreshed on every
      // anchor update).
      tSec:
        amount > 0.001
          ? speedPhaseSV.value +
            modulatedTime(
              speedU,
              beatSpeedSV.value >= 0 ? beatSpeedSV.value : undefined,
            )
          : 0,
      amount,
    };
  });
  const headXSV = useDerivedValue(() => frameSV.value.headX);
  const centreYSV = useDerivedValue(() => frameSV.value.height * CENTRELINE);
  const thumbOpacitySV = useDerivedValue(() =>
    frameSV.value.width > 0 ? 1 : 0,
  );

  const backPath = usePathValue(builder => {
    'worklet';
    buildWaveLayerPath(builder, WAVE_LAYERS[0], frameSV.value);
  });
  const midPath = usePathValue(builder => {
    'worklet';
    buildWaveLayerPath(builder, WAVE_LAYERS[1], frameSV.value);
  });
  const frontPath = usePathValue(builder => {
    'worklet';
    buildWaveLayerPath(builder, WAVE_LAYERS[2], frameSV.value);
  });
  const trackPath = usePathValue(builder => {
    'worklet';
    const f = frameSV.value;
    buildCapsulePath(
      builder,
      0,
      f.width,
      f.height * CENTRELINE,
      // Thickens to the scrubbing thumb radius while pressing.
      (TRACK_HALF + (THUMB_R_SCRUB - TRACK_HALF) * f.grow) * (f.height / 30),
    );
  });
  const bufferedPath = usePathValue(builder => {
    'worklet';
    const f = frameSV.value;
    // Track coordinates, not thumb-travel coordinates: at buffered
    // progress 1 the segment must reach the track's right edge.
    const bufferedX = progressToTrackX(bufferedSV.value, f.width);
    buildCapsulePath(
      builder,
      f.headX,
      bufferedX,
      f.height * CENTRELINE,
      (TRACK_HALF + (THUMB_R_SCRUB - TRACK_HALF) * f.grow) * (f.height / 30),
    );
  });

  // One UI 9 colours its layers from the album art; here the caller passes
  // a single theme colour, so the back layers are hue-rotated translucent
  // shades of it (the previous version set an absolute hue of 20 instead).
  const base = colord(color);
  const backColor = base.rotate(28).lighten(0.06).alpha(0.45).toRgbString();
  const midColor = base.rotate(-18).lighten(0.1).alpha(0.65).toRgbString();

  const onLayout = (e: LayoutChangeEvent) => {
    widthSV.value = e.nativeEvent.layout.width;
    heightSV.value = e.nativeEvent.layout.height;
  };

  return (
    <View style={[styles.container, { height }]} onLayout={onLayout}>
      <Canvas style={styles.canvas}>
        {trackColor && (
          <Path path={trackPath} style="fill" color={trackColor} />
        )}
        {bufferedColor && (
          <Path path={bufferedPath} style="fill" color={bufferedColor} />
        )}
        <Path path={backPath} style="fill" color={backColor} />
        <Path path={midPath} style="fill" color={midColor} />
        <Path path={frontPath} style="fill" color={color} />
        {thumbColor && (
          <Circle
            cx={headXSV}
            cy={centreYSV}
            r={thumbRSV}
            color={thumbColor}
            opacity={thumbOpacitySV}
          />
        )}
      </Canvas>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  canvas: {
    flex: 1,
  },
});
