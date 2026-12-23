<?php

namespace App\Modules\Captain\Office;

use App\Core\Context\Ctx;
use App\Core\Shared\Validators;
use App\Models\Activity;
use App\Models\Consultation;
use App\Models\DebtCalculation;
use App\Models\Document;
use App\Models\FinancialEntry;
use App\Models\Matter;
use App\Models\MatterInstance;
use App\Models\OdsignEnvelope;
use App\Models\Publication;
use App\Modules\Activities\ActivityUtils;

/**
 * O que já foi dito numa conversa, conferido de novo antes de voltar ao modelo: desde então, o processo pode ter entrado
 * em segredo de justiça ou deixado de ser visível para a pessoa. Reconhece os registros pelo id (as consultas de cada
 * resposta o guardam) e os processos também pelo número CNJ.
 */
final class OfficeChatGuard
{
    /** O que o modelo lê no lugar da resposta que tratava de um item que não pode mais ver. */
    public const OMITTED = '[Conteúdo omitido: tratava de um item que está em segredo de justiça ou que esta pessoa não vê mais. Não comente o que havia aqui; se precisar, consulte de novo.]';

    /** @var array<string, true> ids e números CNJ que não podem voltar ao modelo */
    private array $closed;

    /**
     * @param  mixed  $data  tudo o que vai ser conferido (mensagens, passos, conversa com o modelo)
     * @param  list<string>  $tools  consultas que a pessoa não pode mais fazer
     */
    public function __construct(mixed $data, private array $tools = [])
    {
        $found = self::references($data);
        $this->closed = array_fill_keys([...self::closedIds($found['ids']), ...self::closedNumbers($found['cnjs'])], true);
    }

    /** O trecho cita um item fechado ou traz o resultado de uma consulta que a pessoa não pode mais fazer? */
    public function blocks(mixed $data): bool
    {
        if ($this->tools !== [] && self::uses($data, $this->tools)) {
            return true;
        }
        if ($this->closed === []) {
            return false;
        }
        $found = self::references($data);

        return array_intersect_key(array_fill_keys([...$found['ids'], ...$found['cnjs']], true), $this->closed) !== [];
    }

    /**
     * Os passos de uma resposta interrompida que ainda podem voltar. Com um deles fechado, o rascunho sai junto: ele foi
     * escrito com esse resultado.
     *
     * @param  list<array<string, mixed>>  $steps
     * @return list<array<string, mixed>>
     */
    public function steps(array $steps): array
    {
        $open = array_values(array_filter($steps, fn (array $e) => ! $this->blocks($e)));

        return count($open) === count($steps) ? $open : array_values(array_filter($open, static fn (array $e) => ! isset($e['draft'])));
    }

    /**
     * A conversa com o modelo parada à espera da confirmação: os textos e resultados fechados saem; os pedidos de
     * ferramenta ficam, porque cada um precisa do seu resultado. O que o Assistente escreveu depois de ler o item sai
     * também, e o raciocínio sai inteiro: a assinatura dele só vale com a conversa sem mudança.
     *
     * @param  list<array<string, mixed>>  $messages
     * @return list<array<string, mixed>>
     */
    public function transcript(array $messages): array
    {
        // O resultado nem sempre traz o id do item: ele está no pedido.
        $closed = [];
        foreach ($messages as $m) {
            foreach (is_array($m['content'] ?? null) ? $m['content'] : [] as $b) {
                if (is_array($b) && ($b['type'] ?? null) === 'tool_use' && $this->blocks($b)) {
                    $closed[(string) ($b['id'] ?? '')] = true;
                }
            }
        }

        $omitted = false;
        foreach ($messages as &$m) {
            $shut = false;
            $draft = $omitted && ($m['role'] ?? null) === 'assistant';
            if (is_string($m['content'] ?? null)) {
                if ($this->blocks($m['content'])) {
                    [$m['content'], $shut] = [self::OMITTED, true];
                }
            } else {
                $blocks = (array) ($m['content'] ?? []);
                foreach ($blocks as &$b) {
                    $type = is_array($b) ? ($b['type'] ?? null) : null;
                    if ($type === 'text' && ($draft || $this->blocks($b))) {
                        [$b, $shut] = [['type' => 'text', 'text' => self::OMITTED], true];
                    } elseif ($type === 'tool_result' && ($b['content'] ?? null) !== self::OMITTED && (isset($closed[$b['tool_use_id'] ?? '']) || $this->blocks($b))) {
                        [$b['content'], $omitted] = [self::OMITTED, true];
                    }
                }
                unset($b);
                $m['content'] = $blocks;
            }
            // O arquivo de um item citado vai ao lado do texto e não diz de quem é: sai junto com ele.
            if ($shut) {
                $omitted = true;
                unset($m['attachments']);
                if (is_array($m['content'])) {
                    $m['content'] = array_values(array_filter($m['content'], static fn ($b) => ! is_array($b) || ! in_array($b['type'] ?? null, ['document', 'image'], true)));
                }
            }
        }
        unset($m);
        if ($omitted) {
            foreach ($messages as &$m) {
                if (is_array($m['content'])) {
                    $m['content'] = array_values(array_filter($m['content'], static fn ($b) => ! is_array($b) || ! in_array($b['type'] ?? null, ['thinking', 'redacted_thinking'], true)));
                }
            }
            unset($m);
        }

        return $messages;
    }

