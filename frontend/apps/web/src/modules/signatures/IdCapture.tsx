import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Icon, IconButton, Spinner, useOverlayFocus, useModalNavigation } from '@orvya/ui';
import { SIGNATURE_ID_PHOTO_MAX_EDGE } from '@orvya/shared';

export type IdSide = 'FRONT' | 'BACK';

/** Proporção do cartão ID-1 (CNH, CIN, RG em cartão): 85,6 × 54 mm. */
const CARD_RATIO = 85.6 / 54;
/** Margem em volta da moldura incluída no recorte (os detectores precisam ver as bordas do documento). */
const PAD = 0.06;
const COPY: Record<IdSide, { title: string; hint: string }> = {
  FRONT: { title: 'Frente do documento', hint: 'Lado com a sua foto' },
  BACK: { title: 'Verso do documento', hint: 'Vire o documento e fotografe o outro lado' },
};

type Quality = { ok: boolean; message: string };
type Phase = 'starting' | 'live' | 'checking' | 'accepted' | 'rejected' | 'error';

/**
 * Qualidade do quadro (padrão dos SDKs de captura de documento): luz, reflexo, nitidez e bordas
 * do documento alinhadas à moldura. Opera numa amostra em tons de cinza com ~200 px de largura.
 */
function assess(g: Float32Array, w: number, h: number): Quality {
  let sum = 0,
    glare = 0;
  for (let i = 0; i < g.length; i++) {
    sum += g[i];
    if (g[i] > 250) glare++;
  }
  const mean = sum / g.length;
  if (mean < 55) return { ok: false, message: 'Ambiente escuro. Procure um lugar mais iluminado.' };
  if (glare / g.length > 0.05) return { ok: false, message: 'Reflexo forte. Incline um pouco o documento.' };
  // Bordas: na faixa em volta de cada lado da moldura, a maior variação de brilho por linha/coluna.
  const x0 = Math.round((w * PAD) / (1 + 2 * PAD)),
    y0 = Math.round((h * PAD) / (1 + 2 * PAD)),
    band = Math.max(3, Math.round(w * 0.05));
  const at = (x: number, y: number) => g[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  const side = (vertical: boolean, pos: number) => {
    const from = vertical ? y0 : x0,
      to = vertical ? h - y0 : w - x0;
    let hits = 0,
      total = 0;
    for (let t = from + Math.round((to - from) * 0.12); t < to - (to - from) * 0.12; t += 2) {
      let best = 0;
      for (let d = -band; d <= band; d++)
        best = Math.max(
          best,
          vertical ? Math.abs(at(pos + d + 1, t) - at(pos + d - 1, t)) : Math.abs(at(t, pos + d + 1) - at(t, pos + d - 1)),
        );
      total++;
      if (best > 22) hits++;
    }
    return total > 0 && hits / total > 0.45;
  };
  const edges = [side(true, x0), side(true, w - 1 - x0), side(false, y0), side(false, h - 1 - y0)].filter(Boolean).length;
  if (edges < 3) return { ok: false, message: 'Encaixe o documento inteiro na moldura.' };
  // Nitidez: variância do laplaciano no miolo.
  let n = 0,
    m = 0,
    m2 = 0;
  for (let y = y0 + 2; y < h - y0 - 2; y += 1)
    for (let x = x0 + 2; x < w - x0 - 2; x += 1) {
      const v = 4 * g[y * w + x] - g[y * w + x - 1] - g[y * w + x + 1] - g[(y - 1) * w + x] - g[(y + 1) * w + x];
      n++;
      m += v;
      m2 += v * v;
    }
  const variance = n ? m2 / n - (m / n) ** 2 : 0;
  if (variance < 45) return { ok: false, message: 'Imagem tremida. Segure o celular firme.' };
  return { ok: true, message: 'Documento detectado. Toque no botão para tirar a foto.' };
}

/** Região da moldura no vídeo (coordenadas do sensor), com a margem, considerando o `object-cover`. */
function frameRegion(video: HTMLVideoElement, frame: HTMLElement) {
  const v = video.getBoundingClientRect(),
    f = frame.getBoundingClientRect();
  const scale = Math.max(v.width / video.videoWidth, v.height / video.videoHeight);
  const ox = (v.width - video.videoWidth * scale) / 2,
    oy = (v.height - video.videoHeight * scale) / 2;
  const padX = f.width * PAD,
    padY = f.height * PAD;
  const x = Math.max(0, (f.left - v.left - padX - ox) / scale),
    y = Math.max(0, (f.top - v.top - padY - oy) / scale);
  return {
    x,
    y,
    w: Math.min(video.videoWidth - x, (f.width + 2 * padX) / scale),
    h: Math.min(video.videoHeight - y, (f.height + 2 * padY) / scale),
  };
}

function cameraError(e: unknown) {
  const name = (e as { name?: string })?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return 'Permita o acesso à câmera para fotografar o documento. Toque no cadeado da barra de endereço, libere a câmera e tente novamente.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError')
    return 'Nenhuma câmera foi encontrada. Abra este link no celular para fotografar o documento.';
  if (name === 'NotReadableError') return 'A câmera está em uso por outro aplicativo. Feche-o e tente novamente.';
  return 'Não foi possível abrir a câmera. Abra este link no celular, em um navegador atualizado.';
}

