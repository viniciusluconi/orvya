import { createPrivateKey, sign } from 'node:crypto';
const raw = process.env.ASC_KEY_P8_BASE64.trim();
const pem = raw.includes('-----BEGIN') ? raw : Buffer.from(raw, 'base64').toString('utf8');
const kid = process.env.ASC_KEY_ID, iss = process.env.ASC_ISSUER_ID;
console.log('chave PEM:', /-----BEGIN PRIVATE KEY-----/.test(pem), '| id com 10 caracteres:', /^[A-Z0-9]{10}$/.test(kid.trim()), '| id sem espaços:', kid === kid.trim(), '| emissor UUID:', /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(iss.trim()), '| emissor sem espaços:', iss === iss.trim());
const key = createPrivateKey(pem);
console.log('curva:', key.asymmetricKeyDetails?.namedCurve);
const b = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
const token = (h, p) => { const s = `${b(h)}.${b(p)}`; return `${s}.${sign('sha256', Buffer.from(s), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`; };
const now = Math.floor(Date.now() / 1000);
const res0 = await fetch('https://api.appstoreconnect.apple.com/v1/apps');
const server = Math.floor(new Date(res0.headers.get('date')).getTime() / 1000);
console.log('diferença do relógio (s):', now - server);
const H = { alg: 'ES256', kid: kid.trim(), typ: 'JWT' };
const variants = {
  'equipe, iat-60, 10 min': { iss: iss.trim(), iat: now - 60, exp: now + 540, aud: 'appstoreconnect-v1' },
  'equipe, sem iat': { iss: iss.trim(), exp: now + 600, aud: 'appstoreconnect-v1' },
  'individual (sub user)': { sub: 'user', iat: now - 60, exp: now + 540, aud: 'appstoreconnect-v1' },
};
for (const [name, p] of Object.entries(variants)) {
  for (const path of ['/v1/apps?limit=1', '/v1/builds?limit=1']) {
    const r = await fetch('https://api.appstoreconnect.apple.com' + path, { headers: { Authorization: `Bearer ${token(H, p)}` } });
    const j = await r.json().catch(() => null);
    console.log(name, path, r.status, j?.errors?.[0]?.code ?? 'ok');
  }
}
