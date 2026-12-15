import type { IntegrationKind } from '../integration-kind';
import type { PublicCourt, ServiceName } from '@prisma/client';
import { isValidCnjNumber } from '../../lib/cnj';
import { PUBLIC_SEALED_MESSAGE, type PublicCourtError } from './types';

/**
 * Conectores de consulta pública no Orvya. Cada um é independente: configuração
 * (`IntegrationConfig` `PUBLIC_*`), sinal (`ServiceHeartbeat` `PUBLIC_*`), ritmo e circuito
 * (`ApiRateState` com o mesmo nome) e o registro das consultas (`PublicLookupEvent`).
 *
 * O conector sai do número CNJ: o `J.TR` dá o tribunal e, no TJPR, o sistema sai do primeiro
 * dígito da sequência — começando com 6 é do eproc (ex.: 6000963-11.2026.8.16.0021); os demais
 * são do Projudi (ex.: 0035226-11.2025.8.16.0021).
 *
 * Instâncias (17/10/2026, `publicRouteFromCnj` e `gradeProfiles`): o perfil principal lê o 1º grau;
 * os perfis `appellate` leem o 2º grau e, onde há sistema próprio, a turma/colégio recursal, dentro
 * do mesmo conector (cartão, conta, interruptor de CAPTCHA e teto diário comuns; ritmo e circuito no
 * serviço `PUBLIC_<TRIBUNAL>_G2`). Origem "0000" é o próprio tribunal: vai ao 2º grau do conector do
 * `J.TR` (nas regiões federais com seções, aos conectores do próprio tribunal: TRF2, TRF4 e TRF6). O
 * número do 1º grau com recurso em andamento lê também a instância do recurso na mesma coleta
 * (`appeal.ts`; das seções, no TRF delas, `appealCourt`). Levantamento do 2º grau a partir do
 * servidor da produção, 17/10/2026:
 * - e-SAJ `cposg` (sem CAPTCHA na entrada): TJSP (`cposg`; colégios recursais em `cposgcr`), TJAL,
 *   TJCE, TJMS e TJAC (`cposg5`, com as turmas recursais) e TJAM (`cposgcr`, TJ e turmas);
 * - eproc público: TJPR (`eproc2g`), TJMG (`eproc-consulta-publica-2g`) e TJAC, com CAPTCHA de
 *   imagem; TJSC (`consulta2g`) e TRF2 (`eproc-consulta.trf2`), com Turnstile; TRF4 pela Consulta
 *   Processual Unificada (`strSecao=TRF`, Turnstile);
 * - eproc do 2º grau que recusa o acesso anônimo deste servidor (403): TJRS e TJRJ atendem com a
 *   conta (`courtAccount.ts`, perfis `<TRIBUNAL>_G2`), TJMS e TRF6 (F5) pelo `court-browser`;
 *   desde 20/10/2026, o TJMS também tem perfil de conta nos dois graus (login nativo do eproc,
 *   pendente de homologação autenticada), prioritário quando `useAccount` está ligado;
 * - PJe 2.x (CAPTCHA desligado na página): TJCE, TJRJ (`/2g`), TJMA, TJPE, TJAP, TJRO, TRF1 e TRF5
 *   (e o `pjett`, pelo nome as turmas recursais); TJBA com Tencent; TJMG recursal
 *   (`pjerecursal`); TJPB (Cloudflare) pelo `court-browser`;
 * - APIs próprias: TJDFT (`pje2i`), TJRN e TRF3 (a SPA do PJe do TJDFT desde 19/10/2026, pelo
 *   `court-browser`), TJMT (a mesma busca devolve as duas instâncias), TJRR (recurso
 *   `/recursos`), TJGO (Projudi único) e o Projudi do TJPR (`opcaoConsultaPublica=2`; a conta busca
 *   em qualquer instância); PJe-JT dos TRTs com `X-Grau-Instancia: 2`;
 * - sem consulta pública: TJES e TJPI (mandam ao PDPJ) e TJTO (gov.br); o JUS.BR atende.
 *
 * Perfis novos levantados nos portais oficiais em 13/10/2026. Disponibilidade e extração
 * são comprovadas por consulta, separadamente do cadastro do perfil. Perfis existentes:
 * - TJPR, TJSC e TJRS: eproc (`externo_controlador.php?acao=processo_consulta_publica`), com
 *   CAPTCHA a cada consulta (imagem no TJPR, Cloudflare Turnstile no TJSC; o TJRS recusa a página
 *   com 403 do Cloudflare para o IP do servidor da produção);
 * - TJPR Projudi: `consulta.tjpr.jus.br/projudi_consulta` (o `projudi.tjpr.jus.br` exige login),
 *   com reCAPTCHA Enterprise v3 (ação `actre_consulta_publica`) a cada consulta;
 * - TJSP: e-SAJ do 1º grau (`/cpopg/search.do`), sem CAPTCHA na busca pelo número. Processos já
 *   migrados para o eproc do TJSP podem não estar no e-SAJ (o JUS.BR completa).
 *
 * Revisão de 13/10/2026 a partir do servidor da produção:
 * - TJAM: o Projudi (`projudi-consulta.tjam.jus.br`) responde com o desafio anti-robô do F5
 *   (`/TSPD/`); a consulta usa o e-SAJ (`consultasaj.tjam.jus.br`, sem CAPTCHA na busca pelo número);
 * - TJRJ: o eproc recusa parte dos acessos (403 do firewall) e o PJe (`tjrj.pje.jus.br/pje`, sem
 *   CAPTCHA) atende os números 08/09; um perfil recusado passa ao outro. Com a conta (15/10/2026),
 *   o eproc autenticado (`courtAccount.ts`, SSO `eproc-sso.tjrj.jus.br` pelo broker do PDPJ);
 * - sem consulta possível a partir do servidor (conectores desativados no painel; o JUS.BR atende):
 *   TJES e TJPI (o portal redireciona ao JUS.BR), TJTO (login gov.br), TJPA, TJPB e TJRN (firewall
 *   do portal: "Acesso Bloqueado", Cloudflare e Akamai) e TJRO (os servidores da consulta não
 *   respondem). O TJPA, o TJPB e o TJRN têm leitor desde 17/10/2026 (abaixo). O TJRO voltou em
 *   19/10/2026: o 1º grau saiu de `pjeconsulta.tjro.jus.br/pg` (sem conexão) para
 *   `pjepg-consulta.tjro.jus.br/consulta`, no mesmo padrão do 2º grau (`pjesg-consulta`), sem CAPTCHA;
 * - JFPR, JFSC e JFRS (TRF4, 15/10/2026): mesmo `J.TR` (4.04), separados pela origem (70xx, 72xx e
 *   71xx). A consulta pública do eproc das seções está desativada ("A consulta pública está
 *   desativada"); a pública é a Consulta Processual Unificada do TRF4 (`consulta.trf4.jus.br`, com
 *   `selOrigem` da seção), que pede Cloudflare Turnstile (`runTrf4Public`). Com a conta, o eproc da
 *   seção (`eproc.jf*.jus.br/eprocV2`, login no Keycloak `eproc-sso.trf4.jus.br` pelo broker do PDPJ).
 * - TJMS: o eproc recusa o IP da produção (403 do firewall) e a consulta passa ao e-SAJ, que desde
 *   15/10/2026 pede o reCAPTCHA v3 da página com o `uuidCaptcha` (`runEsaj`, com o solver; sem a
 *   resolução automática, o JUS.BR completa).
 * - Demais regiões da Justiça Federal, 1º grau (varas e JEF; levantamento de 16/10/2026). Nenhuma tem
 *   consulta unificada como a do TRF4:
 *   - TRF1 (AC, AP, AM, BA, DF, GO, MT, MA, PA, PI, RO, RR e TO): um só PJe 2.x para a região
 *     (`pje1g-consultapublica.trf1.jus.br`), sem CAPTCHA ativo (o hCaptcha da página está desligado);
 *     um conector para a região, para não dividir o ritmo e o circuito do mesmo host. As origens 38xx
 *     (MG) passaram ao TRF6;
 *   - TRF2: o eproc de cada seção (JFRJ 51xx, JFES 50xx) em `eproc-consulta.jf*.jus.br`, com
 *     Cloudflare Turnstile e nomes de campo sorteados a cada sessão (`parseEprocForm` acha o número
 *     pela máscara);
 *   - TRF3 (SP e MS): PJe da região atrás do Bot Manager do Akamai, que derruba o pedido do servidor
 *     da produção depois do TLS (pela assinatura do cliente HTTP do Node, por IPv4 e IPv6). Os pedidos
 *     saem pelo navegador do container `court-browser` (`browser: true`, `browserFetch.ts`), que
 *     abre o PJe e passa pelo filtro (validado em 16/10/2026: a página leva de 25 a 50 s). O perfil
 *     continua desligado até o administrador ligá-lo; sem o navegador no ar, o JUS.BR atende. O 2º
 *     grau passou em 19/10/2026 à SPA da consulta pública (`pje2g-consultapublica`, `tjdft.ts`);
 *   - TRF5 (AL, CE, PB, PE, RN e SE): um só PJe 2.x para a região (`pje1g.trf5.jus.br/pjeconsulta`,
 *     desde 12/07/2025), sem CAPTCHA ativo; a página traz o script de monitoramento do F5, que não é
 *     bloqueio (`session.ts`). O PJe 1.x das seções (CAPTCHA de imagem do Seam) não tem leitor e fica
 *     com o JUS.BR;
 *   - TRF6 (JFMG, origens 38xx): eproc (`eproc1g.trf6.jus.br`, desafio anti-robô do F5 para o IP da
 *     produção, vencido pelo navegador do `court-browser`, `browser: true`) e o PJe legado ainda em migração (`pje1g.trf6.jus.br/consultapublica`), tentado como
 *     alternativa. Os processos anteriores a 2022 mantêm o número do TRF1 (4.01.38xx) e estão no
 *     TRF6 (`alsoJtr`).
 * - TJDFT (8.07, 16/10/2026): o único tribunal de justiça estadual que faltava. A consulta pública é a
 *   SPA do PJe (`pje-consultapublica.tjdft.jus.br`) sobre uma API JSON anônima, sem CAPTCHA (não usa o
 *   2Captcha; `tjdft.ts`). Validado desta VPS com processo real. A origem do 1º grau do DF é 0001 a 0021.
 * - TRT1 a TRT24 (Justiça do Trabalho):
 *   a mesma consulta pública do PJe-JT em todos (`pjeJt.ts`, `adapter` "PJE_JT"), pela API JSON
 *   `pje.trtN.jus.br/pje-consulta-api`; o `J.TR` é 5.01 a 5.24. Da produção, 12 responderam
 *   (TRT4, 6, 8, 10, 11, 13, 16, 18, 19, 20, 22 e 24), o TRT15 só nos dados básicos e 11 estavam
 *   atrás de firewall ou desafio anti-robô (TRT1, 2, 3, 5, 7, 9, 12, 14, 17, 21 e 23): esses ficam
 *   desligados, sem contorno, e o JUS.BR atende. Consulta só pelo número (Res. CNJ 121/2010,
 *   art. 4º, §1º); o 2º grau na mesma API (17/10/2026), o TST com o JUS.BR.
 * - Firewall no 1º grau (17/10/2026): TJPB, TJRN e o eproc do TJMS passam pelo `court-browser`
 *   (`browser: true`); o PJe 1.x das seções do TRF5 tem leitor (`runPjeSeam`, CAPTCHA de imagem de
 *   6 dígitos). TJPA (`tjpa.ts`, `adapter` "TJPA_UNIFICADA"): a consulta unificada nova recusa o IP
 *   do servidor (WAF), a antiga (`consultas.tjpa.jus.br/consultaunificada`) passou a exigir um
 *   hCaptcha que a página não mostra e a consulta pública do PJe redireciona a ela; o leitor usa o
 *   Web Service público da consulta unificada (SOAP, sem conta nem CAPTCHA), com o 1º grau (e os
 *   Juizados), o 2º grau e as turmas recursais no mesmo serviço. Ele só tem os processos do SAP
 *   (legado): os do PJe voltam "não encontrado" e o JUS.BR atende.
 * - Tribunais superiores e conselhos (21/10/2026, segmento "SUPERIOR", grau `SUP`, `national`), a
 *   partir das lacunas da Referência de mercado e do servidor da produção:
 *   - STJ: a Consulta processual (`processo.stj.jus.br/processo/pesquisa`, pelo número único), sem
 *     CAPTCHA (`stj.ts`); o recurso especial mantém o número da origem;
 *   - TST: o PJe (`pje.tst.jus.br`), a mesma API do PJe-JT dos regionais com `X-Grau-Instancia: 3`
 *     e o CAPTCHA de imagem; os processos do e-SIJ (sistema anterior) ficam com o JUS.BR;
 *   - CNJ: o PJe da Corregedoria Nacional, sem CAPTCHA (inclusive os procedimentos 2.00 com origem
 *     de corregedoria local, como 2.00.0814); o PJe do plenário e o SEEU
 *     (`seeu.pje.jus.br`) pedem o CAPTCHA do AWS WAF, cujo token resolvido pelo 2Captcha o WAF não
 *     aceita deste servidor (preso ao navegador que resolveu): sem perfil;
 *   - sem consulta possível: STM (`eproc1g/2g.stm.jus.br`) e TNU (`eproctnu.cjf.jus.br`,
 *     `www2.jf.jus.br`) não abrem conexão a partir do servidor; o TSE
 *     (`consultaunificadapje.tse.jus.br`) passa o F5 pelo navegador, mas a API pede hCaptcha (sem tipo
 *     no 2Captcha). O STF segue pelo JUS.BR (classe e número).
 */

