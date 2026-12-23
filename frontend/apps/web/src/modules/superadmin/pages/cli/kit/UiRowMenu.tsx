import { MoreVertical } from '../icons';
import { UiDropdown, type MenuItem } from './UiDropdown';

/** O botão de mais ações (⋮) com o menu. `label` é o nome do botão e do menu para o leitor de tela. */
export function UiRowMenu({ items, label }: { items: MenuItem[]; label: string }) {
  return (
    <UiDropdown items={items} label={label}>
      <button type="button" className="ods-row-action" aria-label={label}>
        <MoreVertical size={24} />
      </button>
    </UiDropdown>
  );
}
