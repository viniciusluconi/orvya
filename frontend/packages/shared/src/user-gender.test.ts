import { expect, it } from 'vitest';
import { acceptInviteSchema, googleSignupSchema, googleStartSchema, signupSchema } from './schemas/auth';

const identity = { officeName: 'Escritório', name: 'Pessoa', email: 'pessoa@example.com', password: 'Senha-Segura-2026!', token: 'convite-de-teste', attribution: { sources: ['GOOGLE'] } };

it.each([
  ['convite', acceptInviteSchema],
])('%s exige uma escolha válida de gênero', (_name, schema) => {
  expect(schema.safeParse(identity).success).toBe(false);
  for (const gender of ['MALE', 'FEMALE']) expect(schema.safeParse({ ...identity, gender }).success).toBe(true);
  for (const gender of ['', null, ['MALE', 'FEMALE'], 'UNKNOWN']) expect(schema.safeParse({ ...identity, gender }).success).toBe(false);
});

it('convite por Google também exige escolha, sem alterar o login normal', () => {
  expect(googleStartSchema.safeParse({ purpose: 'LOGIN' }).success).toBe(true);
  expect(googleStartSchema.safeParse({ purpose: 'INVITE', invite: 'token' }).success).toBe(false);
  expect(googleStartSchema.safeParse({ purpose: 'INVITE', invite: 'token', gender: 'FEMALE' }).success).toBe(true);
});

it.each([signupSchema, googleSignupSchema])('cadastro permite complementos ausentes', schema => {
  expect(schema.safeParse({ name: 'Pessoa', email: 'pessoa@example.com', password: 'Senha-Segura-2026!' }).success).toBe(true);
  expect(schema.safeParse({ ...identity, gender: 'UNKNOWN' }).success).toBe(false);
});