export const PUBLIC_COURTS = [
  'TJPR',
  'TJPR_PROJUDI',
  'TJSC',
  'TJRS',
  'TJSP',
  'TJAC',
  'TJAL',
  'TJAP',
  'TJAM',
  'TJBA',
  'TJCE',
  'TJES',
  'TJGO',
  'TJMA',
  'TJMT',
  'TJMS',
  'TJMG',
  'TJPA',
  'TJPB',
  'TJPE',
  'TJPI',
  'TJRJ',
  'TJRN',
  'TJRO',
  'TJRR',
  'TJSE',
  'TJTO',
  'TJDFT',
  'JFPR',
  'JFSC',
  'JFRS',
  'TRF4',
  'TRF1',
  'JFRJ',
  'JFES',
  'TRF2',
  'TRF3',
  'TRF5',
  'JFMG',
  'TRF6',
  'TRT1',
  'TRT2',
  'TRT3',
  'TRT4',
  'TRT5',
  'TRT6',
  'TRT7',
  'TRT8',
  'TRT9',
  'TRT10',
  'TRT11',
  'TRT12',
  'TRT13',
  'TRT14',
  'TRT15',
  'TRT16',
  'TRT17',
  'TRT18',
  'TRT19',
  'TRT20',
  'TRT21',
  'TRT22',
  'TRT23',
  'TRT24',
  'STJ',
  'TST',
  'CNJ',
] as const satisfies readonly PublicCourt[];

export const PUBLIC_SYSTEMS = ['EPROC', 'ESAJ', 'PROJUDI', 'PJE', 'TJSE', 'STJ'] as const;
export type PublicSystem = (typeof PUBLIC_SYSTEMS)[number];

const SYSTEM_LABELS: Record<PublicSystem, string> = {
  EPROC: 'eproc',
  ESAJ: 'e-SAJ',
  PROJUDI: 'Projudi',
  PJE: 'PJe',
  TJSE: 'Consulta processual',
  STJ: 'Consulta processual do STJ',
};
export function publicSystemLabel(system: PublicSystem): string {
  return SYSTEM_LABELS[system];
}

/**
 * Instância lida pelo perfil: 1º grau, 2º grau (o tribunal), turma/colégio recursal dos Juizados ou
 * tribunal superior e conselho (STJ, TST e CNJ, desde 21/10/2026: `SUP`, o mesmo código do grau do
 * CNJ em `src/lib/cnj.ts`). Ausente no perfil e no processo é o 1º grau (perfis e coletas gravadas
 * antes do 2º grau).
 */
export type PublicGrade = 'G1' | 'G2' | 'TR' | 'SUP';
export const PUBLIC_GRADES = ['G1', 'G2', 'TR', 'SUP'] as const satisfies readonly PublicGrade[];
export const GRADE_LABELS: Record<PublicGrade, string> = {
  G1: '1º grau',
  G2: '2º grau',
  TR: 'Turma recursal',
  SUP: 'Tribunal superior',
};
/** Instância do recurso dentro do conector do tribunal (`appellate`, `appeal.ts`): o superior não é uma delas. */
export type AppealGrade = 'G2' | 'TR';

/**
 * Perfil de 2º grau ou de turma recursal dentro do conector (mesmo cartão, configuração, conta e
 * interruptor de CAPTCHA): sistema e endereços próprios e o serviço do ritmo e do circuito
 * (`PUBLIC_<TRIBUNAL>_G2`, ou o do 1º grau quando o host é o mesmo e o tribunal pede uma consulta por
 * vez, como o PJe-JT dos TRTs). `prefixes` como em `alternatives`.
 */
export type AppellateProfile = {
  grade: AppealGrade;
  system: PublicSystem;
  /** Rótulo do sistema quando difere do padrão ("PJe-JT", "Projudi"). */
  systemLabel?: string;
  baseUrl: string;
  portalUrl: string;
  accountBaseUrl?: string;
  browser?: boolean;
  adapter?: PublicCourtDef['adapter'];
  prefixes?: string[];
  service?: Extract<ServiceName, `PUBLIC_${string}`>;
};

