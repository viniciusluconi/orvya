import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { nextTick } from '../lib/reactive';
import { cx } from './scope';

/**
 * Abas para trocar o conteúdo sem mudar de endereço. Sem espaço, a linha rola de lado: a aba ativa entra na tela ao abrir e a
 * borda direita esmaece enquanto houver abas escondidas. Teclado: só a aba ativa entra no Tab; ← → Home End mudam de aba.
 */
export function UiTabs({
  tabs,
  value,
  onChange,
  label,
  className,
}: {
  tabs: { key: string; label: string }[];
  value: string;
  onChange: (key: string) => void;
  label: string;
  className?: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const update = () => {
    const el = list.current;
    if (el) setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  };
  /** Rola só a linha das abas (nunca a página) até a aba ativa. */
  useLayoutEffect(() => {
    const el = list.current;
    const active = el?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (el && active) {
      const left = active.offsetLeft;
      const right = left + active.offsetWidth;
      if (right > el.scrollLeft + el.clientWidth) el.scrollLeft = right - el.clientWidth + 24;
      else if (left < el.scrollLeft) el.scrollLeft = Math.max(0, left - 24);
    }
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [value]);

  const onKey = (e: KeyboardEvent, index: number) => {
    const last = tabs.length - 1;
    const keys: Record<string, number> = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    };
    const next = keys[e.key];
    if (next === undefined) return;
    e.preventDefault();
    onChange(tabs[next].key);
    void nextTick(() => list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus());
  };
  return (
    <div
      ref={list}
      role="tablist"
      aria-label={label}
      className={cx('ods-section-tabs scrollbar-none', more && 'ods-tabs-more', className)}
      onScroll={update}
    >
      {tabs.map((t, i) => (
        <button
          key={t.key}
          role="tab"
          type="button"
          aria-selected={value === t.key}
          tabIndex={value === t.key || (!tabs.some((x) => x.key === value) && i === 0) ? 0 : -1}
          className="ods-section-tab"
          onClick={() => onChange(t.key)}
          onKeyDown={(e) => onKey(e, i)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
