jest.mock('../../specs/NativeNoxModule', () => ({ __esModule: true, default: {} }));

import { planBeatCrossfade } from '../../src/utils/ffmpeg/beatmatching';

const grid = (start: number, period: number, count: number) =>
  Array.from({ length: count }, (_, i) => start + i * period);

describe('planBeatCrossfade (snap-only, no tempo manipulation)', () => {
  test('equal tempo: entry beat coincides with track-1 beat during fade', () => {
    // 120bpm both, track2 phase-shifted by 0.2s
    const plan = planBeatCrossfade({
      song1Beats: grid(0.5, 0.5, 400),
      song2Beats: grid(0.7, 0.5, 400),
      crossfadeInterval: 5,
      bRepeat: 180,
      aRepeat: 10,
    });
    expect(plan).not.toBeNull();
    // out point is a track-1 beat at/before effective end
    expect(plan!.outPoint).toBeLessThanOrEqual(180);
    expect(plan!.outPoint).toBeCloseTo(180, 5);
    // chosen beats land at the same wall-clock offset into the fade
    const triggerAt = plan!.outPoint - 5;
    expect(plan!.entryBeat - plan!.inPoint).toBeCloseTo(
      plan!.triggerBeat - triggerAt,
      5,
    );
    expect(plan!.driftMs).toBeLessThan(1);
  });

  test('double-time track 2 folds (bpm2*ratio ~= bpm1 => ratio 0.5)', () => {
    const plan = planBeatCrossfade({
      song1Beats: grid(0.5, 0.5, 400), // 120bpm
      song2Beats: grid(0.3, 0.25, 800), // 240bpm
      crossfadeInterval: 5,
      bRepeat: 180,
      aRepeat: 10,
    });
    expect(plan?.ratio).toBe(0.5);
  });

  test('tempo mismatch beyond 8% after folding -> null (no stretching)', () => {
    const plan = planBeatCrossfade({
      song1Beats: grid(0.5, 0.5, 400), // 120bpm
      song2Beats: grid(0.5, 60 / 150, 500), // 150bpm, +25%
      crossfadeInterval: 5,
      bRepeat: 180,
      aRepeat: 10,
    });
    expect(plan).toBeNull();
  });

  test('small tempo diff rejected when drift over fade exceeds budget', () => {
    // 120 vs 123bpm = 2.5% diff, but over 5s at 120bpm drifts ~125ms > 90ms
    const plan = planBeatCrossfade({
      song1Beats: grid(0.5, 0.5, 400),
      song2Beats: grid(0.5, 60 / 123, 400),
      crossfadeInterval: 5,
      bRepeat: 180,
      aRepeat: 10,
    });
    expect(plan).toBeNull();
  });

  test('same small diff accepted for a short fade', () => {
    const plan = planBeatCrossfade({
      song1Beats: grid(0.5, 0.5, 400),
      song2Beats: grid(0.5, 60 / 123, 400),
      crossfadeInterval: 2,
      bRepeat: 180,
      aRepeat: 10,
    });
    expect(plan).not.toBeNull();
    expect(plan!.driftMs).toBeLessThanOrEqual(90);
  });

  test('missing / sparse / irregular beats -> null', () => {
    const base = { crossfadeInterval: 5, bRepeat: 180, aRepeat: 10 };
    expect(
      planBeatCrossfade({ ...base, song1Beats: [], song2Beats: grid(0, 0.5, 100) }),
    ).toBeNull();
    expect(
      planBeatCrossfade({ ...base, song1Beats: grid(0, 0.5, 100), song2Beats: [] }),
    ).toBeNull();
    expect(
      planBeatCrossfade({
        ...base,
        song1Beats: grid(0, 0.5, 3),
        song2Beats: grid(0, 0.5, 100),
      }),
    ).toBeNull();
    // rubato: jittered intervals
    const jittered = grid(0, 0.5, 200).map((b, i) => b + (i % 2 ? 0.2 : -0.2));
    expect(
      planBeatCrossfade({
        ...base,
        song1Beats: jittered,
        song2Beats: grid(0, 0.5, 200),
      }),
    ).toBeNull();
  });

  test('no track-1 beat within searchOut of effective end -> null', () => {
    const plan = planBeatCrossfade({
      song1Beats: grid(0.5, 0.5, 300), // ends at ~150s
      song2Beats: grid(0.7, 0.5, 400),
      crossfadeInterval: 5,
      bRepeat: 180,
      aRepeat: 10,
      searchOutSec: 10,
    });
    expect(plan).toBeNull();
  });

  test('entry stays within searchIn of aRepeat', () => {
    const plan = planBeatCrossfade({
      song1Beats: grid(0.5, 0.5, 400),
      song2Beats: grid(0.7, 0.5, 400),
      crossfadeInterval: 5,
      bRepeat: 180,
      aRepeat: 10,
      searchInSec: 2,
    });
    expect(plan).not.toBeNull();
    expect(Math.abs(plan!.inPoint - 10)).toBeLessThanOrEqual(2);
  });

  test('real fixture grids (dsp) produce a plan or a clean null', () => {
    // fixtures are first ~2min of two songs; use their last beat as effEnd
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const s1: number[] = require('../beatmatching/song1.dsp.json');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const s2: number[] = require('../beatmatching/song2.dsp.json');
    const plan = planBeatCrossfade({
      song1Beats: s1,
      song2Beats: s2,
      crossfadeInterval: 5,
      bRepeat: s1[s1.length - 1],
      aRepeat: 0,
    });
    // tempos of the fixture pair may legitimately not fold; either way no throw
    if (plan) {
      expect(plan.driftMs).toBeLessThanOrEqual(90);
      expect(plan.tempoDiffPct).toBeLessThanOrEqual(8);
    }
  });
});
