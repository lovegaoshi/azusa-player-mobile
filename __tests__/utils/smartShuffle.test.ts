import { shuffle, smartShuffle } from '../../src/utils/shuffle';

const sortedRandomShuffle = <T>(list: T[]) =>
  Array.from(list).sort(() => Math.random() - 0.5);

/**
 * Correctness + performance bench for the shuffle methods in @utils/shuffle.
 *
 * smartShuffle contract: return a permutation of the input (no song
 * lost/duplicated, input not mutated) with no two adjacent songs sharing
 * `parsedName`, whenever such an arrangement exists; otherwise the
 * minimum possible number of adjacent duplicates. Must hold at any size
 * (no length cutoff).
 *
 * Pre-rewrite baseline (median, this machine): the old smartShuffle in
 * Utils (since removed as unused) took ~0.2 ms at n=100, ~15 ms at
 * n=1000 (x100 time for x10 size -> O(n^2)) and ~830-1500 ms at n=10000
 * with its 1000-song cutoff removed; above the cutoff it fell back to
 * plain shuffle and adjacent duplicates returned. Both old
 * implementations also dropped/duplicated songs on lists with duplicate
 * parsedNames (splice index taken from the filtered array in Utils;
 * the tail swap written to a throwaway copy in shuffle.ts's dumberShuffle).
 */

type Mode = 'unique' | 'dup10' | 'half' | 'mostlySame';

const makeSongs = (n: number, mode: Mode): NoxMedia.Song[] =>
  Array.from({ length: n }, (_, i) => {
    let parsedName: string;
    switch (mode) {
      case 'unique':
        parsedName = `song-${i}`;
        break;
      case 'dup10':
        parsedName = `song-${i % Math.ceil(n / 10)}`;
        break;
      case 'half':
        parsedName = `song-${i % 2}`;
        break;
      case 'mostlySame':
        parsedName = i < Math.floor(n * 0.9) ? 'song-0' : `song-${i}`;
        break;
    }
    return { id: String(i), parsedName } as unknown as NoxMedia.Song;
  });

const countAdjacentDuplicates = (songs: NoxMedia.Song[]) =>
  songs.filter((s, i) => i > 0 && s.parsedName === songs[i - 1].parsedName)
    .length;

const expectPermutation = (input: NoxMedia.Song[], output: NoxMedia.Song[]) => {
  expect(output).toHaveLength(input.length);
  const ids = new Set(output.map(s => s.id));
  expect(ids.size).toBe(input.length);
  input.forEach(s => expect(ids.has(s.id)).toBe(true));
};

/** Minimum adjacent duplicates forced by the most frequent parsedName. */
const minAdjacentDuplicates = (songs: NoxMedia.Song[]) => {
  const freq = new Map<string, number>();
  songs.forEach(s => freq.set(s.parsedName, (freq.get(s.parsedName) ?? 0) + 1));
  const maxFreq = Math.max(0, ...freq.values());
  return Math.max(0, 2 * maxFreq - songs.length - 1);
};

const bench = (label: string, fn: () => unknown): number => {
  fn(); // warmup
  fn();
  let reps = 0;
  let elapsed = 0;
  const start = performance.now();
  // Batch runs until the window is wide enough to measure fractional
  // per-run times above the ~1ms resolution of performance.now().
  do {
    fn();
    reps += 1;
    elapsed = performance.now() - start;
  } while (elapsed < 50 && reps < 10000);
  const avg = elapsed / reps;
  // eslint-disable-next-line no-console
  console.log(
    `[bench] ${label.padEnd(30)} avg=${avg.toFixed(3)}ms ` +
      `reps=${String(reps).padStart(5)} window=${elapsed.toFixed(1)}ms`,
  );
  return avg;
};

