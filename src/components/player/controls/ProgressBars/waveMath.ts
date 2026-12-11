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
