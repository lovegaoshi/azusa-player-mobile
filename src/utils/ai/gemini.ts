import { createGoogle } from '@ai-sdk/google';
import { generateText, LanguageModel } from 'ai';

import { getSecure, saveSecure } from '@utils/ChromeStorageAPI';
import { StorageKeys } from '@enums/Storage';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

type GoogleProvider = ReturnType<typeof createGoogle>;

let currentProvider: GoogleProvider | undefined;
let currentModel: LanguageModel | undefined;
let currentModelName = DEFAULT_GEMINI_MODEL;

/**
 * (Re)initializes the global Gemini model.
 *
 * Called on app start (see useSetupPlayer) and whenever the user modifies
 * the API key / model in settings. When `apiKey` is omitted it is loaded
 * from SecureStore via getSecure; pass `null` to explicitly clear it.
 * Resolves to undefined (instead of throwing) when no API key is stored.
 */
export const initGemini = async (
  apiKey?: string | null,
  modelName?: string,
): Promise<LanguageModel | undefined> => {
  const resolvedApiKey =
    apiKey === undefined
      ? ((await getSecure(StorageKeys.GEMINI_API_KEY)) as string | null)
      : apiKey;
  currentModelName = modelName?.trim() || DEFAULT_GEMINI_MODEL;
  currentProvider = resolvedApiKey
    ? createGoogle({ apiKey: resolvedApiKey })
    : undefined;
  currentModel = currentProvider?.(currentModelName);
  return currentModel;
};

/**
 * Persists a new API key to SecureStore (saveSecure) and re-initializes
 * the global model with it.
 */
export const setGeminiApiKey = async (apiKey: string) => {
  const trimmed = apiKey.trim();
  await saveSecure(StorageKeys.GEMINI_API_KEY, trimmed || null);
  return initGemini(trimmed || null, currentModelName);
};

/**
 * Re-initializes the global model with a new model id, reloading the
 * stored API key from SecureStore.
 */
export const setGeminiModel = async (modelName: string) =>
  initGemini(undefined, modelName);

/** The initialized global model, or undefined if no API key is stored. */
export const getGeminiModel = () => currentModel;

export const getCurrentGeminiModelName = () => currentModelName;

export const isGeminiReady = () => currentModel !== undefined;

/**
 * Returns the global model (initializing nothing on its own: call
 * initGemini() on app start / after the API key changes first).
 * Passing a different `name` creates an ad-hoc model from the current
 * provider, matching the previous behaviour of this module.
 */
export const model = (name: string = currentModelName): LanguageModel => {
  if (currentModel && name === currentModelName) return currentModel;
  if (!currentProvider) {
    throw new Error(
      '[Gemini] model requested before initGemini() resolved an API key. ' +
        'Store a Gemini API key in settings first.',
    );
  }
  return currentProvider(name);
};

/** Round-trips a tiny prompt to verify the stored key/model actually work. */
export const testGemini = async () => {
  const { text } = await generateText({ model: model(), prompt: 'ping' });
  return text;
};