export type PublicCourtDef = {
  court: PublicCourt;
  /** Sigla do tribunal ("TJPR" nos dois sistemas do Paraná): cadastro, chaves e mensagens. */
  acronym: string;
  /** Segmento e tribunal do número CNJ (J.TR sem o ponto): "816". */
  jtr: string;
  /**
   * Tribunal superior ou conselho (STJ, TST, CNJ): não sai do `J.TR` como os demais. O recurso chega
   * com o número da origem, então a modalidade da Consulta processual aceita os números dos
   * `segments` (o `J`); a busca automática pelo número e o monitoramento só trazem a ele os processos
   * com o `J.TR` dele, que é só dele (3.00 STJ, 5.00 TST, 2.00 CNJ, em qualquer origem:
   * `publicRouteFromCnj`), e os recursos seguem com o JUS.BR. Fica fora de `publicCourtFromCnj`.
   */
  national?: { segments: string[] };
  /** Segmento do painel e da Consulta processual quando não sai do `J.TR` (`courtSegment`). */
  segment?: CourtSegment;
  /** Rótulo da instância do perfil principal quando difere de `GRADE_LABELS` (o CNJ é "Conselho"). */
  gradeLabel?: string;
  /**
   * Primeiro dígito da sequência do número: `equals` só aceita números que começam com ele e
   * `not` recusa os que começam com ele (o eproc e o Projudi do TJPR dividem o mesmo `J.TR`).
   */
  firstDigit?: { equals?: string; not?: string };
  /**
   * Outros `J.TR` aceitos, com as mesmas `origins`: o TRF6 recebeu do TRF1 os processos de MG
   * anteriores a 2022, que mantêm o número 4.01.38xx.
   */
  alsoJtr?: string[];
  /**
   * Começos da origem (`OOOO`) aceitos: as seções da Justiça Federal da 4ª Região dividem o mesmo
   * `J.TR` (JFPR 70xx, JFSC 72xx, JFRS 71xx), assim como as do TRF2 (JFRJ 51xx, JFES 50xx); o TRF1
   * aceita as suas seções sem as 38xx, que são do TRF6.
   */
  origins?: string[];
  /**
   * Seção na Consulta Processual Unificada do TRF4 (`selOrigem`): a consulta pública da seção ou,
   * com "TRF", a do próprio tribunal (2º grau).
   */
  trf4Section?: 'PR' | 'SC' | 'RS' | 'TRF';
  name: string;
  system: PublicSystem;
  systemLabel: string;
  /** "TJPR — eproc" (painel e registros). */
  label: string;
  /** Endereço da página de consulta (o mesmo que o usuário abre no navegador). */
  portalUrl: string;
  /** Raiz das chamadas do conector. */
  baseUrl: string;
  /**
   * Raiz do eproc autenticado (consulta com a conta, `courtAccount.ts`) quando difere da consulta
   * pública: no TJSC, `eprocwebcon…/consulta1g` só tem a consulta pública e o login fica no
   * `eproc1g.tjsc.jus.br/eproc` (SSO `sso.tjsc.jus.br`).
   */
  accountBaseUrl?: string;
  /**
   * O firewall do portal (Akamai do TRF3, F5 do eproc do TRF6) recusa o cliente HTTP do Node: os
   * pedidos deste host saem pelo navegador do container `court-browser` (`browserFetch.ts`).
   */
  browser?: boolean;
  /**
   * Segmento da rota do painel (`/admin/api-buscas/tribunais/<slug>`; o endereço antigo,
   * `/admin/integracoes/consultas-publicas/<slug>`, redireciona) e do id das modalidades da Consulta
   * processual (`<slug>.g1|g2|tr`, `src/server/process-search/catalog.ts`): não muda.
   */
  slug: string;
  integration: Extract<IntegrationKind, `PUBLIC_${string}`>;
  service: Extract<ServiceName, `PUBLIC_${string}`>;
  /**
   * Leitor próprio dentro do sistema: Projudi por número CNJ (TJRR), Projudi do TJGO, a API da
   * consulta pública do PJe-JT dos TRTs (`pjeJt.ts`) e o Web Service da consulta unificada do TJPA
   * (`tjpa.ts`).
   */
  adapter?: 'PROJUDI_CNJ' | 'PROJUDI_GO' | 'PJE_JT' | 'TJDFT_API' | 'PJE_SEAM' | 'TJPA_UNIFICADA';
  /**
   * Portal sem leitor no Orvya: o conector responde "não suportado" (`NOT_SUPPORTED`) sem abrir o
   * portal, e a busca passa ao JUS.BR. Nenhum perfil o usa desde 17/10/2026 (o TJPA, o último, lê o
   * Web Service da consulta unificada).
   */
  noReader?: true;
  /**
   * Só a conta da plataforma lê este tribunal: quando a consulta autenticada não conclui, a busca
   * passa direto ao JUS.BR, sem a consulta pública com o 2Captcha (`publicRetryAfterAccount`). O
   * Projudi do TJPR exige na consulta pública um reCAPTCHA Enterprise que o 2Captcha não passa
   * (04/11/2026: 15 de 16 tokens recusados e o aceito voltou "nenhum registro" inconclusivo).
   */
  accountOnly?: true;
  /**
   * Outros sistemas do mesmo tribunal, tentados quando o anterior não encontra o número ou recusa o
   * acesso deste servidor (`service.ts`). `prefixes`: começos da sequência que vão primeiro a este
   * perfil (no TJRJ, os números 08/09 são do PJe e os 30/31 do eproc).
   */
  alternatives?: {
    system: PublicSystem;
    baseUrl: string;
    portalUrl: string;
    prefixes?: string[];
    browser?: boolean;
    /** Leitor próprio do perfil (o PJe 1.x do Seam das seções do TRF5). */
    adapter?: PublicCourtDef['adapter'];
    /** Só para números destas origens (a seção do PJe 1.x). */
    origins?: string[];
  }[];
  /** Instância do perfil principal: TRF2, TRF4 e TRF6 só têm o 2º grau (as seções são outros conectores). */
  grade?: PublicGrade;
  /** Perfis de 2º grau e de turma recursal, tentados na ordem (com `prefixes` na frente). */
  appellate?: AppellateProfile[];
  /**
   * Conector do 2º grau quando é outro: as seções da Justiça Federal recorrem ao próprio TRF (JFPR,
   * JFSC e JFRS ao TRF4; JFRJ e JFES ao TRF2; JFMG ao TRF6), com a configuração e a conta dele.
   */
  appealCourt?: PublicCourt;
};

/** Web Service de consulta processual do TJPA (SOAP, `tjpa.ts`). */
const TJPA_WS = 'https://consultas.tjpa.jus.br/WSConsultaProcessualTJ/ConsultaProcessualService';

