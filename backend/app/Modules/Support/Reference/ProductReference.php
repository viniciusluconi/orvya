<?php

namespace App\Modules\Support\Reference;

use App\Modules\Reviews\Ai\AnthropicService;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Str;
use RuntimeException;
use Throwable;

/**
 * Referência do produto para o assistente do Atendimento, gerada do código do Orvya: uma página por área, em linguagem
 * de cliente (rótulos exatos, regras, limites, permissões por perfil e mensagens de erro com a solução), sem nomes
 * internos, segredos, telas do Super Admin nem preços (os preços vêm de `ver_planos`).
 *
 * As páginas ficam em `backend/resources/assistant/referencia/` (com o `manifest.json`: hash das fontes, versão do
 * roteiro, resumo, data e tamanho em tokens) e entram na imagem; o assistente lê de lá. A geração lê o código do
 * repositório inteiro (backend e frontend), que só existe num checkout: pelo comando `orvya:assistant-reference` ou
 * pela tarefa `assistant.reference` do executor de revisões (que tem o repositório em /workspace). Só é refeito o que
 * mudou. Gerar é uso do operador sobre o próprio código: vai pela conexão da integração Anthropic (chave de API ou, no
 * modo Claude Code, a assinatura do operador). Responder pessoas é sempre pela chave de API.
 */
class ProductReference
{
    /** Muda quando o roteiro de geração muda (força refazer tudo). */
    public const PROMPT_VERSION = 1;

    /** Até este tamanho (tokens, medidos na geração) a referência vai inteira no prompt, em cache; acima, o mapa e `ler`. */
    public const INLINE_MAX_TOKENS = 30_000;

    /** Sem a medida em tokens: estimativa por caracteres. */
    public const INLINE_MAX_CHARS = 90_000;

    private const F = 'frontend/apps/web/src';

    private const B = 'backend/app';

