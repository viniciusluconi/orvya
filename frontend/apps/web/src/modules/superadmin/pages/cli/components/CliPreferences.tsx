import { useState } from 'react';
import { UiField, UiInput, UiSegmented, UiSwitch } from '../kit/fields';
import { UiButton } from '../kit/UiButton';
import { UiDrawer } from '../kit/UiDrawer';
import { UiSelect } from '../kit/UiSelect';
import { fontOf, isMac, LINES, preferences, resetPreferences, SCROLLBACK, SIZES } from '../lib/preferences';
import { IDLE_MINUTES, KEEP_MINUTES } from '../lib/protocol';
import { observer } from '../lib/reactive';
import { minutesOf } from '../lib/text';
import { ansi, SCHEMES, schemeOf } from '../lib/themes';
import { toast } from '../lib/toast';
import { useCli } from './context';

const numbers = (list: number[], text: (value: number) => string) =>
  list.map((value) => ({ value, label: text(value) }));
const sizes = Array.from({ length: SIZES.most - SIZES.least + 1 }, (_, i) => SIZES.least + i);
/** Liga um controle a uma preferência: ela vale na hora. */
const bind = <K extends keyof typeof preferences>(key: K) => ({
  value: preferences[key],
  onChange: (value: (typeof preferences)[K]) => void (preferences[key] = value),
});
const toggle = (
  key: {
    [K in keyof typeof preferences]: (typeof preferences)[K] extends boolean ? K : never;
  }[keyof typeof preferences],
) => ({
  checked: preferences[key],
  onChange: (value: boolean) => void (preferences[key] = value),
});

/** As preferências da CLI: valem na hora e ficam neste navegador; os tempos de bloqueio e de guarda vão ao servidor. */
export const CliPreferences = observer(function CliPreferences() {
  const { ui } = useCli();
  const close = () => (ui.preferences = false);
  return (
    <UiDrawer
      open={ui.preferences}
      onClose={close}
      title="Preferências da CLI"
      footer={
        <>
          <UiButton variant="ghost" onClick={() => resetPreferences()}>
            Voltar ao padrão
          </UiButton>
          <UiButton variant="primary" onClick={close}>
            Concluir
          </UiButton>
        </>
      }
    >
      <Choices />
    </UiDrawer>
  );
});

