// Shim de core/google-maps.service.ts: a composição usa só o endereço do mapa. O endereço e o minimapa chegam
// prontos do Laravel, em `signers[].geo`.
export type GeoPoint = { lat: number; lng: number; accuracy?: number | null };

export const mapsUrl = (p: GeoPoint) => `https://www.google.com/maps?q=${p.lat},${p.lng}`;
