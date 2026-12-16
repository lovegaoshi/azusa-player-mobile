import { useCallback } from 'react';

import { useNoxSetting } from '@stores/useApp';
import extractSongNameWithAI from '@utils/ai/aiExtractSongName';
import { isGeminiReady, model } from '@utils/ai/gemini';

/**
 * Calls the cloud model gated by the AI settings toggles (see
 * components/setting/ai). Throws when AI is disabled, on-device AI is
 * selected (not implemented yet), or no Gemini API key has been
 * initialized via initGemini().
 */
const extractSongNameWithAIOrThrow = async (song: NoxMedia.Song) => {
  const { enableAI, useOnDeviceAI } = useNoxSetting.getState().playerSetting;
  if (!enableAI) throw new Error('AI is disabled in settings');
  // on-device AI is not implemented yet: fail rather than silently
  // falling back to the cloud model.
  if (useOnDeviceAI) throw new Error('On-device AI is not implemented yet');
  return extractSongNameWithAI(model(), song);
};

/**
 * Non-hook counterpart of useAI().aiExtractSongName: returns a copy of
 * the song with `parsedName` set from Gemini. If the Gemini call fails
 * or returns an empty string, the original song is returned unchanged.
 */
export const parseSongNameWithAI = async (
  song: NoxMedia.Song,
): Promise<NoxMedia.Song> => {
  try {
    const parsedName = (await extractSongNameWithAIOrThrow(song))?.trim();
    return parsedName ? { ...song, parsedName } : song;
  } catch {
    return song;
  }
};

export default function useAI() {
  const playerSetting = useNoxSetting(state => state.playerSetting);
  const { enableAI, useOnDeviceAI } = playerSetting;

  const aiExtractSongName = useCallback(
    (song: NoxMedia.Song) => extractSongNameWithAIOrThrow(song),
    [],
  );

  return {
    aiExtractSongName,
    isAIEnabled: enableAI && !useOnDeviceAI,
    isAIReady: enableAI && !useOnDeviceAI && isGeminiReady(),
  };
}
