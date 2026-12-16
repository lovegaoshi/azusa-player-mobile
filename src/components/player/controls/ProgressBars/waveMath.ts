/**
 * Pure maths for the Samsung One UI style wavy media progress bar.
 *
 * Research notes (see WavyAnimation.tsx for the full write-up):
 * - Samsung's SystemUI view is `AudioVisSeekBar`, rendered by
 *   `MultiWaveAreaTrackRenderer`: a *filled area* whose top edge is a sum of
 *   travelling sine waves sampled every `stepX` px (2px on flagships; the
 *   QS-lag-fix Xposed module shows 10px is visually indistinguishable).
 * - The wave lives in fixed px space: wavelengths do NOT stretch with the
 *   played width, and amplitude tapers to zero at the playhead (and at the
 *   start of the track), so the crest appears to grow out of the thumb.
 * - In One UI 9 the lock-screen/QS player layers several offset, translucent
 *   waves in album-art colours over a thin baseline track.
 *
 * Everything here is a plain function with a `worklet` directive so it can
 * run on Reanimated's UI thread inside Skia path builders, and can also be
 * unit-tested on the JS thread.
 */

/** Horizontal sampling step (px) for the wave polyline. Samsung uses 2px;
 *  at our wavelengths (>=72px) 6px keeps the polyline error < 0.15px while
 *  sampling ~3x fewer points than the stock renderer. */
export const WAVE_STEP_X = 6;

/** Distance behind the playhead (px) over which the crest tapers to 0. */
export const WAVE_TAIL_LENGTH = 76;

/** Distance from the left edge (px) that stays flat before the crest
 *  starts rising - the undulation begins this far into the bar instead
 *  of immediately at the left end. Scales down for short played widths. */
export const WAVE_START_OFFSET = 5;

/** Length of the ramp (px) over which the crest tapers up from 0 once it
 *  starts, i.e. full amplitude at WAVE_START_OFFSET + this distance. */
export const WAVE_START_LENGTH = 30;

/** Amplitude fraction for very short played spans (see waveEnvelope):
 *  below WAVE_SPAN_FULL px of available span the crest is damped toward
 *  this floor so a sub-wavelength span shows a shallow smooth hill
 *  instead of a full-height narrow spike. */
export const WAVE_SPAN_FADE_FLOOR = 0.35;

/** Available span (px after the start offset) at which the crest reaches
 *  full amplitude; the fade ramps from WAVE_SPAN_FADE_FLOOR to 1 between
 *  20px and this span. */
export const WAVE_SPAN_FULL = 90;

const TAU = Math.PI * 2;

export interface WaveLayerSpec {
  /** Primary wavelength in px (fixed, independent of progress/width). */
  wavelength: number;
  /** Period of the primary wave in seconds. Phase speed = wavelength/period. */
  period: number;
  /** Phase offset of the primary wave (rad), decorrelates the layers. */
  phase: number;
  /** Secondary (harmonic) wavelength in px. */
  harmonicWavelength: number;
  /** Period of the harmonic in seconds (same phase speed as the primary). */
  harmonicPeriod: number;
  /** Phase offset of the harmonic (rad). */
  harmonicPhase: number;
  /** Peak crest height above the centreline in px (at 30px canvas height). */
  amplitude: number;
  /** Crest height as a fraction of `amplitude` at a wave trough: keeps the
   *  valleys broad humps above the baseline instead of pinching to a line. */
  crestFloor: number;
}

/**
 * Back-to-front layers. Back layers are taller, slower and phase-offset so
 * they peek out from behind the front crest (the layered One UI 9 look);
 * the front layer is the solid, theme-coloured wave the thumb sits on.
 */
export const WAVE_LAYERS: WaveLayerSpec[] = [
  {
    wavelength: 184,
    period: 5.6,
    phase: 2.2,
    harmonicWavelength: 118,
    harmonicPeriod: 3.9,
    harmonicPhase: 0.7,
    amplitude: 11,
    crestFloor: 0.1,
  },
  {
    wavelength: 158,
    period: 4.8,
    phase: 4.1,
    harmonicWavelength: 96,
    harmonicPeriod: 3.1,
    harmonicPhase: 2.0,
    amplitude: 8.6,
    crestFloor: 0.15,
  },
  {
    wavelength: 118,
    period: 3.8,
    phase: 0,
    harmonicWavelength: 72,
    harmonicPeriod: 2.3,
    harmonicPhase: 1.3,
    amplitude: 7.2,
    crestFloor: 0.18,
  },
];

