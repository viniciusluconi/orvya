import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { Spinner, Button, Field, Segmented, TextInput } from '@orvya/ui';

/** Raster dimensions are part of the shared signature format, independent of CSS layout. */
export function SignaturePad({
  label,
  name,
  value = '',
  onChange,
}: {
  label: string;
  name: string;
  value?: string;
  onChange: (value: string) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null),
    drawing = useRef(false),
    hasStroke = useRef(false);
  const [restoring, setRestoring] = useState(!!value);
  const [text, setText] = useState(name),
    [mode, setMode] = useState<'draw' | 'type'>('draw');
  // A imagem pertence ao formulário; remontar uma etapa nunca deixa um payload invisível.
  const emitted = useRef<string | null>(null);
  useEffect(() => {
    const node = canvas.current;
    if (!node || emitted.current === value) { setRestoring(false); return; }
    emitted.current = null;
    const context = node.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, 600, 200);
    hasStroke.current = false;
    if (!value) { setRestoring(false); return; }
    setRestoring(true);
    let active = true;
    const image = new Image();
    image.onload = () => { if (active) { context.clearRect(0, 0, 600, 200); context.drawImage(image, 0, 0, 600, 200); hasStroke.current = true; setRestoring(false); } };
    image.onerror = () => { if (active) { setRestoring(false); onChange(''); } };
    image.src = value;
    return () => { active = false; };
  }, [value]);
  const emit = (image: string) => { emitted.current = image; onChange(image); };
  const clear = () => {
    canvas.current?.getContext('2d')?.clearRect(0, 0, 600, 200);
    hasStroke.current = false;
    emit('');
  };
  const position = (ev: PointerEvent<HTMLCanvasElement>) => {
    const rect = ev.currentTarget.getBoundingClientRect();
    return {
      x: ((ev.clientX - rect.left) * 600) / rect.width,
      y: ((ev.clientY - rect.top) * 200) / rect.height,
    };
  };
  const start = (ev: PointerEvent<HTMLCanvasElement>) => {
    if (mode !== 'draw' || restoring) return;
    ev.preventDefault();
    drawing.current = true;
    const ctx = ev.currentTarget.getContext('2d')!,
      p = position(ev);
    ctx.strokeStyle = getComputedStyle(ev.currentTarget).color;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ev.currentTarget.setPointerCapture(ev.pointerId);
  };
  const end = () => {
    drawing.current = false;
    if (hasStroke.current && canvas.current) emit(canvas.current.toDataURL('image/png'));
  };
  const typed = (value: string) => {
    clear();
    const t = value.trim();
    if (!t || !canvas.current) return;
    const ctx = canvas.current.getContext('2d')!;
    ctx.fillStyle = getComputedStyle(canvas.current).color;
    let size = 58;
    ctx.font = `italic ${size}px serif`;
    while (ctx.measureText(t).width > 560 && size > 10) {
      size--;
      ctx.font = `italic ${size}px serif`;
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(t, 300, 100);
    emit(canvas.current.toDataURL('image/png'));
  };
  return (
    <Field label={label} required hint={mode === 'draw' ? 'Desenhe com o dedo ou o mouse acima da linha.' : 'A assinatura usa o texto digitado.'}>
      <div className="flex flex-col gap-3">
        <Segmented
          ariaLabel={`Como criar a ${label.toLowerCase()}`}
          value={mode}
          onChange={(next) => {
            setMode(next);
            if (next === 'type') requestAnimationFrame(() => typed(text));
            else clear();
          }}
          options={[
            { value: 'draw', label: 'Desenhar' },
            { value: 'type', label: 'Digitar' },
          ]}
        />
        {mode === 'type' && (
          <TextInput
            aria-label={`Texto da ${label.toLowerCase()}`}
            value={text}
            maxLength={120}
            onChange={(ev) => {
              setText(ev.target.value);
              typed(ev.target.value);
            }}
          />
        )}
        <div className="relative" aria-busy={restoring}>
          {restoring && <Spinner label="Restaurando assinatura…" />}
          <canvas
            ref={canvas}
            width={600}
            height={200}
            className="block aspect-[3] w-full touch-none rounded-lg border border-input bg-background"
            aria-label={`Área para desenhar ${label.toLowerCase()}`}
            onPointerDown={start}
            onPointerMove={(ev) => {
              if (!drawing.current) return;
              const ctx = ev.currentTarget.getContext('2d')!,
                p = position(ev);
              ctx.lineTo(p.x, p.y);
              ctx.stroke();
              hasStroke.current = true;
            }}
            onPointerUp={end}
            onPointerCancel={end}
          />
          <span aria-hidden className="pointer-events-none absolute right-[6%] bottom-[22%] left-[6%] border-b border-dashed border-muted-foreground/50" />
          <span aria-hidden className="pointer-events-none absolute bottom-[24%] left-[6%] text-lg text-muted-foreground/60">×</span>
        </div>
        {mode === 'draw' && (
          <Button variant="link" size="sm" onClick={clear} className="h-auto self-start px-0">
            Limpar {label.toLowerCase()}
          </Button>
        )}
      </div>
    </Field>
  );
}