export const PUBLIC_COURT_DEFS: Record<PublicCourt, PublicCourtDef> = {
  TJPR: {
    court: 'TJPR',
    acronym: 'TJPR',
    jtr: '816',
    firstDigit: { equals: '6' },
    name: 'Tribunal de Justiça do Paraná',
    system: 'EPROC',
    systemLabel: 'eproc',
    label: 'TJPR — eproc',
    portalUrl: 'https://eproc1g.tjpr.jus.br/eproc/',
    baseUrl: 'https://eproc1g.tjpr.jus.br/eproc',
    slug: 'tjpr',
    integration: 'PUBLIC_TJPR',
    service: 'PUBLIC_TJPR',
    appellate: [
      g2('TJPR', 'EPROC', 'https://eproc2g.tjpr.jus.br/eproc', {
        accountBaseUrl: 'https://eproc2g.tjpr.jus.br/eproc',
      }),
    ],
  },
  TJPR_PROJUDI: {
    court: 'TJPR_PROJUDI',
    acronym: 'TJPR',
    jtr: '816',
    firstDigit: { not: '6' },
    name: 'Tribunal de Justiça do Paraná',
    system: 'PROJUDI',
    systemLabel: 'Projudi',
    label: 'TJPR — Projudi',
    portalUrl: 'https://consulta.tjpr.jus.br/projudi_consulta/',
    baseUrl: 'https://consulta.tjpr.jus.br/projudi_consulta',
    slug: 'tjpr-projudi',
    integration: 'PUBLIC_TJPR_PROJUDI',
    service: 'PUBLIC_TJPR_PROJUDI',
    accountOnly: true,
    // O Projudi é um só para as instâncias: na conta, a `buscaProcessosQualquerInstancia` traz o 1º grau
    // e, com `instanciaSuperior=true` ("Buscar Recursos"), o 2º grau e as turmas recursais.
    appellate: [
      {
        grade: 'G2',
        system: 'PROJUDI',
        baseUrl: 'https://consulta.tjpr.jus.br/projudi_consulta',
        portalUrl: 'https://consulta.tjpr.jus.br/projudi_consulta/',
        service: 'PUBLIC_TJPR_PROJUDI',
      },
    ],
  },
  TJSC: {
    court: 'TJSC',
    acronym: 'TJSC',
    jtr: '824',
    name: 'Tribunal de Justiça de Santa Catarina',
    system: 'EPROC',
    systemLabel: 'eproc',
    label: 'TJSC — eproc',
    portalUrl: 'https://eprocwebcon.tjsc.jus.br/consulta1g/',
    baseUrl: 'https://eprocwebcon.tjsc.jus.br/consulta1g',
    accountBaseUrl: 'https://eproc1g.tjsc.jus.br/eproc',
    slug: 'tjsc',
    integration: 'PUBLIC_TJSC',
    service: 'PUBLIC_TJSC',
    appellate: [
      g2('TJSC', 'EPROC', 'https://eprocwebcon.tjsc.jus.br/consulta2g', {
        accountBaseUrl: 'https://eproc2g.tjsc.jus.br/eproc',
      }),
    ],
  },
  TJRS: {
    court: 'TJRS',
    acronym: 'TJRS',
    jtr: '821',
    name: 'Tribunal de Justiça do Rio Grande do Sul',
    system: 'EPROC',
    systemLabel: 'eproc',
    label: 'TJRS — eproc',
    portalUrl: 'https://eproc1g.tjrs.jus.br/eproc/',
    baseUrl: 'https://eproc1g.tjrs.jus.br/eproc',
    slug: 'tjrs',
    integration: 'PUBLIC_TJRS',
    service: 'PUBLIC_TJRS',
    appellate: [
      g2('TJRS', 'EPROC', 'https://eproc2g.tjrs.jus.br/eproc', {
        accountBaseUrl: 'https://eproc2g.tjrs.jus.br/eproc',
      }),
    ],
  },
  TJSP: {
    court: 'TJSP',
    acronym: 'TJSP',
    jtr: '826',
    name: 'Tribunal de Justiça de São Paulo',
    system: 'ESAJ',
    systemLabel: 'e-SAJ',
    label: 'TJSP — e-SAJ',
    portalUrl: 'https://esaj.tjsp.jus.br/cpopg/open.do',
    baseUrl: 'https://esaj.tjsp.jus.br/cpopg',
    slug: 'tjsp',
    integration: 'PUBLIC_TJSP',
    service: 'PUBLIC_TJSP',
    // Colégios recursais e Turma de Uniformização no e-SAJ próprio (`cposgcr`, 17/10/2026).
    appellate: [
      g2('TJSP', 'ESAJ', 'https://esaj.tjsp.jus.br/cposg'),
      tr('TJSP', 'ESAJ', 'https://esaj.tjsp.jus.br/cposgcr'),
    ],
  },
  TJAC: {
    court: 'TJAC',
    acronym: 'TJAC',
    jtr: '801',
    name: 'Tribunal de Justiça do Estado de Acre',
    system: 'EPROC',
    systemLabel: 'eproc',
    label: 'TJAC — eproc',
    portalUrl: 'https://eproc1g.tjac.jus.br/externo_controlador.php?acao=processo_consulta_publica',
    baseUrl: 'https://eproc1g.tjac.jus.br',
    slug: 'tjac',
    integration: 'PUBLIC_TJAC',
    service: 'PUBLIC_TJAC',
    alternatives: [
      {
        system: 'ESAJ',
        baseUrl: 'https://esaj.tjac.jus.br/cpopg',
        portalUrl: 'https://esaj.tjac.jus.br/cpopg/open.do',
      },
    ],
    appellate: [
      g2('TJAC', 'EPROC', 'https://eproc2g.tjac.jus.br'),
      g2('TJAC', 'ESAJ', 'https://esaj.tjac.jus.br/cposg5'),
    ],
  },
  TJAL: {
    court: 'TJAL',
    acronym: 'TJAL',
    jtr: '802',
    name: 'Tribunal de Justiça do Estado de Alagoas',
    system: 'ESAJ',
    systemLabel: 'e-SAJ',
    label: 'TJAL — e-SAJ',
    portalUrl: 'https://www2.tjal.jus.br/cpopg/open.do',
    baseUrl: 'https://www2.tjal.jus.br/cpopg',
    slug: 'tjal',
    integration: 'PUBLIC_TJAL',
    service: 'PUBLIC_TJAL',
    appellate: [g2('TJAL', 'ESAJ', 'https://www2.tjal.jus.br/cposg5')],
  },
  TJAP: {
    court: 'TJAP',
    acronym: 'TJAP',
    jtr: '803',
    name: 'Tribunal de Justiça do Estado de Amapá',
    system: 'PJE',
    systemLabel: 'PJe',
    label: 'TJAP — PJe',
    portalUrl: 'https://pje.tjap.jus.br/1gconsulta/ConsultaPublica/listView.seam',
    baseUrl: 'https://pje.tjap.jus.br/1gconsulta',
    slug: 'tjap',
    integration: 'PUBLIC_TJAP',
    service: 'PUBLIC_TJAP',
    appellate: [g2('TJAP', 'PJE', 'https://pje.tjap.jus.br/2gconsulta')],
  },
  TJAM: {
    court: 'TJAM',
    acronym: 'TJAM',
    jtr: '804',
    name: 'Tribunal de Justiça do Estado de Amazonas',
    system: 'ESAJ',
    systemLabel: 'e-SAJ',
    label: 'TJAM — e-SAJ',
    portalUrl: 'https://consultasaj.tjam.jus.br/cpopg/open.do',
    baseUrl: 'https://consultasaj.tjam.jus.br/cpopg',
    slug: 'tjam',
    integration: 'PUBLIC_TJAM',
    service: 'PUBLIC_TJAM',
    appellate: [g2('TJAM', 'ESAJ', 'https://consultasaj.tjam.jus.br/cposgcr')],
  },
  TJBA: {
    court: 'TJBA',
    acronym: 'TJBA',
    jtr: '805',
    name: 'Tribunal de Justiça do Estado de Bahia',
    system: 'PJE',
    systemLabel: 'PJe',
    label: 'TJBA — PJe',
    portalUrl: 'https://consultapublicapje.tjba.jus.br/pje/ConsultaPublica/listView.seam',
    baseUrl: 'https://consultapublicapje.tjba.jus.br/pje',
    slug: 'tjba',
    integration: 'PUBLIC_TJBA',
    service: 'PUBLIC_TJBA',
    appellate: [g2('TJBA', 'PJE', 'https://pje2g.tjba.jus.br/pje')],
  },
  TJCE: {
    court: 'TJCE',
    acronym: 'TJCE',
    jtr: '806',
    name: 'Tribunal de Justiça do Estado de Ceará',
    system: 'PJE',
    systemLabel: 'PJe',
    label: 'TJCE — PJe',
    portalUrl: 'https://pje-consulta.tjce.jus.br/pje1grau/ConsultaPublica/listView.seam',
    baseUrl: 'https://pje-consulta.tjce.jus.br/pje1grau',
    slug: 'tjce',
    integration: 'PUBLIC_TJCE',
    service: 'PUBLIC_TJCE',
    alternatives: [
      {
        system: 'ESAJ',
        baseUrl: 'https://esaj.tjce.jus.br/cpopg',
        portalUrl: 'https://esaj.tjce.jus.br/cpopg/open.do',
      },
    ],
    appellate: [
      g2('TJCE', 'PJE', 'https://pje-consulta.tjce.jus.br/pje2grau'),
      g2('TJCE', 'ESAJ', 'https://esaj.tjce.jus.br/cposg5'),
    ],
  },
  TJES: {
    court: 'TJES',
    acronym: 'TJES',
    jtr: '808',
    name: 'Tribunal de Justiça do Estado de Espírito Santo',
    system: 'PJE',
    systemLabel: 'PJe',
    label: 'TJES — PJe',
    portalUrl: 'https://pje.tjes.jus.br/pje/ConsultaPublica/listView.seam',
    baseUrl: 'https://pje.tjes.jus.br/pje',
    slug: 'tjes',
    integration: 'PUBLIC_TJES',
    service: 'PUBLIC_TJES',
  },
  TJGO: {
    court: 'TJGO',
    acronym: 'TJGO',
    jtr: '809',
    name: 'Tribunal de Justiça do Estado de Goiás',
    system: 'PROJUDI',
    systemLabel: 'Projudi',
    label: 'TJGO — Projudi',
    portalUrl: 'https://projudi.tjgo.jus.br/BuscaProcesso',
    baseUrl: 'https://projudi.tjgo.jus.br',
    slug: 'tjgo',
    integration: 'PUBLIC_TJGO',
    service: 'PUBLIC_TJGO',
    adapter: 'PROJUDI_GO',
    appellate: [
      {
        grade: 'G2',
        system: 'PROJUDI',
        baseUrl: 'https://projudi.tjgo.jus.br',
        portalUrl: 'https://projudi.tjgo.jus.br/BuscaProcesso?PaginaAtual=4&TipoConsultaProcesso=24',
        adapter: 'PROJUDI_GO',
        service: 'PUBLIC_TJGO',
      },
    ],
  },
  TJMA: {
    court: 'TJMA',
    acronym: 'TJMA',
    jtr: '810',
    name: 'Tribunal de Justiça do Estado de Maranhão',
    system: 'PJE',
    systemLabel: 'PJe',
    label: 'TJMA — PJe',
    portalUrl: 'https://pje.tjma.jus.br/pje/ConsultaPublica/listView.seam',
    baseUrl: 'https://pje.tjma.jus.br/pje',
    slug: 'tjma',
    integration: 'PUBLIC_TJMA',
    service: 'PUBLIC_TJMA',
    appellate: [g2('TJMA', 'PJE', 'https://pje2.tjma.jus.br/pje2g')],
  },
  TJMT: {
    court: 'TJMT',
    acronym: 'TJMT',
    jtr: '811',
    name: 'Tribunal de Justiça do Estado de Mato Grosso',
    system: 'PJE',
    systemLabel: 'PJe',
    label: 'TJMT — PJe',
    portalUrl: 'https://consultaprocessual.tjmt.jus.br/',
    baseUrl: 'https://hellsgate.tjmt.jus.br/consultaprocessual',
    slug: 'tjmt',
    integration: 'PUBLIC_TJMT',
    service: 'PUBLIC_TJMT',
    // A mesma API devolve as duas instâncias do número (`runTjmt` escolhe pelo grau).
    appellate: [
      {
        grade: 'G2',
        system: 'PJE',
        baseUrl: 'https://hellsgate.tjmt.jus.br/consultaprocessual',
        portalUrl: 'https://consultaprocessual.tjmt.jus.br/',
        service: 'PUBLIC_TJMT',
      },
    ],
  },
  TJMS: {
    court: 'TJMS',
    acronym: 'TJMS',
    jtr: '812',
    name: 'Tribunal de Justiça do Estado de Mato Grosso do Sul',
    system: 'EPROC',
    systemLabel: 'eproc',
    label: 'TJMS — eproc',
    portalUrl: 'https://eproc1g.tjms.jus.br/externo_controlador.php?acao=processo_consulta_publica',
    baseUrl: 'https://eproc1g.tjms.jus.br',
    slug: 'tjms',
    browser: true,
    accountBaseUrl: 'https://eproc1g.tjms.jus.br/eproc',
    integration: 'PUBLIC_TJMS',
    service: 'PUBLIC_TJMS',
    alternatives: [
      {
        system: 'ESAJ',
        baseUrl: 'https://esaj.tjms.jus.br/cpopg5',
        portalUrl: 'https://esaj.tjms.jus.br/cpopg5/open.do',
      },
    ],
    appellate: [
      g2('TJMS', 'ESAJ', 'https://esaj.tjms.jus.br/cposg5'),
      g2('TJMS', 'EPROC', 'https://eproc2g.tjms.jus.br', {
        browser: true,
        accountBaseUrl: 'https://eproc2g.tjms.jus.br/eproc',
      }),
    ],
  },
  TJMG: {
    court: 'TJMG',
    acronym: 'TJMG',
    jtr: '813',
    name: 'Tribunal de Justiça do Estado de Minas Gerais',
    system: 'EPROC',
    systemLabel: 'eproc',
    label: 'TJMG — eproc',
    portalUrl:
      'https://eproc-consulta-publica-1g.tjmg.jus.br/eproc/externo_controlador.php?acao=processo_consulta_publica',
    baseUrl: 'https://eproc-consulta-publica-1g.tjmg.jus.br/eproc',
    slug: 'tjmg',
    integration: 'PUBLIC_TJMG',
    service: 'PUBLIC_TJMG',
    alternatives: [
      {
        system: 'PJE',
        baseUrl: 'https://pje-consulta-publica.tjmg.jus.br/pje',
        portalUrl: 'https://pje-consulta-publica.tjmg.jus.br/pje/ConsultaPublica/listView.seam',
      },
    ],
    // Turmas recursais no PJe recursal (`pjerecursal.tjmg.jus.br`, 17/10/2026).
    appellate: [
      g2('TJMG', 'EPROC', 'https://eproc-consulta-publica-2g.tjmg.jus.br/eproc'),
      tr('TJMG', 'PJE', 'https://pjerecursal.tjmg.jus.br/pje'),
    ],
  },
  // Web Service da consulta unificada (`tjpa.ts`): só os processos do SAP; os do PJe ficam com o JUS.BR.
  // As instâncias saem do mesmo serviço (`tipoConsulta`), no mesmo ritmo e circuito.
  TJPA: {
    court: 'TJPA',
    acronym: 'TJPA',
    jtr: '814',
    name: 'Tribunal de Justiça do Estado de Pará',
    system: 'PJE',
    systemLabel: 'Consulta unificada',
    label: 'TJPA — Consulta unificada',
    portalUrl: 'https://consultas.tjpa.jus.br/consultaunificada/consulta/principal',
    baseUrl: TJPA_WS,
    slug: 'tjpa',
    integration: 'PUBLIC_TJPA',
    service: 'PUBLIC_TJPA',
    adapter: 'TJPA_UNIFICADA',
    appellate: (['G2', 'TR'] as const).map((grade) => ({
      grade,
      system: 'PJE' as const,
      systemLabel: 'Consulta unificada',
      baseUrl: TJPA_WS,
      portalUrl: 'https://consultas.tjpa.jus.br/consultaunificada/consulta/principal',
      adapter: 'TJPA_UNIFICADA' as const,
      service: 'PUBLIC_TJPA' as const,
    })),
  },
  TJPB: {
    court: 'TJPB',
    acronym: 'TJPB',
    jtr: '815',
    name: 'Tribunal de Justiça do Estado de Paraíba',
    system: 'PJE',
    systemLabel: 'PJe',
    label: 'TJPB — PJe',
    portalUrl: 'https://consultapublica.tjpb.jus.br/pje/ConsultaPublica/listView.seam',
    baseUrl: 'https://consultapublica.tjpb.jus.br/pje',
    slug: 'tjpb',
    browser: true,
    integration: 'PUBLIC_TJPB',
    service: 'PUBLIC_TJPB',
    appellate: [g2('TJPB', 'PJE', 'https://consultapublica.tjpb.jus.br/pje2g', { browser: true })],
  },
  TJPE: {
    court: 'TJPE',
    acronym: 'TJPE',
    jtr: '817',
    name: 'Tribunal de Justiça do Estado de Pernambuco',
    system: 'PJE',
    systemLabel: 'PJe',
    label: 'TJPE — PJe',
    portalUrl: 'https://pje.cloud.tjpe.jus.br/1g/ConsultaPublica/listView.seam',
    baseUrl: 'https://pje.cloud.tjpe.jus.br/1g',
    slug: 'tjpe',
    integration: 'PUBLIC_TJPE',
    service: 'PUBLIC_TJPE',
    appellate: [g2('TJPE', 'PJE', 'https://pje.cloud.tjpe.jus.br/2g')],
  },
  TJPI: {
    court: 'TJPI',
    acronym: 'TJPI',
    jtr: '818',
    name: 'Tribunal de Justiça do Estado de Piauí',
    system: 'PJE',
    systemLabel: 'PJe',
    label: 'TJPI — PJe',
    portalUrl: 'https://pje.tjpi.jus.br/1g/ConsultaPublica/listView.seam',
    baseUrl: 'https://pje.tjpi.jus.br/1g',
    slug: 'tjpi',
    integration: 'PUBLIC_TJPI',
    service: 'PUBLIC_TJPI',
  },
  TJRJ: {
    court: 'TJRJ',
    acronym: 'TJRJ',
    jtr: '819',
    name: 'Tribunal de Justiça do Estado de Rio de Janeiro',
    system: 'EPROC',
    systemLabel: 'eproc',
    label: 'TJRJ — eproc',
    portalUrl: 'https://eproc1g.tjrj.jus.br/eproc/externo_controlador.php?acao=processo_consulta_publica',
    baseUrl: 'https://eproc1g.tjrj.jus.br/eproc',
    slug: 'tjrj',
    integration: 'PUBLIC_TJRJ',
    service: 'PUBLIC_TJRJ',
    alternatives: [
      {
        system: 'PJE',
        baseUrl: 'https://tjrj.pje.jus.br/pje',
        portalUrl: 'https://tjrj.pje.jus.br/pje/ConsultaPublica/listView.seam',
        prefixes: ['08', '09'],
      },
    ],
    // O eproc do 2º grau recusa o acesso anônimo deste servidor (403): atende com a conta.
    appellate: [
      g2('TJRJ', 'EPROC', 'https://eproc2g.tjrj.jus.br/eproc', {
        accountBaseUrl: 'https://eproc2g.tjrj.jus.br/eproc',
      }),
      g2('TJRJ', 'PJE', 'https://tjrj.pje.jus.br/2g', { prefixes: ['08', '09'] }),
    ],
  },
  TJRN: {
    court: 'TJRN',
    acronym: 'TJRN',
    jtr: '820',
    name: 'Tribunal de Justiça do Estado de Rio Grande do Norte',
    system: 'PJE',
    systemLabel: 'PJe',
    label: 'TJRN — PJe',
    adapter: 'TJDFT_API',
    // Desde 19/10/2026 o `pje1g/pje2g.tjrn.jus.br/pje/ConsultaPublica` leva à SPA da consulta pública
    // do PJe (a mesma do TJDFT, `tjdft.ts`), sem CAPTCHA, com API JSON noutro host; portal e API
    // ficam atrás do Akamai e saem pelo `court-browser`.
    portalUrl: 'https://pje1gconsulta.tjrn.jus.br/',
    baseUrl: 'https://pje1gconsulta-api.tjrn.jus.br',
    slug: 'tjrn',
    browser: true,
    integration: 'PUBLIC_TJRN',
    service: 'PUBLIC_TJRN',
    appellate: [
      g2('TJRN', 'PJE', 'https://pje2gconsulta-api.tjrn.jus.br', {
        portalUrl: 'https://pje2gconsulta.tjrn.jus.br/',
        adapter: 'TJDFT_API',
        browser: true,
      }),
    ],
  },
  TJRO: {
    court: 'TJRO',
    acronym: 'TJRO',
    jtr: '822',
    name: 'Tribunal de Justiça do Estado de Rondônia',
    system: 'PJE',
    systemLabel: 'PJe',
    label: 'TJRO — PJe',
    portalUrl: 'https://pjepg-consulta.tjro.jus.br/consulta/ConsultaPublica/listView.seam',
    baseUrl: 'https://pjepg-consulta.tjro.jus.br/consulta',
    slug: 'tjro',
    integration: 'PUBLIC_TJRO',
    service: 'PUBLIC_TJRO',
    appellate: [g2('TJRO', 'PJE', 'https://pjesg-consulta.tjro.jus.br/consulta')],
  },
  TJRR: {
    court: 'TJRR',
    acronym: 'TJRR',
    jtr: '823',
    name: 'Tribunal de Justiça do Estado de Roraima',
    system: 'PROJUDI',
    systemLabel: 'Projudi',
    label: 'TJRR — Projudi',
    portalUrl: 'https://consultaprojudi.tjrr.jus.br/',
    baseUrl: 'https://consultaprojudi.tjrr.jus.br',
    slug: 'tjrr',
    integration: 'PUBLIC_TJRR',
    service: 'PUBLIC_TJRR',
    adapter: 'PROJUDI_CNJ',
    // "2º Grau" do Projudi de Roraima (recursos dos juizados): `/consilium-api/recursos` (`regional.ts`).
    appellate: [
      {
        grade: 'G2',
        system: 'PROJUDI',
        adapter: 'PROJUDI_CNJ',
        baseUrl: 'https://consultaprojudi.tjrr.jus.br',
        portalUrl: 'https://consultaprojudi.tjrr.jus.br/',
        service: 'PUBLIC_TJRR',
      },
    ],
  },
  TJSE: {
    court: 'TJSE',
    acronym: 'TJSE',
    jtr: '825',
    name: 'Tribunal de Justiça do Estado de Sergipe',
    system: 'TJSE',
    systemLabel: 'Consulta processual',
    label: 'TJSE — Consulta processual',
    portalUrl: 'https://www.tjse.jus.br/portal/consultas/nova-consulta-processual',
    baseUrl: 'https://www.tjse.jus.br',
    slug: 'tjse',
    integration: 'PUBLIC_TJSE',
    service: 'PUBLIC_TJSE',
  },
  TJTO: {
    court: 'TJTO',
    acronym: 'TJTO',
    jtr: '827',
    name: 'Tribunal de Justiça do Estado de Tocantins',
    system: 'EPROC',
    systemLabel: 'eproc',
    label: 'TJTO — eproc',
    portalUrl:
      'https://eproc1.tjto.jus.br/eprocV2_prod_1grau/externo_controlador.php?acao=tjto@md_tjto_consulta_publica/listar',
    baseUrl: 'https://eproc1.tjto.jus.br/eprocV2_prod_1grau',
    slug: 'tjto',
    integration: 'PUBLIC_TJTO',
    service: 'PUBLIC_TJTO',
  },
  TJDFT: {
    court: 'TJDFT',
    acronym: 'TJDFT',
    jtr: '807',
    name: 'Tribunal de Justiça do Distrito Federal e Territórios',
    system: 'PJE',
    systemLabel: 'PJe',
    label: 'TJDFT — PJe',
    adapter: 'TJDFT_API',
    portalUrl: 'https://pje-consultapublica.tjdft.jus.br/',
    baseUrl: 'https://pje-consultapublica-api.tjdft.jus.br',
    slug: 'tjdft',
    integration: 'PUBLIC_TJDFT',
    service: 'PUBLIC_TJDFT',
    // 2ª instância: a mesma API do 1º grau noutro host (`pje2i`), sem CAPTCHA.
    appellate: [
      g2('TJDFT', 'PJE', 'https://pje2i-consultapublica-api.tjdft.jus.br', {
        portalUrl: 'https://pje2i-consultapublica.tjdft.jus.br/',
        adapter: 'TJDFT_API',
      }),
    ],
  },
  JFPR: trf4Section('JFPR', 'PR', '70', 'Justiça Federal do Paraná', 'https://eproc.jfpr.jus.br/eprocV2'),
  JFSC: trf4Section(
    'JFSC',
    'SC',
    '72',
    'Justiça Federal de Santa Catarina',
    'https://eproc.jfsc.jus.br/eprocV2',
  ),
  JFRS: trf4Section(
    'JFRS',
    'RS',
    '71',
    'Justiça Federal do Rio Grande do Sul',
    'https://eproc.jfrs.jus.br/eprocV2',
  ),
  TRF4: {
    court: 'TRF4',
    acronym: 'TRF4',
    jtr: '404',
    origins: ['0000'],
    grade: 'G2',
    trf4Section: 'TRF',
    name: 'Tribunal Regional Federal da 4ª Região (2º grau)',
    system: 'EPROC',
    systemLabel: 'eproc',
    label: 'TRF4 — eproc (2º grau)',
    portalUrl:
      'https://consulta.trf4.jus.br/trf4/controlador.php?acao=consulta_processual_pesquisa&strSecao=TRF&selForma=NU',
    baseUrl: 'https://consulta.trf4.jus.br/trf4',
    accountBaseUrl: 'https://eproc.trf4.jus.br/eproc2trf4',
    slug: 'trf4',
    integration: 'PUBLIC_TRF4',
    service: 'PUBLIC_TRF4',
  },
  TRF1: {
    court: 'TRF1',
    acronym: 'TRF1',
    jtr: '401',
    name: 'Justiça Federal da 1ª Região (1º grau)',
    // AC 30, AP 31, AM 32, BA 33, DF 34, GO 35, MT 36, MA 37, PA 39, PI 40, RO 41, RR 42, TO 43 (MG 38 é do TRF6).
    origins: ['30', '31', '32', '33', '34', '35', '36', '37', '39', '40', '41', '42', '43'],
    system: 'PJE',
    systemLabel: 'PJe',
    label: 'TRF1 — PJe',
    portalUrl: 'https://pje1g-consultapublica.trf1.jus.br/consultapublica/ConsultaPublica/listView.seam',
    baseUrl: 'https://pje1g-consultapublica.trf1.jus.br/consultapublica',
    slug: 'trf1',
    integration: 'PUBLIC_TRF1',
    service: 'PUBLIC_TRF1',
    appellate: [g2('TRF1', 'PJE', 'https://pje2g-consultapublica.trf1.jus.br/consultapublica')],
  },
  JFRJ: trf2Section('JFRJ', 'rj', '51', 'Justiça Federal do Rio de Janeiro'),
  JFES: trf2Section('JFES', 'es', '50', 'Justiça Federal do Espírito Santo'),
  // Consulta pública do eproc do TRF2 com Turnstile e nomes de campo sorteados (`parseEprocForm`).
  TRF2: {
    court: 'TRF2',
    acronym: 'TRF2',
    jtr: '402',
    origins: ['0000'],
    grade: 'G2',
    name: 'Tribunal Regional Federal da 2ª Região (2º grau)',
    system: 'EPROC',
    systemLabel: 'eproc',
    label: 'TRF2 — eproc (2º grau)',
    portalUrl:
      'https://eproc-consulta.trf2.jus.br/eproc/externo_controlador.php?acao=processo_consulta_publica',
    baseUrl: 'https://eproc-consulta.trf2.jus.br/eproc',
    slug: 'trf2',
    integration: 'PUBLIC_TRF2',
    service: 'PUBLIC_TRF2',
  },
  TRF3: {
    court: 'TRF3',
    acronym: 'TRF3',
    jtr: '403',
    name: 'Justiça Federal da 3ª Região (1º grau)',
    system: 'PJE',
    systemLabel: 'PJe',
    label: 'TRF3 — PJe',
    portalUrl: 'https://pje1g.trf3.jus.br/pje/ConsultaPublica/listView.seam',
    baseUrl: 'https://pje1g.trf3.jus.br/pje',
    slug: 'trf3',
    browser: true,
    integration: 'PUBLIC_TRF3',
    service: 'PUBLIC_TRF3',
    // 2º grau: desde 19/10/2026 o `pje2g.trf3.jus.br/pje/ConsultaPublica` leva à SPA da consulta
    // pública do PJe (a do TJDFT, `tjdft.ts`), com a API JSON na mesma origem; Akamai, pelo navegador.
    appellate: [
      g2('TRF3', 'PJE', 'https://pje2g-consultapublica.trf3.jus.br', {
        portalUrl: 'https://pje2g-consultapublica.trf3.jus.br/',
        adapter: 'TJDFT_API',
        browser: true,
      }),
    ],
  },
  TRF5: {
    court: 'TRF5',
    acronym: 'TRF5',
    jtr: '405',
    name: 'Justiça Federal da 5ª Região (1º grau)',
    system: 'PJE',
    systemLabel: 'PJe',
    label: 'TRF5 — PJe',
    portalUrl: 'https://pje1g.trf5.jus.br/pjeconsulta/ConsultaPublica/listView.seam',
    baseUrl: 'https://pje1g.trf5.jus.br/pjeconsulta',
    slug: 'trf5',
    integration: 'PUBLIC_TRF5',
    service: 'PUBLIC_TRF5',
    // PJe 1.x das seções (processos anteriores ao PJe da região), tentado quando o 2.x não tem o
    // número: CAPTCHA de imagem de 6 dígitos (`runPjeSeam`). AL 80, CE 81, PB 82, PE 83, RN 84, SE 85.
    alternatives: (
      [
        ['al', '80'],
        ['ce', '81'],
        ['pb', '82'],
        ['pe', '83'],
        ['rn', '84'],
        ['se', '85'],
      ] as const
    ).map(([uf, origin]) => ({
      system: 'PJE' as const,
      adapter: 'PJE_SEAM' as const,
      origins: [origin],
      baseUrl: `https://pje.jf${uf}.jus.br/pjeconsulta`,
      portalUrl: `https://pje.jf${uf}.jus.br/pjeconsulta/ConsultaPublica/listView.seam`,
    })),
    // `pjett`: PJe 2.x à parte (17/10/2026), pelo nome o das turmas recursais (a página não o diz):
    // tentado só quando a remessa é à turma recursal.
    appellate: [
      g2('TRF5', 'PJE', 'https://pje2g.trf5.jus.br/pjeconsulta'),
      tr('TRF5', 'PJE', 'https://pjett.trf5.jus.br/pjeconsulta'),
    ],
  },
  JFMG: {
    court: 'JFMG',
    acronym: 'JFMG',
    jtr: '406',
    alsoJtr: ['401'],
    origins: ['38'],
    name: 'Justiça Federal de Minas Gerais (TRF6)',
    system: 'EPROC',
    systemLabel: 'eproc',
    label: 'JFMG — eproc',
    portalUrl: 'https://eproc1g.trf6.jus.br/eproc/externo_controlador.php?acao=processo_consulta_publica',
    baseUrl: 'https://eproc1g.trf6.jus.br/eproc',
    slug: 'jfmg',
    browser: true,
    integration: 'PUBLIC_JFMG',
    service: 'PUBLIC_JFMG',
    // PJe legado ainda em migração: vai primeiro para os números do PJe (começados por 1 ou 0); um
    // processo migrado mantém o número, e o eproc é tentado em seguida.
    alternatives: [
      {
        system: 'PJE',
        baseUrl: 'https://pje1g.trf6.jus.br/consultapublica',
        portalUrl: 'https://pje1g.trf6.jus.br/consultapublica/ConsultaPublica/listView.seam',
        prefixes: ['0', '1'],
      },
    ],
    appealCourt: 'TRF6',
  },
  // eproc do 2º grau atrás do mesmo desafio do F5 do 1º grau: pelo navegador do `court-browser`.
  TRF6: {
    court: 'TRF6',
    acronym: 'TRF6',
    jtr: '406',
    origins: ['0000'],
    grade: 'G2',
    name: 'Tribunal Regional Federal da 6ª Região (2º grau)',
    system: 'EPROC',
    systemLabel: 'eproc',
    label: 'TRF6 — eproc (2º grau)',
    portalUrl: 'https://eproc2g.trf6.jus.br/eproc/externo_controlador.php?acao=processo_consulta_publica',
    baseUrl: 'https://eproc2g.trf6.jus.br/eproc',
    slug: 'trf6',
    browser: true,
    integration: 'PUBLIC_TRF6',
    service: 'PUBLIC_TRF6',
  },
  TRT1: trtRegion(1, 'Tribunal Regional do Trabalho da 1ª Região (RJ)'),
  TRT2: trtRegion(2, 'Tribunal Regional do Trabalho da 2ª Região (SP)'),
  TRT3: trtRegion(3, 'Tribunal Regional do Trabalho da 3ª Região (MG)'),
  TRT4: trtRegion(4, 'Tribunal Regional do Trabalho da 4ª Região (RS)'),
  TRT5: trtRegion(5, 'Tribunal Regional do Trabalho da 5ª Região (BA)'),
  TRT6: trtRegion(6, 'Tribunal Regional do Trabalho da 6ª Região (PE)'),
  TRT7: trtRegion(7, 'Tribunal Regional do Trabalho da 7ª Região (CE)'),
  TRT8: trtRegion(8, 'Tribunal Regional do Trabalho da 8ª Região (PA e AP)'),
  TRT9: trtRegion(9, 'Tribunal Regional do Trabalho da 9ª Região (PR)'),
  TRT10: trtRegion(10, 'Tribunal Regional do Trabalho da 10ª Região (DF e TO)'),
  TRT11: trtRegion(11, 'Tribunal Regional do Trabalho da 11ª Região (AM e RR)'),
  TRT12: trtRegion(12, 'Tribunal Regional do Trabalho da 12ª Região (SC)'),
  TRT13: trtRegion(13, 'Tribunal Regional do Trabalho da 13ª Região (PB)'),
  TRT14: trtRegion(14, 'Tribunal Regional do Trabalho da 14ª Região (RO e AC)'),
  TRT15: trtRegion(15, 'Tribunal Regional do Trabalho da 15ª Região (Campinas/SP)'),
  TRT16: trtRegion(16, 'Tribunal Regional do Trabalho da 16ª Região (MA)'),
  TRT17: trtRegion(17, 'Tribunal Regional do Trabalho da 17ª Região (ES)'),
  TRT18: trtRegion(18, 'Tribunal Regional do Trabalho da 18ª Região (GO)'),
  TRT19: trtRegion(19, 'Tribunal Regional do Trabalho da 19ª Região (AL)'),
  TRT20: trtRegion(20, 'Tribunal Regional do Trabalho da 20ª Região (SE)'),
  TRT21: trtRegion(21, 'Tribunal Regional do Trabalho da 21ª Região (RN)'),
  TRT22: trtRegion(22, 'Tribunal Regional do Trabalho da 22ª Região (PI)'),
  TRT23: trtRegion(23, 'Tribunal Regional do Trabalho da 23ª Região (MT)'),
  TRT24: trtRegion(24, 'Tribunal Regional do Trabalho da 24ª Região (MS)'),
  // Tribunais superiores e conselhos (21/10/2026, `national`): a modalidade aceita os recursos com o
  // número da origem; a rota automática, só os números com o `J.TR` próprio (as ações originárias).
  // Consulta processual do STJ em HTML, sem CAPTCHA (`stj.ts`); recursos da Justiça Estadual
  // (inclusive a Militar estadual) e da Federal.
  STJ: {
    court: 'STJ',
    acronym: 'STJ',
    jtr: '300',
    national: { segments: ['3', '4', '8', '9'] },
    segment: 'SUPERIOR',
    grade: 'SUP',
    name: 'Superior Tribunal de Justiça',
    system: 'STJ',
    systemLabel: 'Consulta processual',
    label: 'STJ — Consulta processual',
    portalUrl: 'https://processo.stj.jus.br/processo/pesquisa/?aplicacao=processos.ea',
    baseUrl: 'https://processo.stj.jus.br/processo/pesquisa',
    slug: 'stj',
    integration: 'PUBLIC_STJ',
    service: 'PUBLIC_STJ',
  },
  // PJe do TST na mesma API do PJe-JT dos regionais, com `X-Grau-Instancia: 3` (`pjeJt.ts`) e o mesmo
  // CAPTCHA de imagem. Só os processos já no PJe: os do e-SIJ (`consultaprocessual.tst.jus.br`, que
  // não abre conexão a partir do servidor) voltam "não encontrado" e o JUS.BR atende.
  TST: {
    court: 'TST',
    acronym: 'TST',
    jtr: '500',
    national: { segments: ['5'] },
    segment: 'SUPERIOR',
    grade: 'SUP',
    name: 'Tribunal Superior do Trabalho',
    system: 'PJE',
    systemLabel: 'PJe',
    label: 'TST — PJe',
    adapter: 'PJE_JT',
    portalUrl: 'https://pje.tst.jus.br/consultaprocessual/',
    baseUrl: 'https://pje.tst.jus.br/pje-consulta-api/api',
    slug: 'tst',
    integration: 'PUBLIC_TST',
    service: 'PUBLIC_TST',
  },
  // PJe da Corregedoria Nacional de Justiça (2.x, reCAPTCHA desligado na página: `if (false)`). O PJe
  // do plenário (`www.cnj.jus.br/pjecnj`) fica atrás do CAPTCHA do AWS WAF, cujo token resolvido pelo
  // 2Captcha não vale fora do navegador que o resolveu (três tentativas em 21/10/2026): sem perfil.
  CNJ: {
    court: 'CNJ',
    acronym: 'CNJ',
    jtr: '200',
    national: { segments: ['2'] },
    segment: 'SUPERIOR',
    grade: 'SUP',
    gradeLabel: 'Conselho',
    name: 'Conselho Nacional de Justiça (Corregedoria Nacional)',
    system: 'PJE',
    systemLabel: 'PJe',
    label: 'CNJ — PJe (Corregedoria)',
    portalUrl: 'https://corregedoria.pje.jus.br/ConsultaPublica/listView.seam',
    baseUrl: 'https://corregedoria.pje.jus.br',
    slug: 'cnj',
    integration: 'PUBLIC_CNJ',
    service: 'PUBLIC_CNJ',
  },
};

