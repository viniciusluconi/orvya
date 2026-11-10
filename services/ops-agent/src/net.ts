import { isIPv4 } from 'node:net';

/** Verifica se o IP (v4, v6 ou v4 mapeado em v6) está em algum CIDR da lista. */
export function ipAllowed(ip: string | undefined, cidrs: string[]): boolean {
  if (!ip) return false;
  const v4 = ip.startsWith('::ffff:') && isIPv4(ip.slice(7)) ? ip.slice(7) : ip;
  for (const c of cidrs) {
    const [net, bitsS] = c.split('/');
    if (isIPv4(net) && isIPv4(v4)) {
      const bits = Number(bitsS ?? 32);
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      if ((toInt(v4) & mask) >>> 0 === (toInt(net) & mask) >>> 0) return true;
    } else if (!isIPv4(net) && v4 === net) return true;
  }
  return false;
}

const toInt = (ip: string) => ip.split('.').reduce((a, o) => ((a << 8) + Number(o)) >>> 0, 0);