export function clamp01(v: number): number {
  'worklet';
  // NaN (e.g. position/duration before a track loads) collapses to 0
  // instead of poisoning every downstream x coordinate.
  return v > 0 ? Math.min(v, 1) : 0;
}

/** C1-smooth 0..1 ramp: zero slope at both ends, so tapers have no kink. */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  'worklet';
  if (edge1 <= edge0) {
    return x >= edge1 ? 1 : 0;
  }
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Amplitude envelope: 0 from the left edge until WAVE_START_OFFSET and at
 * the playhead, 1 in between. This is what makes the wave converge into
 * the thumb instead of being sliced by it, and hides the exact thumb/track
 * alignment. The offset and taper lengths shrink with the played width so
 * a short played portion (start of a track) still shows a small crest
 * instead of being entirely inside the thumb taper.
 */
export function waveEnvelope(x: number, headX: number): number {
  'worklet';
  const startOffset = Math.min(WAVE_START_OFFSET, headX * 0.35);
  const startLength = Math.min(WAVE_START_LENGTH, headX * 0.35);
  const tailLength = Math.min(WAVE_TAIL_LENGTH, headX * 0.45);
  const fromStart = smoothstep(startOffset, startOffset + startLength, x);
  const fromHead = smoothstep(0, tailLength, headX - x);
  // Short-span damping: when the available span is shorter than a
  // wavelength, the start+tail tapers squeeze into a single narrow bump
  // and the crest would spike to full height within a few px - a pointy
  // hill instead of a wave. Fade the amplitude (C1 in headX, so it grows
  // smoothly as the playhead advances) from WAVE_SPAN_FADE_FLOOR at a
  // 20px span to full at WAVE_SPAN_FULL.
  const span = headX - startOffset;
  const spanFade =
    WAVE_SPAN_FADE_FLOOR +
    (1 - WAVE_SPAN_FADE_FLOOR) * smoothstep(20, WAVE_SPAN_FULL, span);
  return fromStart * fromHead * spanFade;
}

/**
 * Polyline sampling step (px) for a given playhead position. The fixed
 * WAVE_STEP_X is fine at normal widths, but on short spans the crest's
 * features (start ramp, tail taper) are only a few px wide and 6px
 * sampling renders them as angular points. Scale the step down so a
 * short span still gets ~24 samples across the played width.
 */
export function waveStepX(headX: number): number {
  'worklet';
  const s = headX / 24;
  return Math.max(2, Math.min(WAVE_STEP_X, s));
}

/** Raw travelling-wave shape in [-1, 1] (two harmonics, normalised). */
export function waveShape(
  layer: WaveLayerSpec,
  x: number,
  tSec: number,
): number {
  'worklet';
  const primary = Math.sin(
    (TAU * x) / layer.wavelength - (TAU * tSec) / layer.period + layer.phase,
  );
  const harmonic = Math.sin(
    (TAU * x) / layer.harmonicWavelength -
      (TAU * tSec) / layer.harmonicPeriod +
      layer.harmonicPhase,
  );
  return (primary + 0.45 * harmonic) / 1.45;
}

/**
 * Crest height factor in [0, 1] for `layer` at position `x` and time `tSec`:
 * the positive (never below-centreline) hump profile, enveloped at both
 * ends. Multiply by the layer amplitude to get px above the centreline.
 */
export function waveCrest(
  layer: WaveLayerSpec,
  x: number,
  tSec: number,
  headX: number,
): number {
  'worklet';
  const s = waveShape(layer, x, tSec);
  const profile = layer.crestFloor + (1 - layer.crestFloor) * (0.5 + 0.5 * s);
  return waveEnvelope(x, headX) * profile;
}

/**
 * Playback position (seconds) extrapolated on the UI thread from an anchor
 * sampled on the JS thread. This is the smoothness fix for tick-based
 * progress (1000ms React updates): between ticks the playhead - and hence
 * the wave envelope - advances every frame instead of jumping each tick.
 */
export function extrapolatePosition(
  anchorPosSec: number,
  anchorClockMs: number,
  clockMs: number,
  isPlaying: boolean,
  durationSec: number,
): number {
  'worklet';
  const elapsed = isPlaying ? Math.max(0, clockMs - anchorClockMs) / 1000 : 0;
  const pos = Math.max(0, anchorPosSec + elapsed);
  return durationSec > 0 && pos > durationSec ? durationSec : pos;
}

/** Inset (px) mapping progress onto the thumb's travel range: equal to the
 *  resting thumb radius, so the thumb centre reaches the track ends. */
