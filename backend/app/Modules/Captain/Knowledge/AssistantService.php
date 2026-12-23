<?php

namespace App\Modules\Captain\Knowledge;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Models\CaptainAssistant;
use App\Models\CaptainDocument;
use App\Models\CaptainResponse;
use App\Models\CaptainScenario;
use App\Modules\Captain\Office\OfficePolicy;

/**
 * Assistentes do Captain no escritório e os cenários de cada um, como no Captain do Chatwoot: o assistente guarda o
 * nome, a descrição, as instruções próprias, as diretrizes de resposta e os limites; o cenário é uma situação
 * reconhecível com a instrução de como conduzi-la.
 *
 * Todo escritório tem um assistente padrão: {@see ensureDefault()} o cria na primeira vez que a base de conhecimento é
 * aberta, para que nunca exista documento sem assistente.
 */
class AssistantService
{
    public const MAX_GUIDELINES = 20;

    public const DEFAULT_NAME = 'Assistente do escritório';

    public function __construct(private AuditService $audit, private OfficePolicy $policy) {}

    /** O assistente padrão do escritório, criado na primeira chamada. */
    public function ensureDefault(): CaptainAssistant
    {
        $existing = CaptainAssistant::query()->where('isDefault', true)->first();
        if ($existing !== null) {
            return $existing;
        }

        return CaptainAssistant::query()->create([
            'tenantId' => Ctx::tenantId(),
            'name' => self::DEFAULT_NAME,
            'description' => 'Responde com o que está na base de conhecimento do escritório.',
            'isDefault' => true,
            'createdById' => Ctx::userId(),
        ]);
    }

    public function find(string $id): CaptainAssistant
    {
        return CaptainAssistant::query()->where('id', $id)->first()
            ?? throw Errors::notFound('Assistente não encontrado.');
    }

    /** Os assistentes do escritório, com o que cada um já sabe, e quantos o plano permite. @return array<string, mixed> */
    public function list(): array
    {
        $this->ensureDefault();
        $assistants = CaptainAssistant::query()->orderByDesc('isDefault')->orderBy('name')->get();
        $ids = $assistants->pluck('id')->all();
        $documents = CaptainDocument::query()->whereIn('assistantId', $ids)
            ->selectRaw('"assistantId", count(*) as n')->groupBy('assistantId')->pluck('n', 'assistantId')->all();
        $approved = CaptainResponse::query()->whereIn('assistantId', $ids)->where('status', 'APPROVED')
            ->selectRaw('"assistantId", count(*) as n')->groupBy('assistantId')->pluck('n', 'assistantId')->all();
        $pending = CaptainResponse::query()->whereIn('assistantId', $ids)->where('status', 'PENDING')
            ->selectRaw('"assistantId", count(*) as n')->groupBy('assistantId')->pluck('n', 'assistantId')->all();

        return [
            'items' => $assistants->map(static fn (CaptainAssistant $a) => [
                ...self::view($a),
                'documents' => (int) ($documents[$a->id] ?? 0),
                'approvedResponses' => (int) ($approved[$a->id] ?? 0),
                'pendingResponses' => (int) ($pending[$a->id] ?? 0),
            ])->all(),
            'limit' => $this->policy->assistantLimit(OfficePolicy::planOf(Ctx::tenantId())),
        ];
    }

    /** @return array<string, mixed> */
    public static function view(CaptainAssistant $a): array
    {
        return [
            'id' => $a->id,
            'name' => $a->name,
            'description' => $a->description,
            'instructions' => $a->instructions,
            'responseGuidelines' => is_array($a->responseGuidelines) ? array_values($a->responseGuidelines) : [],
            'guardrails' => is_array($a->guardrails) ? array_values($a->guardrails) : [],
            'enabled' => $a->enabled,
            'isDefault' => $a->isDefault,
            'createdAt' => $a->createdAt?->toIso8601String(),
        ];
    }

    /** @param array<string, mixed> $input */
    public function create(array $input): array
    {
        $this->assertAssistantLimit();
        $name = trim((string) $input['name']);
        $this->assertNameFree($name, null);
        $a = CaptainAssistant::query()->create([
            'tenantId' => Ctx::tenantId(),
            'name' => $name,
            'description' => trim((string) ($input['description'] ?? '')),
            'instructions' => trim((string) ($input['instructions'] ?? '')),
            'responseGuidelines' => self::texts($input['responseGuidelines'] ?? []),
            'guardrails' => self::texts($input['guardrails'] ?? []),
            'enabled' => ($input['enabled'] ?? true) !== false,
            'isDefault' => CaptainAssistant::query()->where('isDefault', true)->doesntExist(),
            'createdById' => Ctx::userId(),
        ]);
        $this->audit->log(['action' => 'captain.assistant.create', 'entity' => 'CaptainAssistant', 'entityId' => $a->id, 'after' => ['name' => $a->name]]);

        return self::view($a);
    }