/**
 * Regional da Justiça do Trabalho: a consulta pública do PJe-JT (`pjeJt.ts`). `system` "PJE" com
 * `adapter` "PJE_JT": a aprovação explícita do CAPTCHA no PJe (Res. CNJ 185/2013) e as chaves dos
 * andamentos (`TRT2:PJE:…`) valem sem um sistema novo; o rótulo "PJe-JT" diferencia na tela.
 */
function trtRegion(region: number, name: string): PublicCourtDef {
  const court = `TRT${region}` as Extract<PublicCourt, `TRT${number}`>;
  const host = `https://pje.trt${region}.jus.br`;
  return {
    court,
    acronym: court,
    jtr: `5${String(region).padStart(2, '0')}`,
    name,
    system: 'PJE',
    systemLabel: 'PJe-JT',
    label: `${court} — PJe-JT`,
    adapter: 'PJE_JT',
    portalUrl: `${host}/consultaprocessual/`,
    baseUrl: `${host}/pje-consulta-api/api`,
    slug: court.toLowerCase(),
    integration: `PUBLIC_${court}`,
    service: `PUBLIC_${court}`,
    // 2º grau na mesma API (`X-Grau-Instancia: 2`) e no mesmo serviço: uma consulta por vez no regional.
    appellate: [
      {
        grade: 'G2',
        system: 'PJE',
        systemLabel: 'PJe-JT',
        adapter: 'PJE_JT',
        baseUrl: `${host}/pje-consulta-api/api`,
        portalUrl: `${host}/consultaprocessual/`,
        service: `PUBLIC_${court}`,
      },
    ],
  };
}

