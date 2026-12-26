import { useEffect, useState } from 'react';
import TrackPlayer, { State } from 'react-native-track-player';
import { migrate } from 'drizzle-orm/expo-sqlite/migrator';

import { SetupService, additionalPlaybackService } from 'services';
import { getLastPlaybackStatus, initPlayerObject } from '@utils/ChromeStorage';
import { getCurrentTPQueue, initializePlaybackMode } from '@stores/playingList';
import useVersionCheck from '@hooks/useVersionCheck';
import { cycleThroughPlaymode, songlistToTracklist } from '@utils/RNTPUtils';
import { initializeStores } from '@stores/initializeStores';
import { IntentData } from '@enums/Intent';
import { useNoxSetting } from '@stores/useApp';
import usePlayStore from './usePlayStore';
import { buildBrowseTree } from '@utils/automotive/androidAuto';
import useActiveTrack, { useTrackStore } from './useActiveTrack';
import migrations from '../../drizzle/migrations';
import APMMigration from '../utils/db/migration';
import sqldb from '../utils/db/sql';
import logger from 'utils/logger';
import { TPPlay } from '@stores/RNObserverStore';
import NativeNoxModule from '@specs/NativeNoxModule';
import { setupCarplayTemplate } from './usePlaybackCarplay';
import ytClient from '@utils/mediafetch/ytbi';
import { startupMark } from '@utils/startupProfile';
// eslint-disable-next-line import/no-unresolved
import { MAESTRO } from '@env';

const initializePlayer = async (safeMode = false) => {
  startupMark('initialize_player_start');
  await migrate(sqldb, migrations);
  startupMark('initialize_player_after_drizzle_migrate');
  await APMMigration();
  startupMark('initialize_player_after_apm_migration');
  const playerObject = await initPlayerObject(safeMode);
  startupMark('initialize_player_after_initPlayerObject');
  const {
    playlists,
    currentPlayingID,
    storedPlayerSetting,
    lastPlayDuration,
    playbackMode,
    currentPlayingList,
  } = await initializeStores({ val: playerObject });
  startupMark('initialize_player_after_initializeStores');
  const serviceOptions = {
    noInterruption: storedPlayerSetting.noInterruption,
    keepForeground: storedPlayerSetting.keepForeground,
    lastPlayDuration,
    currentPlayingID,
    parseEmbeddedArtwork: storedPlayerSetting.parseEmbeddedArtwork,
    crossfade: storedPlayerSetting.crossfade,
    eqPreset: storedPlayerSetting.eqPreset,
    loudnessEnhance: storedPlayerSetting.loudnessEnhance,
    cropArtwork: storedPlayerSetting.cropArtwork,
  };
  await SetupService(serviceOptions);
  startupMark('initialize_player_after_setupService');
  buildBrowseTree(playlists);
  storedPlayerSetting.inityt && ytClient().then(yt => yt.account.getInfo());
  cycleThroughPlaymode(
    initializePlaybackMode(currentPlayingList.repeatMode ?? playbackMode),
  );

  const currentQueue = getCurrentTPQueue();
  const findCurrentSong = currentQueue.find(val => val.id === currentPlayingID);
  if (!findCurrentSong) serviceOptions.lastPlayDuration = 0;
  // AVPlayer may reject a source as soon as the first item is added.
  await additionalPlaybackService(serviceOptions);
  const initialSong = findCurrentSong ?? currentQueue[0];
  if (initialSong)
    await TrackPlayer.add(await songlistToTracklist([initialSong]));
  startupMark('initialize_player_after_additionalPlaybackService');
  startupMark('initialize_player_end');
  return storedPlayerSetting;
};

// Top-level: starts initializePlayer() at module-load time, i.e. as soon as
// this module is imported via App/PlaybackService — before index.js's body,
// App's first render, or TrackPlayer registration have run.
startupMark('appStartupInit_kicked_off');
export const appStartupInit = initializePlayer();

export default function useSetupPlayer({
  intentData,
  intentAction,
  intentCategories,
  vip,
}: NoxComponent.SetupPlayerProps) {
  const [playerReady, setPlayerReady] = useState<boolean>(false);
  const { updateVersion, checkVersion } = useVersionCheck();
  const setIntentData = useNoxSetting(state => state.setIntentData);
  const { checkPlayStoreUpdates } = usePlayStore();
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const _activeTrack = useActiveTrack();
  const setTrack = useTrackStore(state => state.setTrack);

  useEffect(() => {
    let unmounted = false;
    (async () => {
      startupMark('useSetupPlayer_effect_start');
      const isRNLoaded = NativeNoxModule?.isRNLoaded?.();
      if (!vip) {
        // Flips loadedRN in MainActivity, releasing the system splashscreen.
        startupMark('loadRN_called_releases_system_splash');
        NativeNoxModule?.loadRN?.();
      }
      await appStartupInit;
      startupMark('useSetupPlayer_appStartupInit_resolved');
      const storedPlayerSetting =
        intentData === IntentData.SafeMode
          ? await initializePlayer(true)
          : await appStartupInit;
      // activity is already loaded. this indicates a GC induced JS crash
      // or last exit reason is ApplicationExitInfo.REASON_SIGNALED (2)
      // for Samsung S21
      const GCCrash = isRNLoaded && !__DEV__;
      const OSkill = NativeNoxModule?.getLastExitCode?.() === 2;
      if (GCCrash || OSkill) {
        vip &&
          (await getLastPlaybackStatus()) === State.Playing &&
          (await TPPlay());
        logger.error(`[APMResume] detected ${GCCrash} and ${OSkill}!`);
      }
      updateVersion(storedPlayerSetting);
      !MAESTRO && checkVersion(true, storedPlayerSetting);
      setTrack(await TrackPlayer.getActiveTrack());
      if (unmounted) return;
      startupMark('player_ready_about_to_set');
      setPlayerReady(true);
      if (unmounted) return;
      checkPlayStoreUpdates();
      setIntentData(intentData);
      if (
        intentAction === 'android.intent.action.MUSIC_PLAYER' ||
        intentCategories?.includes('android.intent.category.APP_MUSIC')
      ) {
        await TPPlay();
      }
      switch (intentData) {
        case IntentData.Resume:
          await TPPlay();
          break;
        case IntentData.PlayAll:
          // this hook cannot use usePlayback bc of rerendering..??
          break;
        case undefined:
          await TrackPlayer.pause();
          break;
        default:
        // await TrackPlayer.pause();
      }
      storedPlayerSetting.resumeOnPause &&
        NativeNoxModule?.setresumeOnPause?.(true);
      setupCarplayTemplate({});
    })();
    return () => {
      unmounted = true;
    };
  }, []);

  useEffect(() => {
    // HACK: fix when starting via notification clicks, loadRN is not set yet
    playerReady && NativeNoxModule?.loadRN?.();
  }, [playerReady]);

  return playerReady;
}
