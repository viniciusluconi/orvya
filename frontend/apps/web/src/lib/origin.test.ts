import { afterEach, expect, it } from 'vitest';
import { captureOrigin, currentOrigin, hrefWithOrigin, resetOriginForTests } from './origin';

afterEach(() => resetOriginForTests());

it('guarda a origem da chegada em memória e soma a da URL atual', () => {
  expect(
    captureOrigin({ pathname: '/planos', search: '?utm_source=instagram&utm_medium=bio' }, ''),
  ).toMatchObject({ utm_source: 'instagram', lp: '/planos' });
  // Uma segunda leitura não troca a chegada.
  expect(captureOrigin({ pathname: '/signup', search: '?gclid=OUTRO' }, '')).toMatchObject({
    utm_source: 'instagram',
    lp: '/planos',
  });
  expect(currentOrigin('?utm_campaign=Black%20November')).toMatchObject({
    utm_source: 'instagram',
    utm_medium: 'bio',
    utm_campaign: 'black-november',
  });
  expect(hrefWithOrigin('/api/v1/auth/google/start?purpose=SIGNUP')).toContain('utm_source=instagram');
});

it('leva ao cadastro o gbraid e o wbraid do iPhone e a chegada que o site acrescentou ao link', () => {
  // O link "Comece grátis" do site chega com a origem da página de entrada (lp, src e ts são do site).
  const search =
    '?plan=PROFISSIONAL&cycle=YEARLY&utm_source=google&utm_medium=cpc&gbraid=0AAAAAoTESTEgbraid&wbraid=CjkKTESTEwbraid&lp=%2F&src=google.com&ts=2026-11-23T21%3A00%3A00Z';
  captureOrigin({ pathname: '/signup', search }, '');
  expect(currentOrigin(search)).toEqual({
    utm_source: 'google',
    utm_medium: 'cpc',
    gbraid: '0AAAAAoTESTEgbraid',
    wbraid: 'CjkKTESTEwbraid',
    lp: '/',
    src: 'google.com',
    ts: '2026-11-23T21:00:00Z',
  });
});

it('sem nada na chegada, só a URL atual conta', () => {
  expect(currentOrigin('?cupom=caa-pr')).toEqual({ cupom: 'CAA-PR' });
  expect(currentOrigin('')).toEqual({});
});