describe('smartShuffle (@utils/shuffle)', () => {
  const shuffleFn = smartShuffle;

  test('handles empty and single-song lists', () => {
    expect(shuffleFn([])).toEqual([]);
    const one = makeSongs(1, 'unique');
    expect(shuffleFn(one)).toEqual(one);
  });

  test('all songs share a parsedName: permutation, adjacency unavoidable', () => {
    const songs = makeSongs(100, 'mostlySame').map(
      s => ({ ...s, parsedName: 'same' }) as NoxMedia.Song,
    );
    const out = shuffleFn(songs);
    expectPermutation(songs, out);
    expect(countAdjacentDuplicates(out)).toBe(99);
  });

  test.each([100, 1000, 10000])(
    'unique parsedNames n=%i: permutation, nothing lost',
    n => {
      const songs = makeSongs(n, 'unique');
      expectPermutation(songs, shuffleFn(songs));
    },
  );

  test.each([100, 1000, 10000])(
    'duplicated parsedNames (x10 each) n=%i: permutation, no adjacent duplicates',
    n => {
      const songs = makeSongs(n, 'dup10');
      const out = shuffleFn(songs);
      expectPermutation(songs, out);
      expect(countAdjacentDuplicates(out)).toBe(0);
    },
  );

  test.each([100, 1000, 10000])(
    '50/50 split n=%i: permutation, no adjacent duplicates (regression: >1000 cutoff)',
    n => {
      const songs = makeSongs(n, 'half');
      const out = shuffleFn(songs);
      expectPermutation(songs, out);
      expect(countAdjacentDuplicates(out)).toBe(0);
    },
  );

  test('infeasible list (90% one song): permutation with minimum adjacent duplicates', () => {
    const songs = makeSongs(1000, 'mostlySame');
    const out = shuffleFn(songs);
    expectPermutation(songs, out);
    expect(countAdjacentDuplicates(out)).toBe(minAdjacentDuplicates(songs));
  });

  test('does not mutate the input and returns a new array', () => {
    const songs = makeSongs(1000, 'dup10');
    const idsBefore = songs.map(s => s.id);
    const out = shuffleFn(songs);
    expect(songs.map(s => s.id)).toEqual(idsBefore);
    expect(out).not.toBe(songs);
  });

  test('actually shuffles (order varies between runs)', () => {
    const songs = makeSongs(100, 'unique');
    const orderings = new Set(
      Array.from({ length: 20 }, () =>
        shuffleFn(songs)
          .map(s => s.id)
          .join(','),
      ),
    );
    expect(orderings.size).toBeGreaterThan(1);
  });
});

describe('shuffle performance bench (avg ms per call)', () => {
  const benchShuffle = (label: string, songs: NoxMedia.Song[]) =>
    bench(
      `shuffle ${label.padEnd(20)} n=${String(songs.length).padStart(6)}`,
      () => shuffle(songs),
    );

  const benchSmart = (label: string, songs: NoxMedia.Song[]) => {
    const avg = bench(
      `smartShuffle ${label.padEnd(13)} n=${String(songs.length).padStart(6)}`,
      () => smartShuffle(songs),
    );
    const out = smartShuffle(songs);
    expectPermutation(songs, out);
    expect(countAdjacentDuplicates(out)).toBe(minAdjacentDuplicates(songs));
    return avg;
  };

  const sizes: [number, number][] = [
    [100, 25],
    [1000, 25],
    [10000, 150],
  ];

  test.each(sizes)('n=%i: plain shuffle vs smartShuffle', (n, budget) => {
    const songs = makeSongs(n, 'dup10');
    benchShuffle('dup10', songs);
    expect(benchSmart('dup10', songs)).toBeLessThan(budget);
  });

  test.each(sizes)(
    'n=%i: sorted-random vs fisher-yates (measured, no winner assumed)',
    (n, _budget) => {
      const songs = makeSongs(n, 'unique');
      const sample = (label: string, fn: () => unknown) =>
        // Alternating rounds + best-of-3: short bench windows are noisy
        // in Jest, and the fastest sample is the least-contended one.
        Math.min(
          ...Array.from({ length: 3 }, () =>
            bench(`round ${label} n=${String(n).padStart(6)}`, fn),
          ),
        );
      const sorted = sample('sorted-random', () => sortedRandomShuffle(songs));
      const fisher = sample('fisher-yates  ', () => shuffle(songs));
      const ratio = fisher / sorted;
      // eslint-disable-next-line no-console
      console.log(
        `[bench] best-of-3 n=${String(n).padStart(6)} ` +
          `sorted=${sorted.toFixed(3)}ms fisher=${fisher.toFixed(3)}ms ` +
          `fisher/sorted=${ratio.toFixed(2)}`,
      );
      // Report only; neither implementation is reliably faster here.
      expect(ratio).toBeGreaterThan(0);
      expect(Number.isFinite(ratio)).toBe(true);
    },
    60000,
  );

  test.each(sizes)(
    'n=%i: smartShuffle with unique parsedNames',
    (n, budget) => {
      expect(benchSmart('unique', makeSongs(n, 'unique'))).toBeLessThan(budget);
    },
  );

  test('n=10000: smartShuffle with 50/50 split (no 1k cutoff)', () => {
    expect(benchSmart('half', makeSongs(10000, 'half'))).toBeLessThan(150);
  });
});
