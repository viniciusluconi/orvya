import sharp from 'sharp';
import { Errors } from '../../core/errors';

// Trecho de modules/assistant/assistant-config.service.ts (setPhoto), sem o armazenamento, que fica no Laravel.
const PHOTO_SIZE = 256;

/** Remove metadados como a localização e padroniza o tamanho; o que não for uma imagem de verdade para aqui. */
export function assistantPhoto(buffer: Buffer): Promise<Buffer> {
  return sharp(buffer, { limitInputPixels: 40_000_000 }).rotate().resize(PHOTO_SIZE, PHOTO_SIZE, { fit: 'cover', position: 'attention' }).webp({ quality: 82 }).toBuffer().catch(() => {
    throw Errors.field('file', 'Não foi possível ler a imagem. Envie outro arquivo.');
  });
}
