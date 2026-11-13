import assert from 'node:assert/strict';
import test from 'node:test';
import { planOffer, promotionDeadline } from './plan-offer.mjs';

const END = Date.parse('2027-03-01T03:00:00.000Z');
const prices = {
  MONTHLY: { value: '119.00', promoValue: '95.20', promoEndsAt: new Date(END).toISOString() },
  YEARLY: { value: '1428.00', promoValue: '714.00', promoEndsAt: new Date(END).toISOString() },
};
test('anual compara com o anual original, mesmo quando o mensal também tem desconto', () => {
  const offer = planOffer(prices, 'YEARLY', END - 1);
  assert.equal(offer.percent, 50);
  assert.equal(offer.savings, 714);
  assert.equal(offer.perMonth, 59.5);
  assert.equal(offer.originalPerMonth, 119);
  assert.equal(offer.promotion, true);
});
test('mensal mostra a economia em centavos, sem erro de ponto flutuante', () => {
  const offer = planOffer(prices, 'MONTHLY', END - 1);
  assert.equal(offer.percent, 20);
  assert.equal(offer.savings, 23.8);
  assert.equal(offer.total, 95.2);
});
test('expiração remove desconto e economia de ambos os ciclos', () => {
  for (const cycle of ['MONTHLY', 'YEARLY']) {
    const offer = planOffer(prices, cycle, END);
    assert.equal(offer.percent, 0);
    assert.equal(offer.savings, 0);
    assert.equal(offer.promotion, false);
    assert.equal(offer.total, Number(prices[cycle].value));
  }
});
test('não inventa oferta para ciclos ausentes ou planos gratuitos; promoção sem prazo vale', () => {
  assert.equal(planOffer({}, 'YEARLY').available, false);
  assert.equal(planOffer({ MONTHLY: { value: '0.00' } }, 'MONTHLY').percent, 0);
  assert.equal(planOffer({ YEARLY: { value: '1000.00', promoValue: '750.00' } }, 'YEARLY').percent, 25);
});
test('promoção expira no limite exclusivo e rejeita datas inválidas', () => {
  const end = Date.parse('2027-01-01T00:00:00Z');
  const p = { MONTHLY: { value: '100', promoValue: '73', promoEndsAt: new Date(end).toISOString() } };
  assert.equal(planOffer(p, 'MONTHLY', end - 1).total, 73);
  assert.equal(planOffer(p, 'MONTHLY', end).total, 100);
  assert.equal(planOffer({ MONTHLY: { ...p.MONTHLY, promoEndsAt: 'invalid' } }, 'MONTHLY', end).total, 100);
});
test('prazo mostra o último minuto válido no fuso da oferta, como no site', () => {
  assert.equal(promotionDeadline(prices.MONTHLY), 'Promoção válida até 28/02/2027, às 23h59 (horário de Brasília).');
  assert.equal(promotionDeadline(prices.MONTHLY, 'America/Manaus'), 'Promoção válida até 28/02/2027, às 22h59 (America/Manaus).');
  assert.equal(promotionDeadline({ value: '1' }), '');
  assert.equal(promotionDeadline({ value: '1', promoEndsAt: 'inválida' }), '');
});
