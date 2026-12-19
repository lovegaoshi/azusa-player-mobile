import { getSongBeat, getSongEnergy } from '../db/sqlAPI';
import { setSongBeat } from '../db/sqlStorage';
import logger from '../logger';
import NativeNoxModule from '@specs/NativeNoxModule';
import { isAndroid } from '../RNUtils';

export interface IBeatCrossfadePlan {
  /** set BRepeatDuration to this: last beat of track 1 at/before its effective end.
   *  The existing trigger (position > bRepeat - crossfade) then fires the fade
   *  ending exactly on this beat. */
  outPoint: number;
  /** seek track 2 to this in crossFadePrepare: the media position whose beat
   *  grid coincides with track 1's at the moment the fade starts. */
  inPoint: number;
  /** track-1 beat chosen to coincide (during the fade) */
  triggerBeat: number;
  /** track-2 beat chosen to coincide with triggerBeat */
  entryBeat: number;
  period1Sec: number;
  period2Sec: number;
  /** tempo fold applied to track 2 (0.5 | 1 | 2): bpm2 * ratio ~= bpm1 */
  ratio: number;
  tempoDiffPct: number;
  /** accumulated beat drift over the fade, ms (no tempo adjustment is made) */
  driftMs: number;
}

interface IBeatMatch {
  song1Beats: number[];
  song2Beats: number[];
  /** crossfade duration, seconds */
  crossfadeInterval: number;
  /** track 1 effective end (ABRepeat-B / silence-trimmed end), seconds */
  bRepeat: number;
  /** track 2 default entry (ABRepeat-A), seconds */
  aRepeat?: number;
  /** max seconds track 2's entry may move from aRepeat */
  searchInSec?: number;
  /** max seconds track 1's out point may sit before bRepeat */
  searchOutSec?: number;
}

const MIN_BEATS = 8;
const MAX_TEMPO_DIFF_PCT = 8;
// BBPlayer caps drift at 45ms per side (90ms total) for its no-stretch alignment.
const MAX_DRIFT_MS = 90;
// median absolute deviation of beat intervals, relative to the median period
const MAX_PERIOD_MAD_RATIO = 0.1;
const DEFAULT_SEARCH_SEC = 10;

const sanitizeBeats = (beats: number[] = []) =>
  [...new Set(beats.filter(b => Number.isFinite(b) && b >= 0))].sort(
    (a, b) => a - b,
  );

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const estimatePeriod = (beats: number[]) => {
  if (beats.length < MIN_BEATS) return undefined;
  const diffs = beats.slice(1).map((beat, i) => beat - beats[i]);
  const period = median(diffs);
  if (period <= 0) return undefined;
  const mad = median(diffs.map(d => Math.abs(d - period)));
  if (mad / period > MAX_PERIOD_MAD_RATIO) return undefined;
  return period;
};

/**
 * Snap-only beat crossfade (no tempo manipulation): pick a track-1 beat at
 * fade-out end and a track-2 entry whose beat grid coincides with track 1's
 * during the fade. Returns null (caller keeps ABRepeat points) when beats are
 * missing/unreliable, tempos don't fold within tolerance, or the unaided
 * drift over the fade would exceed MAX_DRIFT_MS.
 */