/**
 * Captura do documento pela câmera (sem galeria de fotos): moldura no formato do cartão, dicas em
 * tempo real e captura somente quando o usuário pressiona o botão. Assim que o servidor
 * aceita a frente, já abre o verso. Cada lado é conferido pelo servidor antes de seguir.
 */
export function IdCapture({
  sides,
  onUpload,
  onClose,
  onDone,
}: {
  sides: IdSide[];
  /** Envia o recorte (data URL JPEG); rejeita com a mensagem do servidor quando a foto é recusada. */
  onUpload: (side: IdSide, image: string) => Promise<unknown>;
  onClose: () => void;
  onDone: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null),
    frame = useRef<HTMLDivElement>(null),
    stream = useRef<MediaStream | null>(null),
    capturing = useRef(false);
  const [index, setIndex] = useState(0),
    [phase, setPhase] = useState<Phase>('starting'),
    [quality, setQuality] = useState<Quality>({ ok: false, message: 'Encaixe o documento inteiro na moldura.' }),
    [shot, setShot] = useState(''),
    [error, setError] = useState(''),
    [attempt, setAttempt] = useState(0);
  const side = sides[index];
  const panel = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  const advance = useRef<number | undefined>(undefined);
  const navigation = useModalNavigation({ open: true });
  useOverlayFocus({ open: navigation.state.active, content: panel, onClose, modal: true, shouldHandleEscape: () => !capturing.current });
  useEffect(() => { alive.current = true; return () => { alive.current = false; window.clearTimeout(advance.current); }; }, []);

  useEffect(() => {
    let live = true;
    setPhase('starting');
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Este navegador não permite usar a câmera. Abra este link no celular, em um navegador atualizado.');
      setPhase('error');
      return;
    }
    navigator.mediaDevices
      .getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      })
      .then(async (s) => {
        if (!live) return s.getTracks().forEach((t) => t.stop());
        stream.current = s;
        const el = video.current!;
        el.srcObject = s;
        await el.play().catch(() => undefined);
        setPhase('live');
      })
      .catch((e) => {
        if (!live) return;
        setError(cameraError(e));
        setPhase('error');
      });
    return () => {
      live = false;
      stream.current?.getTracks().forEach((t) => t.stop());
      stream.current = null;
    };
  }, [attempt]);

  const capture = useCallback(async () => {
    const el = video.current;
    if (!el || !frame.current || !el.videoWidth || phase !== 'live' || capturing.current) return;
    capturing.current = true;
    const r = frameRegion(el, frame.current);
    const scale = Math.min(1, SIGNATURE_ID_PHOTO_MAX_EDGE / Math.max(r.w, r.h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(r.w * scale);
    canvas.height = Math.round(r.h * scale);
    canvas.getContext('2d')!.drawImage(el, r.x, r.y, r.w, r.h, 0, 0, canvas.width, canvas.height);
    const image = canvas.toDataURL('image/jpeg', 0.9);
    setShot(image);
    setPhase('checking');
    try {
      await onUpload(side, image);
      if (!alive.current) return;
      setPhase('accepted');
      advance.current = window.setTimeout(() => {
        if (!alive.current) return;
        if (index + 1 < sides.length) {
          setIndex(index + 1);
          setShot('');
          setQuality({ ok: false, message: 'Encaixe o documento inteiro na moldura.' });
          capturing.current = false;
          setPhase('live');
        } else onDone();
      }, 1200);
    } catch (e) {
      if (!alive.current) return;
      capturing.current = false;
      setError(e instanceof Error ? e.message : 'Não foi possível conferir a foto. Tente novamente.');
      setPhase('rejected');
    }
  }, [index, onDone, onUpload, phase, side, sides.length]);

  // A detecção orienta o enquadramento; somente o botão dispara a captura.
  useEffect(() => {
    if (phase !== 'live') return;
    const sample = document.createElement('canvas'),
      ctx = sample.getContext('2d', { willReadFrequently: true })!;
    const timer = window.setInterval(() => {
      const el = video.current;
      if (!el?.videoWidth || !frame.current) return;
      const r = frameRegion(el, frame.current);
      sample.width = 200;
      sample.height = Math.max(1, Math.round((200 * r.h) / r.w));
      ctx.drawImage(el, r.x, r.y, r.w, r.h, 0, 0, sample.width, sample.height);
      const px = ctx.getImageData(0, 0, sample.width, sample.height).data,
        g = new Float32Array(sample.width * sample.height);
      for (let i = 0; i < g.length; i++) g[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
      const q = assess(g, sample.width, sample.height);
      setQuality(q);
    }, 250);
    return () => window.clearInterval(timer);
  }, [phase]);

  const retry = () => {
    setError('');
    setShot('');
    capturing.current = false;
    setPhase('live');
  };
  const busy = phase === 'checking' || phase === 'accepted';

  return createPortal(
    <div
      ref={panel}
      hidden={!navigation.state.active}
      inert={!navigation.state.active}
      style={{ pointerEvents: 'auto', ...(!navigation.state.active ? { display: 'none' } : {}) }}
      tabIndex={-1}
      data-overlay-layer
      role="dialog"
      aria-modal="true"
      aria-label={`Fotografar ${COPY[side].title.toLowerCase()}`}
      className="fixed inset-0 z-[100] flex flex-col bg-black text-white"
    >
      <div className="relative z-10 flex items-center gap-3 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-2">
        <div className="min-w-0 flex-1">
          <p className="m-0 text-xs font-normal text-white/70 uppercase">
            Etapa {index + 1} de {sides.length}
          </p>
          <h2 className="m-0 text-lg font-semibold">{COPY[side].title}</h2>
          <p className="m-0 text-sm text-white/80">{COPY[side].hint}</p>
        </div>
        <IconButton
          label="Fechar câmera"
          className="text-white hover:bg-white/15 hover:text-white"
          icon={<Icon name="close" size={20} className="size-5!" />}
          disabled={busy}
          onClick={onClose}
        />
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden">
        <video
          ref={video}
          playsInline
          muted
          autoPlay
          aria-hidden
          className="absolute inset-0 size-full object-cover"
        />
        <div className="absolute inset-0 flex items-center justify-center p-4">
          <div
            ref={frame}
            // O contorno largo escurece tudo fora da moldura.
            className="relative rounded-2xl outline-solid outline-[length:100vmax] outline-black/60"
            style={{
              aspectRatio: `${CARD_RATIO}`,
              // Cabe na largura e na altura livre entre os cabeçalhos (≈ 300 px), sem distorcer.
              width: `min(100%, 640px, calc((100svh - 300px) * ${CARD_RATIO}))`,
            }}
          >
            {shot && <img src={shot} alt="" className="absolute inset-0 size-full rounded-2xl object-cover" />}
            {(['top-0 left-0 border-t-4 border-l-4 rounded-tl-2xl', 'top-0 right-0 border-t-4 border-r-4 rounded-tr-2xl', 'bottom-0 left-0 border-b-4 border-l-4 rounded-bl-2xl', 'bottom-0 right-0 border-b-4 border-r-4 rounded-br-2xl'] as const).map((c) => (
              <span
                key={c}
                aria-hidden
                className={`absolute size-10 transition-colors ${c} ${
                  phase === 'accepted' || (phase === 'live' && quality.ok)
                    ? 'border-emerald-400'
                    : phase === 'rejected'
                      ? 'border-red-400'
                      : 'border-white'
                }`}
              />
            ))}
            {side === 'FRONT' && phase === 'live' && (
              <span
                aria-hidden
                className="absolute top-[18%] left-[6%] h-[64%] w-[26%] rounded-lg border-2 border-dashed border-white/50"
              />
            )}
            {busy && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-2xl bg-black/55 text-center">
                {phase === 'checking' ? (
                  <>
                    <Spinner label="Conferindo o documento…" className="text-white" />
                    <p className="m-0 text-sm font-normal">Conferindo o documento…</p>
                  </>
                ) : (
                  <>
                    <Icon name="check_circle" size={48} className="text-emerald-400" />
                    <p className="m-0 font-semibold">
                      {side === 'FRONT' ? 'Frente confirmada' : 'Verso confirmado'}
                    </p>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
        {phase === 'starting' && (
          <div className="absolute inset-0 flex items-center justify-center">
            <Spinner label="Abrindo a câmera…" className="text-white" />
          </div>
        )}
      </div>

      <div className="relative z-10 flex flex-col items-center gap-4 px-4 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        {phase === 'error' ? (
          <div className="flex max-w-md flex-col items-center gap-3 text-center">
            <Icon name="photo_camera" size={36} className="text-white/80" />
            <p className="m-0 text-sm">{error}</p>
            <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
              Tentar novamente
            </Button>
          </div>
        ) : phase === 'rejected' ? (
          <div className="flex max-w-md flex-col items-center gap-3 text-center">
            <p role="alert" className="m-0 rounded-lg bg-red-500/20 px-3 py-2 text-sm text-red-100">
              {error}
            </p>
            <Button variant="secondary" icon={<Icon name="photo_camera" size={18} />} onClick={retry}>
              Fotografar novamente
            </Button>
          </div>
        ) : (
          <>
            <p
              aria-live="polite"
              className={`m-0 min-h-5 rounded-full px-3 py-1 text-center text-sm font-normal ${
                phase === 'live' && quality.ok ? 'bg-emerald-500/25 text-emerald-100' : 'bg-white/10'
              }`}
            >
              {phase === 'live' ? quality.message : phase === 'checking' ? 'Aguarde um instante…' : ' '}
            </p>
            <button
              type="button"
              aria-label="Tirar foto"
              disabled={phase !== 'live'}
              onClick={() => void capture()}
              className="flex size-[72px] items-center justify-center rounded-full border-4 border-white/90 transition active:scale-95 disabled:opacity-40"
            >
              <span className="size-14 rounded-full bg-white" />
            </button>
            <p className="m-0 text-center text-xs text-white/60">
              Toque no botão para tirar a foto. Evite reflexos e mantenha todas as bordas na moldura.
            </p>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
