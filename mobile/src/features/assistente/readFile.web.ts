import type { PickedFile } from '@/lib/file-rules';

// Prévia no navegador, só em desenvolvimento.

export async function readBase64(uri: string): Promise<string> {
  const bytes = new Uint8Array(await (await fetch(uri)).arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export const shrinkPhoto = async (photo: PickedFile): Promise<PickedFile> => photo;
