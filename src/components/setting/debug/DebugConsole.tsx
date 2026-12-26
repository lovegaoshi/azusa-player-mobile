import React from 'react';
import TrackPlayer from 'react-native-track-player';

import GenericDialog from '@components/dialogs/GenericDialog';
import showLog from './Log';
import NativeNoxModule from '@specs/NativeNoxModule';

export default function DebugConsole() {
  const [visible] = React.useState(false);
  return <GenericDialog visible={visible}></GenericDialog>;
}

export const showDebugLog = async () => {
  const track = await TrackPlayer.getActiveTrack();
  // Preserve the CDN and file extension for bug reports without copying
  // expiring signatures (including every new DASH backup URL).
  const activeTrack = JSON.stringify(track, (key, value) => {
    if (key === 'biliBackupUrls' && Array.isArray(value)) return value.length;
    if (typeof value === 'string' && /^https?:\/\//i.test(value))
      return value.split('?')[0];
    return value;
  });
  const log = `
  TP.volume: ${await TrackPlayer.getVolume()}\n
  TP.playbackState: ${JSON.stringify(await TrackPlayer.getPlaybackState())}\n
  LastExitCode: ${NativeNoxModule?.getLastExitCode?.()}\n
  Mem Usage: ${NativeNoxModule?.getRAMUsage?.()} MB\n
  TP.activeTrack: ${activeTrack}\n
  `;
  showLog(log);
};