    /** @param list<string> $tools */
    private static function uses(mixed $data, array $tools): bool
    {
        if (! is_array($data)) {
            return false;
        }
        if (is_string($data['name'] ?? null) && in_array($data['name'], $tools, true)) {
            return true;
        }
        foreach ($data as $value) {
            if (is_array($value) && self::uses($value, $tools)) {
                return true;
            }
        }

        return false;
    }

    /** @return array{ids: list<string>, cnjs: list<string>} */
    private static function references(mixed $data): array
    {
        $text = is_string($data) ? $data : (string) json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
        preg_match_all('/(?<![a-z0-9])c[a-z0-9]{24}(?![a-z0-9])/', $text, $ids);
        preg_match_all('/(?<!\d)\d{7}-?\d{2}\.?\d{4}\.?\d\.?\d{2}\.?\d{4}(?!\d)/', $text, $cnjs);

        return ['ids' => array_values(array_unique($ids[0])), 'cnjs' => array_values(array_unique(array_map(Validators::onlyDigits(...), $cnjs[0])))];
    }

    /**
     * O registro na lixeira não conta como fechado só por isso: a conversa em que ele foi excluído continua.
     *
     * @param  list<string>  $ids
     * @return list<string>
     */
    private static function closedIds(array $ids): array
    {
        $member = Ctx::member();
        if ($ids === [] || $member === null) {
            return [];
        }
        $matters = ActivityUtils::visibleMatterWhere($member);
        $byMatter = static fn ($q) => $q->whereNull('matterId')->orWhereHas('matter', $matters);
        $rules = [
            [Matter::class, $matters, static fn ($q) => $q->where('judicialSecrecy', false)],
            [Activity::class, ActivityUtils::visibleActivityWhere($member), OfficeSecrecy::openItems()],
            [Document::class, ActivityUtils::visibleDocumentWhere($member), OfficeSecrecy::openItems()],
            [Consultation::class, ActivityUtils::visibleConsultationWhere($member), OfficeSecrecy::openConsultations()],
            [DebtCalculation::class, $byMatter, OfficeSecrecy::open()],
            [Publication::class, null, OfficeSecrecy::openPublications()],
            [FinancialEntry::class, null, OfficeSecrecy::openEntries()],
            [OdsignEnvelope::class, ActivityUtils::visibleEnvelopeWhere($member), OfficeSecrecy::open()],
        ];
        $closed = [];
        foreach ($rules as [$model, $visible, $open]) {
            $all = $model::query()->whereIn('id', $ids);
            $known = (clone $all)->pluck('id')->all();
            if ($known === []) {
                continue;
            }
            array_push($closed, ...array_diff($known, (clone $all)->where($open)->pluck('id')->all()));
            if ($visible !== null) {
                $live = in_array($model, [Publication::class, DebtCalculation::class], true) ? (clone $all) : (clone $all)->whereNull('deletedAt');
                array_push($closed, ...array_diff((clone $live)->pluck('id')->all(), $live->where($visible)->pluck('id')->all()));
            }
        }

        return array_values(array_unique($closed));
    }

    /**
     * Só o segredo de justiça fecha pelo número: o de um processo restrito também aparece nas publicações, que a pessoa lê.
     *
     * @param  list<string>  $cnjs
     * @return list<string>
     */
    private static function closedNumbers(array $cnjs): array
    {
        if ($cnjs === []) {
            return [];
        }
        $secret = Matter::query()->whereIn('cnjNumber', $cnjs)->where('judicialSecrecy', true)->pluck('cnjNumber')->all();
        $instances = MatterInstance::query()->whereIn('matterId', OfficeSecrecy::matterIds())->whereNotNull('cnjNumber')
            ->whereIn('cnjNumber', [...$cnjs, ...array_map(Validators::formatCnj(...), $cnjs)])->pluck('cnjNumber')->map(Validators::onlyDigits(...))->all();

        return array_values(array_unique([...$secret, ...$instances]));
    }
}
