import { describe, expect, it } from 'vitest';
import {
  authorLabel, callName, cleanText, formatPhone, knownPhone, greeting, linkParts, mergeMessages, phoneE164, phoneError, phoneQuestion,
  sendGate, statusLine, textError, type ChatMessage, type ChatStatus,
} from './chat';

const STATUS: ChatStatus = { enabled: true, online: false, hours: 'dias úteis, das 8h às 18h', assistant: false, open: false, phone: null, preview: false };
const msg = (id: string, seq: number, author: ChatMessage['author'] = 'TEAM'): ChatMessage => ({ id, seq, author, text: id, at: '2026-11-25T12:00:00Z' });

describe('chat de suporte: regras', () => {
  it('diz a situação no cabeçalho: equipe, assistente virtual ou fora do horário', () => {
    expect(statusLine({ ...STATUS, online: true })).toEqual({ text: 'Equipe online', online: true });
    expect(statusLine({ ...STATUS, assistant: true })).toEqual({ text: 'Assistente virtual online · equipe em dias úteis, das 8h às 18h', online: true });
    expect(statusLine(STATUS)).toEqual({ text: 'Fora do horário · dias úteis, das 8h às 18h', online: false });
    expect(statusLine({ ...STATUS, enabled: false })).toEqual({ text: 'Atendimento por e-mail', online: false });
    expect(statusLine(null)).toBeNull();
  });

  it('identifica a equipe e o assistente virtual como IA; avisos sem rótulo', () => {
    expect(authorLabel('TEAM')).toBe('Equipe Orvya');
    expect(authorLabel('ASSISTANT')).toBe('Assistente virtual · IA');
    expect(authorLabel('SYSTEM')).toBeNull();
    expect(authorLabel('VISITOR')).toBeNull();
  });

  it('cumprimenta pelo apelido ou pelo primeiro nome', () => {
    expect(callName({ name: 'Maria Souza', nickname: null })).toBe('Maria');
    expect(callName({ name: 'Maria Souza', nickname: 'Dra. Maria' })).toBe('Dra. Maria');
    // A saudação vem antes de qualquer pedido de dado; o telefone é pedido depois, com o motivo.
    expect(greeting('Maria')).toBe('Olá, Maria! Que bom ter você por aqui. Estamos prontos para ajudar no que você precisar.');
    expect(greeting('')).toBe('Olá! Que bom ter você por aqui. Estamos prontos para ajudar no que você precisar.');
    expect(greeting('Maria')).not.toMatch(/telefone|e-mail/);
    expect(phoneQuestion()).toBe('Antes de começarmos, poderia nos informar o melhor telefone para contato? Assim conseguimos falar com você se a conversa for interrompida.');
  });

  it('aceita o telefone brasileiro com DDD ou o de outro país com "+", como o servidor', () => {
    expect(phoneE164('(45) 99999-1234')).toBe('5545999991234');
    expect(phoneE164('45 3222-1234')).toBe('554532221234');
    expect(phoneE164('+55 45 99999-1234')).toBe('5545999991234');
    expect(phoneE164('+351 912 345 678')).toBe('351912345678');
    expect(phoneE164('00 351 912 345 678')).toBe('351912345678');
    expect(phoneE164('4599')).toBeNull();
    expect(phoneE164('(45) 89999-1234')).toBeNull();
    expect(phoneE164('351912345678')).toBeNull();
    expect(phoneError('')).toBe('Informe o telefone.');
    expect(phoneError('4599')).toBe('Use o DDD e o número, como (45) 99999-1234, ou + e o código do país.');
    expect(phoneError('(45) 99999-1234')).toBeNull();
  });

  it('usa o telefone já conhecido, com ou sem o 55, e mostra formatado', () => {
    expect(knownPhone('45999991234')).toBe('5545999991234');
    expect(knownPhone('5545999991234')).toBe('5545999991234');
    expect(knownPhone('14155552671')).toBe('14155552671');
    expect(knownPhone(null)).toBeNull();
    expect(formatPhone('5545999991234')).toBe('(45) 99999-1234');
    expect(formatPhone('554532221234')).toBe('(45) 3222-1234');
    expect(formatPhone('351912345678')).toBe('+351912345678');
    expect(formatPhone(null)).toBe('');
  });

  it('confere o texto: vazio, mais de 1.000 caracteres ou mais de 3 links', () => {
    expect(cleanText('  Oi\r\n\n\n\nTudo bem?\u0007 ')).toBe('Oi\n\nTudo bem?');
    expect(textError('   ')).toBe('Escreva a mensagem.');
    expect(textError('a'.repeat(1001))).toBe('Use no máximo 1.000 caracteres.');
    expect(textError('https://a.com https://b.com https://c.com https://d.com')).toBe('Envie no máximo 3 links por mensagem.');
    expect(textError('Preciso de ajuda')).toBeNull();
  });

  it('segura o envio: 1,5 s entre mensagens e no máximo 20 em 10 minutos', () => {
    const now = 1_000_000;
    expect(sendGate([], now)).toBeNull();
    expect(sendGate([now - 1_000], now)).toBe('Aguarde um instante antes de mandar outra mensagem.');
    expect(sendGate([now - 2_000], now)).toBeNull();
    const burst = Array.from({ length: 20 }, (_, i) => now - 500_000 + i * 2_000);
    expect(sendGate(burst, now)).toBe('Você mandou muitas mensagens seguidas. Aguarde alguns minutos para continuar.');
    expect(sendGate(burst, now + 10 * 60_000)).toBeNull();
  });

  it('separa só os links http e https, sem a pontuação do fim', () => {
    expect(linkParts('Veja https://orvya.net/ajuda. Ou www.orvya.net, ou javascript:alert(1)')).toEqual([
      { text: 'Veja ' },
      { text: 'https://orvya.net/ajuda', href: 'https://orvya.net/ajuda' },
      { text: '. Ou ' },
      { text: 'www.orvya.net', href: 'https://www.orvya.net' },
      { text: ', ou javascript:alert(1)' },
    ]);
  });

  it('junta as mensagens sem repetir e na ordem do servidor', () => {
    expect(mergeMessages([msg('a', 1), msg('b', 2)], [msg('c', 3), msg('b', 2), { id: 'x' }]).map((m) => m.id)).toEqual(['a', 'b', 'c']);
    expect(mergeMessages([msg('c', 3)], [msg('a', 1)]).map((m) => m.id)).toEqual(['a', 'c']);
  });
});
