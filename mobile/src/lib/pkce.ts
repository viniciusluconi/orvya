import * as Crypto from 'expo-crypto';

/** O que o servidor confere para abrir a sessão de quem entrou com o Google. */
export interface GoogleProof {
  path: string;
  body: unknown;
}

const base64Url = (value: string) => value.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

export const randomToken = (bytes: number) =>
  base64Url(btoa(String.fromCharCode(...Crypto.getRandomBytes(bytes))));

/** A parte pública de um segredo que só este app tem: quem interceptar a volta do navegador não abre a sessão. */
export const challengeOf = async (verifier: string) =>
  base64Url(
    await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, {
      encoding: Crypto.CryptoEncoding.BASE64,
    }),
  );
