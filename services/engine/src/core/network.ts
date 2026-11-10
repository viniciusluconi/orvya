import type { IncomingMessage } from 'node:http';
import { BlockList, isIP } from 'node:net';

// Cópia de apps/api/src/core/network.ts: só o que o upgrade do WebSocket usa.
type Family = 'ipv4' | 'ipv6';

const familyOf = (address: string): Family | null => {
  const version = isIP(address);
  return version === 4 ? 'ipv4' : version === 6 ? 'ipv6' : null;
};

/** IPv4, IPv6 e IPv4 mapeado em IPv6. Regra malformada nunca casa: numa lista preenchida, isso nega. */
export function ipInCidr(ip: string, cidr: string): boolean {
  const [address, bits, extra] = cidr.split('/');
  const family = familyOf(ip);
  const network = familyOf(address);
  if (!family || !network || extra !== undefined || (bits !== undefined && !/^\d+$/.test(bits))) return false;
  const rules = new BlockList();
  try {
    rules.addSubnet(address, bits === undefined ? (network === 'ipv4' ? 32 : 128) : Number(bits), network);
  } catch {
    return false;
  }
  return rules.check(ip, family);
}

/** Lista vazia não restringe. Preenchida, exige um IP conhecido dentro de alguma faixa. */
export function ipAllowed(ip: string | undefined, list: unknown): boolean {
  if (!Array.isArray(list) || !list.length) return true;
  return !!ip && list.some((cidr) => typeof cidr === 'string' && ipInCidr(ip, cidr));
}

const TRUSTED = new BlockList();
for (const [address, prefix] of [['127.0.0.0', 8], ['169.254.0.0', 16], ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16]] as const) TRUSTED.addSubnet(address, prefix, 'ipv4');
for (const [address, prefix] of [['::1', 128], ['fe80::', 10], ['fc00::', 7]] as const) TRUSTED.addSubnet(address, prefix, 'ipv6');

/** Equivalente a `trust proxy: 'loopback, linklocal, uniquelocal'` da API original. */
export function isTrustedProxy(address: string): boolean {
  const family = familyOf(address);
  return !!family && TRUSTED.check(address, family);
}

/** Mesma regra de `req.ip`: a partir do socket, o primeiro salto não confiável. */
export function clientIpOf(req: IncomingMessage, trusted: (address: string, hop: number) => boolean = isTrustedProxy): string | undefined {
  const peer = req.socket.remoteAddress;
  if (!peer) return undefined;
  const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',').map((part) => part.trim()).filter(Boolean).reverse();
  const hops = [peer, ...forwarded];
  for (let hop = 0; hop < hops.length - 1; hop++) if (!trusted(hops[hop], hop)) return hops[hop];
  return hops[hops.length - 1];
}
