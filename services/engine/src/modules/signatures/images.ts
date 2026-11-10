import {
  SIGNATURE_IMAGE_MAX_BYTES,
  SIGNATURE_IMAGE_MAX_SIDE,
  SIGNATURE_ID_PHOTO_MAX_BYTES,
  SIGNATURE_ID_PHOTO_PNG_MAX_SIDE,
} from '@orvya/shared';
import { Errors } from '../../core/errors';

const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
export function pngSidesWithin(bytes: Uint8Array, max: number): boolean {
  const b = Buffer.from(bytes);
  return (
    b.length >= 33 &&
    b.subarray(0, 8).equals(PNG) &&
    b.toString('ascii', 12, 16) === 'IHDR' &&
    b.readUInt32BE(16) > 0 &&
    b.readUInt32BE(20) > 0 &&
    b.readUInt32BE(16) <= max &&
    b.readUInt32BE(20) <= max
  );
}
export function decodeImage(data: string, photo = false) {
  const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
  if (!m || (!photo && m[1] !== 'png')) throw Errors.rule('IMAGE_INVALID', 'Envie uma imagem válida.');
  const bytes = Buffer.from(m[2], 'base64');
  if (!bytes.length || bytes.length > (photo ? SIGNATURE_ID_PHOTO_MAX_BYTES : SIGNATURE_IMAGE_MAX_BYTES))
    throw Errors.rule('IMAGE_INVALID', 'A imagem excede o tamanho permitido.');
  if (
    m[1] === 'png'
      ? !pngSidesWithin(bytes, photo ? SIGNATURE_ID_PHOTO_PNG_MAX_SIDE : SIGNATURE_IMAGE_MAX_SIDE)
      : bytes.length < 4 || bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255
  )
    throw Errors.rule('IMAGE_INVALID', 'Imagem inválida ou com dimensões excessivas.');
  return { bytes, mimeType: `image/${m[1]}` };
}