/** Justiça do Trabalho (TRT1 a TRT24). */
export function isLaborCourt(court: PublicCourt): boolean {
  return court.startsWith('TRT');
}

export type CourtSegment = 'STATE' | 'FEDERAL' | 'LABOR' | 'SUPERIOR';

/** Segmento do conector (agrupamento e filtro do painel). */
export function courtSegment(court: PublicCourt): CourtSegment {
  const def = PUBLIC_COURT_DEFS[court];
  return def.segment ?? (isLaborCourt(court) ? 'LABOR' : def.jtr.startsWith('4') ? 'FEDERAL' : 'STATE');
}

/**
 * Seção da Justiça Federal da 2ª Região: a consulta pública do eproc da seção
 * (`eproc-consulta.jf*.jus.br`, para onde o `eproc.jf*.jus.br` redireciona), com Turnstile.
 */
function trf2Section(court: 'JFRJ' | 'JFES', uf: 'rj' | 'es', origin: string, name: string): PublicCourtDef {
  const base = `https://eproc-consulta.jf${uf}.jus.br/eproc`;
  return {
    court,
    acronym: court,
    jtr: '402',
    origins: [origin],
    name,
    system: 'EPROC',
    systemLabel: 'eproc',
    label: `${court} — eproc`,
    portalUrl: `${base}/externo_controlador.php?acao=processo_consulta_publica`,
    baseUrl: base,
    slug: court.toLowerCase(),
    integration: `PUBLIC_${court}`,
    service: `PUBLIC_${court}`,
    appealCourt: 'TRF2',
  };
}

