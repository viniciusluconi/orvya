<?php

namespace App\Modules\Captain\LegalBase;

use App\Core\Context\Ctx;
use App\Core\Database\Cuid;
use App\Core\Errors\Errors;
use App\Core\Http\UploadFile;
use App\Core\Services\AuditService;
use App\Models\LegalKnowledgeSection;
use App\Models\LegalKnowledgeVersion;
use App\Modules\Captain\Office\OfficeChat;
use App\Modules\Captain\Office\OfficePolicy;
use App\Modules\Captain\Office\OfficeTasks;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * Super Admin › Assistente › Base jurídica: as versões da base comum a todos os escritórios, o envio de um .md novo
 * (pré-visualização antes de salvar), a ativação, a volta para a versão anterior e quanto da base vai em cada pergunta.
 *
 * Grava pelo orvya_admin. Uma versão enviada não muda: para corrigir, envia-se outra.
 */
class LegalBaseAdmin
{
    public const MAX_BYTES = 2 * 1024 * 1024;

    private const FIELDS = ['id', 'version', 'label', 'baseDate', 'isActive', 'fileName', 'sectionCount', 'verifyCount', 'verifySections', 'tokens', 'coreTokens', 'warnings', 'activatedAt', 'createdAt'];

    public function __construct(private OfficePolicy $policy, private AuditService $audit, private LegalBaseService $legal) {}

    /** @return array<string, mixed> */
    private static function versionView(LegalKnowledgeVersion $v): array
    {
        return [
            'id' => $v->id, 'version' => $v->version, 'label' => $v->label, 'baseDate' => Carbon::parse($v->baseDate)->format('Y-m-d'),
            'isActive' => $v->isActive, 'fileName' => $v->fileName, 'sectionCount' => $v->sectionCount, 'verifyCount' => $v->verifyCount,
            'verifySections' => $v->verifySections, 'tokens' => $v->tokens, 'coreTokens' => $v->coreTokens,
            'warnings' => is_array($v->warnings) ? array_values($v->warnings) : [],
            'activatedAt' => $v->activatedAt?->toIso8601String(), 'createdAt' => $v->createdAt->toIso8601String(),
        ];
    }

    /** @return array<string, mixed> */
    public function view(): array
    {
        $versions = LegalKnowledgeVersion::admin()->orderByDesc('version')->get(self::FIELDS);

        $left = $this->leftOut($versions->pluck('id')->all());

        return [
            'versions' => $versions->map(static fn (LegalKnowledgeVersion $v) => self::versionView($v) + ['leftOut' => $left[$v->id] ?? []])->values()->all(),
            'settings' => $this->policy->legalBase(),
            'defaults' => OfficePolicy::DEFAULT_LEGAL_BASE,
        ];
    }

    /**
     * O que cada uso do Assistente deixaria de levar em cada versão, com os orçamentos atuais: as seções que ele fixa e que
     * não cabem ({@see LegalBaseService::search()} pula o trecho maior que o espaço que resta), e o orçamento em que caberiam.
     *
     * @param  list<string>  $versionIds
     * @return array<string, list<array{use: string, setting: string, budget: int, needed: int, sections: list<string>}>>
     */
    private function leftOut(array $versionIds): array
    {
        $cfg = $this->policy->legalBase();
        $uses = [['Triagem de publicações (automática e pelo botão)', 'triageBudget', OfficeTasks::LEGAL_PINS]];
        foreach (OfficeChat::LEGAL_PINS as $skill => $pins) {
            $uses[] = ['Conversa: '.OfficeChat::SKILLS[$skill]['label'], 'budget', $pins];
        }
        if (! $cfg['deepFull']) {
            $uses[] = ['Análise profunda', 'deepBudget', OfficeChat::DEEP_PINS];
        }
        $rows = LegalKnowledgeSection::admin()->whereIn('versionId', $versionIds)->where('isCore', false)
            ->whereIn('number', array_values(array_unique(array_merge(...array_column($uses, 2)))))->get(['versionId', 'number', 'title', 'tokens'])->groupBy('versionId');
        $out = [];
        foreach ($rows as $versionId => $sections) {
            $byNumber = $sections->keyBy('number');
            foreach ($uses as [$use, $setting, $pins]) {
                $left = $cfg[$setting];
                $needed = 0;
                $missing = [];
                foreach ($pins as $number) {
                    $s = $byNumber[$number] ?? null;
                    if ($s === null) {
                        continue;
                    }
                    $needed += $s->tokens;
                    if ($s->tokens > $left) {
                        $missing[] = trim($s->number.' '.$s->title);

                        continue;
                    }
                    $left -= $s->tokens;
                }
                if ($missing !== []) {
                    $out[$versionId][] = ['use' => $use, 'setting' => $setting, 'budget' => $cfg[$setting], 'needed' => $needed, 'sections' => $missing];
                }
            }
        }

        return $out;
    }

