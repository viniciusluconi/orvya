import type { ComponentPropsWithoutRef, Ref } from 'react';
import { Search } from '../icons';
import { cx } from './scope';

/** Campo de pesquisa: 36 px, raio 12, a lupa à direita e sem contorno até o foco. */
export function UiSearchInput({
  value,
  onChange,
  label,
  className,
  ref,
  ...rest
}: Omit<ComponentPropsWithoutRef<'input'>, 'value' | 'onChange'> & {
  value: string;
  onChange: (value: string) => void;
  label: string;
  ref?: Ref<HTMLInputElement>;
}) {
  return (
    <label className={cx('ods-search-field relative block', className)}>
      <span className="ods-search">
        <Search size={24} className="ods-search-icon" aria-hidden="true" />
        <input
          {...rest}
          ref={ref}
          type="search"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-label={label}
          className="ods-search-input"
        />
      </span>
    </label>
  );
}
