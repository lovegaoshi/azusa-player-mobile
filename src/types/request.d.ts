import { LrcSource } from '@enums/LyricFetch';

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  declare namespace NoxLyric {
    interface UpdateLyricMapping {
      resolvedLrc?: NoxFetchedLyric;
      newLrcDetail?: Partial<NoxMedia.LyricDetail>;
      lrc: string;
      song: NoxMedia.Song;
      currentTimeOffset: number;
    }

    interface SearchLyricL {
      index?: number;
      resolvedLrcOptions?: NoxFetchedLyric[];
      resolvedLyric?: NoxMedia.LyricDetail;
      song?: NoxMedia.Song;
    }

    interface SearchLyric extends SearchLyricL {
      updateLyricMapping: (props: UpdateLyricMapping) => void;
    }

    interface NoxFetchedLyric {
      key: string;
      songMid: string;
      label: string;
      source?: LrcSource;
      lrc?: string;
      // structured song name/artist reported by the source, when known.
      // used to fuzzy-match candidates against the playing song; sources
      // without a song name (e.g. bilibili subtitles) leave these unset.
      name?: string;
      artist?: string;
    }

    interface UpdateLyricMapping {
      resolvedLrc?: NoxLyric.NoxFetchedLyric;
      newLrcDetail?: Partial<NoxMedia.LyricDetail>;
      lrc: string;
      song: NoxMedia.Song;
      currentTimeOffset: number;
    }
  }

  declare namespace NoxNetwork {
    export interface RegexFetchProps {
      reExtracted: RegExpExecArray;
      progressEmitter?: NoxUtils.ProgressEmitter;
      favList?: string[];
      useBiliTag?: boolean;
      // skip bvid resolve in search
      fastSearch?: boolean;
      // skip bvid resolve in ALL operations
      ultraSearch?: boolean;
    }

    interface BiliSearchFetchProps {
      url: string;
      progressEmitter?: NoxUtils.ProgressEmitter;
      fastSearch?: boolean;
      cookiedSearch?: boolean;
    }

    export interface RequestInit {
      method: string;
      headers: any;
      body?: any;
      referrer?: string;
      credentials?: RequestCredentials_;
    }
    interface PlaybackSource {
      url: string;
      contentType?: string;
      /** Only present for iOS Bilibili DASH audio, in failover order. */
      biliBackupUrls?: string[];
    }

    export interface ParsedNoxMediaURL extends PlaybackSource {
      cover?: string;
      duration?: number;
      loudness?: number;
      perceivedLoudness?: number;
    }
    /**
     * this interface denotes the FINAL parsed resolveURL object.
     */
    export interface ResolvedNoxMediaURL extends PlaybackSource {
      /** An app cache entry with a remote Bilibili source, never a user file. */
      iosBiliCache?: boolean;
      duration?: number;
      artwork?: string;
      headers: {
        [key: string]: any;
      };
      userAgent: string;
      urlRefreshTimeStamp: number;
    }

    export interface NoxRegexFetch {
      songList: NoxMedia.Song[];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      refreshToken?: any;
      refresh?: (v: NoxMedia.Playlist) => Promise<NoxMedia.SearchPlaylist>;
      subscribeUrl?: string[];
    }
  }
}