    /** @param array<string, mixed> $input */
    public function update(string $id, array $input): array
    {
        $a = $this->find($id);
        $patch = [];
        if (isset($input['name'])) {
            $name = trim((string) $input['name']);
            $this->assertNameFree($name, $a->id);
            $patch['name'] = $name;
        }
        foreach (['description', 'instructions'] as $field) {
            if (isset($input[$field])) {
                $patch[$field] = trim((string) $input[$field]);
            }
        }
        foreach (['responseGuidelines', 'guardrails'] as $field) {
            if (isset($input[$field])) {
                $patch[$field] = self::texts($input[$field]);
            }
        }
        if (isset($input['enabled'])) {
            $patch['enabled'] = $input['enabled'] !== false;
        }
        if ($patch !== []) {
            $a->update($patch);
            $this->audit->log(['action' => 'captain.assistant.update', 'entity' => 'CaptainAssistant', 'entityId' => $a->id, 'after' => array_keys($patch)]);
        }

        return self::view($a->refresh());
    }

    public function delete(string $id): void
    {
        $a = $this->find($id);
        if ($a->isDefault) {
            throw Errors::rule('CAPTAIN_ASSISTANT_DEFAULT', 'Este é o assistente padrão do escritório: escolha outro como padrão antes de excluí-lo.');
        }
        // Os documentos, as FAQs e os cenários saem junto (ON DELETE CASCADE).
        $a->delete();
        $this->audit->log(['action' => 'captain.assistant.delete', 'entity' => 'CaptainAssistant', 'entityId' => $id, 'before' => ['name' => $a->name]]);
    }

    public function setDefault(string $id): array
    {
        $a = $this->find($id);
        if ($a->isDefault) {
            return self::view($a);
        }
        // O índice único parcial exige tirar o atual antes de pôr o novo.
        CaptainAssistant::query()->where('isDefault', true)->update(['isDefault' => false]);
        $a->update(['isDefault' => true, 'enabled' => true]);
        $this->audit->log(['action' => 'captain.assistant.default', 'entity' => 'CaptainAssistant', 'entityId' => $a->id]);

        return self::view($a->refresh());
    }

    /** @return list<array<string, mixed>> */
    public function scenarios(string $assistantId): array
    {
        $this->find($assistantId);

        return CaptainScenario::query()->where('assistantId', $assistantId)->orderBy('title')->get()
            ->map(static fn (CaptainScenario $s) => self::scenarioView($s))->all();
    }

    /** @return array<string, mixed> */
    public static function scenarioView(CaptainScenario $s): array
    {
        return [
            'id' => $s->id,
            'assistantId' => $s->assistantId,
            'title' => $s->title,
            'description' => $s->description,
            'instruction' => $s->instruction,
            'enabled' => $s->enabled,
        ];
    }

    /** @param array<string, mixed> $input */
    public function createScenario(string $assistantId, array $input): array
    {
        $this->find($assistantId);
        $s = CaptainScenario::query()->create([
            'tenantId' => Ctx::tenantId(),
            'assistantId' => $assistantId,
            'title' => trim((string) $input['title']),
            'description' => trim((string) ($input['description'] ?? '')),
            'instruction' => trim((string) $input['instruction']),
            'enabled' => ($input['enabled'] ?? true) !== false,
        ]);
        $this->audit->log(['action' => 'captain.scenario.create', 'entity' => 'CaptainScenario', 'entityId' => $s->id, 'after' => ['title' => $s->title]]);

        return self::scenarioView($s);
    }

    /** @param array<string, mixed> $input */
    public function updateScenario(string $id, array $input): array
    {
        $s = CaptainScenario::query()->where('id', $id)->first() ?? throw Errors::notFound('Cenário não encontrado.');
        $patch = [];
        foreach (['title', 'description', 'instruction'] as $field) {
            if (isset($input[$field])) {
                $patch[$field] = trim((string) $input[$field]);
            }
        }
        if (isset($input['enabled'])) {
            $patch['enabled'] = $input['enabled'] !== false;
        }
        if ($patch !== []) {
            $s->update($patch);
            $this->audit->log(['action' => 'captain.scenario.update', 'entity' => 'CaptainScenario', 'entityId' => $s->id, 'after' => array_keys($patch)]);
        }

        return self::scenarioView($s->refresh());
    }

