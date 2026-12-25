import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

interface NoxMedia {
  URI: string;
  relativePath: string;
  fileName: string;
  realPath: string;
  title: string;
  album: string;
  artist: string;
  duration: number;
  bitrate: number;
}

interface POToken {
  visitorData: string;
  playerRequestPoToken: string;
  streamingDataPoToken: string;
}

export interface NativeStartupMark {
  event: string;
  /** ms since the first native mark (MainApplication.onCreate). */
  relMs: number;
  /** SystemClock.elapsedRealtime() when the mark was recorded. */
  elapsedMs: number;
  /** System.currentTimeMillis() when the mark was recorded. */
  wallMs: number;
}

export interface BeatEnergy {
  /** Beat timestamps in seconds. */
  beats: number[];
  /** Per-second RMS energy (linear amplitude); index = second. */
  energies: number[];
}

export interface Spec extends TurboModule {
  getUri: (uri: string) => Promise<string>;
  listMediaDir: (relativeDir: string, subdir: boolean) => Promise<NoxMedia[]>;
  listMediaFileByFName: (
    filename: string,
    relativeDir: string,
  ) => Promise<NoxMedia[]>;
  listMediaFileByID: (id: string) => Promise<NoxMedia[]>;
  loadRN: () => void;
  setresumeOnPause: (resumeOnPause: boolean) => void;
  isRNLoaded: () => boolean;
  getLastExitCode: () => number;
  getLastExitReason: () => boolean;
  isGestureNavigationMode: () => boolean;
  selfDestruct: () => void;
  setDarkTheme: (mode: number) => void;
  getRAMUsage: () => number;
  calcBeatsFromFile: (filePath: string) => Promise<number[]>;
  /** Beats + per-second RMS energy from a single decode pass. */
  calcBeatEnergyFromFile: (filePath: string) => Promise<BeatEnergy>;
  /**
   * Extract embedded artwork via MediaMetadataRetriever into destPath.
   * Resolves destPath if the file exists/was written, or null if the
   * source has no embedded picture.
   */
  getEmbeddedArtwork: (
    filePath: string,
    destPath: string,
  ) => Promise<string | null>;

  getPOToken: (videoId: string) => POToken;
  getPOTokenVisitor: (videoId: string, visitorData: string) => POToken;
  /** Android cold-start bench marks recorded natively (StartupProfile). */
  getStartupMarks: () => Promise<NativeStartupMark[]>;
}

export default TurboModuleRegistry.get<Spec>('NativeNoxModule');