    /**
     * Os trechos de uma versão, com o começo do texto (o texto inteiro vem em {@see section()}).
     *
     * @return array<string, mixed>
     */
    public function sections(string $versionId): array
    {
        $v = LegalKnowledgeVersion::admin()->find($versionId, self::FIELDS) ?? throw Errors::notFound('Versão não encontrada.');
        $rows = LegalKnowledgeSection::admin()->where('versionId', $v->id)->orderBy('position')
            ->get(['id', 'position', 'partNumber', 'partTitle', 'number', 'title', 'content', 'verifyCount', 'isCore', 'tokens']);

        return [
            'version' => self::versionView($v),
            'sections' => $rows->map(static fn (LegalKnowledgeSection $s) => [
                'id' => $s->id, 'position' => $s->position, 'partNumber' => $s->partNumber, 'partTitle' => $s->partTitle, 'number' => $s->number,
                'title' => $s->title, 'verifyCount' => $s->verifyCount, 'isCore' => $s->isCore, 'tokens' => $s->tokens, 'excerpt' => self::excerpt($s->content),
            ])->values()->all(),
        ];
    }

    /** @return array<string, mixed> */
    public function section(string $id): array
    {
        $s = LegalKnowledgeSection::admin()->find($id, ['id', 'number', 'title', 'content', 'verifyCount', 'isCore', 'tokens']) ?? throw Errors::notFound('Trecho não encontrado.');

        return ['id' => $s->id, 'number' => $s->number, 'title' => $s->title, 'content' => $s->content, 'verifyCount' => $s->verifyCount, 'isCore' => $s->isCore, 'tokens' => $s->tokens];
    }

    private static function excerpt(string $content): string
    {
        $body = trim((string) preg_replace('/^#+[^\n]*\n/u', '', $content, 1));

        return mb_substr((string) preg_replace('/\s+/u', ' ', $body), 0, 220);
    }

