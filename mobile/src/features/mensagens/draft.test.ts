import {
  addressFor,
  applyTemplate,
  channelFor,
  filledForAnother,
  untouched,
  type MessageDraft,
} from './draft';
import type { MessageContext, MessageTemplate } from './types';
import { whatsAppNumber } from './whatsapp';

const context = (changes: Partial<MessageContext>): MessageContext => ({
  contact: { id: 'c-1', name: 'Ana' },
  optOutAt: null,
  emails: [],
  phones: [],
  matters: [],
  ...changes,
});
const draft = (changes: Partial<MessageDraft> = {}): MessageDraft => ({
  channel: null,
  contactId: 'c-1',
  to: null,
  matterId: null,
  templateId: null,
  subject: '',
  body: '',
  filled: null,
  ...changes,
});
const template = (kind: MessageTemplate['kind']): MessageTemplate => ({
  id: 't',
  kind,
  name: 'Modelo',
  subject: null,
  body: '',
});

test('endereço de partida: o primeiro que recebe', () => {
  const both = context({
    emails: [
      { address: 'a@exemplo.com.br', blocked: 'SUPPRESSED' },
      { address: 'b@exemplo.com.br', blocked: null },
    ],
    phones: [
      { number: '(11) 3232-1010', type: 'PHONE_BUSINESS' },
      { number: '(11) 91234-5678', type: 'WHATSAPP' },
    ],
  });
  expect(addressFor('EMAIL', both)).toBe('b@exemplo.com.br');
  expect(addressFor('WHATSAPP', both)).toBe('(11) 91234-5678');
  expect(addressFor('WHATSAPP', context({ phones: [both.phones[0]] }))).toBe('(11) 3232-1010');
  expect(addressFor('EMAIL', context({}))).toBeNull();
  expect(channelFor(both)).toBe('EMAIL');
  expect(channelFor(context({ phones: both.phones }))).toBe('WHATSAPP');
  // Sem nada no cadastro, fica no e-mail, com o aviso de que falta o endereço.
  expect(channelFor(context({}))).toBe('EMAIL');
});

test('o modelo troca o texto; a resposta rápida entra no fim', () => {
  const written = draft({ subject: 'Meu assunto', body: 'Bom dia.  ' });
  expect(applyTemplate(written, template('TEMPLATE'), { subject: 'Novo', body: 'Olá' })).toMatchObject({
    subject: 'Novo',
    body: 'Olá',
  });
  // Modelo sem assunto mantém o que a pessoa escreveu.
  expect(applyTemplate(written, template('TEMPLATE'), { subject: null, body: 'Olá' }).subject).toBe(
    'Meu assunto',
  );
  expect(applyTemplate(written, template('QUICK'), { subject: null, body: 'Até logo' }).body).toBe(
    'Bom dia.\n\nAté logo',
  );
  expect(applyTemplate(draft(), template('QUICK'), { subject: null, body: 'Até logo' }).body).toBe(
    'Até logo',
  );
});

test('só o texto que ainda é o do modelo pode ser refeito com outro processo', () => {
  const base = draft({ matterId: 'm-1' });
  const filled = {
    ...base,
    ...applyTemplate(base, template('TEMPLATE'), { subject: 'Novidade', body: 'Olá' }),
  };
  expect(untouched(filled)).toBe(true);
  expect(untouched({ ...filled, body: 'Olá!' })).toBe(false);
  expect(untouched({ ...filled, subject: 'Outro' })).toBe(false);
  expect(untouched(draft({ body: 'Escrito à mão' }))).toBe(false);
  expect(filledForAnother(filled)).toBe(false);
  expect(filledForAnother({ ...filled, matterId: 'm-2' })).toBe(true);
  expect(filledForAnother({ ...filled, matterId: 'm-2', body: ' ' })).toBe(false);
});

test.each([
  ['(11) 98765-4321', '5511987654321'],
  ['011 3232-1010', '551132321010'],
  // A regra do servidor: 11 dígitos são do Brasil.
  ['+1 415 555 2671', '5514155552671'],
  ['+351 912 345 678', '351912345678'],
  ['98765-4321', null],
  ['', null],
])('número do WhatsApp de %p', (phone, number) => {
  expect(whatsAppNumber(phone)).toBe(number);
});