export const planBeatCrossfade = ({
  song1Beats,
  song2Beats,
  crossfadeInterval: fadeSec,
  bRepeat: effEnd1,
  aRepeat = 0,
  searchInSec = DEFAULT_SEARCH_SEC,
  searchOutSec = DEFAULT_SEARCH_SEC,
}: IBeatMatch): IBeatCrossfadePlan | null => {
  const beats1 = sanitizeBeats(song1Beats);
  const beats2 = sanitizeBeats(song2Beats);
  const period1 = estimatePeriod(beats1);
  const period2 = estimatePeriod(beats2);
  if (
    period1 === undefined ||
    period2 === undefined ||
    fadeSec <= 0 ||
    effEnd1 <= fadeSec
  ) {
    return null;
  }

  const bpm1 = 60 / period1;
  const bpm2 = 60 / period2;
  const ratio = [0.5, 1, 2].reduce(
    (best, r) =>
      Math.abs((bpm2 * r) / bpm1 - 1) < Math.abs((bpm2 * best) / bpm1 - 1)
        ? r
        : best,
    0.5,
  );
  const tempoDiffPct = Math.abs((bpm2 * ratio) / bpm1 - 1) * 100;
  if (tempoDiffPct > MAX_TEMPO_DIFF_PCT) return null;

  const foldedPeriod2 = period2 / ratio;
  const driftMs =
    fadeSec * Math.abs(1 / period1 - 1 / foldedPeriod2) * period1 * 1000;
  if (driftMs > MAX_DRIFT_MS) return null;

  // track 1: fade ends on the last beat at/before its effective end
  const outPoint = [...beats1].reverse().find(b => b <= effEnd1);
  if (outPoint === undefined || effEnd1 - outPoint > searchOutSec) return null;
  const triggerAt = outPoint - fadeSec;
  if (triggerAt <= 0) return null;

  // track 1 beats that fall inside the fade (allow one beat before it starts)
  const fadeBeats1 = beats1.filter(
    b => b >= triggerAt - period1 && b <= outPoint,
  );
  const entryBeats2 = beats2.filter(
    b => b >= aRepeat && b <= aRepeat + searchInSec + fadeSec,
  );
  if (fadeBeats1.length === 0 || entryBeats2.length === 0) return null;

  // entry seek such that entryBeat (track 2) lands exactly on triggerBeat
  // (track 1) in wall-clock time: both occur (beat - mediaPos) after fade start.
  let best: IBeatCrossfadePlan | null = null;
  let bestScore = Infinity;
  for (const triggerBeat of fadeBeats1) {
    for (const entryBeat of entryBeats2) {
      const inPoint = entryBeat - (triggerBeat - triggerAt);
      if (inPoint < Math.max(0, aRepeat - searchInSec) || inPoint < 0) continue;
      if (inPoint - aRepeat > searchInSec) continue;
      // prefer entries near the unadjusted aRepeat, alignments near mid-fade
      const score =
        Math.abs(inPoint - aRepeat) +
        0.25 * Math.abs(triggerBeat - (triggerAt + fadeSec / 2));
      if (score < bestScore) {
        bestScore = score;
        best = {
          outPoint,
          inPoint,
          triggerBeat,
          entryBeat,
          period1Sec: period1,
          period2Sec: period2,
          ratio,
          tempoDiffPct,
          driftMs,
        };
      }
    }
  }
  return best;
};

/** Back-compat tuple form: [track1 outPoint, track2 inPoint] or null. */
export const beatMatch = (input: IBeatMatch): [number, number] | null => {
  const plan = planBeatCrossfade(input);
  return plan ? [plan.outPoint, plan.inPoint] : null;
};

export const setNoxBeats = async (path: string, song: NoxMedia.Song) => {
  const parsedPath = path.startsWith('file://') ? path : 'file://' + path;
  // Skip only when both series are stored: rows written before energy
  // existed have beats but a null energy column, and get one native
  // pass to backfill (beats are recomputed identically in that pass).
  if (
    !isAndroid ||
    (getSongBeat(song.id) !== undefined && getSongEnergy(song.id) !== undefined)
  ) {
    return;
  }
  logger.debug(
    `[beatDetection] now starting FFMPEG/darsosDSP beatroot beat detection for ${song.id}`,
  );
  // Single native pass returning beats + per-second RMS energy; fall
  // back to the beats-only call if the running binary predates it.
  const beatEnergy =
    await NativeNoxModule?.calcBeatEnergyFromFile?.(parsedPath);
  const beats =
    beatEnergy?.beats ??
    (await NativeNoxModule?.calcBeatsFromFile?.(parsedPath)) ??
    [];
  const energies = beatEnergy?.energies;
  logger.debug(
    beats.length > 0
      ? `[beatDetection] beat calculation saved for ${song.id}`
      : `[beatDetection] no beats found for ${song.id}`,
  );
  await setSongBeat(song.id, beats, energies);
};
