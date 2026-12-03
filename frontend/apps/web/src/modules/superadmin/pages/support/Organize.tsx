import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Button, Dropdown, Field, FormModal, Icon, TextInput } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@orvya/ui/shadcn/dropdown-menu';
import { chatTime, type NoteItem, type SupportLabel, type SupportTeamMember } from './types';

/*
 * Etiquetas, adiar e notas internas do Atendimento, no método do app do Chatwoot (03/12/2026).
 */

/** Ficha da etiqueta: o ponto na cor dela e o nome. */
export function LabelChip({ label, className }: { label: Pick<SupportLabel, 'name' | 'color'>; className?: string }) {
  return (
    <span className={cn('inline-flex h-5 max-w-40 shrink-0 items-center gap-1.5 rounded-md border border-border bg-card px-1.5 text-xs text-foreground', className)}>
      <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: label.color }} />
      <span className="truncate">{label.name}</span>
    </span>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');
/** Hora local no formato do campo datetime-local. */
const localInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const at = (base: Date, days: number, hour: number) => { const d = new Date(base); d.setDate(d.getDate() + days); d.setHours(hour, 0, 0, 0); return d; };
const weekday = (d: Date) => d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }).replace('.', '');

/** Opções rápidas de "Adiar", como no Chatwoot: daqui a 1 h, hoje às 18 h (antes das 17 h), amanhã e segunda às 9 h. */
export function snoozeOptions(now = new Date()) {
  const inHour = new Date(now.getTime() + 60 * 60 * 1000);
  const evening = at(now, 0, 18);
  const tomorrow = at(now, 1, 9);
  const monday = at(now, ((8 - now.getDay()) % 7) || 7, 9);
  return [
    { label: 'Daqui a 1 hora', hint: `${pad(inHour.getHours())}:${pad(inHour.getMinutes())}`, at: inHour },
    ...(now.getHours() < 17 ? [{ label: 'Hoje às 18h', hint: '', at: evening }] : []),
    { label: 'Amanhã às 9h', hint: weekday(tomorrow), at: tomorrow },
    ...(monday.getTime() !== tomorrow.getTime() ? [{ label: 'Segunda às 9h', hint: weekday(monday), at: monday }] : []),
  ];
}