    /** Área => título e arquivos de origem (relativos à raiz do repositório; aceitam curingas). */
    public const AREAS = [
        'inicio-e-navegacao' => ['title' => 'Área de trabalho, menu e busca', 'files' => [self::F.'/modules/workspace/*.tsx', self::F.'/layouts/AppShell.tsx', self::F.'/components/HeaderSearch.tsx', self::B.'/Modules/Workspace/*.php', self::B.'/Modules/Search/*.php']],
        'entrar-cadastro-senha' => ['title' => 'Entrar, criar conta, teste grátis, confirmar o celular e recuperar a senha', 'files' => [self::F.'/pages/public/LoginPage.tsx', self::F.'/pages/public/SignupPage.tsx', self::F.'/pages/public/SignupSteps.tsx', self::F.'/pages/public/PasswordPages.tsx', self::F.'/pages/public/PhoneVerificationPage.tsx', self::B.'/Modules/Auth/AuthService.php', self::B.'/Modules/Auth/PhoneVerificationService.php']],
        'escritorio-equipe-permissoes' => ['title' => 'Escritório, equipe, convites, perfis e permissões', 'files' => [self::F.'/modules/admin/*.tsx', self::F.'/modules/admin/profiles.ts', self::B.'/Modules/Office/MembersService.php', self::B.'/Modules/Office/OfficeService.php', self::B.'/Core/Shared/Permissions.php']],
        'plano-contratacao-faturas' => ['title' => 'Plano, contratação, cupons e faturas da assinatura', 'files' => [self::F.'/modules/plan/*.tsx', self::F.'/modules/plan/components/*.tsx', self::B.'/Modules/Subscription/SubscriptionService.php', self::B.'/Modules/Subscription/TenantLifecycleService.php', self::B.'/Modules/Coupons/*Service.php']],
        'processos-e-casos' => ['title' => 'Processos e casos', 'files' => [self::F.'/modules/matters/*.tsx', self::B.'/Modules/Matters/MattersService.php']],
        'contatos-e-crm' => ['title' => 'Contatos e CRM', 'files' => [self::F.'/modules/contacts/*.tsx', self::B.'/Modules/Contacts/ContactsService.php']],
        'atendimentos' => ['title' => 'Atendimentos (consultas com clientes)', 'files' => [self::F.'/modules/consultations/*.tsx', self::B.'/Modules/Consultations/*Service.php']],
        'agenda-tarefas-prazos' => ['title' => 'Agenda, tarefas, prazos e audiências', 'files' => [self::F.'/modules/calendar/*.tsx', self::F.'/modules/activities/ActivityFormModal.tsx', self::F.'/modules/activities/ActivityList.tsx', self::F.'/modules/activities/ActivityOverlay.tsx', self::B.'/Modules/Activities/ActivitiesService.php']],
        'kanban-e-fluxos' => ['title' => 'Kanban e fluxos de trabalho', 'files' => [self::F.'/modules/kanban/*.tsx', self::F.'/modules/workflows/*.tsx', self::B.'/Modules/Kanban/*Service.php', self::B.'/Modules/Workflows/*Service.php']],
        'documentos-e-modelos' => ['title' => 'Documentos e modelos de documento', 'files' => [self::F.'/modules/documents/*.tsx', self::B.'/Modules/Documents/*Service.php']],
        'publicacoes-e-monitoramento' => ['title' => 'Publicações e monitoramento de processos', 'files' => [self::F.'/modules/publications/*.tsx', self::B.'/Modules/Publications/*Service.php', self::B.'/Modules/Monitors/*Service.php']],
        'buscas-processuais' => ['title' => 'Buscas processuais', 'files' => [self::F.'/modules/lawsuitSearch/*.tsx', self::B.'/Modules/SearchApi/*Service.php']],
        'calculos' => ['title' => 'Cálculos jurídicos', 'files' => [self::F.'/modules/calculations/*.tsx', self::B.'/Modules/Calculations/*Service.php']],
        'financeiro-e-honorarios' => ['title' => 'Financeiro e honorários', 'files' => [self::F.'/modules/financial/*.tsx', self::B.'/Modules/Financial/*Service.php']],
        'cobrancas-dos-escritorios' => ['title' => 'Cobranças aos clientes do escritório (Asaas e Efí)', 'files' => [self::F.'/modules/charges/*.tsx', self::B.'/Modules/Charges/*Service.php']],
        'portal-do-cliente' => ['title' => 'Portal do cliente', 'files' => [self::F.'/modules/portal/*.tsx', self::B.'/Modules/Portal/*Service.php']],
        'odsign' => ['title' => 'Assinatura eletrônica pelo ODSign (conexão, plano da conta e envelopes)', 'files' => [self::F.'/modules/odsign/*.tsx', self::B.'/Modules/Odsign/OdsignConnectionService.php', self::B.'/Modules/Odsign/OdsignOAuthService.php', self::B.'/Modules/Odsign/OdsignEnvelopesService.php']],
        'relatorios-e-paineis' => ['title' => 'Relatórios e painéis', 'files' => [self::F.'/modules/reports/*.tsx', self::F.'/modules/dashboards/*.tsx', self::B.'/Modules/Reports/*Service.php']],
        'alertas-e-notificacoes' => ['title' => 'Alertas e notificações', 'files' => [self::F.'/modules/alerts/*.tsx', self::B.'/Modules/Alerts/AlertsService.php']],
        'perfil-e-preferencias' => ['title' => 'Meu perfil, senha, celular, login com Google e preferências', 'files' => [self::F.'/modules/profile/*.tsx', self::B.'/Modules/Me/*Service.php']],
    ];

    /** Tamanho máximo das fontes de uma área e de cada arquivo (caracteres). */
    protected const MAX_AREA_CHARS = 280_000;

    protected const MAX_FILE_CHARS = 90_000;

    protected string $dir;

    protected string $root;

    public function __construct(?string $dir = null, ?string $root = null)
    {
        // No executor de revisões o repositório fica em /workspace; num checkout, a raiz é a pasta acima do backend. As
        // páginas ficam no repositório quando ele existe (o executor grava lá, para revisão e commit); senão, as da imagem.
        $workspace = (string) config('reviews.workspace');
        $this->root = rtrim($root ?? ($workspace !== '' && is_dir($workspace.'/backend/app') ? $workspace : dirname(base_path())), '/');
        $this->dir = rtrim($dir ?? (is_dir($this->root.'/backend/app') ? $this->root.'/backend/resources/assistant/referencia' : resource_path('assistant/referencia')), '/');
    }

    /** Referência gerada dentro de um checkout (o executor de revisões grava no repositório em /workspace). */
    public static function forRoot(string $root): self
    {
        return new self(rtrim($root, '/').'/backend/resources/assistant/referencia', $root);
    }

    public function dir(): string
    {
        return $this->dir;
    }