/**
 * Seção da Justiça Federal da 4ª Região: consulta pública pela Consulta Processual Unificada do
 * TRF4 (`baseUrl`) e, com a conta, pelo eproc da seção (`accountBaseUrl`).
 */
function trf4Section(
  court: 'JFPR' | 'JFSC' | 'JFRS',
  section: 'PR' | 'SC' | 'RS',
  origin: string,
  name: string,
  eproc: string,
): PublicCourtDef {
  return {
    court,
    acronym: court,
    jtr: '404',
    origins: [origin],
    trf4Section: section,
    name,
    system: 'EPROC',
    systemLabel: 'eproc',
    label: `${court} — eproc`,
    portalUrl: `https://consulta.trf4.jus.br/trf4/controlador.php?acao=consulta_processual_pesquisa&strSecao=${section}&selForma=NU`,
    baseUrl: 'https://consulta.trf4.jus.br/trf4',
    accountBaseUrl: eproc,
    slug: court.toLowerCase(),
    integration: `PUBLIC_${court}`,
    service: `PUBLIC_${court}`,
    appealCourt: 'TRF4',
  };
}

export function isPublicCourt(value: string): value is PublicCourt {
  return (PUBLIC_COURTS as readonly string[]).includes(value);
}

/**
 * O número (20 dígitos) pertence ao conector: mesmo `J.TR` (ou um dos `alsoJtr`), a regra do
 * primeiro dígito e a origem. Tribunal superior ou conselho (`national`): o segmento (`J`) de um dos
 * processos que ele julga, inclusive os recursos com o número da origem.
 */
export function courtAcceptsNumber(court: PublicCourt, digits: string): boolean {
  const def = PUBLIC_COURT_DEFS[court];
  if (def.national) return def.national.segments.includes(digits[13]);
  const jtr = digits.slice(13, 16);
  if (jtr !== def.jtr && !def.alsoJtr?.includes(jtr)) return false;
  if (def.origins && !def.origins.some((origin) => digits.slice(16).startsWith(origin))) return false;
  const first = digits[0];
  if (def.firstDigit?.equals !== undefined && first !== def.firstDigit.equals) return false;
  if (def.firstDigit?.not !== undefined && first === def.firstDigit.not) return false;
  return true;
}

/** Endereço da página de consulta do sistema a partir da raiz (e-SAJ, eproc e PJe). */
function portalOf(system: PublicSystem, baseUrl: string): string {
  return system === 'ESAJ'
    ? `${baseUrl}/open.do`
    : system === 'EPROC'
      ? `${baseUrl}/externo_controlador.php?acao=processo_consulta_publica`
      : `${baseUrl}/ConsultaPublica/listView.seam`;
}

