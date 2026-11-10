import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { developmentPassword } from './credentials';
import { sessionFile } from './20-helpers';

export async function login(page: Page, email = 'coordenador@silva.demo') {
  const state = JSON.parse(readFileSync(await sessionFile({ email, password: developmentPassword() }), 'utf8'));
  await page.context().addCookies(state.cookies);
  const token = (await page.context().cookies()).find((cookie) => cookie.name === 'orvya_csrf')?.value ?? '';
  return token;
}
