<?php

namespace App\Modules\Marketing;

use App\Core\Context\Ctx;
use App\Core\Database\Cuid;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Models\Coupon;
use App\Models\Partner;
use App\Models\TenantAttribution;
use Illuminate\Support\Carbon;

/**
 * Convênios (CAA, subseção da OAB ou outra entidade): o código que identifica quem chegou pelo convênio (`?parceiro=`
 * e a página /convenios/{codigo}), o cupom aplicado sozinho no checkout, o contato e as condições aprovadas pelo dono.
 * O resultado de cada convênio (cadastros, testes, ativações, pagantes e receita mensal) está no relatório de
 * aquisição agrupado por convênio, contado no pagamento.
 */
class PartnersService
{
    public function __construct(private AuditService $audit) {}

    /** @return list<array<string, mixed>> */
    public function list(): array
    {
        return Partner::admin()->orderBy('name')->get()->map(static fn (Partner $p) => self::view($p))->all();
    }

    /** @return array<string, mixed> */
    private static function view(Partner $p): array
    {
        return [
            'id' => $p->id, 'code' => $p->code, 'name' => $p->name, 'kind' => $p->kind, 'couponCode' => $p->couponCode,
            'contactName' => $p->contactName, 'contactEmail' => $p->contactEmail, 'contactPhone' => $p->contactPhone,
            'conditions' => $p->conditions, 'isActive' => $p->isActive, 'createdAt' => $p->createdAt?->utc()->format('Y-m-d\TH:i:s.v\Z'),
        ];
    }

    /** @param array<string, mixed> $input  Schemas::partner() */
    public function save(?string $id, array $input): array
    {
        if (! empty($input['couponCode']) && ! Coupon::admin()->where('code', $input['couponCode'])->exists()) {
            throw Errors::field('couponCode', 'Cupom não encontrado. Crie o cupom em Planos › Cupons antes de ligá-lo ao convênio.');
        }
        $duplicate = Partner::admin()->where('code', $input['code'])->when($id, static fn ($q) => $q->where('id', '!=', $id))->exists();
        if ($duplicate) {
            throw Errors::field('code', 'Já existe um convênio com este código.');
        }
        $data = [
            'code' => $input['code'], 'name' => $input['name'], 'kind' => $input['kind'], 'couponCode' => $input['couponCode'] ?: null,
            'contactName' => $input['contactName'] ?: null, 'contactEmail' => $input['contactEmail'] ?: null, 'contactPhone' => $input['contactPhone'] ?: null,
            'conditions' => $input['conditions'] ?: null, 'isActive' => (bool) $input['isActive'], 'updatedAt' => Carbon::now(),
        ];
        if ($id) {
            $before = Partner::admin()->find($id);
            if (! $before) {
                throw Errors::notFound('Convênio não encontrado.');
            }
            Partner::admin()->where('id', $id)->update($data);
            $after = Partner::admin()->findOrFail($id);
            $this->audit->log(['action' => 'partner.update', 'entity' => 'Partner', 'entityId' => $id, 'before' => self::view($before), 'after' => self::view($after)]);

            return self::view($after);
        }
        $p = Partner::admin()->create($data + ['id' => Cuid::generate(), 'createdById' => Ctx::userId()]);
        $this->audit->log(['action' => 'partner.create', 'entity' => 'Partner', 'entityId' => $p->id, 'after' => self::view($p)]);

        return self::view($p);
    }

    /**
     * Cupom que o checkout aplica sozinho para o escritório: o `cupom` que veio no link do cadastro ou, sem ele, o cupom
     * do convênio pelo qual o escritório chegou (se o convênio estiver ativo).
     */
    public function suggestedCoupon(string $tenantId): ?string
    {
        $a = TenantAttribution::admin()->where('tenantId', $tenantId)->first(['couponCode', 'partnerCode']);
        if (! $a) {
            return null;
        }
        if ($a->couponCode) {
            return $a->couponCode;
        }

        return $a->partnerCode ? Partner::admin()->where('code', $a->partnerCode)->where('isActive', true)->value('couponCode') : null;
    }
}