    /**
     * Lê e confere o arquivo: .md em UTF-8, até 2 MB, com as Partes 0 e 1 e a data da base (do quadro do cabeçalho ou
     * informada no envio).
     *
     * @return array{source: string, parsed: array{label: string|null, baseDate: string|null, sections: list<array<string, mixed>>}, baseDate: string, warnings: list<string>}
     */
    private function read(?UploadFile $file, ?string $baseDate): array
    {
        if ($file === null) {
            throw Errors::field('file', 'Escolha o arquivo .md da base.');
        }
        if (! preg_match('/\.(md|markdown)$/iu', $file->originalname)) {
            throw Errors::field('file', 'Envie um arquivo .md.');
        }
        if ($file->size > self::MAX_BYTES) {
            throw Errors::field('file', 'O arquivo deve ter no máximo 2 MB.');
        }
        $source = $file->buffer;
        if (! mb_check_encoding($source, 'UTF-8')) {
            throw Errors::field('file', 'O arquivo precisa estar em UTF-8.');
        }
        $parsed = LegalBaseParser::parse($source);
        $sections = $parsed['sections'];
        if (count($sections) < 5) {
            throw Errors::field('file', 'Não achei os títulos "##" que dividem a base em trechos.');
        }
        $parts = array_unique(array_column($sections, 'partNumber'));
        if (! in_array('0', $parts, true) || ! in_array('1', $parts, true)) {
            throw Errors::field('file', 'A base precisa ter a Parte 0 e a Parte 1 ("# PARTE 0 — ..." e "# PARTE 1 — ...").');
        }
        $date = $baseDate !== null && $baseDate !== '' ? $baseDate : $parsed['baseDate'];
        if ($date === null || preg_match('/^\d{4}-\d{2}-\d{2}$/', $date) !== 1) {
            throw Errors::field('baseDate', 'Informe a data da base (não está no quadro "Versão" do arquivo).');
        }

        return ['source' => $source, 'parsed' => $parsed, 'baseDate' => $date, 'warnings' => LegalBaseParser::warnings($sections)];
    }

    /**
     * Pré-visualização do arquivo, sem salvar.
     *
     * @return array<string, mixed>
     */
    public function preview(?UploadFile $file, ?string $baseDate): array
    {
        $r = $this->read($file, $baseDate);
        $sections = $r['parsed']['sections'];
        $same = LegalKnowledgeVersion::admin()->where('sha256', hash('sha256', $r['source']))->value('version');

        return [
            'fileName' => $file?->originalname,
            'label' => $r['parsed']['label'],
            'baseDate' => $r['baseDate'],
            'sectionCount' => count($sections),
            'verifyCount' => array_sum(array_column($sections, 'verifyCount')),
            'verifySections' => count(array_filter($sections, static fn (array $s) => $s['verifyCount'] > 0)),
            'tokens' => array_sum(array_column($sections, 'tokens')),
            'coreTokens' => array_sum(array_map(static fn (array $s) => $s['isCore'] ? $s['tokens'] : 0, $sections)),
            'warnings' => $r['warnings'],
            'sameAsVersion' => $same,
            'sections' => array_map(static fn (array $s) => [
                'position' => $s['position'], 'partNumber' => $s['partNumber'], 'number' => $s['number'], 'title' => $s['title'],
                'verifyCount' => $s['verifyCount'], 'isCore' => $s['isCore'], 'tokens' => $s['tokens'], 'excerpt' => self::excerpt($s['content']),
            ], $sections),
        ];
    }

