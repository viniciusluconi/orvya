import { describe, expect, it } from 'vitest';
import {
  arrivalOrigin,
  clickType,
  originFromSearch,
  referrerDomain,
  sanitizeOrigin,
  withOrigin,
} from './origin';

describe('origem do acesso', () => {
  it('lê UTM, cliques e códigos da URL e descarta o que não é válido', () => {
    expect(
      originFromSearch(
        '?gclid=TESTE&utm_source=Google&utm_medium=cpc&utm_campaign=Software%20Jurídico&cupom=caa-pr&x=1',
      ),
    ).toEqual({
      gclid: 'TESTE',
      utm_source: 'google',
      utm_medium: 'cpc',
      utm_campaign: 'software-juridico',
      cupom: 'CAA-PR',
    });
    expect(originFromSearch('?utm_source=<script>&gclid=a b&parceiro=x')).toEqual({});
    expect(originFromSearch(`?fbclid=${'a'.repeat(512)}`).fbclid).toHaveLength(512);
    expect(originFromSearch(`?fbclid=${'a'.repeat(513)}`)).toEqual({});
  });

  it('na chegada acrescenta a página de entrada, o domínio de referência e o momento, uma vez', () => {
    const now = new Date('2026-11-18T14:03:10.500Z');
    expect(
      arrivalOrigin(
        { pathname: '/recursos/publicacoes', search: '?gclid=TESTE&utm_source=google' },
        'https://www.google.com/search?q=sistema+juridico',
        now,
      ),
    ).toEqual({
      gclid: 'TESTE',
      utm_source: 'google',
      lp: '/recursos/publicacoes',
      src: 'google.com',
      ts: '2026-11-18T14:03:10Z',
    });
    // Já carregada de outra página: não reescreve lp, src nem ts.
    expect(
      arrivalOrigin(
        {
          pathname: '/signup',
          search: '?utm_source=google&lp=/planos&src=chatgpt.com&ts=2026-11-17T10:00:00Z',
        },
        '',
        now,
      ),
    ).toEqual({
      utm_source: 'google',
      lp: '/planos',
      src: 'chatgpt.com',
      ts: '2026-11-17T10:00:00Z',
    });
    // Visita direta ou vinda do próprio Orvya não tem origem.
    expect(arrivalOrigin({ pathname: '/', search: '' }, '', now)).toEqual({});
    expect(arrivalOrigin({ pathname: '/planos', search: '' }, 'https://app.orvya.net/app', now)).toEqual({});
    expect(arrivalOrigin({ pathname: '/', search: '' }, 'https://instagram.com/orvya', now)).toEqual({
      lp: '/',
      src: 'instagram.com',
      ts: '2026-11-18T14:03:10Z',
    });
  });

  it('só guarda o domínio da referência, nunca o endereço completo', () => {
    expect(referrerDomain('https://www.google.com/search?q=orvya')).toBe('google.com');
    expect(referrerDomain('https://orvya.net/planos')).toBeNull();
    expect(referrerDomain('nao-e-url')).toBeNull();
    expect(sanitizeOrigin({ lp: '/planos?x=1', src: 'Google.com', ts: 'ontem' })).toEqual({
      src: 'google.com',
    });
  });

  it('leva a origem nos links sem repetir o que o link já traz', () => {
    expect(withOrigin('/signup?plan=PROFISSIONAL#topo', { utm_source: 'google', plan: 'X' } as never)).toBe(
      '/signup?plan=PROFISSIONAL&utm_source=google#topo',
    );
    expect(withOrigin('/signup', {})).toBe('/signup');
    expect(clickType({ utm_source: 'google', msclkid: 'abc' })).toBe('msclkid');
    expect(clickType({})).toBeNull();
  });
});
