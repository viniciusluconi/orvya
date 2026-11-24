<?php

namespace App\Modules\Reviews\Review;

/**
 * Alvos revisáveis pela IA: os módulos funcionais do Orvya (agrupados como em docs/modulos), o design system (a
 * interface inteira: aplicativo, Super Admin e telas públicas) e as integrações externas com código próprio. Ficam de
 * fora a Anthropic e o GitHub: são o próprio mecanismo de revisão e operações de Git, cujo código no backend é somente
 * leitura nas revisões. O registro de integridade de cada alvo fica em docs/modulos/revisoes/.
 */
final class ReviewCatalog
{
    public const DOC_DIR = 'docs/modulos/revisoes';

    /**
     * Módulos: nome, escopo, documento do módulo, pontos de partida, termos e o que conferir.
     *
     * @var array<string, array{name: string, scope: string, doc: ?string, paths: list<string>, terms: list<string>, guidance: string}>
     */
    public const MODULES = [
        'acesso' => [
            'name' => 'Acesso, sessões e escritórios',
            'scope' => 'login, cadastro, sessões, convites, membros e equipes do escritório, instalação e contexto de escritório',
            'doc' => 'docs/modulos/acesso.md',
            'paths' => ['backend/app/Modules/Auth', 'backend/app/Modules/Me', 'backend/app/Modules/Install', 'backend/app/Modules/Office', 'backend/app/Modules/Tenants', 'backend/app/Core/Http/Middleware/AuthGuard.php', 'backend/app/Core/Services/SessionService.php', 'backend/app/Core/Shared/Permissions.php', 'frontend/apps/web/src/modules/onboarding', 'frontend/apps/web/src/modules/profile', 'frontend/apps/web/src/modules/admin'],
            'terms' => ['AuthService', 'SessionService', 'MembersService', 'TeamsService', 'InstallationStateService', 'X-Orvya-Context'],
            'guidance' => <<<'TXT'
            - Um usuário pode pertencer a vários escritórios (Membership): toda leitura e escrita respeita o escritório do contexto, sem "account_id" único por usuário; troca de escritório não vaza dados entre abas (X-Orvya-Context).
            - Sessão por cookie opaco e CSRF double-submit; bloqueio por tentativas, revogação de sessões e redefinição de senha sem enumerar e-mails.
            - Perfis (COLLABORATOR, SUPERVISED_LAWYER, AUTONOMOUS_LAWYER, COORDINATOR) e o modo somente leitura por situação do escritório aplicados no servidor.
            - Convites expiram, não reaproveitam tokens e não elevam privilégio; o último coordenador não perde o acesso.
            TXT,
        ],
        'processos' => [
            'name' => 'Processos, atendimentos e buscas',
            'scope' => 'processos e casos, partes, instâncias, atendimentos, busca global e consulta processual',
            'doc' => 'docs/modulos/processos.md',
            'paths' => ['backend/app/Modules/Matters', 'backend/app/Modules/Consultations', 'backend/app/Modules/Search', 'frontend/apps/web/src/modules/matters', 'frontend/apps/web/src/modules/consultations', 'frontend/apps/web/src/modules/search', 'frontend/apps/web/src/modules/lawsuitSearch'],
            'terms' => ['MatterAccess', 'MattersService', 'ConsultationsService', 'SearchService'],
            'guidance' => <<<'TXT'
            - Visibilidade de processos e itens vinculados (MatterAccess): responsável, equipe e perfil; listagens, buscas, exportações e contagens obedecem à mesma regra.
            - CNJ validado (Validators), números de registro sequenciais por escritório sem colisão em concorrência.
            - Busca global não devolve itens de processos que o usuário não pode ver nem de outro escritório.
            TXT,
        ],
        'rotina' => [
            'name' => 'Rotina: atividades, agenda, kanban e fluxos',
            'scope' => 'atividades e prazos, agenda e iCal, kanban, fluxos de trabalho, alertas e área de trabalho',
            'doc' => 'docs/modulos/rotina.md',
            'paths' => ['backend/app/Modules/Activities', 'backend/app/Modules/Kanban', 'backend/app/Modules/Workflows', 'backend/app/Modules/Alerts', 'backend/app/Modules/Ical', 'backend/app/Modules/Workspace', 'frontend/apps/web/src/modules/activities', 'frontend/apps/web/src/modules/calendar', 'frontend/apps/web/src/modules/kanban', 'frontend/apps/web/src/modules/workflows', 'frontend/apps/web/src/modules/alerts', 'frontend/apps/web/src/modules/workspace'],
            'terms' => ['ActivityUtils', 'ActivitiesService', 'KanbanService', 'WorkflowsService', 'AlertsService', 'IcalService'],
            'guidance' => <<<'TXT'
            - Prazos em dias úteis com feriados (Dates), fuso America/Sao_Paulo e datas ISO UTC na API.
            - Participantes e responsáveis só do mesmo escritório; alertas e o stream de eventos sem vazar entre escritórios.
            - Feed iCal com token próprio, revogável, sem expor itens restritos.
            TXT,
        ],
        'contatos' => [
            'name' => 'Contatos',
            'scope' => 'cadastro de pessoas e empresas, vínculos, notificações de contato e importação',
            'doc' => 'docs/modulos/contatos.md',
            'paths' => ['backend/app/Modules/Contacts', 'frontend/apps/web/src/modules/contacts'],
            'terms' => ['ContactsService', 'ContactNotification'],
            'guidance' => <<<'TXT'
            - CPF e CNPJ validados; duplicidade tratada sem expor contatos de outro escritório.
            - Exclusão respeita vínculos com processos, financeiro e portal do cliente.
            TXT,
        ],
        'documentos' => [
            'name' => 'Documentos e modelos',
            'scope' => 'arquivos, pastas, modelos DOCX, geração de documentos pelo engine e espaço usado pelo escritório',
            'doc' => 'docs/modulos/documentos.md',
            'paths' => ['backend/app/Modules/Documents', 'services/engine/src/modules/documents', 'frontend/apps/web/src/modules/documents'],
            'terms' => ['DocumentsService', 'TemplatesService', 'DocumentEngine', 'Files::'],
            'guidance' => <<<'TXT'
            - Chaves S3 sob tenants/{id}/...; download e pré-visualização só com acesso ao item; nada por caminho manipulado.
            - Armazenamento ilimitado em todos os planos; o espaço usado (storageUsedBytes) é atualizado em envio, cópia e exclusão, sem corrida.
            - Documentos assinados herdados são imutáveis (ver docs/modulos/descontinuados.md); não restaure a assinatura digital.
            TXT,
        ],
        'financeiro' => [
            'name' => 'Financeiro do escritório',
            'scope' => 'lançamentos, contas, categorias, centros de custo, honorários, despesas, faturas e cobranças dos clientes do escritório',
            'doc' => 'docs/modulos/financeiro.md',
            'paths' => ['backend/app/Modules/Financial', 'backend/app/Modules/Billing', 'backend/app/Modules/Charges', 'frontend/apps/web/src/modules/financial', 'frontend/apps/web/src/modules/billing', 'frontend/apps/web/src/modules/charges'],
            'terms' => ['EntriesService', 'BillsService', 'CashFlowService', 'BillingService', 'ChargeProviderRegistry', 'Money::'],
            'guidance' => <<<'TXT'
            - Dinheiro sempre por Money/Decimal (string na API), retenções e arredondamento iguais aos testes existentes.
            - Cobranças dos clientes do escritório são do escritório (provedor dele), separadas da cobrança da plataforma.
            - Idempotência por chave (RequestIntent) nas criações; baixa, estorno e cancelamento sem duplicar lançamentos.
            TXT,
        ],
        'calculos' => [
            'name' => 'Cálculos jurídicos',
            'scope' => 'cálculos de atualização, índices econômicos, séries e sincronização',
            'doc' => 'docs/modulos/calculos.md',
            'paths' => ['backend/app/Modules/Calculations', 'services/engine/src/modules/calculations', 'frontend/apps/web/src/modules/calculations'],
            'terms' => ['CalculationsService', 'CalculationIndicesService', 'Compute', 'Sync'],
            'guidance' => <<<'TXT'
            - Resultados idênticos aos casos de teste existentes (séries, reformas monetárias, juros e correção).
            - Índices faltando ou desatualizados geram aviso claro (Stale/SeriesNotLoaded), nunca valor silencioso.
            TXT,
        ],
        'monitoramento' => [
            'name' => 'Publicações, monitoramento e buscas judiciais',
            'scope' => 'publicações (DJEN e lista diária), monitoramento de processos e a API de buscas judiciais',
            'doc' => 'docs/modulos/monitoramento.md',
            'paths' => ['backend/app/Modules/Publications', 'backend/app/Modules/Monitors', 'backend/app/Modules/SearchApi', 'frontend/apps/web/src/modules/publications', 'frontend/apps/web/src/modules/integrations'],
            'terms' => ['PublicationsService', 'MonitorsService', 'SearchApiService', 'MonitoringSchedule'],
            'guidance' => <<<'TXT'
            - Limites do plano (processos monitorados, nomes de publicação) aplicados no servidor, inclusive em concorrência.
            - Agendamentos e crons idempotentes; falha de fonte externa vira estado visível, sem perder itens.
            TXT,
        ],
        'planos' => [
            'name' => 'Planos, assinaturas e cupons',
            'scope' => 'planos, preços e ciclos, adicionais, cupons, assinatura do escritório, avaliação gratuita, inadimplência e faturas da plataforma',
            'doc' => 'docs/modulos/planos.md',
            'paths' => ['backend/app/Modules/Plans', 'backend/app/Modules/Coupons', 'backend/app/Modules/Subscription', 'frontend/apps/web/src/modules/plan', 'frontend/apps/web/src/modules/superadmin/pages/plans', 'frontend/apps/web/src/modules/superadmin/pages/billing'],
            'terms' => ['PlansService', 'CouponsService', 'SubscriptionService', 'TenantLifecycleService', 'DunningService', 'ReconcileService'],
            'guidance' => <<<'TXT'
            - Preços, ciclos, adicionais, cupons e limites legais preservados; troca de plano com prévia e proporcional corretos.
            - Avaliação, suspensão, reativação e cancelamento seguem TenantLifecycleService; cobranças e webhooks idempotentes, com novas tentativas.
            - Não reintroduza cotas de envelopes, assinatura digital ou WhatsApp.
            TXT,
        ],
        'portal' => [
            'name' => 'Portal do cliente',
            'scope' => 'acesso do cliente do escritório aos próprios processos, documentos e cobranças',
            'doc' => null,
            'paths' => ['backend/app/Modules/Portal', 'frontend/apps/web/src/modules/portal'],
            'terms' => ['PortalService', 'portalContactId', 'PortalRoute'],
            'guidance' => <<<'TXT'
            - O cliente vê só o que é dele (portalContactId) e só o que o escritório liberou; nada de outro contato ou escritório.
            - Rotas do portal (PortalRoute) não aceitam sessão de usuário do escritório e vice-versa.
            TXT,
        ],
        'relatorios' => [
            'name' => 'Relatórios e painéis',
            'scope' => 'relatórios exportáveis e painéis do escritório',
            'doc' => null,
            'paths' => ['backend/app/Modules/Reports', 'backend/app/Modules/Dashboards', 'frontend/apps/web/src/modules/reports', 'frontend/apps/web/src/modules/dashboards'],
            'terms' => ['ReportsService', 'DashboardsService'],
            'guidance' => <<<'TXT'
            - Números iguais aos das listagens equivalentes, com as mesmas regras de visibilidade e período.
            - Exportações (CSV/XLSX) sem fórmulas injetáveis e sem dados de outros escritórios.
            TXT,
        ],
        'superadmin' => [
            'name' => 'Painel Super Admin',
            'scope' => 'contas e usuários, planos, cobranças, funcionalidades, integrações, revisões por IA, equipe, atividades e configurações da plataforma',
            'doc' => 'docs/modulos/superadmin.md',
            'paths' => ['backend/app/Modules/Superadmin', 'frontend/apps/web/src/modules/superadmin', 'frontend/apps/web/src/layouts/SuperAdminShell.tsx', 'frontend/packages/shared/src/permissions.ts'],
            'terms' => ['RequirePlatformAreas', 'RequirePlatform', 'TenantsAdminService', 'UsersAdminService', 'PlatformConfigService', 'ImpersonationService'],
            'guidance' => <<<'TXT'
            - Autorização no servidor por papel (SUPER_ADMIN, SUPPORT) e área (CLIENTS, BILLING, PLATFORM, OPERATIONS); a interface só reflete.
            - Equipe: sem perda do próprio acesso, sem remover o último Super Admin nem o principal, sem escalar privilégio.
            - Acesso como escritório (impersonação) auditado, com modo somente leitura e restrições preservadas.
            - O mecanismo de revisão no backend (executor, ferramentas, verificações e testes dele) é somente leitura nesta revisão; as telas de Revisões por IA, Anthropic e GitHub seguem as regras das demais telas.
            TXT,
        ],
        'operacao' => [
            'name' => 'Operação e infraestrutura da aplicação',
            'scope' => 'saúde, filas e agendamentos, seleção de banco, retenção e expurgos, configurações globais',
            'doc' => 'docs/modulos/operacao.md',
            'paths' => ['backend/app/Modules/Health', 'backend/app/Core/Jobs', 'backend/app/Core/Database', 'backend/app/Core/Console', 'backend/app/Modules/Superadmin/RetentionService.php'],
            'terms' => ['JobsService', 'DatabaseControl', 'DatabaseRuntime', 'RetentionService', 'dispatchDueCrons'],
            'guidance' => <<<'TXT'
            - Crons reivindicados uma vez por ocorrência, inclusive as perdidas; reserva renovada durante a execução.
            - Seleção de banco (DatabaseControl) preservada na inicialização, nos workers e nos testes.
            - Expurgos e retenção nunca rodam fora do prazo nem apagam dados de quem ainda pode exportar.
            TXT,
        ],
    ];

