// getSecure is mocked to serve the API key from dotenv (@env), the same
// source gemini.ts used before the key moved to SecureStore. This keeps
// the live test below working without a device keychain.
jest.mock('../../src/utils/ChromeStorageAPI', () => ({
  getSecure: jest.fn(),
  saveSecure: jest.fn(async () => undefined),
}));

// eslint-disable-next-line import/no-unresolved
import { GOOGLE_GEMINI_API_KEY } from '@env';
import { getSecure, saveSecure } from '../../src/utils/ChromeStorageAPI';
import {
  DEFAULT_GEMINI_MODEL,
  getCurrentGeminiModelName,
  initGemini,
  model,
  setGeminiApiKey,
} from '../../src/utils/ai/gemini';
import { StorageKeys } from '../../src/enums/Storage';
import parse from '../../src/utils/ai/aiExtractSongName';

(getSecure as jest.Mock).mockResolvedValue(GOOGLE_GEMINI_API_KEY);

beforeAll(async () => {
  await initGemini();
});

test('gemini model initializes from getSecure with the default model', () => {
  expect(getSecure).toHaveBeenCalledWith(StorageKeys.GEMINI_API_KEY);
  expect(getCurrentGeminiModelName()).toBe(DEFAULT_GEMINI_MODEL);
  expect(model()).toBeDefined();
  expect(model().modelId).toBe(DEFAULT_GEMINI_MODEL);
});

test('setGeminiApiKey saves via saveSecure and re-initializes the model', async () => {
  await setGeminiApiKey('test-api-key');
  expect(saveSecure).toHaveBeenCalledWith(
    StorageKeys.GEMINI_API_KEY,
    'test-api-key',
  );
  expect(model()).toBeDefined();
  // restore the dotenv-backed key for the live test below
  await initGemini();
});

test('gemini', async () => {
  const res = await parse(model(), {
    name: 'Adele - Someone Like You & Trailer DVD',
  });
  console.log(res);
  expect(res.length > 0).toBe(true);
}, 33333);
