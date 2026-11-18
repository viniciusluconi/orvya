import { afterEach, expect, it } from 'vitest';
import { captureOrigin, currentOrigin, hrefWithOrigin, resetOriginForTests } from './origin';

afterEach(() => resetOriginForTests());

it('guarda a origem da chegada em memória e soma a da URL atual', () => {
  expect(captureOrigin({ pathname: '/planos', search: '?utm_source=instagram&utm_medium=bio' }, '')).toMatchObject({ utm_source: 'instagram', lp: '/planos' });
  // Uma segunda leitura não troca a chegada.
  expect(captureOrigin({ pathname: '/signup', search: '?gclid=OUTRO' }, '')).toMatchObject({ utm_source: 'instagram', lp: '/planos' });
  expect(currentOrigin('?utm_campaign=Black%20November')).toMatchObject({ utm_source: 'instagram', utm_medium: 'bio', utm_campaign: 'black-november' });
  expect(hrefWithOrigin('/api/v1/auth/google/start?purpose=SIGNUP')).toContain('utm_source=instagram');
});

it('sem nada na chegada, só a URL atual conta', () => {
  expect(currentOrigin('?cupom=caa-pr')).toEqual({ cupom: 'CAA-PR' });
  expect(currentOrigin('')).toEqual({});
});
