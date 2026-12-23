import { Fragment, useRef, type FunctionComponent, type KeyboardEvent, type PointerEvent } from 'react';
import { isLeaf, terminals, type Pane, type Split } from '../lib/layout';
import { observer } from '../lib/reactive';
import { CliPane } from './CliPane';
import { useCli } from './context';

/** Menor painel, em px. */
const LEAST = 96;

/** Os painéis de uma aba: um terminal ou uma divisão, com a divisória que se arrasta (ou anda com as setas) entre dois itens. */
export const CliLayout: FunctionComponent<{ pane: Pane }> = observer(function CliLayout({
  pane,
}: {
  pane: Pane;
}) {
  return isLeaf(pane) ? <CliPane key={pane.id} id={pane.id} /> : <CliSplit split={pane} />;
});

const CliSplit = observer(function CliSplit({ split }: { split: Split }) {
  const cli = useCli();
  const box = useRef<HTMLDivElement>(null);
  const row = split.direction === 'row';
  const tracks = split.sizes.map((size) => `minmax(0, ${size * 100}fr)`).join(' var(--cli-divider) ');

  const length = () => (row ? box.current!.clientWidth : box.current!.clientHeight);
  const set = (index: number, part: number) => cli.resizeSplit(split, index, part, LEAST / length());
  const both = (index: number) => split.sizes[index] + split.sizes[index + 1];

  const pull = (e: PointerEvent<HTMLElement>, index: number) => {
    e.preventDefault();
    const handle = e.currentTarget;
    const from = row ? e.clientX : e.clientY;
    const start = split.sizes[index];
    const total = length();
    const move = (m: globalThis.PointerEvent) =>
      set(index, start + ((row ? m.clientX : m.clientY) - from) / total);
    handle.setPointerCapture(e.pointerId);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('lostpointercapture', () => handle.removeEventListener('pointermove', move), {
      once: true,
    });
  };
  const onKey = (e: KeyboardEvent, index: number) => {
    const steps: { [key: string]: number } = {
      [row ? 'ArrowLeft' : 'ArrowUp']: -0.05,
      [row ? 'ArrowRight' : 'ArrowDown']: 0.05,
    };
    const step = steps[e.key];
    if (!step) return;
    e.preventDefault();
    set(index, split.sizes[index] + step);
  };

  return (
    <div
      ref={box}
      className="ods-cli-split"
      style={{ [row ? 'gridTemplateColumns' : 'gridTemplateRows']: tracks }}
    >
      {split.items.map((item, i) => (
        <Fragment key={terminals(item)[0]}>
          {i > 0 && (
            <div
              role="separator"
              tabIndex={0}
              className="ods-cli-divider"
              data-row={row || undefined}
              aria-orientation={row ? 'vertical' : 'horizontal'}
              aria-label="Divisória dos painéis"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round((100 * split.sizes[i - 1]) / both(i - 1))}
              onPointerDown={(e) => pull(e, i - 1)}
              onDoubleClick={() => set(i - 1, both(i - 1) / 2)}
              onKeyDown={(e) => onKey(e, i - 1)}
            />
          )}
          <CliLayout pane={item} />
        </Fragment>
      ))}
    </div>
  );
});
