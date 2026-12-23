import { expect, it } from 'vitest';
import { categoryOptions, type Category } from './api';

const category = (id: string, extra: Partial<Category> = {}) =>
  ({ id, name: id, status: 'ACTIVE', allowsEntries: true, children: [], ...extra }) as Category;

it('a categoria do lançamento continua no campo mesmo depois de deixar de permitir lançamento', () => {
  const items = [
    category('raiz', { allowsEntries: false }),
    category('mae', { allowsEntries: false, children: [category('filha', { allowsEntries: false })] }),
    category('normal'),
  ];
  expect(categoryOptions(items).map((o) => o.value)).toEqual(['__mae', 'normal']);
  expect(categoryOptions(items, 'raiz').map((o) => o.value)).toEqual(['raiz', '__mae', 'normal']);
  expect(categoryOptions(items, 'filha').map((o) => o.value)).toEqual(['__mae', 'filha', 'normal']);
});