    /** @return Collection<int, array{slug: string, ref: string, title: string, summary: string, path: string}> páginas já geradas */
    public function pages(): Collection
    {
        $manifest = $this->manifest();

        return collect(self::AREAS)->keys()->filter(fn ($slug) => is_file("{$this->dir}/{$slug}.md"))->map(fn ($slug) => [
            'slug' => $slug,
            'ref' => "ref:{$slug}",
            'title' => self::AREAS[$slug]['title'],
            'summary' => (string) ($manifest[$slug]['summary'] ?? ''),
            'path' => "{$this->dir}/{$slug}.md",
        ])->values();
    }

    /** @return array{slug: string, title: string, markdown: string}|null */
    public function find(string $ref): ?array
    {
        $slug = Str::after(trim($ref), 'ref:');
        $page = $this->pages()->firstWhere('slug', $slug);

        return $page ? ['slug' => $page['ref'], 'title' => $page['title'], 'markdown' => (string) file_get_contents($page['path'])] : null;
    }

    /**
     * Busca por palavras (todas precisam aparecer): título vale mais que o resumo, que vale mais que o texto. Devolve o
     * trecho onde a busca aparece, para a IA decidir o que ler.
     *
     * @return list<array{slug: string, titulo: string, resumo: string, trecho: string}>
     */
    public function search(string $query, int $limit = 5): array
    {
        $terms = array_values(array_filter(explode(' ', trim(self::normalize($query))), static fn ($t) => mb_strlen($t) >= 3));
        if (! $terms) {
            return [];
        }
        $hits = [];
        foreach ($this->pages() as $p) {
            $body = (string) file_get_contents($p['path']);
            $fields = [[self::normalize($p['title']), 8], [self::normalize($p['summary']), 4], [self::normalize($body), 1]];
            $score = 0;
            foreach ($terms as $term) {
                $hit = 0;
                foreach ($fields as [$text, $weight]) {
                    $n = substr_count($text, $term);
                    $hit += $n ? $weight * min(5, $n) : 0;
                }
                if (! $hit) {
                    continue 2;
                }
                $score += $hit;
            }
            $hits[] = ['score' => $score, 'slug' => $p['ref'], 'titulo' => $p['title'], 'resumo' => $p['summary'], 'trecho' => $this->excerpt($body, $terms)];
        }
        usort($hits, static fn ($a, $b) => $b['score'] <=> $a['score']);

        return array_map(static fn ($h) => array_diff_key($h, ['score' => true]), array_slice($hits, 0, $limit));
    }

    /** Minúsculas sem acento, só letras e números, com "e-mail" e "email" iguais. */
    public static function normalize(string $text): string
    {
        $t = Str::lower(Str::ascii($text));
        $t = (string) preg_replace('/[^a-z0-9]+/', ' ', $t);

        return str_replace(' e mail ', ' email ', ' '.trim($t).' ');
    }

    /** @param  list<string>  $terms */
    protected function excerpt(string $body, array $terms): string
    {
        $best = '';
        $bestScore = -1;
        foreach (preg_split('/\n\s*\n/', $body) ?: [] as $par) {
            $norm = self::normalize($par);
            $score = count(array_filter($terms, static fn ($t) => str_contains($norm, $t)));
            if ($score > $bestScore) {
                [$best, $bestScore] = [$par, $score];
            }
        }

        return Str::limit(trim((string) preg_replace('/\s+/', ' ', $best)), 400);
    }

    /**
     * Seção da referência no prompt: inteira (em cache) quando cabe; senão, o mapa das páginas para a IA ler com `ler`.
     */
    public function promptSection(): string
    {
        $pages = $this->pages();
        $mode = $this->mode();
        if ($mode === 'none') {
            return "## Referência do produto\n(ainda não gerada: responda com o que as ferramentas mostram e, sem certeza, ofereça a equipe)";
        }
        if ($mode === 'inline') {
            return "## Referência do produto (gerada do código do Orvya)\n\n".$pages->map(static fn ($p) => "<!-- {$p['ref']} -->\n".trim((string) file_get_contents($p['path'])))->implode("\n\n");
        }

        return "## Referência do produto (gerada do código; leia a página com ler e o slug)\n".$pages->map(static fn ($p) => "- {$p['ref']}: {$p['title']}".($p['summary'] !== '' ? " — {$p['summary']}" : ''))->implode("\n");
    }

