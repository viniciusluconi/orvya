import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { KIND_DRAWINGS } from './KindIcon';

test('os desenhos são os da lista do web', () => {
  const web = readFileSync(
    join(__dirname, '../../../../frontend/apps/web/src/modules/contacts/kindIcons.ts'),
    'utf8',
  );
  expect(web).toContain("viewBox: '40 -920 880 880'");
  expect(web).toContain(`user: '${KIND_DRAWINGS.PERSON}'`);
  expect(web.replace(/\s+/g, ' ')).toContain(`building: '${KIND_DRAWINGS.COMPANY}'`);
});