    /**
     * Design system (tipo "design"): a camada de interface inteira, sem um módulo dono. Aqui consolidar componentes
     * duplicados entre os módulos e padronizar as telas é o próprio objetivo da revisão (ver ReviewAgent::systemPrompt).
     *
     * @var array<string, array{name: string, scope: string, doc: ?string, paths: list<string>, terms: list<string>, guidance: string}>
     */
    public const DESIGN = [
        'design-system' => [
            'name' => 'Design system e componentes compartilhados',
            'scope' => 'tokens de design, componentes compartilhados (packages/ui e o kit do Super Admin), padrões de UI e UX e identidade visual no aplicativo, no Super Admin e nas telas públicas',
            'doc' => 'docs/identidade-visual/README.md',
            'paths' => [
                'frontend/packages/tokens', 'frontend/packages/ui/src', 'frontend/apps/web/src/styles', 'frontend/apps/web/src/components',
                'frontend/apps/web/src/layouts', 'frontend/apps/web/src/modules/superadmin/kit', 'frontend/apps/web/src/modules/superadmin/ui.tsx',
                'frontend/apps/web/src/modules', 'frontend/apps/web/src/pages', 'frontend/apps/web/src/pages/StyleguidePage.tsx',
            ],
            'terms' => [
                'export function PageHeader', 'export function AdminPageHeader', 'export function DetailHeader', 'export function Card', 'export function AdminCard',
                'export function EmptyState', 'export function AdminEmpty', 'export function Badge', 'export function ToneBadge', 'export function StatusBadge',
                'export function SearchBox', 'export function SearchInput', 'export function FilterSearchInput', 'export function FilterPanel', 'export function FilterBar',
                'export function Modal', 'export function ActionModal', 'export function Drawer', 'export function DataTable', 'export function AdminTable',
                'export function Tabs', 'export function PageTabs', 'export function StatCard',
            ],
            'guidance' => <<<'TXT'
            - Um só componente por função, usado igual no aplicativo, no Super Admin e nas telas públicas: o que é de uso geral fica em frontend/packages/ui (exportado por packages/ui/src/index.ts); o kit do Super Admin (modules/superadmin/kit e modules/superadmin/ui.tsx) guarda só composições exclusivas do painel, montadas sobre packages/ui. Nenhum módulo reimplementa botão, campo, máscara, data, busca, filtro, tabela, paginação, badge, cartão, modal, gaveta, abas, cabeçalho de página ou estado vazio, de carregamento e de erro.
            - Duplicações a consolidar (confirme no código antes): PageHeader × AdminPageHeader/DetailHeader, Card × AdminCard/KeyValues, EmptyState × AdminEmpty, Badge/StatusBadge × ToneBadge/StatusDot, SearchBox × SearchInput/FilterSearchInput, FilterPanel × FilterBar/FilterMenu, Modal/useConfirm × ActionModal, Drawer do kit × as gavetas e modais de packages/ui, DataTable do kit × AdminTable × as tabelas das listagens do app, Tabs × PageTabs. Fique com um componente (com as variantes necessárias), migre todos os usos no app e no Super Admin, apague a cópia e ajuste os testes que dependiam dela.
            - Tokens: cores, raios, sombras, tipografia e espaçamentos só pelos tokens (frontend/packages/tokens/tokens.json → identity.css e apps/web/src/styles/shadcn.css); nada de hex, rgb ou classe de cor fora da paleta (o lint de tokens precisa passar) e temas claro e escuro equivalentes.
            - Identidade visual v1.0 (docs/identidade-visual/README.md): botões e campos compactos de 36 px com raio de 6 px, superfícies com 10 px, badges em pílula com o fundo suave do status, ícones Material Symbols Sharp de 16 px (18 px nos botões só de ícone), cabeçalhos de tabela em 13 px semibold sem caixa alta, Akzidenz-Grotesk BE em todo o app, com peso 400 nos títulos.
            - Padrões já decididos, a manter em todas as telas: um único Checkbox (o tamanho das listas e tabelas); barras de busca das páginas com 300 px fixos e as cores da busca do cabeçalho, que é a única que expande no hover e fixa ao clicar; os filtros de uma página reunidos em um só botão (FilterPanel); máscaras de R$, telefone, CEP, CPF e CNPJ por MoneyInput e MaskedInput; seções opcionais de formulários longos em accordion recuado; ações de linha, paginação e estados de carregamento, vazio e erro iguais em todas as listagens.
            - UX e acessibilidade: o nome acessível contém o rótulo visível, foco visível e navegação por teclado, contraste AA, telas responsivas sem rolagem horizontal; textos em pt-BR consistentes (o mesmo verbo para a mesma ação, confirmação nas ações destrutivas, erros nos campos e no toast como applyApiErrors).
            - Só a camada de interface do frontend: não mude regras de negócio, contratos da API nem o backend. Mudou a API de um componente compartilhado, atualize todas as chamadas no mesmo passo; a galeria /dev/styleguide (StyleguidePage) mostra os componentes que ficarem.
            TXT,
        ],
    ];

