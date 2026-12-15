
import { generateText, LanguageModel } from 'ai';

export default async (model: LanguageModel, song: NoxMedia.Song) => {
 const { text } = await generateText({
    model,
    prompt: `extract and ONLY return the song name from the string: ${song.name}. if no song names found, return an empty string`,
  });
  return text;

}