/** "amanhã às 09:00", "hoje às 18:00" ou "08/12 às 09:00". */
export function snoozeText(iso: string, now = new Date()) {
  const d = new Date(iso);
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const day = new Date(d); day.setHours(0, 0, 0, 0);
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const diff = Math.round((day.getTime() - today.getTime()) / 86_400_000);
  if (diff === 0) return `hoje às ${time}`;
  if (diff === 1) return `amanhã às ${time}`;
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} às ${time}`;
}

/** Botão "Adiar" do cabeçalho da conversa: opções rápidas e "Escolher data e hora…". */
export function SnoozeButton({ busy, onSnooze }: { busy: boolean; onSnooze: (until: string) => void }) {
  const [custom, setCustom] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const options = snoozeOptions();
  const openCustom = () => { setValue(localInput(at(new Date(), 1, 9))); setError(null); setCustom(true); };
  const confirm = () => {
    const d = new Date(value);
    if (Number.isNaN(d.getTime()) || d.getTime() <= Date.now() + 60_000) { setError('Escolha uma hora no futuro.'); return; }
    setCustom(false);
    onSnooze(d.toISOString());
  };
  return (
    <>
      <Dropdown
        align="end"
        trigger={(props) => <Button size="sm" variant="outline" loading={busy} {...props}><Icon name="clock" aria-hidden />Adiar</Button>}
        items={[
          ...options.map((o) => ({ label: <><span className="flex-1">{o.label}</span>{o.hint && <span className="ml-4 text-xs text-muted-foreground">{o.hint}</span>}</>, onClick: () => onSnooze(o.at.toISOString()) })),
          { separator: true },
          { label: 'Escolher data e hora…', icon: <Icon name="calendar" />, onClick: openCustom },
        ]}
      />
      <FormModal open={custom} size="narrow" onClose={() => setCustom(false)} title="Adiar a conversa" confirmLabel="Adiar" onConfirm={confirm}>
        <Field label="Até" htmlFor="support-snooze-until" error={error ?? undefined} hint="A conversa sai da fila até essa hora; volta antes se a pessoa escrever.">
          <TextInput id="support-snooze-until" type="datetime-local" value={value} min={localInput(new Date())} onChange={(e) => setValue(e.target.value)} />
        </Field>
      </FormModal>
    </>
  );
}

/** Aviso na conversa adiada, com "Reativar agora". */
export function SnoozedBanner({ until, canEdit, onWake }: { until: string; canEdit: boolean; onWake: () => void }) {
  return (
    <div className="mx-4 mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-(--sa-slate-3) px-3 py-2.5 text-sm">
      <Icon name="clock" size="sm" aria-hidden className="text-muted-foreground" />
      <span className="min-w-0 flex-1">Conversa adiada até <strong>{snoozeText(until)}</strong>. Ela volta sozinha para a fila, ou antes se a pessoa escrever.</span>
      {canEdit && <Button size="sm" variant="link" onClick={onWake}>Reativar agora</Button>}
    </div>
  );
}

/** Etiquetas da conversa, abaixo do cabeçalho: as fichas e "+ Etiqueta" (marcar e desmarcar; gerenciar a lista). */
export function ConversationLabels({ all, selected, canEdit, busy, onChange, onManage }: {
  all: SupportLabel[];
  selected: SupportLabel[];
  canEdit: boolean;
  busy: boolean;
  onChange: (labelIds: string[]) => void;
  onManage: () => void;
}) {
  const ids = selected.map((l) => l.id);
  if (!canEdit && !selected.length) return null;
  const toggle = (id: string, on: boolean) => onChange(on ? [...ids, id] : ids.filter((x) => x !== id));
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-0 border-b border-solid border-border bg-card px-4 py-2" aria-label="Etiquetas da conversa">
      {selected.map((l) => <LabelChip key={l.id} label={l} />)}
      {canEdit && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button type="button" disabled={busy} className="inline-flex h-5 cursor-pointer items-center gap-1 rounded-md border border-dashed border-(--sa-slate-7) bg-transparent px-2 text-xs text-muted-foreground hover:text-foreground disabled:opacity-60">
              <Icon name="plus" size="xs" aria-hidden />Etiqueta
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-56">
            <DropdownMenuLabel>Etiquetas da conversa</DropdownMenuLabel>
            {all.map((l) => (
              <DropdownMenuCheckboxItem key={l.id} checked={ids.includes(l.id)} onSelect={(e) => e.preventDefault()} onCheckedChange={(on) => toggle(l.id, on === true)}>
                <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: l.color }} />
                {l.name}
              </DropdownMenuCheckboxItem>
            ))}
            {!all.length && <p className="m-0 px-2.5 py-2 text-sm text-muted-foreground">Nenhuma etiqueta criada.</p>}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onManage}><Icon name="tag" />Gerenciar etiquetas…</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

/** Texto da nota com as @menções destacadas. */
function NoteText({ text, mentions }: { text: string; mentions: string[] }) {
  const parts = useMemo(() => {
    const names = [...mentions].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!names.length) return [text];
    return text.split(new RegExp(`(@(?:${names.join('|')}|${names.map((n) => n.split(' ')[0]).join('|')}))`, 'giu'));
  }, [text, mentions]);
  return <>{parts.map((p, i) => (p.startsWith('@') && i % 2 === 1 ? <mark key={i} className="rounded bg-[color-mix(in_srgb,var(--warning)_25%,transparent)] px-0.5 font-medium text-inherit">{p}</mark> : <span key={i}>{p}</span>))}</>;
}

/** Balão da nota interna: âmbar, tracejado, com cadeado, autor e "só a equipe vê". */
export function NoteBubble({ item, newDay, starts }: { item: NoteItem; newDay: boolean; starts: boolean }) {
  return (
    <div className={cn('flex justify-end', newDay ? 'mt-1.5' : starts ? 'mt-3' : 'mt-1')}>
      <div className="max-w-[85%] rounded-md rounded-tr-none border border-dashed border-warning bg-warning-soft px-[9px] pt-1.5 pb-2 text-sm leading-[19px] text-warning-soft-foreground md:max-w-[65%]">
        <p className="m-0 mb-0.5 flex items-center gap-1 text-xs font-medium"><Icon name="lock" size="xs" aria-hidden />Nota interna · {item.label}</p>
        <p className="m-0 whitespace-pre-wrap break-words"><NoteText text={item.text} mentions={item.mentions} /></p>
        <p className="m-0 mt-0.5 text-right text-[11px] opacity-80">{chatTime(item.at)} · só a equipe vê</p>
      </div>
    </div>
  );
}

/**
 * Caixa da nota interna (modo "Nota interna" do editor): âmbar, com @ para mencionar alguém da equipe (lista com setas e
 * Enter), Ctrl/Cmd + Enter salva. Funciona mesmo com a janela do WhatsApp fechada: a nota nunca vai para a pessoa.
 */
export function NoteComposer({ team, busy, onNote }: { team: SupportTeamMember[]; busy: boolean; onNote: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState('');
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLTextAreaElement>(null);
  const matches = query === null ? [] : team.filter((m) => m.name.toLocaleLowerCase('pt-BR').includes(query.toLocaleLowerCase('pt-BR'))).slice(0, 6);
  const change = (value: string) => {
    setText(value);
    const caret = ref.current?.selectionStart ?? value.length;
    const before = value.slice(0, caret);
    const m = /(?:^|\s)@([\p{L}\p{N} ]{0,30})$/u.exec(before);
    setQuery(m ? m[1] : null);
    setActive(0);
  };
  const pick = (member: SupportTeamMember) => {
    const el = ref.current;
    const caret = el?.selectionStart ?? text.length;
    const before = text.slice(0, caret).replace(/@([\p{L}\p{N} ]{0,30})$/u, `@${member.name} `);
    const next = before + text.slice(caret);
    setText(next);
    setQuery(null);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(before.length, before.length); });
  };
  const submit = async () => {
    if (!text.trim() || busy) return;
    if (await onNote(text.trim())) setText('');
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (matches.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => (a + 1) % matches.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => (a - 1 + matches.length) % matches.length); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(matches[active]); return; }
      if (e.key === 'Escape') { setQuery(null); return; }
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void submit(); }
  };
  return (
    <div className="relative">
      {matches.length > 0 && (
        <ul role="listbox" aria-label="Mencionar alguém da equipe" className="absolute bottom-full left-2 z-20 m-0 mb-2 min-w-56 list-none rounded-xl border border-border bg-popover p-1 shadow-(--shadow-floating)">
          {matches.map((m, i) => (
            <li key={m.id} role="option" aria-selected={i === active} onMouseDown={(e) => { e.preventDefault(); pick(m); }} onMouseEnter={() => setActive(i)}
              className="flex min-h-8 cursor-pointer items-center gap-2 rounded-lg px-2.5 text-sm aria-selected:bg-(--sa-alpha-2)">
              <Icon name="user" size="xs" aria-hidden className="text-muted-foreground" />{m.name}
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-end gap-1.5 rounded-[24px] border border-dashed border-warning bg-warning-soft py-1.5 pr-2 pl-4">
        <textarea
          ref={ref}
          value={text}
          rows={1}
          maxLength={4096}
          aria-label="Nota interna"
          placeholder="Nota só para a equipe — use @ para mencionar alguém"
          onChange={(e) => change(e.target.value)}
          onKeyDown={onKeyDown}
          className="max-h-36 min-h-9.5 min-w-0 flex-1 resize-none border-0 bg-transparent px-0 py-2 text-sm leading-5 text-warning-soft-foreground outline-none! [field-sizing:content] placeholder:text-warning-soft-foreground/70"
        />
        <Button size="sm" loading={busy} disabled={!text.trim()} onClick={() => void submit()} className="rounded-full bg-warning-soft-foreground! text-white!">
          <Icon name="lock" aria-hidden />Salvar nota
        </Button>
      </div>
    </div>
  );
}

/** Alternância "Responder | Nota interna" acima do editor. */
export function ComposerModeToggle({ note, onChange }: { note: boolean; onChange: (note: boolean) => void }) {
  return (
    <div role="radiogroup" aria-label="Tipo de mensagem" className="mb-1.5 ml-1 inline-flex gap-0.5 rounded-lg bg-card/85 p-0.5 shadow-sm">
      <button type="button" role="radio" aria-checked={!note} onClick={() => onChange(false)} className="cursor-pointer rounded-md border-0 bg-transparent px-2.5 py-1 text-[13px] text-muted-foreground aria-checked:bg-card aria-checked:font-medium aria-checked:text-foreground aria-checked:shadow-sm">Responder</button>
      <button type="button" role="radio" aria-checked={note} onClick={() => onChange(true)} className="inline-flex cursor-pointer items-center gap-1 rounded-md border-0 bg-transparent px-2.5 py-1 text-[13px] text-muted-foreground aria-checked:bg-warning-soft aria-checked:font-medium aria-checked:text-warning-soft-foreground aria-checked:shadow-sm">
        <Icon name="lock" size="xs" aria-hidden />Nota interna
      </button>
    </div>
  );
}