export const WAVE_HEAD_INSET = 7;

/** Map 0..1 progress to an x px position, inset so the head meets the
 *  centre of the slider thumb instead of the track end. */
export function progressToHeadX(
  progress: number,
  width: number,
  inset: number,
): number {
  'worklet';
  const travel = Math.max(0, width - inset * 2);
  return inset + clamp01(progress) * travel;
}

/** Map 0..1 progress to an x px position across the full track width,
 *  with no thumb inset. Used for the buffered segment endpoint, which is
 *  a position on the track itself: at progress 1 it must reach the
 *  track's right edge, not stop a thumb-radius short of it. */
export function progressToTrackX(progress: number, width: number): number {
  'worklet';
  return clamp01(progress) * Math.max(0, width);
}

/** Slowest wave playback rate (see modulatedTime), relative to the
 *  layers' nominal periods. */
export const WAVE_SPEED_MIN = 0.7;

/** Fastest wave playback rate, reached halfway through each cycle. The
 *  long-term average rate is (MIN+MAX)/2. */
export const WAVE_SPEED_MAX = 3;

/** Period (seconds) of the speed-modulation cycle: slowest at the start
 *  of each cycle, fastest halfway through, back to slowest at the end. */
export const WAVE_SPEED_PERIOD = 14;

/** Long-term average rate of the oscillating speed ((MIN+MAX)/2). */
export const WAVE_SPEED_MEAN = (WAVE_SPEED_MIN + WAVE_SPEED_MAX) / 2;

/** Half-width (in 1s buckets) of the moving average applied to the
 *  per-second energy before normalizing, so section-to-section speed
 *  changes ramp over a few seconds instead of stepping per second. */
export const WAVE_ENERGY_SMOOTH_HALF_WINDOW_SEC = 2;

/** RMS floor for the dB conversion (-80 dB): digital silence in a bucket
 *  would otherwise be -inf and poison the percentile range. */
const WAVE_ENERGY_RMS_FLOOR = 1e-4;

function percentileOfSorted(sorted: number[], p: number): number {
  'worklet';
  const rank = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.min(sorted.length - 1, lo + 1);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (rank - lo);
}

/**
 * Per-song-normalised energy (0..1) at a playback position, from
 * per-second linear RMS values (index = second, as stored by the
 * native beat pass). Each second is converted to dB (20·log10 RMS,
 * floored), smoothed with a ±WAVE_ENERGY_SMOOTH_HALF_WINDOW_SEC moving
 * average, then mapped against the song's OWN 10th/90th percentile:
 * per-song normalization makes the quiet-intro/loud-chorus contrast
 * span the full range regardless of mastering volume. A song with a
 * constant level (p90 <= p10) reads as 0.5 (mid speed). The value at
 * the position is linearly interpolated between bucket centres.
 * Undefined for an empty/unusable series or invalid position.
 */
export function normalizedEnergyAtPosition(
  energiesRms?: number[],
  positionSec?: number,
): number | undefined {
  'worklet';
  if (
    !energiesRms ||
    energiesRms.length === 0 ||
    positionSec === undefined ||
    !Number.isFinite(positionSec)
  ) {
    return undefined;
  }
  const rms = energiesRms.filter(v => Number.isFinite(v) && v >= 0);
  if (rms.length === 0) return undefined;
  if (rms.length === 1) return 0.5;
  const db = rms.map(v => 20 * Math.log10(Math.max(v, WAVE_ENERGY_RMS_FLOOR)));
  const half = WAVE_ENERGY_SMOOTH_HALF_WINDOW_SEC;
  const smoothed = db.map((_, i) => {
    const from = Math.max(0, i - half);
    const to = Math.min(db.length - 1, i + half);
    let sum = 0;
    for (let j = from; j <= to; j++) sum += db[j];
    return sum / (to - from + 1);
  });
  const sorted = [...smoothed].sort((a, b) => a - b);
  const lo = percentileOfSorted(sorted, 10);
  const hi = percentileOfSorted(sorted, 90);
  if (!(hi > lo)) return 0.5;
  // Bucket i covers [i, i+1)s, centre i+0.5: sample it at pos-0.5.
  const x = Math.min(smoothed.length - 1, Math.max(0, positionSec - 0.5));
  const i = Math.floor(x);
  const j = Math.min(smoothed.length - 1, i + 1);
  const value = smoothed[i] + (smoothed[j] - smoothed[i]) * (x - i);
  return clamp01((value - lo) / (hi - lo));
}

