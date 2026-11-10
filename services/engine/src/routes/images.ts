import { z } from 'zod';
import { assistantPhoto } from '../modules/assistant/photo';
import { base64 } from '../http/schema';
import { Binary, MIME, table } from '../http/types';

export const dispatch = table({
  '/v1/images/assistant-photo': async ({ body }) => {
    const { imageBase64 } = z.object({ imageBase64: base64 }).parse(body);
    return new Binary(await assistantPhoto(imageBase64), MIME.webp);
  },
});
