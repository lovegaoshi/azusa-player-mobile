import { randomNumber } from './Utils';

const fisherYatesShuffle = <T>(list: T[]): T[] => {
  for (let i = list.length - 1; i > 0; i--) {
    const j = randomNumber(i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
};

export const shuffle = fisherYatesShuffle;
// <T>(list: T[]) =>  Array.from(list).sort(() => Math.random() - 0.5);

interface ShuffleGroup<T> {
  key: string;
  items: T[];
  /** random tie-breaker between groups with equal remaining counts */
  tiebreak: number;
}

/** true if group `a` should be emitted before group `b`. */
const groupOutranks = <T>(a: ShuffleGroup<T>, b: ShuffleGroup<T>) =>
  a.items.length !== b.items.length
    ? a.items.length > b.items.length
    : a.tiebreak > b.tiebreak;

const heapPush = <T>(heap: ShuffleGroup<T>[], group: ShuffleGroup<T>) => {
  group.tiebreak = Math.random();
  heap.push(group);
  let i = heap.length - 1;
  while (i > 0) {
    const parent = Math.floor((i - 1) / 2);
    if (!groupOutranks(heap[i], heap[parent])) break;
    [heap[i], heap[parent]] = [heap[parent], heap[i]];
    i = parent;
  }
};

const heapPop = <T>(heap: ShuffleGroup<T>[]): ShuffleGroup<T> | undefined => {
  const top = heap[0] as ShuffleGroup<T> | undefined;
  const lastGroup = heap.pop();
  if (lastGroup !== undefined && heap.length > 0) {
    heap[0] = lastGroup;
    let i = 0;
    for (;;) {
      const left = 2 * i + 1;
      const right = left + 1;
      let largest = i;
      if (left < heap.length && groupOutranks(heap[left], heap[largest])) {
        largest = left;
      }
      if (right < heap.length && groupOutranks(heap[right], heap[largest])) {
        largest = right;
      }
      if (largest === i) break;
      [heap[i], heap[largest]] = [heap[largest], heap[i]];
      i = largest;
    }
  }
  return top;
};

/**
 * Shuffles `items` so that no two adjacent items share a key, whenever
 * such an arrangement exists; otherwise minimizes adjacent duplicates.
 *
 * Grouping by key + a binary max-heap keyed by remaining group size
 * (always emitting the largest remaining group that differs from the
 * previously emitted key, ties broken randomly) is O(n log k) for
 * n items / k distinct keys. This replaces two O(n^2) implementations:
 * the filter+splice loop that needed a 1000-song cutoff (~1.5 s at
 * 10k songs, and dropped/duplicated songs when duplicates were
 * filtered out) and the slice+filter repair loop that mutated a
 * throwaway copy of the tail, silently losing songs at any size.
 * Always returns a permutation and never mutates the input.
 */
export const shuffleNoAdjacentDuplicates = <T>(
  items: T[],
  getKey: (v: T) => string,
): T[] => {
  const total = items.length;
  if (total <= 1) return [...items];

  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = getKey(item);
    const group = groups.get(key);
    if (group) {
      group.push(item);
    } else {
      groups.set(key, [item]);
    }
  }

  // All keys identical (adjacency unavoidable) or all distinct (any
  // order works): a plain Fisher-Yates shuffle is enough.
  if (groups.size === 1 || groups.size === total) {
    return fisherYatesShuffle([...items]);
  }

  const heap: ShuffleGroup<T>[] = [];
  for (const [key, groupItems] of groups) {
    heapPush(heap, {
      key,
      items: fisherYatesShuffle(groupItems),
      tiebreak: 0,
    });
  }

  const result: T[] = new Array(total);
  let prevKey: string | null = null;
  for (let i = 0; i < total; i++) {
    let group = heapPop(heap);
    if (group === undefined) break; // unreachable: heap empties only at i === total
    if (group.key === prevKey) {
      // Largest remaining group is the previous key; emit the runner-up
      // instead, unless it is the only group left (adjacency unavoidable).
      const held = group;
      group = heapPop(heap) ?? held;
      if (group !== held) heapPush(heap, held);
    }
    result[i] = group.items.pop() as T;
    prevKey = group.key;
    if (group.items.length > 0) heapPush(heap, group);
  }
  return result;
};

/**
 * shuffleObjectsNoAdjacentDuplicates.
 * The previous version re-sorted the whole heap on every element
 * (O(n * k log k)) and threw whenever the majority key was too frequent.
 * @param objects
 * @param getKey
 * @returns
 * @throws when no arrangement without adjacent duplicates exists
 */
export function shuffleObjectsNoAdjacentDuplicates<T>(
  objects: T[],
  getKey: (v: T) => string = v => v as any,
) {
  const freqMap = new Map<string, number>();
  for (const obj of objects) {
    const key = getKey(obj);
    freqMap.set(key, (freqMap.get(key) ?? 0) + 1);
  }
  const maxAllowed = Math.floor((objects.length + 1) / 2);
  for (const count of freqMap.values()) {
    if (count > maxAllowed) {
      throw new Error('Cannot arrange without adjacent duplicates.');
    }
  }
  return shuffleNoAdjacentDuplicates(objects, getKey);
}

export const smartShuffle = (v: NoxMedia.Song[]) =>
  shuffleNoAdjacentDuplicates(v, song => song.parsedName);

export default function APMshuffle(smart = true) {
  return smart ? smartShuffle : shuffle;
}