    public function deleteScenario(string $id): void
    {
        $s = CaptainScenario::query()->where('id', $id)->first() ?? throw Errors::notFound('Cenário não encontrado.');
        $s->delete();
        $this->audit->log(['action' => 'captain.scenario.delete', 'entity' => 'CaptainScenario', 'entityId' => $id, 'before' => ['title' => $s->title]]);
    }

    /**
     * O que o assistente acrescenta às instruções do Assistente: a base de conhecimento, quando ela tem resposta aprovada
     * (`$knowledge`), e o que o escritório escreveu (instruções próprias, diretrizes de resposta, limites e cenários
     * ligados), que vale sempre (desde 10/12/2026; antes, só entrava com a base). Vai para o fim do prompt, depois das
     * instruções fixas e, no chat, das regras do chat. Vazio quando não há nada a acrescentar.
     */
    public function promptText(CaptainAssistant $a, bool $knowledge = true): string
    {
        $lines = [];
        if ($knowledge) {
            $lines[] = '## Base de conhecimento do escritório';
            $lines[] = 'O escritório mantém uma base de conhecimento («'.$a->name.'»). Para dúvida sobre procedimento interno, orientação ao cliente ou assunto que não esteja nos processos, nas atividades nem no financeiro, consulte buscar_na_base antes de responder. Se a base não tiver a resposta, diga que não encontrou.';
            if (trim((string) $a->description) !== '') {
                $lines[] = 'O que ela cobre: '.trim((string) $a->description);
            }
        }

        $own = [];
        if (trim((string) $a->instructions) !== '') {
            $own[] = "\n### Instruções\n".trim((string) $a->instructions);
        }
        $guidelines = self::texts($a->responseGuidelines);
        if ($guidelines !== []) {
            $own[] = "\n### Como responder\n".self::bullets($guidelines);
        }
        $guardrails = self::texts($a->guardrails);
        if ($guardrails !== []) {
            $own[] = "\n### Limites (não faça)\n".self::bullets($guardrails);
        }
        $scenarios = CaptainScenario::query()->where('assistantId', $a->id)->where('enabled', true)->orderBy('title')->get();
        if ($scenarios->isNotEmpty()) {
            $parts = $scenarios->map(static function (CaptainScenario $s) {
                $description = trim($s->description) !== '' ? ' ('.trim($s->description).')' : '';

                return '- **'.$s->title.'**'.$description.': '.trim($s->instruction);
            })->all();
            $own[] = "\n### Situações conhecidas\n".implode("\n", $parts);
        }
        if ($own !== []) {
            if ($lines !== []) {
                $lines[] = '';
            }
            $lines[] = '## Orientações do escritório («'.$a->name.'»)';
            $lines[] = 'Escritas pelo próprio escritório: siga-as sempre. Em tom e formato, valem sobre as regras gerais acima; não dispensam as regras sobre dados, ferramentas e confirmações.';
            array_push($lines, ...$own);
        }

        return implode("\n", $lines);
    }

    /** @param list<string> $items */
    private static function bullets(array $items): string
    {
        return implode("\n", array_map(static fn (string $item) => '- '.$item, $items));
    }

    /** @param mixed $value @return list<string> */
    private static function texts(mixed $value): array
    {
        if (! is_array($value)) {
            return [];
        }
        $out = [];
        foreach ($value as $item) {
            $text = is_string($item) ? trim($item) : '';
            if ($text !== '') {
                $out[] = mb_substr($text, 0, 500);
            }
            if (count($out) >= self::MAX_GUIDELINES) {
                break;
            }
        }

        return $out;
    }

    private function assertNameFree(string $name, ?string $exceptId): void
    {
        $q = CaptainAssistant::query()->whereRaw('lower("name") = ?', [mb_strtolower($name)]);
        if ($exceptId !== null) {
            $q->where('id', '!=', $exceptId);
        }
        if ($q->exists()) {
            throw Errors::field('name', 'Já existe um assistente com este nome.');
        }
    }

    private function assertAssistantLimit(): void
    {
        $limit = $this->policy->assistantLimit(OfficePolicy::planOf(Ctx::tenantId()));
        if (CaptainAssistant::query()->count() >= $limit) {
            throw Errors::planLimit('O plano permite '.($limit === 1 ? '1 assistente.' : "$limit assistentes."));
        }
    }
}