    /**
     * Integrações com código próprio (a chave da revisão é "integration.<chave>").
     *
     * @var array<string, array{name: string, scope: string, doc: ?string, paths: list<string>, terms: list<string>, guidance: string}>
     */
    public const INTEGRATIONS = [
        'asaas' => [
            'name' => 'Asaas da plataforma',
            'scope' => 'cobrança das assinaturas dos escritórios pela plataforma: cliente, assinatura, faturas, webhooks e conciliação',
            'doc' => 'docs/modulos/asaas.md',
            'paths' => ['backend/app/Modules/Asaas', 'backend/app/Modules/Subscription', 'backend/app/Modules/Superadmin/PlatformConfigService.php'],
            'terms' => ['AsaasService', 'AsaasClient', 'RealAsaasGateway', 'SimulatedAsaasGateway', 'WebhooksService', 'billing.asaas'],
            'guidance' => <<<'TXT'
            - Chave do servidor (ASAAS_API_KEY) tem prioridade sobre a do painel; modo simulado sem chave; sandbox e produção corretos.
            - Webhook: token comparado em tempo constante, idempotência por evento (o mesmo evento duas vezes não duplica nem regride status), eventos desconhecidos ignorados.
            - Erros do Asaas viram mensagens claras sem expor a chave. Teste com Http::fake e o gateway simulado; nunca chame o Asaas real.
            TXT,
        ],
        'office-charges' => [
            'name' => 'Cobranças dos escritórios (Asaas e Efí)',
            'scope' => 'contas de cobrança de cada escritório com o próprio Asaas ou Efí Bank, boletos, Pix, webhooks e certificados técnicos da Efí',
            'doc' => 'docs/modulos/efi.md',
            'paths' => ['backend/app/Modules/Charges', 'backend/app/Modules/Efi', 'backend/app/Modules/Asaas/TenantAsaasService.php', 'backend/app/Modules/Asaas/TenantChargesService.php'],
            'terms' => ['ChargeProviderRegistry', 'EfiService', 'EfiPixClient', 'TenantAsaasService', 'TenantChargesService'],
            'guidance' => <<<'TXT'
            - Credenciais e certificados de cada escritório cifrados, isolados por escritório e nunca devolvidos inteiros.
            - Webhooks por escritório validados e idempotentes; nada de um escritório baixa cobrança de outro.
            - Teste com os gateways simulados e Http::fake; nunca chame Asaas ou Efí reais.
            TXT,
        ],
        'smtp' => [
            'name' => 'E-mail',
            'scope' => 'envio de e-mails da plataforma e dos escritórios, modelos, caixa de saída e novas tentativas',
            'doc' => 'docs/modulos/operacao.md',
            'paths' => ['backend/app/Core/Services/MailService.php', 'backend/app/Core/Services/MailTemplates.php'],
            'terms' => ['MailService', 'MailTemplates', 'OutboundMessage', 'mail.smtp'],
            'guidance' => <<<'TXT'
            - SMTP_HOST do servidor tem prioridade sobre o painel; senha cifrada e nunca devolvida.
            - Caixa de saída sem duplicar envio em nova tentativa; links com APP_URL e tokens só do destinatário.
            - Teste com Mail::fake ou o SMTP de teste; nunca envie e-mail real.
            TXT,
        ],
        'storage' => [
            'name' => 'Armazenamento S3',
            'scope' => 'bucket S3 compatível dos arquivos, cópia entre buckets e teste de gravação',
            'doc' => 'docs/modulos/documentos.md',
            'paths' => ['backend/app/Core/Services/StorageService.php', 'backend/app/Modules/Documents/Files.php'],
            'terms' => ['StorageService', 'storage.s3', 'ensureBucket'],
            'guidance' => <<<'TXT'
            - Configuração do painel tem prioridade sobre o MinIO do ambiente; segredo cifrado.
            - Cópia entre buckets retomável, sem apagar a origem e sem misturar escritórios.
            - Teste com o MinIO de teste (S3_BUCKET do phpunit.xml) ou Storage::fake; nunca use um bucket real.
            TXT,
        ],
        'google' => [
            'name' => 'Login com Google',
            'scope' => 'entrada e cadastro pelo Google (OpenID Connect)',
            'doc' => 'docs/modulos/acesso.md',
            'paths' => ['backend/app/Core/Services/GoogleOidcService.php', 'backend/app/Modules/Auth/GoogleAuthService.php', 'backend/app/Modules/Auth/GoogleAuthController.php'],
            'terms' => ['GoogleOidcService', 'GoogleAuthService', 'auth.google'],
            'guidance' => <<<'TXT'
            - state e nonce validados, e-mail verificado exigido, vínculo de conta sem tomar a conta de outra pessoa.
            - Variáveis do servidor têm prioridade sobre o painel. Teste com Http::fake; nunca chame o Google real.
            TXT,
        ],
        'courts' => [
            'name' => 'Buscas judiciais',
            'scope' => 'JUS.BR, DataJud, DJEN, lista diária, conectores de tribunais, CAPTCHA e o certificado JUS.BR/PJe da plataforma',
            'doc' => 'docs/modulos/monitoramento.md',
            'paths' => ['backend/app/Modules/SearchApi', 'backend/app/Modules/Monitors', 'backend/app/Modules/Publications/EnginePublicationProvider.php', 'services/engine/src/modules/search-api', 'services/court-browser/src'],
            'terms' => ['SearchApiService', 'SearchCatalogController', 'searchApi.integration', 'CaptchaSolve', 'DailyListRun'],
            'guidance' => <<<'TXT'
            - Credenciais e certificado da plataforma cifrados e nunca devolvidos; uso de CAPTCHA com limite e registro.
            - Fila e concorrência por fonte respeitadas; falhas de tribunal viram estado legível, sem perder resultados.
            - Teste com respostas gravadas e Http::fake; nunca chame tribunais, DataJud ou provedores de CAPTCHA reais.
            TXT,
        ],
        'indices' => [
            'name' => 'Índices de cálculo',
            'scope' => 'fontes de índices econômicos (Banco Central, IBGE, IPEA, B3) e a sincronização usada pelos cálculos',
            'doc' => 'docs/modulos/calculos.md',
            'paths' => ['backend/app/Modules/Calculations/Connectors', 'backend/app/Modules/Calculations/Sync.php', 'backend/app/Modules/Calculations/CalculationIndicesService.php'],
            'terms' => ['IndexSource', 'IndexSyncJob', 'CalculationIndicesService', 'Sync'],
            'guidance' => <<<'TXT'
            - Sincronização idempotente, sem sobrescrever valor publicado por valor provisório; histórico de alterações preservado.
            - Fonte fora do ar vira aviso de cobertura, sem quebrar cálculos já feitos. Teste com Http::fake.
            TXT,
        ],
    ];