    /**
     * Salva o arquivo como versão nova, sem ativar.
     *
     * @return array<string, mixed>
     */
    public function upload(?UploadFile $file, ?string $baseDate): array
    {
        $r = $this->read($file, $baseDate);
        $sha = hash('sha256', $r['source']);
        $same = LegalKnowledgeVersion::admin()->where('sha256', $sha)->value('version');
        if ($same !== null) {
            throw Errors::rule('LEGAL_BASE_DUPLICATE', 'Este arquivo já foi enviado: é a versão '.$same.'.');
        }
        $sections = $r['parsed']['sections'];
        $id = Cuid::generate();
        DB::connection('admin')->transaction(function () use ($id, $r, $file, $sha, $sections) {
            // O PostgreSQL não aceita FOR UPDATE com max(): a trava faz dois envios ao mesmo tempo receberem números diferentes.
            DB::connection('admin')->statement("SELECT pg_advisory_xact_lock(hashtextextended('captain-legal-base-version', 0))");
            $next = ((int) LegalKnowledgeVersion::admin()->max('version')) + 1;
            LegalKnowledgeVersion::admin()->create([
                'id' => $id, 'version' => $next, 'label' => $r['parsed']['label'], 'baseDate' => $r['baseDate'], 'isActive' => false,
                'fileName' => mb_substr((string) $file?->originalname, 0, 200), 'sha256' => $sha, 'source' => $r['source'],
                'sectionCount' => count($sections), 'verifyCount' => array_sum(array_column($sections, 'verifyCount')),
                'verifySections' => count(array_filter($sections, static fn (array $s) => $s['verifyCount'] > 0)),
                'tokens' => array_sum(array_column($sections, 'tokens')),
                'coreTokens' => array_sum(array_map(static fn (array $s) => $s['isCore'] ? $s['tokens'] : 0, $sections)),
                'warnings' => $r['warnings'], 'createdById' => Ctx::userId(),
            ]);
            foreach (array_chunk($sections, 50) as $chunk) {
                LegalKnowledgeSection::admin()->insert(array_map(static fn (array $s) => [
                    'id' => Cuid::generate(), 'versionId' => $id, 'position' => $s['position'], 'partNumber' => $s['partNumber'], 'partTitle' => $s['partTitle'],
                    'number' => $s['number'], 'title' => $s['title'], 'content' => $s['content'], 'verifyCount' => $s['verifyCount'], 'isCore' => $s['isCore'], 'tokens' => $s['tokens'],
                ], $chunk));
            }
        });
        $v = LegalKnowledgeVersion::admin()->findOrFail($id, self::FIELDS);
        $this->audit->log(['action' => 'captain.legal_base.upload', 'entity' => 'LegalKnowledgeVersion', 'entityId' => $id, 'tenantId' => null, 'after' => ['versao' => $v->version, 'trechos' => $v->sectionCount]]);

        return ['version' => self::versionView($v)];
    }

    /** Ativa uma versão (a anterior deixa de valer na próxima pergunta). @return array<string, mixed> */
    public function activate(string $id): array
    {
        $v = LegalKnowledgeVersion::admin()->find($id, ['id', 'version', 'isActive']) ?? throw Errors::notFound('Versão não encontrada.');
        $before = LegalKnowledgeVersion::admin()->where('isActive', true)->value('version');
        DB::connection('admin')->transaction(static function () use ($v) {
            LegalKnowledgeVersion::admin()->where('isActive', true)->where('id', '<>', $v->id)->update(['isActive' => false, 'updatedAt' => now()]);
            LegalKnowledgeVersion::admin()->where('id', $v->id)->update(['isActive' => true, 'activatedAt' => now(), 'updatedAt' => now()]);
        });
        $this->legal->forget();
        $this->audit->log(['action' => 'captain.legal_base.activate', 'entity' => 'LegalKnowledgeVersion', 'entityId' => $v->id, 'tenantId' => null, 'before' => ['versao' => $before], 'after' => ['versao' => $v->version]]);

        return $this->view();
    }

    /** Volta para a versão anterior à ativa (a de número menor mais recente). @return array<string, mixed> */
    public function rollback(): array
    {
        $active = LegalKnowledgeVersion::admin()->where('isActive', true)->value('version');
        if ($active === null) {
            throw Errors::rule('LEGAL_BASE_NO_ACTIVE', 'Nenhuma versão está ativa.');
        }
        $previous = LegalKnowledgeVersion::admin()->where('version', '<', $active)->orderByDesc('version')->value('id');
        if ($previous === null) {
            throw Errors::rule('LEGAL_BASE_NO_PREVIOUS', 'Não há versão anterior à '.$active.'.');
        }

        return $this->activate((string) $previous);
    }

    /** @param array{budget?: int, deepBudget?: int, deepFull?: bool, triageBudget?: int} $input @return array<string, mixed> */
    public function saveSettings(array $input): array
    {
        $before = $this->policy->legalBase();
        $this->policy->saveLegalBase($input, Ctx::userId());
        $this->audit->log(['action' => 'captain.legal_base.settings', 'entity' => 'GlobalSetting', 'entityId' => OfficePolicy::KEY, 'tenantId' => null, 'before' => $before, 'after' => $this->policy->legalBase()]);

        return $this->view();
    }
}
