jest.mock('../../src/stores/useApp', () => ({
  useNoxSetting: jest.fn(),
}));
jest.mock('../../src/utils/ai/gemini', () => ({
  model: jest.fn(() => 'mock-model'),
  isGeminiReady: jest.fn(() => true),
}));
jest.mock('../../src/utils/ai/aiExtractSongName', () => ({
  __esModule: true,
  default: jest.fn(async (_model: string, song: NoxMedia.Song) =>
    Promise.resolve(`extracted:${song.name}`),
  ),
}));

import React from 'react';
import renderer, { act } from 'react-test-renderer';

import useAI, { parseSongNameWithAI } from '../../src/hooks/useAI';
import { useNoxSetting } from '../../src/stores/useApp';
import extractSongNameWithAI from '../../src/utils/ai/aiExtractSongName';

type AI = ReturnType<typeof useAI>;

const song = { name: 'Adele - Someone Like You' } as NoxMedia.Song;

const setPlayerSetting = (enableAI: boolean, useOnDeviceAI: boolean) => {
  const playerSetting = { enableAI, useOnDeviceAI };
  (useNoxSetting as jest.Mock).mockImplementation(
    (selector: (state: { playerSetting: typeof playerSetting }) => unknown) =>
      selector({ playerSetting }),
  );
  (useNoxSetting as unknown as { getState: jest.Mock }).getState = jest.fn(
    () => ({ playerSetting }),
  );
};

const renderUseAI = () => {
  let api!: AI;
  const Probe = () => {
    api = useAI();
    return null;
  };
  act(() => {
    renderer.create(<Probe />);
  });
  return api;
};

describe('useAI', () => {
  beforeEach(() => jest.clearAllMocks());

  it('calls aiExtractSongName with the global model when enabled', async () => {
    setPlayerSetting(true, false);
    const { aiExtractSongName, isAIEnabled, isAIReady } = renderUseAI();
    expect(isAIEnabled).toBe(true);
    expect(isAIReady).toBe(true);
    await expect(aiExtractSongName(song)).resolves.toBe(
      `extracted:${song.name}`,
    );
    expect(extractSongNameWithAI).toHaveBeenCalledWith('mock-model', song);
  });

  it('throws without calling the model when AI is disabled', async () => {
    setPlayerSetting(false, false);
    const { aiExtractSongName } = renderUseAI();
    await expect(aiExtractSongName(song)).rejects.toThrow(
      'AI is disabled in settings',
    );
    expect(extractSongNameWithAI).not.toHaveBeenCalled();
  });

  it('throws without calling the model when on-device AI is selected', async () => {
    setPlayerSetting(true, true);
    const { aiExtractSongName, isAIEnabled } = renderUseAI();
    expect(isAIEnabled).toBe(false);
    await expect(aiExtractSongName(song)).rejects.toThrow(
      'On-device AI is not implemented yet',
    );
    expect(extractSongNameWithAI).not.toHaveBeenCalled();
  });
});

describe('parseSongNameWithAI', () => {
  beforeEach(() => jest.clearAllMocks());

  it('returns a copy of the song with parsedName set from Gemini', async () => {
    setPlayerSetting(true, false);
    const original = {
      name: 'Adele - Someone Like You & Trailer DVD',
      parsedName: 'original parsed name',
    } as NoxMedia.Song;
    (extractSongNameWithAI as jest.Mock).mockResolvedValueOnce(
      '  Someone Like You  ',
    );
    const result = await parseSongNameWithAI(original);
    expect(result).not.toBe(original);
    expect(result.parsedName).toBe('Someone Like You');
    expect(original.parsedName).toBe('original parsed name');
  });

  it.each(['', '   '])(
    'returns the original song when Gemini returns %j',
    async empty => {
      setPlayerSetting(true, false);
      (extractSongNameWithAI as jest.Mock).mockResolvedValueOnce(empty);
      await expect(parseSongNameWithAI(song)).resolves.toBe(song);
    },
  );

  it('returns the original song when the Gemini call fails', async () => {
    setPlayerSetting(true, false);
    (extractSongNameWithAI as jest.Mock).mockRejectedValueOnce(
      new Error('network down'),
    );
    await expect(parseSongNameWithAI(song)).resolves.toBe(song);
  });

  it.each([
    [false, false],
    [true, true],
  ])(
    'returns the original song without calling Gemini when enableAI=%s useOnDeviceAI=%s',
    async (enableAI, useOnDeviceAI) => {
      setPlayerSetting(enableAI, useOnDeviceAI);
      await expect(parseSongNameWithAI(song)).resolves.toBe(song);
      expect(extractSongNameWithAI).not.toHaveBeenCalled();
    },
  );
});