/** Perfil de 2º grau com o serviço próprio do tribunal (`PUBLIC_<TRIBUNAL>_G2`). */
function g2(
  court: string,
  system: PublicSystem,
  baseUrl: string,
  extra: Partial<AppellateProfile> = {},
): AppellateProfile {
  return {
    grade: 'G2',
    system,
    baseUrl,
    portalUrl: portalOf(system, baseUrl),
    service: `PUBLIC_${court}_G2` as AppellateProfile['service'],
    ...extra,
  };
}

/** Perfil de turma recursal com sistema próprio (no serviço do 2º grau do tribunal). */
function tr(
  court: string,
  system: PublicSystem,
  baseUrl: string,
  extra: Partial<AppellateProfile> = {},
): AppellateProfile {
  return { ...g2(court, system, baseUrl, extra), grade: 'TR' };
}

/** Instância do perfil principal do conector (TRF2, TRF4 e TRF6: só o 2º grau). */
export function courtGrade(court: PublicCourt): PublicGrade {
  return PUBLIC_COURT_DEFS[court].grade ?? 'G1';
}

/** O conector lê a instância: no perfil principal ou num perfil de `appellate`. */
export function courtHasGrade(court: PublicCourt, grade: PublicGrade): boolean {
  return (
    courtGrade(court) === grade ||
    Boolean(PUBLIC_COURT_DEFS[court].appellate?.some((profile) => profile.grade === grade))
  );
}

/**
 * Perfis do conector para a instância, na ordem de tentativa: o principal e os `alternatives` quando
 * ele é da instância; senão os de `appellate` dela, cada um como definição completa (o rótulo, o
 * serviço do ritmo e do circuito e a conta do perfil), com o que casa com `prefixes` na frente. Turma
 * recursal sem perfil próprio usa os do 2º grau (o eproc do 2º grau de TJSC e TJRS tem as turmas).
 * Com conta, o perfil autenticado antecede os públicos, inclusive o sistema usado na coleta
 * anterior (`preferredSystem`). Sem conta, mantém a preferência do sistema e do número.
 */
export function gradeProfiles(
  court: PublicCourt,
  grade: PublicGrade,
  digits?: string,
  options: { useAccount?: boolean; preferredSystem?: PublicSystem } = {},
): PublicCourtDef[] {
  const base = PUBLIC_COURT_DEFS[court];
  type Profile = PublicCourtDef & { prefixes?: string[] };
  let profiles: Profile[];
  if ((base.grade ?? 'G1') === grade) {
    profiles = [
      base,
      ...(base.alternatives ?? [])
        .filter(
          (profile) =>
            !digits ||
            !profile.origins ||
            profile.origins.some((origin) => digits.slice(16).startsWith(origin)),
        )
        .map((profile) => ({ ...base, ...profile, adapter: profile.adapter, noReader: undefined })),
    ];
  } else {
    const own = (base.appellate ?? []).filter((profile) => profile.grade === grade);
    const chosen =
      own.length || grade !== 'TR' ? own : (base.appellate ?? []).filter((profile) => profile.grade === 'G2');
    profiles = chosen.map((profile) => {
      const systemLabel = profile.systemLabel ?? publicSystemLabel(profile.system);
      return {
        ...base,
        ...profile,
        grade: profile.grade,
        systemLabel,
        label: `${base.acronym} — ${systemLabel} (${GRADE_LABELS[profile.grade].toLowerCase()})`,
        service: profile.service ?? base.service,
        accountBaseUrl: profile.accountBaseUrl,
        browser: profile.browser,
        adapter: profile.adapter,
        trf4Section: undefined,
        alternatives: undefined,
        noReader: undefined,
        appellate: undefined,
      };
    });
  }
  if (!digits && !options.useAccount && !options.preferredSystem) return profiles;
  const preferred = (profile: Profile) =>
    Number(
      Boolean(
        options.useAccount &&
          profile.system === 'EPROC' &&
          (profile.accountBaseUrl || (profile.grade ?? 'G1') !== 'G2'),
      ),
    ) * 4 +
    Number(Boolean(options.preferredSystem && profile.system === options.preferredSystem)) * 2 +
    Number(Boolean(digits && profile.prefixes?.some((prefix) => digits.startsWith(prefix))));
  return profiles.sort((a, b) => preferred(b) - preferred(a));
}

/**
 * Chave do andamento com a instância (`TJSP:ESAJ:G2:…`): o 2º grau e a turma recursal nunca colidem
 * com o 1º grau, que mantém as chaves já gravadas (sem o grau).
 */
export function gradeMovementKey(key: string, grade: PublicGrade): string {
  if (grade === 'G1') return key;
  const match = /^([^:]+:[^:]+:)/.exec(key);
  return (match ? `${match[1]}${grade}:${key.slice(match[1].length)}` : `${grade}:${key}`).slice(0, 300);
}

/** Inverso de `gradeMovementKey` (as chaves conhecidas que o leitor compara com as que monta). */
export function stripGradeMovementKey(key: string, grade: PublicGrade): string {
  if (grade === 'G1') return key;
  const match = /^([^:]+:[^:]+:)/.exec(key);
  if (match && key.startsWith(`${grade}:`, match[1].length))
    return `${match[1]}${key.slice(match[1].length + grade.length + 1)}`;
  return key.startsWith(`${grade}:`) ? key.slice(grade.length + 1) : key;
}

export type PublicRoute = { court: PublicCourt; grade: PublicGrade };

/**
 * Conector e instância pelo número CNJ: o `J.TR` de um tribunal superior ou do conselho (`national`:
 * 3.00 STJ, 5.00 TST, 2.00 CNJ, só deles, em qualquer origem) vai a ele; nos demais, origem diferente
 * de "0000" é o 1º grau (`publicCourtFromCnj`) e "0000" é o próprio tribunal, no conector do `J.TR`
 * que lê o 2º grau (no TJPR, pelo primeiro dígito: o eproc ou o Projudi; nas regiões federais com
 * seções, o TRF2, o TRF4 ou o TRF6). Sem conector: `null` (o JUS.BR atende).
 */
export function publicRouteFromCnj(digits: string): PublicRoute | null {
  if (!/^\d{20}$/.test(digits) || !isValidCnjNumber(digits)) return null;
  const jtr = digits.slice(13, 16);
  const national = PUBLIC_COURTS.find(
    (candidate) => PUBLIC_COURT_DEFS[candidate].national && PUBLIC_COURT_DEFS[candidate].jtr === jtr,
  );
  if (national) return { court: national, grade: courtGrade(national) };
  if (digits.slice(16) !== '0000') {
    const court = publicCourtFromCnj(digits);
    return court ? { court, grade: courtGrade(court) } : null;
  }
  const first = digits[0];
  const court = PUBLIC_COURTS.find((candidate) => {
    const def = PUBLIC_COURT_DEFS[candidate];
    if (def.national || def.jtr !== jtr || !courtHasGrade(candidate, 'G2')) return false;
    if (def.firstDigit?.equals !== undefined && first !== def.firstDigit.equals) return false;
    if (def.firstDigit?.not !== undefined && first === def.firstDigit.not) return false;
    return true;
  });
  return court ? { court, grade: 'G2' } : null;
}

/** Conector que lê o recurso de um processo do conector (o próprio ou o TRF da seção). */
export function appealCourtOf(court: PublicCourt): PublicCourt {
  return PUBLIC_COURT_DEFS[court].appealCourt ?? court;
}

/**
 * Conector pelo número CNJ (20 dígitos): só os do 1º grau (origem diferente de "0000", que é o
 * próprio tribunal). Número inválido, outro tribunal ou 2º grau: `null`. Os tribunais superiores e o
 * conselho (`national`) ficam de fora: o recurso tem o número do tribunal de origem.
 */
export function publicCourtFromCnj(digits: string): PublicCourt | null {
  if (!/^\d{20}$/.test(digits) || !isValidCnjNumber(digits)) return null;
  if (digits.slice(16) === '0000') return null;
  return (
    PUBLIC_COURTS.find((court) => !PUBLIC_COURT_DEFS[court].national && courtAcceptsNumber(court, digits)) ??
    null
  );
}

/**
 * Rota de um tribunal escolhido pela modalidade da Consulta processual: o superior ou o conselho
 * (`national`) lê o número que aceita (`courtAcceptsNumber`), recurso ou ação originária, na
 * instância do perfil principal; os demais seguem o número (`publicRouteFromCnj`).
 */
export function chosenCourtRoute(court: PublicCourt, digits: string): PublicRoute | null {
  if (!PUBLIC_COURT_DEFS[court].national) return publicRouteFromCnj(digits);
  if (!/^\d{20}$/.test(digits) || !isValidCnjNumber(digits) || !courtAcceptsNumber(court, digits))
    return null;
  return { court, grade: courtGrade(court) };
}

const NO_PUBLIC_RETRY_CODES: ReadonlySet<PublicCourtError['code']> = new Set([
  'BUSY',
  'CIRCUIT_OPEN',
  'RATE_LIMITED',
  'DAILY_LIMIT',
  'DISABLED',
  'NOT_SUPPORTED',
]);

/**
 * Depois da conta da plataforma não concluir, a consulta pública do mesmo tribunal com o 2Captcha
 * (2º passo de `docs/API_BUSCAS.md`) só vale quando pode trazer algo: não no tribunal que só a conta
 * lê (`accountOnly`) nem no processo em segredo de justiça, que a consulta pública nunca mostra.
 */
export function publicRetryAfterAccount(court: PublicCourt, error: PublicCourtError): boolean {
  if (PUBLIC_COURT_DEFS[court].accountOnly) return false;
  // Vaga, circuito, pausa e limite diário são do serviço do tribunal, o mesmo da consulta pública.
  if (NO_PUBLIC_RETRY_CODES.has(error.code)) return false;
  return !(error.code === 'NOT_FOUND' && error.message === PUBLIC_SEALED_MESSAGE);
}
