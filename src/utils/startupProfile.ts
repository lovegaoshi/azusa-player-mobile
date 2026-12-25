import { createStore } from 'zustand/vanilla';

/**
 * Cold-start timeline markers, JS side, kept in a global (module-singleton)
 * zustand store in memory only — nothing is persisted to disk. Rendered in
 * the Debug Panel (DeveloperSettings > DebugPanel).
 *
 * This module must stay dependency-free beyond zustand/vanilla: it is the
 * very first import in index.js, so importing the big global stores
 * (useNoxSetting/appStore pull storage and native modules) would both skew
 * the timings it measures and run before index.js's polyfill imports.
 *
 * `relMs` is relative to the first mark (evaluation of this module, i.e. the
 * start of index.js's import chain); `wallMs` lets JS marks be merged with
 * the native Kotlin marks (StartupProfile.kt) on one timeline. Marks are
 * also mirrored to logcat via an indirectly captured console reference,
 * because the production babel config strips direct `console.*` calls
 * (transform-remove-console) which would remove them from release builds.
 *
 * Marks are first-occurrence-only: startup profiling wants the first time
 * each point is reached, not every re-render/retry.
 */
export interface StartupMark {
  event: string;
  relMs: number;
  wallMs: number;
  source: 'js' | 'native';
}

const nativeLog = globalThis.console?.log?.bind(globalThis.console);
const t0 = performance.now();

export const startupProfileStore = createStore<{
  marks: StartupMark[];
  startupMark: (event: string) => void;
  mergeNativeMarks: (
    nativeMarks: { event: string; relMs: number; wallMs: number }[],
  ) => void;
  clearStartupMarks: () => void;
}>((set, get) => ({
  marks: [],
  startupMark: (event: string) => {
    if (get().marks.some(m => m.source === 'js' && m.event === event)) return;
    const mark: StartupMark = {
      event,
      relMs: Math.round(performance.now() - t0),
      wallMs: Date.now(),
      source: 'js',
    };
    set({ marks: [...get().marks, mark] });
    nativeLog?.(
      `[APM_STARTUP] +${mark.relMs}ms(js) ${event} wall=${mark.wallMs}`,
    );
  },
  mergeNativeMarks: nativeMarks => {
    if (!Array.isArray(nativeMarks)) return;
    const existing = new Set(
      get()
        .marks.filter(m => m.source === 'native')
        .map(m => m.event),
    );
    const fresh: StartupMark[] = nativeMarks
      .filter(
        m =>
          m &&
          typeof m.event === 'string' &&
          Number.isFinite(m.relMs) &&
          Number.isFinite(m.wallMs) &&
          !existing.has(m.event),
      )
      .map(m => ({
        event: m.event,
        relMs: Math.round(m.relMs),
        wallMs: Math.round(m.wallMs),
        source: 'native' as const,
      }));
    if (fresh.length) set({ marks: [...get().marks, ...fresh] });
  },
  clearStartupMarks: () => set({ marks: [] }),
}));

export const startupMark = (event: string) =>
  startupProfileStore.getState().startupMark(event);

// Marks the moment JS entry starts executing (first import of index.js).
startupMark('js_entry_first_module_eval');
