import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BLACK_NOVEMBER_END, blackNovemberRemaining, planOffer } from './black-november.mjs';

test('separa dias completos das horas de 00 a 23', () => {
  assert.deepEqual(blackNovemberRemaining(Date.parse('2026-11-04T00:00:00-03:00')), {
    active: true, days: '27', hours: '00', minutes: '00', seconds: '00',
  });
  assert.deepEqual(blackNovemberRemaining(BLACK_NOVEMBER_END - (2 * 86400 + 23 * 3600 + 59 * 60 + 59) * 1000), {
    active: true, days: '02', hours: '23', minutes: '59', seconds: '59',
  });
  assert.deepEqual(blackNovemberRemaining(BLACK_NOVEMBER_END - 86400000 + 1000), {
    active: true, days: '00', hours: '23', minutes: '59', seconds: '59',
  });
});
test('permanece ativa até o último segundo de 30/11 em Brasília', () => {
  assert.deepEqual(blackNovemberRemaining(BLACK_NOVEMBER_END - 1), {
    active: true, days: '00', hours: '00', minutes: '00', seconds: '01',
  });
  assert.equal(blackNovemberRemaining(Date.parse('2026-12-01T00:00:00Z')).active, true);
});
test('encerra na virada para dezembro e nunca exibe tempo negativo', () => {
  for (const now of [BLACK_NOVEMBER_END, BLACK_NOVEMBER_END + 86400000]) {
    assert.deepEqual(blackNovemberRemaining(now), { active: false, days: '00', hours: '00', minutes: '00', seconds: '00' });
  }
});

const prices = {
  MONTHLY: { value: '119.00', promoValue: '95.20', promoEndsAt: '2026-12-01T03:00:00.000Z' },
  YEARLY: { value: '1428.00', promoValue: '714.00', promoEndsAt: '2026-12-01T03:00:00.000Z' },
};
test('anual compara com o anual original, mesmo quando o mensal também tem desconto', () => {
  const offer = planOffer(prices, 'YEARLY', BLACK_NOVEMBER_END - 1);
  assert.equal(offer.percent, 50);
  assert.equal(offer.savings, 714);
  assert.equal(offer.perMonth, 59.5);
  assert.equal(offer.originalPerMonth, 119);
  assert.equal(offer.campaign, true);
});
test('mensal mostra a economia de 20% em centavos, sem erro de ponto flutuante', () => {
  const offer = planOffer(prices, 'MONTHLY', BLACK_NOVEMBER_END - 1);
  assert.equal(offer.percent, 20);
  assert.equal(offer.savings, 23.8);
  assert.equal(offer.total, 95.2);
});
test('expiração remove desconto, selo e economia de ambos os ciclos', () => {
  for (const cycle of ['MONTHLY', 'YEARLY']) {
    const offer = planOffer(prices, cycle, BLACK_NOVEMBER_END);
    assert.equal(offer.percent, 0);
    assert.equal(offer.savings, 0);
    assert.equal(offer.promotion, false);
    assert.equal(offer.campaign, false);
    assert.equal(offer.total, Number(prices[cycle].value));
  }
});
test('não inventa oferta para ciclos ausentes, planos gratuitos ou descontos diferentes', () => {
  assert.equal(planOffer({}, 'YEARLY').available, false);
  assert.equal(planOffer({ MONTHLY: { value: '0.00' } }, 'MONTHLY').percent, 0);
  const offer = planOffer({ YEARLY: { value: '1000.00', promoValue: '750.00' } }, 'YEARLY', BLACK_NOVEMBER_END - 1);
  assert.equal(offer.percent, 25);
  assert.equal(offer.campaign, false);
});
test('promoção fora da campanha expira no limite exclusivo e rejeita datas inválidas', () => {
  const end = Date.parse('2027-01-01T00:00:00Z');
  const p = { MONTHLY: { value: '100', promoValue: '73', promoEndsAt: new Date(end).toISOString() } };
  assert.equal(planOffer(p, 'MONTHLY', end - 1).total, 73);
  assert.equal(planOffer(p, 'MONTHLY', end).total, 100);
  assert.equal(planOffer({ MONTHLY: { ...p.MONTHLY, promoEndsAt: 'invalid' } }, 'MONTHLY', end).total, 100);
});