const Choices = observer(function Choices() {
  const scheme = schemeOf(preferences.scheme);
  const color = (index: number) => ({ color: ansi(scheme, index) });
  // Os avisos do navegador pedem a permissão dele na hora em que são ligados.
  const [asking, setAsking] = useState(false);
  const notify = async (on: boolean) => {
    if (on && 'Notification' in window && Notification.permission !== 'granted') {
      setAsking(true);
      const answer = await Notification.requestPermission();
      setAsking(false);
      if (answer !== 'granted')
        return toast('O navegador não deixou mostrar avisos. Libere nas permissões do site.', 'error');
    }
    preferences.notify = on;
  };
  return (
    <div className="space-y-10">
      <section className="space-y-6" aria-labelledby="cli-aparencia">
        <h3 id="cli-aparencia" className="ods-section-title">
          Aparência
        </h3>
        <pre
          className="ods-cli-sample"
          style={{
            background: scheme.background,
            color: scheme.foreground,
            fontFamily: fontOf(preferences),
            fontSize: `${preferences.size}px`,
            lineHeight: preferences.line * 1.3,
          }}
          aria-label="Amostra do tema"
        >
          <b style={color(2)}>root@servidor</b>:<b style={color(4)}>/</b># ls -l{'\n'}
          <span style={color(4)}>etc</span>
          {'  '}
          <span style={color(6)}>bin</span>
          {'  '}
          <span style={color(2)}>run.sh</span>
          {'  notas.txt\n'}
          <span style={color(1)}>erro</span>
          {'  '}
          <span style={color(3)}>aviso</span>
          {'  '}
          <span style={color(5)}>0O 1lI</span>
        </pre>
        <UiSelect
          label="Tema"
          options={SCHEMES.map((s) => ({ value: s.key, label: s.label }))}
          {...bind('scheme')}
        />
        <div className="grid gap-6 sm:grid-cols-2">
          <UiSelect
            label="Fonte"
            options={[
              { value: 'roboto', label: 'Roboto Mono' },
              { value: 'system', label: 'A do sistema' },
              { value: 'other', label: 'Outra, deste computador' },
            ]}
            {...bind('font')}
          />
          {preferences.font === 'other' && (
            <UiInput
              label="Nome da fonte"
              maxLength={80}
              placeholder="JetBrains Mono"
              autoComplete="off"
              spellCheck={false}
              {...bind('fontName')}
            />
          )}
          <UiSelect label="Tamanho" options={numbers(sizes, (v) => `${v} px`)} {...bind('size')} />
          <UiSelect
            label="Altura da linha"
            options={numbers(LINES, (v) => v.toLocaleString('pt-BR'))}
            {...bind('line')}
          />
          <UiSelect
            label="Contraste mínimo"
            options={[
              { value: '1', label: 'As cores do tema' },
              { value: '4.5', label: 'Legível (4,5)' },
              { value: '7', label: 'Alto (7)' },
            ]}
            {...bind('contrast')}
          />
        </div>
        <UiField label="Cursor">
          <UiSegmented
            label="Cursor"
            options={[
              { value: 'block', label: 'Bloco' },
              { value: 'bar', label: 'Barra' },
              { value: 'underline', label: 'Traço' },
            ]}
            {...bind('cursor')}
          />
        </UiField>
        <UiSwitch label="Cursor piscando" {...toggle('blink')} />
      </section>

      <section className="space-y-6" aria-labelledby="cli-uso">
        <h3 id="cli-uso" className="ods-section-title">
          Uso
        </h3>
        <UiField label="Os outros terminais abrem em">
          <UiSegmented
            label="Pasta dos outros terminais"
            options={[
              { value: 'root', label: 'Raiz (/)' },
              { value: 'same', label: 'Pasta em uso' },
            ]}
            {...bind('folder')}
          />
        </UiField>
        <UiField label="Botão direito do mouse">
          <UiSegmented
            label="Botão direito do mouse"
            options={[
              { value: 'menu', label: 'Abre o menu' },
              { value: 'paste', label: 'Copia ou cola' },
            ]}
            {...bind('rightClick')}
          />
        </UiField>
        <UiField label="Campainha do terminal">
          <UiSegmented
            label="Campainha do terminal"
            options={[
              { value: 'visual', label: 'Pisca' },
              { value: 'sound', label: 'Som' },
              { value: 'off', label: 'Nada' },
            ]}
            {...bind('bell')}
          />
        </UiField>
        <UiSelect
          label="Linhas guardadas para rolar"
          options={numbers(SCROLLBACK, (v) => v.toLocaleString('pt-BR'))}
          {...bind('scrollback')}
        />
        <UiSwitch label="Copiar ao selecionar" {...toggle('copyOnSelect')} />
        {!isMac && (
          <UiSwitch
            label="Ctrl+C copia e Ctrl+V cola"
            description="O Ctrl+C só copia com texto selecionado; sem seleção, interrompe o programa, como sempre."
            {...toggle('windowsKeys')}
          />
        )}
        <UiSwitch
          label="Perguntar antes de colar várias linhas"
          description="Só quando o programa em uso executaria cada linha na hora."
          {...toggle('warnPaste')}
        />
        <UiSwitch
          label="Marcar os comandos"
          description="Um ponto ao lado de cada comando diz se deu certo e abre as ações dele."
          {...toggle('marks')}
        />
        <UiSwitch
          checked={preferences.notify}
          onChange={(on) => void notify(on)}
          disabled={asking}
          label="Avisar quando um comando demorado terminar"
          description="Pelo navegador, com a CLI em segundo plano e a partir de 10 segundos."
        />
        <UiSwitch
          label="Deixar os programas copiarem"
          description="O Claude Code, o vim e o tmux do servidor podem escrever no que você copiou, sem nunca ler."
          {...toggle('programsCopy')}
        />
        <UiSwitch
          label="Mostrar imagens no terminal"
          description="Nos formatos SIXEL e iTerm2."
          {...toggle('images')}
        />
        {isMac && <UiSwitch label="Usar a tecla ⌥ como Alt" {...toggle('optionMeta')} />}
        <UiSwitch
          label="Leitor de tela"
          description="Deixa a saída acessível ao leitor de tela, com o terminal um pouco mais lento."
          {...toggle('reader')}
        />
        <UiSwitch
          label="Desenhar com a placa de vídeo"
          description="Desligue se o texto aparecer com falhas."
          {...toggle('gpu')}
        />
      </section>

      <section className="space-y-6" aria-labelledby="cli-seguranca">
        <h3 id="cli-seguranca" className="ods-section-title">
          Tela e segurança
        </h3>
        <UiSelect
          label="Bloquear sem uso por"
          help="Depois disso, a CLI pede a senha do root de novo. Os terminais continuam abertos."
          options={numbers(IDLE_MINUTES, minutesOf)}
          {...bind('idle')}
        />
        <UiSelect
          label="Encerrar os terminais sem ninguém na CLI depois de"
          options={numbers(KEEP_MINUTES, minutesOf)}
          {...bind('keep')}
        />
        <UiSwitch label="Abrir em tela cheia" {...toggle('fullscreen')} />
        <UiSwitch
          label="Perguntar antes de fechar a página"
          description="Evita fechar a CLI sem querer com o Ctrl+W, que no terminal apaga uma palavra."
          {...toggle('leave')}
        />
      </section>
    </div>
  );
});
