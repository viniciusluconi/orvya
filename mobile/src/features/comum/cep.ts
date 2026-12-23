import { onlyDigits } from '@orvya/shared';

/** Partes de um endereço que o CEP informa. */
export interface ZipCodePlace {
  street: string;
  district: string;
  city: string;
  state: string;
}

export const isZipCode = (value: string) => onlyDigits(value).length === 8;

/** Endereço de um CEP completo, ou `null`. Qualquer falha é silenciosa, como no web: a pessoa segue digitando. */
export async function findByZipCode(zipCode: string, signal?: AbortSignal): Promise<ZipCodePlace | null> {
  if (!isZipCode(zipCode)) return null;
  try {
    const response = await fetch(`https://viacep.com.br/ws/${onlyDigits(zipCode)}/json/`, { signal });
    const place = await response.json();
    if (!response.ok || place.erro) return null;
    return {
      street: place.logradouro ?? '',
      district: place.bairro ?? '',
      city: place.localidade ?? '',
      state: place.uf ?? '',
    };
  } catch {
    return null;
  }
}

/** Preenche só o que ainda está vazio: o que a pessoa digitou não muda. */
export function fillEmpty<A extends ZipCodePlace>(address: A, place: ZipCodePlace): A {
  return {
    ...address,
    street: address.street || place.street,
    district: address.district || place.district,
    city: address.city || place.city,
    state: address.state || place.state,
  };
}