    /** Como a referência entra no prompt: inteira (cabe), só o mapa (para `ler`) ou nada (ainda não gerada). */
    public function mode(): string
    {
        $pages = $this->pages();
        if ($pages->isEmpty()) {
            return 'none';
        }
        $tokens = (int) ($this->manifest()['_total']['tokens'] ?? 0);
        $fits = $tokens > 0 ? $tokens <= self::INLINE_MAX_TOKENS
            : $pages->sum(static fn ($p) => mb_strlen((string) file_get_contents($p['path']))) <= self::INLINE_MAX_CHARS;

        return $fits ? 'inline' : 'map';
    }

    /** @return array{pages: int, areas: int, generatedAt: ?string, tokens: ?int, mode: string, promptVersion: int} situação para o painel */
    public function status(): array
    {
        $manifest = $this->manifest();
        $dates = collect($manifest)->except('_total')->pluck('generated_at')->filter()->sort()->values();

        return [
            'pages' => $this->pages()->count(),
            'areas' => count(self::AREAS),
            'generatedAt' => $dates->last(),
            'tokens' => isset($manifest['_total']['tokens']) ? (int) $manifest['_total']['tokens'] : null,
            'mode' => $this->mode(),
            'promptVersion' => self::PROMPT_VERSION,
        ];
    }

    // ---------------------------------------------------------------- geração

    /** @return list<string> arquivos de origem da área (existentes, em ordem) */
    public function sources(string $slug): array
    {
        $files = [];
        foreach (self::AREAS[$slug]['files'] ?? [] as $pattern) {
            foreach (glob("{$this->root}/{$pattern}") ?: [] as $file) {
                if (is_file($file) && ! preg_match('/\.(test|spec)\.tsx?$/', $file)) {
                    $files[] = Str::after($file, $this->root.'/');
                }
            }
        }

        return array_values(array_unique($files));
    }

    public function hash(string $slug): string
    {
        $parts = [self::PROMPT_VERSION];
        foreach ($this->sources($slug) as $file) {
            $parts[] = $file.':'.md5_file("{$this->root}/{$file}");
        }

        return md5(implode('|', $parts));
    }

    /** @return list<string> áreas sem página ou com o código mudado desde a última geração */
    public function stale(): array
    {
        $manifest = $this->manifest();

        return array_values(array_filter(array_keys(self::AREAS), fn ($slug) => ! is_file("{$this->dir}/{$slug}.md") || ($manifest[$slug]['hash'] ?? null) !== $this->hash($slug)));
    }

    /**
     * Gera as páginas pedidas (ou as desatualizadas) e mede o total em tokens. $log recebe o andamento.
     *
     * @param  list<string>|null  $only
     * @param  callable(string): void|null  $log
     * @return list<string> áreas geradas
     */
    public function build(AnthropicService $ai, ?array $only = null, bool $force = false, ?callable $log = null): array
    {
        if (! $ai->usable()) {
            throw new RuntimeException('Configure e ligue a integração com a Anthropic (Super Admin › Integrações) para gerar a referência do produto.');
        }
        if (! is_dir($this->root.'/frontend/apps/web/src') || ! is_dir($this->root.'/backend/app')) {
            throw new RuntimeException("Código do repositório não encontrado em {$this->root}: rode no checkout do repositório ou pelo executor de revisões.");
        }
        foreach ($only ?? [] as $slug) {
            if (! isset(self::AREAS[$slug])) {
                throw new RuntimeException("Área desconhecida: {$slug}. Áreas: ".implode(', ', array_keys(self::AREAS)).'.');
            }
        }
        $targets = $only ?: ($force ? array_keys(self::AREAS) : $this->stale());
        File::ensureDirectoryExists($this->dir);
        $done = [];
        foreach ($targets as $slug) {
            $log && $log("Gerando {$slug}…");
            [$summary, $markdown] = $this->parse($ai->complete($this->system(), $this->prompt($slug), 16000), self::AREAS[$slug]['title']);
            File::put("{$this->dir}/{$slug}.md", $markdown."\n");
            $manifest = $this->manifest();
            $manifest[$slug] = ['hash' => $this->hash($slug), 'summary' => $summary, 'generated_at' => now()->toIso8601String(), 'sources' => $this->sources($slug)];
            $this->writeManifest($manifest);
            $done[] = $slug;
        }
        if ($done) {
            $this->measure($ai, $log);
        }

        return $done;
    }

