import { createGoogle } from '@ai-sdk/google';

import { GOOGLE_GEMINI_API_KEY } from '@env';

const google = createGoogle({
  apiKey: GOOGLE_GEMINI_API_KEY

});

export const model = (name = 'gemini-3.5-flash-lite') => google(name);