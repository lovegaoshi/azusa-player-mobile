import {model} from '../../src/utils/ai/gemini';
import parse from '../../src/utils/ai/aiExtractSongName';

test('gemini', async () => {
  const res = await parse(model(), {name: 'Adele - Someone Like You & Trailer DVD'});
  console.log(res);
  expect(res.length > 0).toBe(true);
}, 33333);