    /** Total da referência em tokens (count_tokens, sem custo), para decidir se vai inteira no prompt. */
    protected function measure(AnthropicService $ai, ?callable $log): void
    {
        $text = $this->pages()->map(static fn ($p) => (string) file_get_contents($p['path']))->implode("\n\n");
        try {
            $count = $ai->client(60)->beta->messages->countTokens(model: $ai->model(), messages: [['role' => 'user', 'content' => $text]]);
            $manifest = $this->manifest();
            $manifest['_total'] = ['tokens' => (int) $count->inputTokens, 'model' => $ai->model(), 'measured_at' => now()->toIso8601String()];
            $this->writeManifest($manifest);
            $log && $log('Referência com '.number_format((int) $count->inputTokens, 0, ',', '.').' tokens.');
        } catch (Throwable $e) {
            // Sem a medida (modo Claude Code sem chave de API): vale a estimativa por caracteres.
            $log && $log('Tamanho em tokens não medido: '.AnthropicService::explainApiError($e));
        }
    }

    protected function system(): string
    {
        return <<<'TXT'
Você escreve a referência interna do Orvya, um sistema brasileiro para escritórios de advocacia (processos, contatos, agenda e prazos, documentos, publicações, cálculos, financeiro, cobranças, portal do cliente e plano da assinatura). A referência é usada pelo assistente virtual que atende advogados e equipes pelo WhatsApp do suporte do Orvya. Você recebe o código de uma área do aplicativo e descreve, para um cliente, tudo o que ele vê e pode fazer ali.

Regras:
- Escreva em português do Brasil, para clientes: sem nomes de classes, arquivos, rotas, tabelas, variáveis, endpoints ou detalhes de implementação.
- Use os rótulos exatamente como aparecem na tela (menus, botões, campos, abas, avisos), em negrito com **.
- Cubra: para que serve, onde fica (caminho no menu), cada ação e campo, regras e limites (inclusive de plano e de permissão por perfil: coordenador, advogado autônomo, advogado supervisionado e colaborador; administrador do escritório), o que acontece depois de cada ação, mensagens de erro e de aviso com o texto exato e como resolver cada uma, e as dúvidas comuns.
- Descreva só o que o código mostra. Não invente funcionalidade, valor, prazo ou regra. Preços vêm do cadastro de planos: não cite valores.
- Nunca inclua segredos, chaves, tokens, endereços internos, detalhes de segurança que ajudem a burlar o sistema, nem telas exclusivas do Super Admin.
- Não descreva dados de clientes dos escritórios: o assistente nunca lê processos, contatos ou documentos; explique só como a pessoa encontra e usa cada coisa no aplicativo.

Formato da resposta: a primeira linha é "Resumo: " seguido de uma frase (até 160 caracteres) dizendo o que a página cobre; depois, a página em Markdown começando por "# " e o título da área, com seções curtas (##) e listas.
TXT;
    }

    protected function prompt(string $slug): string
    {
        $out = 'Área: '.self::AREAS[$slug]['title']."\n\nCódigo da área:\n";
        $total = 0;
        foreach ($this->sources($slug) as $file) {
            $content = Str::limit((string) file_get_contents("{$this->root}/{$file}"), self::MAX_FILE_CHARS, "\n[... arquivo cortado ...]");
            if ($total + strlen($content) > self::MAX_AREA_CHARS) {
                break;
            }
            $total += strlen($content);
            $out .= "\n===== {$file} =====\n{$content}\n";
        }

        return $out;
    }

    /** @return array{0: string, 1: string} resumo e Markdown */
    protected function parse(string $text, string $title): array
    {
        $text = trim($text);
        $summary = '';
        if (preg_match('/^Resumo:\s*(.+)$/m', $text, $m)) {
            $summary = Str::limit(trim($m[1]), 160, '');
            $text = trim(str_replace($m[0], '', $text));
        }
        if (! str_starts_with($text, '#')) {
            $text = "# {$title}\n\n{$text}";
        }

        return [$summary, $text];
    }

    /** @return array<string, array<string, mixed>> */
    public function manifest(): array
    {
        $data = json_decode((string) @file_get_contents("{$this->dir}/manifest.json"), true);

        return is_array($data) ? $data : [];
    }

    /** @param  array<string, mixed>  $manifest */
    protected function writeManifest(array $manifest): void
    {
        ksort($manifest);
        File::put("{$this->dir}/manifest.json", json_encode($manifest, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)."\n");
    }
}