    public static function find(string $key): ?ReviewTarget
    {
        if (str_starts_with($key, ReviewTarget::INTEGRATION_PREFIX)) {
            $short = substr($key, strlen(ReviewTarget::INTEGRATION_PREFIX));
            $def = self::INTEGRATIONS[$short] ?? null;

            return $def ? self::target($key, 'integration', $def, self::DOC_DIR."/integracao-{$short}.md") : null;
        }
        if (isset(self::DESIGN[$key])) {
            return self::target($key, 'design', self::DESIGN[$key], self::DOC_DIR."/{$key}.md");
        }
        $def = self::MODULES[$key] ?? null;

        return $def ? self::target($key, 'module', $def, self::DOC_DIR."/{$key}.md") : null;
    }

    /** @param  array{name: string, scope: string, doc: ?string, paths: list<string>, terms: list<string>, guidance: string}  $def */
    private static function target(string $key, string $kind, array $def, string $docPath): ReviewTarget
    {
        return new ReviewTarget($key, $def['name'], $kind, $def['scope'], $docPath, $def['doc'], $def['paths'], $def['terms'], trim($def['guidance']));
    }

    /** @return list<ReviewTarget> */
    public static function all(): array
    {
        $out = [];
        foreach ([...array_keys(self::DESIGN), ...array_keys(self::MODULES)] as $key) {
            $out[] = self::find($key);
        }
        foreach (array_keys(self::INTEGRATIONS) as $key) {
            $out[] = self::find(ReviewTarget::INTEGRATION_PREFIX.$key);
        }

        return array_values(array_filter($out));
    }
}
