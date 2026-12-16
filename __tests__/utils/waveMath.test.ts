import {
  WAVE_HEAD_INSET,
  WAVE_LAYERS,
  WAVE_SEEK_TOLERANCE_SEC,
  WAVE_SPEED_MAX,
  WAVE_SPEED_MEAN,
  WAVE_SPEED_MIN,
  WAVE_SPEED_PERIOD,
  WAVE_START_LENGTH,
  WAVE_START_OFFSET,
  WAVE_STEP_X,
  clamp01,
  extrapolatePosition,
  hasSeekCaughtUp,
  modulatedTime,
  normalizedEnergyAtPosition,
  progressToHeadX,
  progressToTrackX,
  scrubGrow,
  smoothstep,
  waveCrest,
  waveEnvelope,
  waveSpeedAtEnergyPosition,
  waveSpeedForEnergy,
  waveStepX,
  xToProgress,
} from '../../src/components/player/controls/ProgressBars/waveMath';

const FRONT = WAVE_LAYERS[WAVE_LAYERS.length - 1];

describe('waveMath (Samsung-style wavy progress bar)', () => {
  test('clamp01 and smoothstep are bounded with zero slope at the ends', () => {
    expect(clamp01(-1)).toBe(0);
    expect(clamp01(2)).toBe(1);
    expect(clamp01(0.5)).toBe(0.5);
    expect(clamp01(NaN)).toBe(0);

    expect(smoothstep(0, 10, -5)).toBe(0);
    expect(smoothstep(0, 10, 15)).toBe(1);
    expect(smoothstep(0, 10, 5)).toBeCloseTo(0.5);

    // C1 at the ends: slope near an edge << slope in the middle, so the
    // envelope tapers have no visible kink.
    const endSlope = smoothstep(0, 10, 0.01) - smoothstep(0, 10, 0);
    const midSlope = smoothstep(0, 10, 5.01) - smoothstep(0, 10, 5);
    expect(endSlope).toBeLessThan(midSlope / 10);
  });

  test('envelope is 0 at the start and at the playhead, 1 in between', () => {
    expect(waveEnvelope(0, 300)).toBe(0);
    expect(waveEnvelope(300, 300)).toBe(0);
    expect(waveEnvelope(150, 300)).toBe(1);
    // stays within [0, 1] everywhere, including past the head
    for (let x = -10; x <= 400; x += 7) {
      const env = waveEnvelope(x, 300);
      expect(env).toBeGreaterThanOrEqual(0);
      expect(env).toBeLessThanOrEqual(1);
    }
  });

  test('crest stays flat for WAVE_START_OFFSET px then ramps up', () => {
    const headX = 320;
    // flat from the left edge until the offset, at any time
    for (const t of [0, 1.7, 4.2]) {
      for (let x = 0; x < WAVE_START_OFFSET; x += 3) {
        expect(waveCrest(FRONT, x, t, headX)).toBe(0);
        expect(waveEnvelope(x, headX)).toBe(0);
      }
    }
    expect(waveEnvelope(WAVE_START_OFFSET, headX)).toBe(0);
    // fully ramped by offset + ramp length (well clear of the head taper)
    expect(waveEnvelope(WAVE_START_OFFSET + WAVE_START_LENGTH, headX)).toBe(1);
    // and the crest does rise shortly after the offset
    let max = 0;
    for (let t = 0; t < 5; t += 0.13) {
      for (let x = WAVE_START_OFFSET; x <= WAVE_START_OFFSET + 60; x += 4) {
        max = Math.max(max, waveCrest(FRONT, x, t, headX));
      }
    }
    expect(max).toBeGreaterThan(0.5);
  });

  test('crest never goes below the centreline and tapers into the thumb', () => {
    for (const layer of WAVE_LAYERS) {
      for (let t = 0; t < 6; t += 0.37) {
        // exactly at the playhead the crest is always 0 (converges to thumb)
        expect(waveCrest(layer, 300, t, 300)).toBe(0);
        // and at the left edge
        expect(waveCrest(layer, 0, t, 300)).toBe(0);
        for (let x = 0; x <= 300; x += 11) {
          const crest = waveCrest(layer, x, t, 300);
          expect(crest).toBeGreaterThanOrEqual(0);
          expect(crest).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  test('a crest is already visible early in a track (short played width)', () => {
    // headX ~10% into a 350px track: taper lengths must shrink with the
    // played width or the whole crest would sit inside the thumb taper.
    let max = 0;
    for (let t = 0; t < 5; t += 0.11) {
      for (let x = 0; x <= 36; x += 2) {
        max = Math.max(max, waveCrest(FRONT, x, t, 36));
      }
    }
    expect(max).toBeGreaterThan(0.15);
  });

  test('short spans: damped amplitude and dense sampling stay smooth', () => {
    // Adaptive step: ~24 samples across the played width on short spans,
    // capped at WAVE_STEP_X for normal widths.
    expect(waveStepX(40)).toBe(2);
    expect(waveStepX(96)).toBe(4);
    expect(waveStepX(144)).toBe(WAVE_STEP_X);
    expect(waveStepX(340)).toBe(WAVE_STEP_X);
    expect(waveStepX(0)).toBe(2);

    // At headX=40 (span ~30px past the start offset) the envelope peak is
    // damped well below 1: a shallow emerging hill, not a full-height
    // narrow spike squeezed between the start and tail tapers.
    const headX = 40;
    let envMax = 0;
    for (let x = 0; x <= headX; x += 1) {
      envMax = Math.max(envMax, waveEnvelope(x, headX));
    }
    expect(envMax).toBeLessThan(0.5);
    expect(envMax).toBeGreaterThan(0.2);
    // ...but the wave is still visible (not hidden until a cutoff):
    // peak crest is a couple of px at front-layer amplitude.
    let crestMax = 0;
    for (let t = 0; t < 5; t += 0.07) {
      for (let x = 0; x <= headX; x += 1) {
        crestMax = Math.max(crestMax, waveCrest(FRONT, x, t, headX));
      }
    }
    expect(crestMax).toBeGreaterThan(0.15);
    expect(crestMax * FRONT.amplitude).toBeLessThan(3.5);

    // No angular point: the polyline second difference at the adaptive
    // step stays sub-pixel (at the fixed 6px step on this span it was
    // several px - the pointy hill).
    const step = waveStepX(headX);
    const t = 1.3;
    let maxKinkPx = 0;
    let prev = waveCrest(FRONT, 0, t, headX) * FRONT.amplitude;
    let curr = waveCrest(FRONT, step, t, headX) * FRONT.amplitude;
    for (let x = step * 2; x <= headX; x += step) {
      const next = waveCrest(FRONT, x, t, headX) * FRONT.amplitude;
      maxKinkPx = Math.max(maxKinkPx, Math.abs(next - 2 * curr + prev));
      prev = curr;
      curr = next;
    }
    expect(maxKinkPx).toBeLessThan(0.6);
  });

  test('crest humps rise well above their troughs mid-track', () => {
    let min = Infinity;
    let max = -Infinity;
    for (let t = 0; t < 8; t += 0.05) {
      const crest = waveCrest(FRONT, 150, t, 400);
      min = Math.min(min, crest);
      max = Math.max(max, crest);
    }
    expect(max).toBeGreaterThan(0.9);
    expect(min).toBeGreaterThanOrEqual(FRONT.crestFloor - 0.01);
    expect(min).toBeLessThan(FRONT.crestFloor + 0.15);
  });

  test('wave shape is fixed in px space: it does not stretch with progress', () => {
    // Regression test for the old implementation, whose control points were
    // spaced by progress*width. Away from the head taper, the crest at a
    // given x must be identical no matter how far the playhead has advanced.
    for (const t of [0, 1.3, 2.87]) {
      for (let x = 40; x <= 120; x += 13) {
        expect(waveCrest(FRONT, x, t, 200)).toBeCloseTo(
          waveCrest(FRONT, x, t, 320),
          10,
        );
      }
    }
  });

  test('smooth: no visible jumps between adjacent px or adjacent frames', () => {
    const headX = 320;
    const t = 1.234;
    let maxSpatial = 0;
    let maxKink = 0;
    for (let x = 1; x < headX; x += 1) {
      const prev = waveCrest(FRONT, x - 1, t, headX);
      const curr = waveCrest(FRONT, x, t, headX);
      const next = waveCrest(FRONT, x + 1, t, headX);
      maxSpatial = Math.max(maxSpatial, Math.abs(curr - prev));
      // second difference: a kink/jump would show up here even though a
      // sine's natural first-difference slope (~0.2px/px) is expected.
      maxKink = Math.max(maxKink, Math.abs(next - 2 * curr + prev));
    }
    // gentle slope (no steep walls) and no kinks: the curve is C1-smooth
    expect(maxSpatial * FRONT.amplitude).toBeLessThan(0.35);
    expect(maxKink * FRONT.amplitude).toBeLessThan(0.05);

    let maxTemporal = 0;
    const frame = 1 / 60;
    for (let tt = 0; tt < 5; tt += frame) {
      for (let x = 20; x < headX; x += 3) {
        const d = Math.abs(
          waveCrest(FRONT, x, tt + frame, headX) -
            waveCrest(FRONT, x, tt, headX),
        );
        maxTemporal = Math.max(maxTemporal, d);
      }
    }
    // per-frame (60fps) crest change * amplitude stays sub-pixel: the wave
    // phase alone can never produce a visible pop.
    expect(maxTemporal * FRONT.amplitude).toBeLessThan(0.2);
  });

  test('STEP_X polyline approximates the true crest to sub-pixel accuracy', () => {
    // Justifies sampling every 8px instead of Samsung's 2px: linear
    // interpolation between samples deviates from the true curve by
    // a fraction of a pixel everywhere.
    const headX = 340;
    const t = 2.5;
    let maxErrPx = 0;
    for (let x = 0; x < headX; x += 0.5) {
      const x0 = Math.floor(x / WAVE_STEP_X) * WAVE_STEP_X;
      const x1 = Math.min(x0 + WAVE_STEP_X, headX);
      const y0 = waveCrest(FRONT, x0, t, headX) * FRONT.amplitude;
      const y1 = waveCrest(FRONT, x1, t, headX) * FRONT.amplitude;
      const interp = y0 + (y1 - y0) * ((x - x0) / Math.max(1, x1 - x0));
      const truth = waveCrest(FRONT, x, t, headX) * FRONT.amplitude;
      maxErrPx = Math.max(maxErrPx, Math.abs(truth - interp));
    }
    expect(maxErrPx).toBeLessThan(0.2);
  });

  test('layers are ordered back-to-front by amplitude', () => {
    const amplitudes = WAVE_LAYERS.map(l => l.amplitude);
    const sorted = [...amplitudes].sort((a, b) => b - a);
    expect(amplitudes).toEqual(sorted);
    for (const layer of WAVE_LAYERS) {
      expect(layer.wavelength).toBeGreaterThan(80);
      expect(layer.period).toBeGreaterThan(0);
      expect(layer.crestFloor).toBeGreaterThan(0);
      expect(layer.crestFloor).toBeLessThan(1);
    }
  });

  test('modulatedTime starts slowest, cycles faster/slower, stays monotonic', () => {
    const P = WAVE_SPEED_PERIOD;
    const mean = (WAVE_SPEED_MIN + WAVE_SPEED_MAX) / 2;
    expect(WAVE_SPEED_MIN).toBe(0.7);
    expect(WAVE_SPEED_MAX).toBe(3);
    expect(modulatedTime(0)).toBe(0);
    // one full cycle advances by the mean rate (average rate = mean)
    expect(modulatedTime(P)).toBeCloseTo(mean * P, 6);
    expect(modulatedTime(P * 3)).toBeCloseTo(mean * P * 3, 6);
    // numeric derivative: slowest (MIN) at cycle start, fastest (MAX) midway
    const h = 0.001;
    const rateAt = (u: number) =>
      (modulatedTime(u + h) - modulatedTime(Math.max(0, u - h))) /
      (u === 0 ? h : 2 * h);
    expect(rateAt(0)).toBeCloseTo(WAVE_SPEED_MIN, 1);
    expect(rateAt(P / 2)).toBeCloseTo(WAVE_SPEED_MAX, 1);
    expect(rateAt(P)).toBeCloseTo(WAVE_SPEED_MIN, 1);
    // still lags the mean-rate line early in the cycle, monotonic throughout
    expect(modulatedTime(P / 4)).toBeLessThan(mean * (P / 4));
    let prev = -Infinity;
    for (let u = 0; u <= P * 2; u += 0.37) {
      const tau = modulatedTime(u);
      expect(tau).toBeGreaterThan(prev);
      prev = tau;
    }
    // phase-continuous reset: folding tau(u1) into an offset and restarting
    // the clock keeps the total identical at the reset instant, while the
    // rate jumps back to slowest (that jump is the point of the reset)
    const u1 = 5.3;
    const folded = modulatedTime(u1);
    expect(folded + modulatedTime(0)).toBeCloseTo(modulatedTime(u1), 10);
    const rateAfterReset = (folded + modulatedTime(h) - folded) / h;
    expect(rateAfterReset).toBeCloseTo(WAVE_SPEED_MIN, 1);
  });

  test('modulatedTime with explicit speed (energy-synced rate)', () => {
    // constant-speed form: linear, no oscillation; invalid speed falls
    // back to the oscillating integral
    expect(modulatedTime(2, 2)).toBeCloseTo(4);
    expect(modulatedTime(2, WAVE_SPEED_MAX)).toBeCloseTo(WAVE_SPEED_MAX * 2);
    expect(modulatedTime(2, 0)).toBeCloseTo(modulatedTime(2));
    expect(modulatedTime(2, NaN)).toBeCloseTo(modulatedTime(2));
    // phase-continuous switch: folding the old speed's elapsed time and
    // continuing at the new one matches a direct fold at the switch
    const folded = modulatedTime(3, WAVE_SPEED_MIN);
    expect(folded + modulatedTime(1, WAVE_SPEED_MAX)).toBeCloseTo(
      WAVE_SPEED_MIN * 3 + WAVE_SPEED_MAX,
    );
  });

  test('local energy: per-song normalized, full-range speed swing', () => {
    // quiet first minute (RMS 0.01 ≈ -40dB), loud second (0.3 ≈ -10.5dB)
    const energies = Array.from({ length: 120 }, (_, i) =>
      i < 60 ? 0.01 : 0.3,
    );

    expect(normalizedEnergyAtPosition(energies, 10)).toBeCloseTo(0);
    expect(normalizedEnergyAtPosition(energies, 110)).toBeCloseTo(1);
    expect(waveSpeedAtEnergyPosition(energies, 10)).toBe(WAVE_SPEED_MIN);
    expect(waveSpeedAtEnergyPosition(energies, 110)).toBe(WAVE_SPEED_MAX);

    // ramp across the section boundary, strictly between the extremes
    const s58 = waveSpeedAtEnergyPosition(energies, 58)!;
    const s60 = waveSpeedAtEnergyPosition(energies, 60)!;
    const s62 = waveSpeedAtEnergyPosition(energies, 62)!;
    expect(s58).toBeLessThan(s60);
    expect(s60).toBeLessThan(s62);
    expect(s60).toBeGreaterThan(WAVE_SPEED_MIN);
    expect(s60).toBeLessThan(WAVE_SPEED_MAX);

    // constant level -> p90 == p10 -> mid energy/speed, no NaN
    const constant = Array.from({ length: 60 }, () => 0.1);
    expect(normalizedEnergyAtPosition(constant, 30)).toBeCloseTo(0.5);
    expect(waveSpeedAtEnergyPosition(constant, 30)).toBeCloseTo(
      WAVE_SPEED_MEAN,
    );
    // digital silence (all-zero RMS) floors to constant -80dB -> 0.5
    expect(normalizedEnergyAtPosition([0, 0, 0, 0], 2)).toBeCloseTo(0.5);
    // a single bucket has no contrast to normalize
    expect(normalizedEnergyAtPosition([0.2], 0)).toBeCloseTo(0.5);

    // unusable input -> undefined (caller falls back to BPM/oscillation)
    expect(normalizedEnergyAtPosition(undefined, 10)).toBeUndefined();
    expect(normalizedEnergyAtPosition([], 10)).toBeUndefined();
    expect(normalizedEnergyAtPosition([NaN, -1], 10)).toBeUndefined();
    expect(normalizedEnergyAtPosition(energies, NaN)).toBeUndefined();
    expect(waveSpeedAtEnergyPosition(undefined, 10)).toBeUndefined();

    // energy -> speed mapping spans the full range and clamps
    expect(waveSpeedForEnergy(0)).toBe(WAVE_SPEED_MIN);
    expect(waveSpeedForEnergy(1)).toBe(WAVE_SPEED_MAX);
    expect(waveSpeedForEnergy(0.5)).toBeCloseTo(WAVE_SPEED_MEAN);
    expect(waveSpeedForEnergy(2)).toBe(WAVE_SPEED_MAX);
    expect(waveSpeedForEnergy(-1)).toBe(WAVE_SPEED_MIN);
    expect(waveSpeedForEnergy(undefined)).toBeUndefined();
    expect(waveSpeedForEnergy(NaN)).toBeUndefined();
  });

  test('hasSeekCaughtUp uses an inclusive tolerance window', () => {
    expect(WAVE_SEEK_TOLERANCE_SEC).toBeGreaterThan(0);
    expect(hasSeekCaughtUp(100, 100, WAVE_SEEK_TOLERANCE_SEC)).toBe(true);
    expect(
      hasSeekCaughtUp(
        100,
        100 + WAVE_SEEK_TOLERANCE_SEC,
        WAVE_SEEK_TOLERANCE_SEC,
      ),
    ).toBe(true);
    expect(
      hasSeekCaughtUp(
        100,
        100 + WAVE_SEEK_TOLERANCE_SEC + 0.1,
        WAVE_SEEK_TOLERANCE_SEC,
      ),
    ).toBe(false);
    expect(hasSeekCaughtUp(100, 50, WAVE_SEEK_TOLERANCE_SEC)).toBe(false);
  });

  test('extrapolatePosition advances only while playing and clamps', () => {
    // anchor: 30s into a 200s track at clock 1000ms
    expect(extrapolatePosition(30, 1000, 6000, true, 200)).toBe(35);
    expect(extrapolatePosition(30, 1000, 6000, false, 200)).toBe(30);
    // never past the end, never backwards
    expect(extrapolatePosition(199, 0, 60000, true, 200)).toBe(200);
    expect(extrapolatePosition(30, 1000, 0, true, 200)).toBe(30);
    // unknown duration: still advances, just unclamped above
    expect(extrapolatePosition(30, 0, 5000, true, 0)).toBe(35);
  });

  test('xToProgress is the inverse scrub mapping of progressToHeadX', () => {
    expect(WAVE_HEAD_INSET).toBeGreaterThan(0);
    // at the inset ends and in the middle
    expect(xToProgress(WAVE_HEAD_INSET, 350, WAVE_HEAD_INSET)).toBe(0);
    expect(xToProgress(350 - WAVE_HEAD_INSET, 350, WAVE_HEAD_INSET)).toBe(1);
    expect(xToProgress(175, 350, WAVE_HEAD_INSET)).toBeCloseTo(0.5);
    // round-trip across the range
    for (const p of [0, 0.1, 0.37, 0.5, 0.91, 1]) {
      const x = progressToHeadX(p, 350, WAVE_HEAD_INSET);
      expect(xToProgress(x, 350, WAVE_HEAD_INSET)).toBeCloseTo(p, 10);
    }
    // touches outside the travel range (and in the padding) clamp
    expect(xToProgress(-50, 350, WAVE_HEAD_INSET)).toBe(0);
    expect(xToProgress(0, 350, WAVE_HEAD_INSET)).toBe(0);
    expect(xToProgress(350, 350, WAVE_HEAD_INSET)).toBe(1);
    expect(xToProgress(9999, 350, WAVE_HEAD_INSET)).toBe(1);
    // degenerate widths / NaN collapse to 0 instead of NaN
    expect(xToProgress(10, 10, WAVE_HEAD_INSET)).toBe(0);
    expect(xToProgress(NaN, 350, WAVE_HEAD_INSET)).toBe(0);
  });

  test('scrubGrow maps thumb radius to 0 at rest, 1 at full press', () => {
    expect(scrubGrow(7, 7, 11)).toBe(0);
    expect(scrubGrow(11, 7, 11)).toBe(1);
    expect(scrubGrow(9, 7, 11)).toBeCloseTo(0.5);
    // clamped outside the range, degenerate range safe
    expect(scrubGrow(3, 7, 11)).toBe(0);
    expect(scrubGrow(20, 7, 11)).toBe(1);
    expect(scrubGrow(9, 7, 7)).toBe(0);
    expect(scrubGrow(NaN, 7, 11)).toBe(0);
  });

  test('progressToTrackX spans the full width (buffered end flush)', () => {
    // Buffered segment endpoint: progress 1 reaches the right edge -
    // unlike progressToHeadX, which stops a thumb-radius short.
    expect(progressToTrackX(1, 350)).toBe(350);
    expect(progressToTrackX(0, 350)).toBe(0);
    expect(progressToTrackX(0.5, 350)).toBeCloseTo(175);
    expect(progressToTrackX(1, 350)).toBeGreaterThan(
      progressToHeadX(1, 350, WAVE_HEAD_INSET),
    );
    expect(progressToTrackX(2, 350)).toBe(350);
    expect(progressToTrackX(-1, 350)).toBe(0);
    expect(progressToTrackX(NaN, 350)).toBe(0);
    expect(progressToTrackX(0.5, 0)).toBe(0);
  });

  test('progressToHeadX insets both ends and clamps progress', () => {
    expect(progressToHeadX(0, 350, 7)).toBe(7);
    expect(progressToHeadX(1, 350, 7)).toBe(343);
    expect(progressToHeadX(0.5, 350, 7)).toBeCloseTo(175);
    expect(progressToHeadX(-1, 350, 7)).toBe(7);
    expect(progressToHeadX(2, 350, 7)).toBe(343);
    expect(progressToHeadX(0.5, 10, 7)).toBe(7);
  });
});
