// HACK: not ideal but here for noxplayer compatibility.
/* eslint-disable import/no-unresolved */
import { NoxRepeatMode } from '../enums/RepeatMode';
import { Versions } from '../enums/Version';
import { SyncOptions } from '../enums/Sync';
// @ts-ignore noxplayer doesnt resolve @env
import { MAESTRO } from '@env';

export const AppID = 'NoxPlayerMobile';

const _DefaultSetting: NoxStorage.PlayerSettingDict = {
  playMode: 'shufflePlay',
  defaultPlayMode: 'shufflePlay',
  defaultVolume: 1,

  autoRSSUpdate: true,
  skin: '诺莺Nox',
  parseSongName: true,
  keepSearchedSongListWhenPlaying: false,
  settingExportLocation: SyncOptions.DROPBOX,
  personalCloudIP: '',
  personalCloudID: 'azusamobile',
  noxVersion: Versions.Latest,
  noxCheckedVersion: Versions.Latest,

  hideCoverInMobile: false,
  loadPlaylistAsArtist: false,
  sendBiliHeartbeat: false,
  noCookieBiliSearch: true,
  playbackMode: NoxRepeatMode.Shuffle,
  dataSaver: false,
  fastBiliSearch: true,
  noInterruption: false,
  updateLoadedTrack: false,
  r128gain: false,
  prefetchTrack: false,
  chatGPTResolveSongName: false,
  trackCoverArtCard: true,
  suggestedSkipLongVideo: true,
  wavyProgressBar: false,
  screenAlwaysWake: false,
  biliEditAPI: false,
  keepForeground: false,
  karaokeLyrics: true,
  accentColor: false,
  memoryEfficiency: true,
  useSuggestion: false,
  noRepeat: false,
  audioOffload: true,
  parseEmbeddedArtwork: false,
  skipSilence: false,
  crossfade: 0,
  preferYTMSuggest: true,
  artworkRes: 0,
  artworkCarousel: false,
  pausePlaybackOnMute: false,
  noBiliR128Gain: true,
  smartShuffle: true,
  lyricTap: true,
  fontScale: 1,
  lyricFontScale: 0,
  spotifyLyricStyle: false,
  springyLyrics: false,
  initYtbiOnStart: false,
  resumeOnPause: false,
  crossfadeRetry: false,
  cropArtwork: 1,

  appID: AppID,
  language: undefined,
  cacheSize: 1,

  downloadLocation: undefined,
  downloadToMp3: true,
  downloadID3V2: true,
  downloadEmbedAlbumCover: true,
  alwaysShowBottomTab: false,
  nativeBottomTab: true,
  noxSkipSilence: false,

  sponsorBlockCat: [],
  sponsorBlockEnabled: false,

  enableAI: false,
  useOnDeviceAI: false,
  // keep in sync with DEFAULT_GEMINI_MODEL in @utils/ai/gemini
  geminiModel: 'gemini-3.5-flash-lite',

  eqPreset: 0,
  loudnessEnhance: 0,

  beatMatchCrossfade: false,
  beatMatchCrossfadeIn: 10,
  beatMatchCrossfadeOut: 10,

  md3slider: false,
  inityt: false,
};

export const DefaultSetting = MAESTRO
  ? { ..._DefaultSetting, alwaysShowBottomTab: true }
  : _DefaultSetting;

export const OverrideSetting: Partial<NoxStorage.PlayerSettingDict> = {};