/** Wave speed for a normalized energy: linear across the full
 *  [WAVE_SPEED_MIN, WAVE_SPEED_MAX] range, so quiet parts crawl at the
 *  slowest rate the oscillating speed reaches and loud parts hit the
 *  fastest. Undefined for a non-finite input. */
export function waveSpeedForEnergy(energy?: number): number | undefined {
  'worklet';
  if (energy === undefined || !Number.isFinite(energy)) return undefined;
  return WAVE_SPEED_MIN + (WAVE_SPEED_MAX - WAVE_SPEED_MIN) * clamp01(energy);
}

/** Wave speed at a playback position from the local (per-song
 *  normalized) energy there. Undefined when no usable energy series
 *  is stored - callers keep the oscillating speed. */
export function waveSpeedAtEnergyPosition(
  energiesRms?: number[],
  positionSec?: number,
): number | undefined {
  'worklet';
  return waveSpeedForEnergy(
    normalizedEnergyAtPosition(energiesRms, positionSec),
  );
}

/**
 * Effective wave time for a given number of elapsed seconds `u` since a
 * speed reset (play/resume, seek, track change), with the playback rate
 * modulated periodically between WAVE_SPEED_MIN and WAVE_SPEED_MAX:
 *   rate(u) = MEAN - AMP*cos(2πu/PERIOD)
 * where MEAN=(MIN+MAX)/2 and AMP=(MAX-MIN)/2, so it starts at the
 * slowest (MIN), peaks at PERIOD/2 (MAX), and returns to slowest at
 * PERIOD. This is the closed-form integral of that rate, so phase
 * stays continuous across resets (the caller accumulates the value at
 * reset time as an offset):
 *   tau(u) = MEAN*u - (AMP*PERIOD/2π) * sin(2πu/PERIOD)
 * tau(0)=0, tau(PERIOD)=MEAN*PERIOD (long-term average rate MEAN), and
 * the rate is always positive (MIN>0) so tau is monotonic.
 *
 * When `speed` is given (beat/energy-synced: see
 * waveSpeedAtEnergyPosition) the rate is that constant instead -
 * tau(u) = speed*u, no oscillation. Callers fold tau at the *old*
 * speed into their phase offset before switching speed (e.g. when the
 * local energy at a new position differs), so the wave phase never
 * jumps.
 */
export function modulatedTime(uSec: number, speed?: number): number {
  'worklet';
  const u = Math.max(0, uSec);
  if (speed !== undefined && Number.isFinite(speed) && speed > 0) {
    return speed * u;
  }
  const mean = WAVE_SPEED_MEAN;
  const amp = (WAVE_SPEED_MAX - WAVE_SPEED_MIN) / 2;
  return (
    mean * u -
    ((amp * WAVE_SPEED_PERIOD) / TAU) * Math.sin((TAU * u) / WAVE_SPEED_PERIOD)
  );
}

/** How close (seconds) the reported/extrapolated position must be to an
 *  optimistic seek target before the seek hold is released. */
export const WAVE_SEEK_TOLERANCE_SEC = 1;

/** How long (ms) an optimistic seek hold is kept before giving up and
 *  falling back to the reported position (seek failed or never landed). */
export const WAVE_SEEK_HOLD_TIMEOUT_MS = 2500;

/** Has the (extrapolated) playback position caught up with an optimistic
 *  seek target to within tolerance? */
export function hasSeekCaughtUp(
  posSec: number,
  targetSec: number,
  toleranceSec: number,
): boolean {
  'worklet';
  return Math.abs(posSec - targetSec) <= toleranceSec;
}

/** Normalised bar-thickness growth while pressing/scrubbing, derived from
 *  the animated thumb radius: 0 at rest radius, 1 at scrub radius. The
 *  track/wave thickness morphs by this factor so the whole bar grows to
 *  the (scrubbing) thumb diameter on press and shrinks back on release,
 *  in lockstep with the thumb animation that drives the radius. */
export function scrubGrow(
  thumbRadius: number,
  restRadius: number,
  scrubRadius: number,
): number {
  'worklet';
  const range = scrubRadius - restRadius;
  if (range <= 0) {
    return 0;
  }
  return clamp01((thumbRadius - restRadius) / range);
}

/** Inverse of `progressToHeadX`: touch x (px, relative to the wave canvas)
 *  back to 0..1 progress, for scrub gestures. */
export function xToProgress(x: number, width: number, inset: number): number {
  'worklet';
  const travel = width - inset * 2;
  if (travel <= 0) {
    return 0;
  }
  return clamp01((x - inset) / travel);
}
