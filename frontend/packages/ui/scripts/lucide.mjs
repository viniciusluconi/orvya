// Leitura do Lucide (pasta icons/ do pacote lucide-static, um SVG por ícone). Os desenhos são de traço (stroke 2, pontas e junções
// redondas) numa grade de 24 × 24 com 2 px de respiro. Cada elemento (path, circle, rect, line, polyline, polygon,
// ellipse) vira um trecho do mesmo `d`, para o catálogo seguir com um único <path> por ícone. O viewBox `1 1 22 22`
// corta só a margem que nenhum traço usa: o desenho fica do tamanho dos ícones de antes nas mesmas caixas.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const n = (v) => Number(v);
const fmt = (v) => String(Math.round(v * 1000) / 1000);

function points(list) {
  const nums = String(list)
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const out = [];
  for (let i = 0; i < nums.length; i += 2) out.push(`${fmt(nums[i])} ${fmt(nums[i + 1])}`);
  return out;
}

// Um `m` no começo de um <path> é absoluto, mas no meio do `d` comum seria relativo ao ponto anterior: vira `M`, e os
// pares implícitos que o seguem (linhas relativas) ganham um `l`.
const NUM = '-?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[-+]?\\d+)?';
function absoluteStart(d) {
  const m = d.trim().match(new RegExp(`^m\\s*(${NUM})[\\s,]*(${NUM})(.*)$`, 's'));
  if (!m) return d.trim();
  const rest = m[3].trim();
  return `M${m[1]} ${m[2]}${rest && !/^[a-zA-Z]/.test(rest) ? `l${rest.replace(/^,/, '')}` : rest}`;
}

function toPath(tag, a) {
  switch (tag) {
    case 'path':
      return absoluteStart(a.d);
    case 'line':
      return `M${fmt(n(a.x1))} ${fmt(n(a.y1))}L${fmt(n(a.x2))} ${fmt(n(a.y2))}`;
    case 'polyline': {
      const p = points(a.points);
      return `M${p[0]}L${p.slice(1).join(' ')}`;
    }
    case 'polygon': {
      const p = points(a.points);
      return `M${p[0]}L${p.slice(1).join(' ')}Z`;
    }
    case 'circle': {
      const cx = n(a.cx);
      const cy = n(a.cy);
      const r = n(a.r);
      return `M${fmt(cx - r)} ${fmt(cy)}a${fmt(r)} ${fmt(r)} 0 1 0 ${fmt(2 * r)} 0a${fmt(r)} ${fmt(r)} 0 1 0 ${fmt(-2 * r)} 0`;
    }
    case 'ellipse': {
      const cx = n(a.cx);
      const cy = n(a.cy);
      const rx = n(a.rx);
      const ry = n(a.ry);
      return `M${fmt(cx - rx)} ${fmt(cy)}a${fmt(rx)} ${fmt(ry)} 0 1 0 ${fmt(2 * rx)} 0a${fmt(rx)} ${fmt(ry)} 0 1 0 ${fmt(-2 * rx)} 0`;
    }
    case 'rect': {
      const x = n(a.x ?? 0);
      const y = n(a.y ?? 0);
      const w = n(a.width);
      const h = n(a.height);
      let rx = n(a.rx ?? a.ry ?? 0);
      let ry = n(a.ry ?? a.rx ?? 0);
      rx = Math.min(rx, w / 2);
      ry = Math.min(ry, h / 2);
      if (!rx || !ry) return `M${fmt(x)} ${fmt(y)}h${fmt(w)}v${fmt(h)}h${fmt(-w)}Z`;
      return (
        `M${fmt(x + rx)} ${fmt(y)}h${fmt(w - 2 * rx)}a${fmt(rx)} ${fmt(ry)} 0 0 1 ${fmt(rx)} ${fmt(ry)}v${fmt(h - 2 * ry)}` +
        `a${fmt(rx)} ${fmt(ry)} 0 0 1 ${fmt(-rx)} ${fmt(ry)}h${fmt(-(w - 2 * rx))}a${fmt(rx)} ${fmt(ry)} 0 0 1 ${fmt(-rx)} ${fmt(-ry)}` +
        `v${fmt(-(h - 2 * ry))}a${fmt(rx)} ${fmt(ry)} 0 0 1 ${fmt(rx)} ${fmt(-ry)}Z`
      );
    }
    default:
      throw new Error(`Elemento não suportado: ${tag}`);
  }
}

function elements(svg) {
  const out = [];
  for (const [, tag, body] of svg.matchAll(
    /<(path|line|polyline|polygon|circle|ellipse|rect)\b([^>]*?)\/?>/g,
  )) {
    const attrs = {};
    for (const [, k, v] of body.matchAll(/([\w-]+)="([^"]*)"/g)) attrs[k] = v;
    out.push([tag, attrs]);
  }
  return out;
}

/**
 * Cria o leitor de uma pasta icons/ do lucide-static. `load(nome)` devolve `{ viewBox, d, stroke: true }`. Os pontos
 * preenchidos de alguns desenhos (raio 0,5 com fill) ficam iguais só com o traço: o traço de 2 já fecha o círculo.
 */
export function lucide(folder) {
  return {
    load(name) {
      const file = join(folder, `${name}.svg`);
      if (!existsSync(file)) throw new Error(`Ícone do Lucide não encontrado: ${name}`);
      const list = elements(readFileSync(file, 'utf8'));
      if (!list.length) throw new Error(`${name}: SVG sem desenho`);
      return {
        viewBox: '1 1 22 22',
        d: list.map(([tag, attrs]) => toPath(tag, attrs)).join(''),
        stroke: true,
      };
    },
  };
}
