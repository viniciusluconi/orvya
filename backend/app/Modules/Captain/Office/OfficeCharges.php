<?php

namespace App\Modules\Captain\Office;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Http\Controller;
use App\Core\Http\Http;
use App\Core\Services\FeatureAccess;
use App\Core\Shared\Money;
use App\Core\Support\Js;
use App\Models\CaptainRun;
use App\Models\CaptainToolCall;
use App\Models\Contact;
use App\Models\FinancialAccount;
use App\Models\FinancialEntry;
use App\Modules\Asaas\Schemas as ChargeSchemas;
use App\Modules\Asaas\TenantChargeAccount;
use App\Modules\Asaas\TenantChargeFormat;
use App\Modules\Asaas\TenantChargeProviderData;
use App\Modules\Asaas\TenantChargeRules;
use App\Modules\Asaas\TenantChargesService;
use App\Modules\Asaas\TenantChargeViews;
use App\Modules\Asaas\TenantChargeWrites;
use App\Modules\Charges\ChargeGatewayUtils;
use App\Modules\Charges\ChargeProviderRegistry;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;
use Throwable;

/**
 * Cobranças no Assistente (Cobranças, /app/charges): consultar, emitir (boleto, Pix, cartão, link e carnê), alterar,
 * remover, cancelar carnê, dar baixa, reenviar, anotar, vincular a contato ou lançamento, emitir NFS-e e entregar no chat
 * o PDF dos boletos ou do carnê.
 *
 * Tudo passa pelo {@see TenantChargesService}, o mesmo serviço da tela: as regras do provedor da conta (Asaas ou Efí),
 * o cache, a auditoria e o vínculo com lançamentos valem iguais. As consultas rodam direto; as alterações seguem o
 * fluxo de {@see OfficeWrites}: `prepare` confere sem gravar e monta o cartão, `apply` grava depois do OK da pessoa.
 * Só aparece para quem tem acesso ao Financeiro, com o módulo ligado no plano.
 *
 * Carnê: na Efí é a forma CARNET com parcelas; no Asaas, o boleto parcelado (as parcelas saem juntas, como carnê).
 */
final class OfficeCharges
{
    public const READ_TOOLS = [
        'contas_de_cobranca', 'resumo_cobrancas', 'buscar_cobrancas', 'ver_cobranca', 'cobrancas_do_contato',
        'baixar_boletos', 'sincronizar_cobrancas', 'buscar_servicos_municipais',
    ];

    public const WRITE_TOOLS = [
        'criar_cobranca', 'editar_cobranca', 'excluir_cobranca', 'marcar_cobranca_paga', 'reenviar_cobranca',
        'anotar_cobranca', 'vincular_contato_cobranca', 'vincular_lancamento_cobranca', 'emitir_nota_fiscal',
    ];

    public const READ_LABELS = [
        'contas_de_cobranca' => 'Vendo as contas de cobrança', 'resumo_cobrancas' => 'Consultando as cobranças', 'buscar_cobrancas' => 'Buscando cobranças',
        'ver_cobranca' => 'Lendo a cobrança', 'cobrancas_do_contato' => 'Buscando as cobranças do contato', 'baixar_boletos' => 'Gerando o PDF dos boletos',
        'sincronizar_cobrancas' => 'Sincronizando com o provedor', 'buscar_servicos_municipais' => 'Buscando o serviço municipal',
    ];

    public const WRITE_LABELS = [
        'criar_cobranca' => 'Preparando a cobrança', 'editar_cobranca' => 'Preparando a alteração', 'excluir_cobranca' => 'Preparando a remoção',
        'marcar_cobranca_paga' => 'Preparando a baixa', 'reenviar_cobranca' => 'Preparando o reenvio', 'anotar_cobranca' => 'Preparando a anotação',
        'vincular_contato_cobranca' => 'Preparando o vínculo', 'vincular_lancamento_cobranca' => 'Preparando o vínculo', 'emitir_nota_fiscal' => 'Preparando a nota fiscal',
    ];

    /** Forma de pagamento: argumento da ferramenta => código do provedor. */
    private const FORMS = ['boleto' => 'BOLETO', 'pix' => 'PIX', 'cartao' => 'CREDIT_CARD', 'perguntar' => 'UNDEFINED', 'carne' => 'CARNET'];

    private const STATUS = ['recebidas' => 'RECEIVED', 'confirmadas' => 'CONFIRMED', 'pendentes' => 'PENDING', 'vencidas' => 'OVERDUE', 'outras' => 'OTHER'];

    /** Nome dos campos nos erros de validação, para o Assistente e para o cartão. */
    private const FIELD_LABELS = [
        'accountId' => 'conta', 'contactId' => 'cliente', 'billingType' => 'forma de pagamento', 'value' => 'valor', 'dueDate' => 'vencimento', 'installmentCount' => 'parcelas',
        'interestPct' => 'juros', 'fine' => 'multa', 'discount' => 'desconto', 'description' => 'descrição', 'postalService' => 'Correios', 'email' => 'e-mail', 'entryId' => 'lançamento',
        'serviceDescription' => 'descrição do serviço', 'observations' => 'observações', 'deductions' => 'deduções', 'effectiveDate' => 'data de emissão',
        'municipalServiceId' => 'serviço municipal', 'municipalServiceCode' => 'serviço municipal', 'municipalServiceName' => 'serviço municipal', 'taxes' => 'impostos',
    ];

    private const LINK = '/app/charges';

    /** Itens por consulta: a lista traz o total para o Assistente refinar. */
    private const PAGE = 30;

    private const MIN_VALUE = 5.0;

    public function __construct(
        private TenantChargesService $charges,
        private TenantChargeAccount $accounts,
        private TenantChargeRules $rules,
        private TenantChargeViews $views,
        private TenantChargeProviderData $data,
        private OfficeDocuments $documents,
    ) {}

    /** Quem tem acesso ao Financeiro, com o módulo no plano, vê as cobranças (como o menu Cobranças). */
    public static function available(): bool
    {
        $member = Ctx::member();

        return $member !== null && $member->canAccessFinancial && FeatureAccess::enabled('financial', Ctx::tenantId());
    }

    public static function handlesRead(string $name): bool
    {
        return in_array($name, self::READ_TOOLS, true);
    }

    public static function handlesWrite(string $name): bool
    {
        return in_array($name, self::WRITE_TOOLS, true);
    }

    // ================================================================ definições

    /** @return array<string, mixed> */
    private static function obj(array $props, array $required = []): array
    {
        return ['type' => 'object', 'properties' => (object) $props, 'required' => $required];
    }

    /** @return array<string, string> */
    private static function s(?string $description = null): array
    {
        return $description !== null ? ['type' => 'string', 'description' => $description] : ['type' => 'string'];
    }

    /** @return list<array{name: string, description: string, schema: array<string, mixed>}> */
    public function readTools(): array
    {
        if (! self::available()) {
            return [];
        }
        $account = self::s('Id ou nome da conta de cobrança (contas_de_cobranca). Pode faltar quando o escritório tem uma só');
        $id = self::s('Id da cobrança ou da parcela; para o carnê inteiro, "carnet:<id>", como vem de buscar_cobrancas');

        return [
            ['name' => 'contas_de_cobranca', 'description' => 'Contas do Financeiro credenciadas para emitir cobranças, com o provedor (Asaas ou Efí), o ambiente e o que cada uma aceita: formas de pagamento, parcelamento e carnê, campos que dá para alterar, nota fiscal, multa e juros padrão. Use antes de emitir para saber o que a conta permite.', 'schema' => self::obj([])],
            ['name' => 'resumo_cobrancas', 'description' => 'Totais das cobranças de uma conta por situação (recebidas, confirmadas, aguardando pagamento e vencidas), num período de vencimento (AAAA-MM-DD; sem período, todas).', 'schema' => self::obj(['conta' => $account, 'de' => self::s('AAAA-MM-DD'), 'ate' => self::s('AAAA-MM-DD')])],
            ['name' => 'buscar_cobrancas', 'description' => 'Lista as cobranças de uma conta, com id, cliente, valor, vencimento, situação, forma, parcela e links do boleto e da fatura. Carnês da Efí vêm numa linha só (id "carnet:<id>") com parcelas pagas/total. Filtros: termo (nome do cliente, descrição ou id), situacao, forma, período de vencimento e origem (orvya: emitidas pelo Orvya; provedor: emitidas no painel do provedor). Devolve o total e até 30 por página.', 'schema' => self::obj([
                'conta' => $account, 'termo' => self::s(), 'situacao' => ['type' => 'string', 'enum' => array_keys(self::STATUS)], 'forma' => ['type' => 'string', 'enum' => array_keys(self::FORMS)],
                'de' => self::s('AAAA-MM-DD'), 'ate' => self::s('AAAA-MM-DD'), 'origem' => ['type' => 'string', 'enum' => ['orvya', 'provedor']],
                'ordem' => ['type' => 'string', 'enum' => ['vencimento', 'valor', 'cliente', 'criacao']], 'pagina' => ['type' => 'integer'],
            ])],
            ['name' => 'ver_cobranca', 'description' => 'Detalhe de uma cobrança, parcela ou carnê: cliente, valor, vencimento, situação, multa, juros, desconto, histórico no provedor, links (boleto, Pix, fatura) e, no carnê, todas as parcelas com a situação de cada uma.', 'schema' => self::obj(['conta' => $account, 'id' => $id], ['id'])],
            ['name' => 'cobrancas_do_contato', 'description' => 'Todas as cobranças de um contato do Orvya, em todas as contas credenciadas, da emissão mais recente para a mais antiga.', 'schema' => self::obj(['contatoId' => self::s()], ['contatoId'])],
            ['name' => 'baixar_boletos', 'description' => 'Entrega no chat um PDF único com os boletos das cobranças indicadas (até 50). Para o carnê, mande o id "carnet:<id>": saem as parcelas em aberto. Use depois de emitir um carnê ou boleto, ou quando a pessoa pedir para imprimir ou enviar os boletos. Não repita os dados do PDF na resposta.', 'schema' => self::obj(['conta' => $account, 'ids' => ['type' => 'array', 'items' => ['type' => 'string']], 'titulo' => self::s('Título do arquivo, ex.: "Carnê — Maria Silva"')], ['ids'])],
            ['name' => 'sincronizar_cobrancas', 'description' => 'Busca agora no provedor as cobranças dos últimos 500 dias (inclusive as emitidas fora do Orvya) e atualiza a lista. Use quando a pessoa disser que uma cobrança não aparece. Só nas contas com espelho (Efí).', 'schema' => self::obj(['conta' => $account])],
            ['name' => 'buscar_servicos_municipais', 'description' => 'Serviços municipais da prefeitura da conta (para emitir_nota_fiscal), pelo nome ou código.', 'schema' => self::obj(['conta' => $account, 'termo' => self::s()])],
        ];
    }

    /** @return list<array{name: string, description: string, schema: array<string, mixed>}> */
    public function writeTools(): array
    {
        if (! self::available()) {
            return [];
        }
        $confirm = ' Só grava depois que a pessoa confirma no cartão que aparece na tela: chame direto, sem pedir confirmação em texto.';
        $account = self::s('Id ou nome da conta de cobrança (contas_de_cobranca). Pode faltar quando o escritório tem uma só');
        $id = self::s('Id da cobrança ou da parcela (buscar_cobrancas); para o carnê inteiro, "carnet:<id>"');
        $adjust = [
            'jurosPct' => ['type' => 'number', 'description' => 'Juros ao mês, em %. Sem ele, o padrão da conta'],
            'multa' => ['type' => 'number', 'description' => 'Multa por atraso. Sem ela, o padrão da conta'],
            'multaTipo' => ['type' => 'string', 'enum' => ['percentual', 'fixo']],
            'desconto' => ['type' => 'number', 'description' => 'Desconto para pagar até o vencimento (o carnê não aceita)'],
            'descontoTipo' => ['type' => 'string', 'enum' => ['percentual', 'fixo']],
            'descontoDiasAntes' => ['type' => 'integer', 'description' => 'O desconto vale até quantos dias antes do vencimento (0 = até o vencimento)'],
            'descricao' => self::s('Texto da cobrança (aparece no boleto), até 500 caracteres'),
            'correios' => ['type' => 'boolean', 'description' => 'Enviar o boleto impresso pelos Correios (só Asaas)'],
        ];

        return [
            ['name' => 'criar_cobranca', 'description' => 'Emite uma cobrança para um contato do Orvya: boleto, Pix, cartão, "perguntar" (o cliente escolhe a forma no link) ou carnê. Carnê: forma "carne" com parcelas (2 a 12); o valor é o TOTAL, dividido nas parcelas, com vencimentos mensais a partir do vencimento informado. Parcelar no boleto também gera carnê. Cada parcela tem no mínimo R$ 5,00. Vencimento hoje ou futuro. O contato precisa de CPF ou CNPJ. Depois de emitir um carnê ou boleto, ofereça o PDF com baixar_boletos.'.$confirm, 'schema' => self::obj([
                'contatoId' => self::s('Id do contato (buscar_contatos)'), 'conta' => $account, 'forma' => ['type' => 'string', 'enum' => array_keys(self::FORMS)],
                'valor' => ['type' => 'number', 'description' => 'Em reais. No parcelamento, o total'], 'vencimento' => self::s('AAAA-MM-DD (no carnê, o da 1ª parcela)'),
                'parcelas' => ['type' => 'integer', 'description' => '1 a 12; padrão 1'], ...$adjust,
            ], ['contatoId', 'forma', 'valor', 'vencimento'])],
            ['name' => 'editar_cobranca', 'description' => 'Altera uma cobrança ou parcela em aberto (aguardando pagamento ou vencida) pelo id: mande só o que muda. Na Efí, só o vencimento muda (data posterior a hoje). Cobrança gerada por lançamento ou fatura do Orvya é alterada pelo registro de origem.'.$confirm, 'schema' => self::obj([
                'id' => $id, 'conta' => $account, 'forma' => ['type' => 'string', 'enum' => ['boleto', 'pix', 'cartao', 'perguntar']], 'valor' => ['type' => 'number'], 'vencimento' => self::s('AAAA-MM-DD'), ...$adjust,
            ], ['id'])],
            ['name' => 'excluir_cobranca', 'description' => 'Remove (cancela) cobranças em aberto no provedor, pelo id; com "carnet:<id>", cancela o carnê inteiro (as parcelas em aberto). Cobrança paga não sai. Cobrança de lançamento ou fatura também é cancelada no registro de origem. Até 50 de uma vez.'.$confirm, 'schema' => self::obj(['conta' => $account, 'ids' => ['type' => 'array', 'items' => ['type' => 'string']]], ['ids'])],
            ['name' => 'marcar_cobranca_paga', 'description' => 'Dá baixa manual numa cobrança ou parcela em aberto (pagamento recebido fora do boleto/Pix). O lançamento de origem recebe a baixa junto. Só nas contas com detalhamento (Efí).'.$confirm, 'schema' => self::obj(['conta' => $account, 'id' => $id], ['id'])],
            ['name' => 'reenviar_cobranca', 'description' => 'Reenvia por e-mail, pelo provedor, o boleto de uma cobrança, uma parcela ou o carnê inteiro ("carnet:<id>"). Sem e-mail, vai para o e-mail do cliente da cobrança. Só Efí.'.$confirm, 'schema' => self::obj(['conta' => $account, 'id' => $id, 'email' => self::s()], ['id'])],
            ['name' => 'anotar_cobranca', 'description' => 'Grava uma anotação no histórico da cobrança, da parcela ou do carnê no provedor (até 255 caracteres). Só Efí.'.$confirm, 'schema' => self::obj(['conta' => $account, 'id' => $id, 'texto' => self::s()], ['id', 'texto'])],
            ['name' => 'vincular_contato_cobranca', 'description' => 'Liga a cobrança (ou o carnê, "carnet:<id>") a um contato do Orvya, para ela aparecer na ficha dele. Use quando a cobrança veio do provedor sem contato.'.$confirm, 'schema' => self::obj(['conta' => $account, 'id' => $id, 'contatoId' => self::s()], ['id', 'contatoId'])],
            ['name' => 'vincular_lancamento_cobranca', 'description' => 'Liga uma cobrança emitida fora do Orvya a um lançamento de entrada (a receber) da mesma conta, para o pagamento dar baixa nele.'.$confirm, 'schema' => self::obj(['conta' => $account, 'id' => $id, 'lancamentoId' => self::s()], ['id', 'lancamentoId'])],
            ['name' => 'emitir_nota_fiscal', 'description' => 'Agenda a NFS-e de uma cobrança (só Asaas). servicoMunicipal vem de buscar_servicos_municipais (nome, e o id ou código). data: AAAA-MM-DD da emissão. Impostos em %.'.$confirm, 'schema' => self::obj([
                'conta' => $account, 'id' => $id, 'descricaoServico' => self::s(), 'valor' => ['type' => 'number', 'description' => 'Padrão: o valor da cobrança'], 'data' => self::s('AAAA-MM-DD; padrão: hoje'),
                'servicoMunicipal' => self::s('Nome do serviço'), 'servicoMunicipalId' => self::s(), 'servicoMunicipalCodigo' => self::s(), 'observacoes' => self::s(), 'deducoes' => ['type' => 'number'],
                'retemIss' => ['type' => 'boolean'], 'iss' => ['type' => 'number'], 'pis' => ['type' => 'number'], 'cofins' => ['type' => 'number'], 'csll' => ['type' => 'number'], 'inss' => ['type' => 'number'], 'ir' => ['type' => 'number'],
            ], ['id', 'descricaoServico', 'servicoMunicipal'])],
        ];
    }

    // ================================================================ consultas

    /**
     * @param  array<string, mixed>  $in
     * @param  list<array<string, mixed>>  $proposals
     */
    public function read(string $name, array $in, array &$proposals): mixed
    {
        if (! self::available()) {
            return ['erro' => 'Esta pessoa não tem acesso às cobranças.'];
        }
        try {
            return match ($name) {
                'contas_de_cobranca' => $this->accountList(),
                'resumo_cobrancas' => $this->summary($in),
                'buscar_cobrancas' => $this->search($in),
                'ver_cobranca' => $this->show($in),
                'cobrancas_do_contato' => $this->byContact(self::str($in, 'contatoId')),
                'baixar_boletos' => $this->slips($in, $proposals),
                'sincronizar_cobrancas' => $this->sync($in),
                'buscar_servicos_municipais' => $this->services($in),
                default => ['erro' => 'Ferramenta desconhecida.'],
            };
        } catch (Throwable $e) {
            return ['erro' => self::failure($e)];
        }
    }

    /** @return array<string, mixed> */
    private function accountList(): array
    {
        $rows = self::credentialedAccounts();
        if ($rows === []) {
            return ['erro' => 'Nenhuma conta está credenciada para emitir cobranças. O credenciamento (Asaas ou Efí) é feito em Financeiro › Configurações › Contas.'];
        }

        return ['contas' => array_map(function (FinancialAccount $a) {
            $caps = [];
            $gw = null;
            try {
                [, $gw] = $this->accounts->credentialed($a->id);
                $caps = $gw->capabilities;
            } catch (Throwable) {
            }
            $settings = array_merge(['finePct' => 2, 'interestPct' => 1, 'discount' => null], (array) ($a->chargeSettings ?? []));
            $forms = array_values(array_filter(array_map(static fn ($t) => array_search($t, self::FORMS, true) ?: null, $caps['billingTypes'] ?? [])));

            return [
                'id' => $a->id, 'nome' => $a->name, 'provedor' => ChargeSchemas::CHARGE_PROVIDER_LABEL[ChargeProviderRegistry::providerOf($a)] ?? ChargeProviderRegistry::providerOf($a),
                'ambiente' => match ($a->chargeEnvironment) {
                    'SANDBOX' => 'teste (sandbox)', 'SIMULATED' => 'simulado', default => 'produção'
                }, 'ativa' => (bool) $a->isActive,
                'formas' => $forms, 'carne' => in_array('CARNET', $caps['billingTypes'] ?? [], true) ? 'forma "carne" com parcelas' : (Js::truthy($caps['installments'] ?? null) ? 'boleto parcelado' : 'não'),
                'alteraveis' => $caps['editableFields'] ?? [], 'notaFiscal' => Js::truthy($caps['invoices'] ?? null), 'detalhamento' => $gw !== null && ChargeGatewayUtils::hasDetails($gw),
                'multaFixa' => Js::truthy($caps['fixedFine'] ?? null), 'correios' => Js::truthy($caps['postalService'] ?? null),
                'padrao' => ['multaPct' => $settings['finePct'], 'jurosPct' => $settings['interestPct'], 'desconto' => $settings['discount']],
            ];
        }, $rows)];
    }

    /** @return array<string, mixed> */
    private function summary(array $in): array
    {
        $account = $this->account($in);
        $q = Controller::validated(ChargeSchemas::chargeSummaryQuery(), array_filter(['accountId' => $account->id, 'from' => self::date($in, 'de'), 'to' => self::date($in, 'ate')], static fn ($v) => $v !== null));
        $r = $this->charges->summary($q);

        return ['conta' => $account->name, 'provedor' => $r['provider'] ?? null, 'total' => $r['total'] ?? null, 'situacoes' => $r['groups'] ?? []] + self::mirrorNotice($r['mirror'] ?? null, $q);
    }

    /** @return array<string, mixed> */
    private function search(array $in): array
    {
        $account = $this->account($in);
        $status = self::STATUS[self::str($in, 'situacao')] ?? null;
        $form = self::FORMS[self::str($in, 'forma')] ?? null;
        $source = ['orvya' => 'ORVYA', 'provedor' => 'PROVIDER'][self::str($in, 'origem')] ?? null;
        $sort = ['vencimento' => 'dueDate', 'valor' => 'value', 'cliente' => 'name', 'criacao' => 'created'][self::str($in, 'ordem')] ?? 'dueDate';
        $page = max(1, (int) ($in['pagina'] ?? 1));
        $q = Controller::validated(ChargeSchemas::chargeListQuery(), array_filter([
            'accountId' => $account->id, 'q' => self::str($in, 'termo') !== '' ? mb_substr(self::str($in, 'termo'), 0, 120) : null, 'status' => $status, 'billingType' => $form,
            'source' => $source, 'from' => self::date($in, 'de'), 'to' => self::date($in, 'ate'), 'sort' => $sort, 'dir' => $sort === 'dueDate' ? 'asc' : 'desc', 'page' => $page, 'pageSize' => self::PAGE,
        ], static fn ($v) => $v !== null));
        $r = $this->charges->list($q);

        return [
            'conta' => $account->name, 'total' => (int) $r['total'], 'cobrancas' => $r['chargeCount'], 'valorTotal' => $r['totalValue'] ?? null, 'pagina' => $page,
            'itens' => array_map(self::row(...), self::shield($r['items'])), 'link' => self::LINK,
        ] + self::mirrorNotice($r['mirror'] ?? null, $q);
    }

    /** @return array<string, mixed> */
    private function show(array $in): array
    {
        $account = $this->account($in);
        $id = self::str($in, 'id');
        [, $gw] = $this->accounts->credentialed($account->id);
        if (str_starts_with($id, 'carnet:')) {
            if (! ChargeGatewayUtils::hasDetails($gw)) {
                $parcels = $this->installmentParcels($account, substr($id, 7));

                return $parcels === [] ? ['erro' => 'Carnê não encontrado.'] : ['carne' => substr($id, 7), 'parcelas' => array_map(self::row(...), self::shield($parcels)), 'link' => self::LINK];
            }
            $c = $this->charges->carnet(substr($id, 7), $account->id);
            $parcels = self::shield($c['parcels']);

            return [
                'id' => $id, 'situacao' => $c['statusLabel'], 'valorTotal' => $c['value'], 'parcelas' => $c['parcelsCount'], 'pagas' => $c['paid'], 'proximoVencimento' => $c['nextDueDate'],
                'cliente' => $c['customer'] ?? null, 'links' => $c['links'] ?? null, 'historico' => in_array(true, array_column($parcels, 'secret'), true) ? null : self::history($c['history'] ?? null),
                'itens' => array_map(static fn ($p) => self::row($p) + ['cancelada' => (bool) ($p['canceled'] ?? false)], $parcels), 'link' => self::LINK,
            ];
        }
        if (ChargeGatewayUtils::hasDetails($gw)) {
            $d = $this->charges->detail($id, $account->id);
            [$charge] = self::shield([$d['charge']]);

            return self::row($charge) + ['cliente' => $d['customer'] ?? null, 'links' => $d['links'] ?? null, 'historico' => isset($charge['secret']) ? null : self::history($d['history'] ?? null), 'carne' => $d['carnet'] ?? null, 'link' => self::LINK];
        }
        $p = $this->rules->payment($gw, $id);

        return self::row(self::shield([$this->named($account, $gw, $p)])[0]) + ['link' => self::LINK];
    }

    /** @return array<string, mixed> */
    private function byContact(string $contactId): array
    {
        $contact = Contact::query()->whereNull('deletedAt')->find($contactId, ['id', 'name']);
        if ($contact === null) {
            return ['erro' => 'Contato não encontrado.'];
        }
        $r = $this->charges->byContact($contact->id);
        $notices = array_unique(array_merge(...array_map(static fn ($a) => array_values(self::mirrorNotice($a['mirror'] ?? null, [])), $r['accounts'])));

        return [
            'contato' => $contact->name, 'total' => count($r['items']),
            ...(count($r['items']) > 50 ? ['observacao' => 'Mostrando 50 de '.count($r['items']).': use buscar_cobrancas com o nome do cliente para ver o resto.'] : []),
            'itens' => array_map(static fn ($i) => self::row($i) + (isset($i['accountName']) ? ['conta' => $i['accountName']] : []), self::shield(array_slice($r['items'], 0, 50))),
            'contasComFalha' => array_values(array_map(static fn ($a) => ($a['name'] ?? $a['accountName'] ?? '').': '.$a['error'], array_filter($r['accounts'] ?? [], static fn ($a) => Js::truthy($a['error'] ?? null)))),
        ] + ($notices === [] ? [] : ['aviso' => implode(' ', $notices)]);
    }

    /**
     * O que falta nas cobranças lidas da cópia sincronizada (Efí), para a resposta não dar o parcial como completo.
     *
     * @param  ?array<string, mixed>  $mirror
     * @param  array<string, mixed>  $q
     * @return array{aviso?: string}
     */
    private static function mirrorNotice(?array $mirror, array $q): array
    {
        $limited = Js::truthy($mirror['limited'] ?? null);
        $notice = array_filter([
            match ($mirror['problem'] ?? null) {
                'UNAVAILABLE' => 'As cobranças estão sem as últimas mudanças do provedor, que não respondeu. '.$mirror['message'],
                'BUSY' => 'A conta está sendo sincronizada com o provedor: as cobranças podem estar incompletas. Consulte de novo em alguns minutos.',
                default => null,
            },
            isset($mirror['from']) && ($limited || ! Js::truthy($q['from'] ?? null)) ? 'Só há cobranças emitidas desde '.self::br($mirror['from']).($limited ? '. Do provedor, o Orvya traz só as dos últimos 5 anos.' : '; para as anteriores, busque com a data inicial do vencimento.') : null,
        ]);

        return $notice === [] ? [] : ['aviso' => implode(' ', $notice)];
    }

    /**
     * @param  list<array<string, mixed>>  $proposals
     * @return array<string, mixed>
     */
    private function slips(array $in, array &$proposals): array
    {
        $account = $this->account($in);
        $ids = self::ids($in);
        if ($ids === []) {
            return ['erro' => 'Informe os ids das cobranças (ou "carnet:<id>").'];
        }
        [, $gw] = $this->accounts->credentialed($account->id);
        // No Asaas (sem detalhamento), o carnê é o parcelamento: as parcelas em aberto saem da lista da conta.
        if (! ChargeGatewayUtils::hasDetails($gw)) {
            $expanded = [];
            foreach ($ids as $id) {
                if (! str_starts_with($id, 'carnet:')) {
                    $expanded[] = $id;

                    continue;
                }
                foreach ($this->installmentParcels($account, substr($id, 7)) as $p) {
                    if (TenantChargeFormat::isEditable($p['status'] ?? null)) {
                        $expanded[] = (string) $p['id'];
                    }
                }
            }
            $ids = array_values(array_unique($expanded));
        }
        if ($ids === [] || count($ids) > 50) {
            return ['erro' => $ids === [] ? 'Nenhuma parcela em aberto para imprimir.' : 'No máximo 50 boletos por arquivo.'];
        }
        ['pdf' => $pdf, 'failed' => $failed] = $this->charges->boletos($account->id, $ids);
        $contact = $this->contactOf($account, $ids[0]);
        $title = self::str($in, 'titulo') !== '' ? mb_substr(self::str($in, 'titulo'), 0, 150) : (count($ids) === 1 ? 'Boleto' : 'Boletos').($contact ? ' — '.$contact->name : '');
        $file = $this->documents->deliver($title, $title, $pdf, Http::PDF, $contact, $proposals);

        return array_filter([
            'ok' => 'PDF entregue no chat, pronto para baixar: '.$file['name'].'. Não repita os boletos na resposta.',
            'boletos' => count($ids) - count($failed),
            'indisponiveis' => $failed !== [] ? $failed : null,
        ], static fn ($v) => $v !== null);
    }

    /** @return array<string, mixed> */
    private function sync(array $in): array
    {
        $account = $this->account($in);

        return ['conta' => $account->name] + $this->charges->sync($account->id);
    }

    /** @return array<string, mixed> */
    private function services(array $in): array
    {
        $account = $this->account($in);
        $rows = $this->charges->municipalServices($account->id, mb_substr(self::str($in, 'termo'), 0, 120));

        return ['total' => count($rows), 'servicos' => array_slice($rows, 0, 20), ...(count($rows) > 20 ? ['observacao' => 'Mostrando 20 de '.count($rows).': refine o termo para ver o resto.'] : [])];
    }

    // ================================================================ alterações

    /**
     * Confere o pedido e monta o cartão de confirmação, sem gravar nada.
     *
     * @param  array<string, mixed>  $in
     * @return array<string, mixed>
     */
    public function prepare(string $name, array $in): array
    {
        if (! self::available()) {
            return ['erro' => 'Esta pessoa não tem acesso às cobranças.'];
        }
        try {
            return match ($name) {
                'criar_cobranca' => $this->prepareCreate($in),
                'editar_cobranca' => $this->prepareEdit($in),
                'excluir_cobranca' => $this->prepareRemove($in),
                'marcar_cobranca_paga' => $this->prepareSettle($in),
                'reenviar_cobranca' => $this->prepareResend($in),
                'anotar_cobranca' => $this->prepareNote($in),
                'vincular_contato_cobranca' => $this->prepareLinkContact($in),
                'vincular_lancamento_cobranca' => $this->prepareLinkEntry($in),
                'emitir_nota_fiscal' => $this->prepareInvoice($in),
                default => ['erro' => 'Ferramenta desconhecida.'],
            };
        } catch (Throwable $e) {
            return ['erro' => self::failure($e)];
        }
    }

    /**
     * Grava o que a pessoa confirmou.
     *
     * @param  array<string, mixed>  $input  o `input` de `prepare`
     * @return array<string, mixed>
     */
    public function apply(string $name, array $input): array
    {
        if (! self::available()) {
            return ['erro' => 'Esta pessoa não tem acesso às cobranças.'];
        }
        try {
            return match ($name) {
                'criar_cobranca' => $this->applyCreate($input),
                'editar_cobranca' => $this->applyEdit($input),
                'excluir_cobranca' => $this->applyRemove($input),
                'marcar_cobranca_paga' => $this->applySettle($input),
                'reenviar_cobranca' => $this->applyResend($input),
                'anotar_cobranca' => $this->applyNote($input),
                'vincular_contato_cobranca' => $this->applyLinkContact($input),
                'vincular_lancamento_cobranca' => $this->applyLinkEntry($input),
                'emitir_nota_fiscal' => $this->applyInvoice($input),
                default => ['erro' => 'Ferramenta desconhecida.'],
            };
        } catch (Throwable $e) {
            return ['erro' => self::failure($e)];
        }
    }

    // ---------------------------------------------------------------- emitir

    /** @return array<string, mixed> */
    private function prepareCreate(array $in): array
    {
        $account = $this->account($in);
        if (! $account->isActive) {
            return ['erro' => 'A conta '.$account->name.' está inativa: use outra conta ou ative esta em Financeiro › Configurações › Contas.'];
        }
        [, $gw] = $this->accounts->credentialed($account->id);
        $contact = Contact::query()->whereNull('deletedAt')->find(self::str($in, 'contatoId'));
        if ($contact === null) {
            return ['erro' => 'Contato não encontrado: busque com buscar_contatos e mande o id.'];
        }
        $docs = (array) ($contact->documents ?? []);
        $form = self::str($in, 'forma');
        if (! isset(self::FORMS[$form])) {
            return ['erro' => 'Forma inválida: use '.implode(', ', array_keys(self::FORMS)).'.'];
        }
        $count = max(1, (int) ($in['parcelas'] ?? 1));
        $billing = self::FORMS[$form];
        $caps = $gw->capabilities;
        $note = null;
        if ($billing === 'CARNET' && ! in_array('CARNET', $caps['billingTypes'], true)) {
            // No Asaas, o carnê é o boleto parcelado.
            $billing = 'BOLETO';
            $note = 'No '.TenantChargeFormat::label($gw).', o carnê sai como boleto parcelado: uma cobrança por parcela, com vencimentos mensais.';
        }
        if ($billing === 'BOLETO' && $count > 1 && in_array('CARNET', (array) ($caps['installmentBillingTypes'] ?? []), true)) {
            $billing = 'CARNET';
        }
        if ($billing === 'CARNET' && $count < 2) {
            return ['erro' => 'O carnê precisa de ao menos 2 parcelas.'];
        }
        $settings = array_merge(['finePct' => 2, 'interestPct' => 1, 'discount' => null], (array) ($account->chargeSettings ?? []));
        $discountDefault = is_array($settings['discount']) && $billing !== 'CARNET' ? $settings['discount'] : ['value' => 0, 'type' => 'PERCENTAGE', 'dueDateLimitDays' => 0];
        $payload = [
            'accountId' => $account->id, 'contactId' => $contact->id, 'billingType' => $billing,
            'value' => self::money($in['valor'] ?? null), 'dueDate' => self::str($in, 'vencimento'), 'installmentCount' => $count,
            'interestPct' => is_numeric($in['jurosPct'] ?? null) ? (float) $in['jurosPct'] : (float) $settings['interestPct'],
            'fine' => ['type' => self::adjustType($in, 'multaTipo', 'PERCENTAGE'), 'value' => is_numeric($in['multa'] ?? null) ? (float) $in['multa'] : (float) $settings['finePct']],
            'discount' => [
                'type' => self::adjustType($in, 'descontoTipo', (string) ($discountDefault['type'] ?? 'PERCENTAGE')),
                'value' => is_numeric($in['desconto'] ?? null) ? (float) $in['desconto'] : (float) ($discountDefault['value'] ?? 0),
                'dueDateLimitDays' => is_numeric($in['descontoDiasAntes'] ?? null) ? (int) $in['descontoDiasAntes'] : (int) ($discountDefault['dueDateLimitDays'] ?? 0),
            ],
            'description' => self::str($in, 'descricao') !== '' ? mb_substr(self::str($in, 'descricao'), 0, 500) : null,
            'postalService' => ($in['correios'] ?? false) === true,
        ];
        $valid = Controller::validated(ChargeSchemas::tenantCharge(), $payload);
        if (strcmp($valid['dueDate'], TenantChargeFormat::todaySP()) < 0) {
            return ['erro' => 'O vencimento deve ser hoje ou futuro.'];
        }
        // O que o provedor cobra de verdade: o cartão mostra os mesmos encargos e a mesma descrição que vão para ele.
        $terms = TenantChargeWrites::terms($gw, $valid);
        $this->rules->requireSupported($gw, $terms);
        $description = TenantChargeWrites::description($account, $valid['description'] ?? null);
        $slip = in_array($valid['billingType'], ['BOLETO', 'CARNET'], true);
        $label = ChargeSchemas::CHARGE_BILLING_TYPE_LABEL[$valid['billingType']];
        [$key, $retry] = $this->requestKey($valid);
        $total = Js::number($valid['value']);
        $cents = Money::toCents($total);
        $parcel = $count.'× de '.self::brl(intdiv($cents, $count) / 100).($cents % $count !== 0 ? ', com a diferença de centavos numa delas' : '');
        $dates = [];
        for ($i = 0; $i < min($count, 12); $i++) {
            $dates[] = Carbon::parse($valid['dueDate'])->addMonthsNoOverflow($i)->format('d/m/Y');
        }
        $warning = array_filter([
            $note,
            ! Js::truthy($docs['cpf'] ?? null) && ! Js::truthy($docs['cnpj'] ?? null) ? 'O contato não tem CPF nem CNPJ: o provedor pode recusar a emissão.' : null,
            $account->chargeEnvironment === 'SANDBOX' || $account->chargeEnvironment === 'SIMULATED' ? 'A conta está em ambiente de teste: a cobrança não vale de verdade.' : null,
            $retry ? 'Uma emissão com estes dados não foi confirmada pelo provedor nas últimas 24 horas e pode ter saído: confira em Cobranças antes de emitir de novo.' : null,
        ]);

        return [
            'card' => [
                'title' => $count === 1 ? 'Emitir cobrança' : ($slip ? 'Emitir carnê' : 'Emitir cobrança parcelada'),
                'item' => $contact->name.' — '.self::brl($total),
                'warning' => $warning !== [] ? implode(' ', $warning) : null,
                'changes' => self::rows([
                    ['Conta', null, $account->name.' ('.TenantChargeFormat::label($gw).')'],
                    ['Forma', null, $count === 1 || $valid['billingType'] === 'CARNET' ? $label : ($slip ? 'Carnê ('.$label.' parcelado)' : $label.' (parcelado)')],
                    ['Valor total', null, self::brl($total)],
                    ['Parcelas', null, $count > 1 ? $parcel : null],
                    ['Vencimento', null, $count > 1 ? implode(', ', $dates) : $dates[0]],
                    ['Juros ao mês', null, $terms['interestPct'] > 0 ? self::pct($terms['interestPct']) : null],
                    ['Multa', null, $terms['fine']['value'] > 0 ? self::adjust($terms['fine']) : null],
                    ['Desconto', null, $valid['discount']['value'] > 0 ? self::discount($valid['discount']) : null],
                    ['Descrição', null, $description !== '' ? $description : null],
                    ['Correios', null, $valid['postalService'] ? 'Sim' : null],
                ]),
            ],
            'input' => $valid + ['chave' => $key],
        ];
    }

    /**
     * A chave da emissão, gravada com o pedido. O mesmo pedido que falhou nas últimas 24 horas reaproveita a dele: o
     * provedor pode ter aceitado e só a resposta se perdeu. Com outra descrição ou outros encargos, a chave é nova e o
     * cartão avisa. Depois que uma emissão deu certo com a chave, o pedido igual é outra cobrança.
     *
     * @param  array<string, mixed>  $payload
     * @return array{0: string, 1: bool}
     */
    private function requestKey(array $payload): array
    {
        $earlier = CaptainToolCall::query()->where('name', 'criar_cobranca')->whereIn('status', ['FAILED', 'APPROVED'])->where('createdAt', '>=', Carbon::now()->subDay())
            ->whereIn('runId', CaptainRun::query()->where('userId', Ctx::userId())->select('id'))->orderByDesc('createdAt')->limit(50)->get(['id', 'arguments', 'error']);
        $core = array_flip(['accountId', 'contactId', 'billingType', 'value', 'dueDate', 'installmentCount']);
        $issued = self::issued(array_values(array_filter($earlier->map(static fn (CaptainToolCall $c) => ((array) $c->arguments)['chave'] ?? null)->all())));
        $similar = false;
        foreach ($earlier as $call) {
            $args = (array) $call->arguments;
            $key = (string) ($args['chave'] ?? '');
            unset($args['chave']);
            if (in_array($key, $issued, true)) {
                continue;
            }
            if ($key !== '' && $args == $payload) {
                return [$key, false];
            }
            // Dado inválido é recusado antes de chegar ao provedor.
            $similar = $similar || ! str_starts_with((string) $call->error, 'Dados inválidos') && array_intersect_key($args, $core) == array_intersect_key($payload, $core);
        }

        return [(string) Str::uuid(), $similar];
    }

    /**
     * Das chaves dadas, as que já emitiram uma cobrança.
     *
     * @param  list<string>  $keys
     * @return list<string>
     */
    private static function issued(array $keys): array
    {
        return $keys === [] ? [] : CaptainToolCall::query()->where('name', 'criar_cobranca')->where('status', 'DONE')->whereIn('arguments->chave', $keys)
            ->get(['id', 'arguments'])->map(static fn (CaptainToolCall $c) => (string) ((array) $c->arguments)['chave'])->all();
    }

    /** @return array<string, mixed> */
    private function applyCreate(array $input): array
    {
        $key = self::str($input, 'chave');
        // Dois cartões iguais abertos depois da mesma falha têm a mesma chave: o provedor devolveria a primeira cobrança.
        if ($key !== '' && self::issued([$key]) !== []) {
            return ['erro' => 'Esta cobrança já foi emitida por outro cartão igual, e nada foi emitido agora. Se quiser mais uma, peça de novo.'];
        }
        $view = $this->charges->create(Controller::validated(ChargeSchemas::tenantCharge(), array_diff_key($input, ['chave' => true])), $key !== '' ? $key : null);
        $group = $input['installmentCount'] > 1 && Js::truthy($view['installment'] ?? null) ? 'carnet:'.$view['installment'] : null;
        $slip = in_array($input['billingType'], ['BOLETO', 'CARNET'], true);

        return array_filter([
            'ok' => $group ? ($slip ? 'Carnê emitido' : 'Cobrança parcelada emitida')." com {$input['installmentCount']} parcelas." : 'Cobrança emitida.',
            'id' => $group ?? $view['id'],
            'titulo' => ($view['customerName'] ?? 'Cobrança').' — '.self::brl(Js::number($input['value'])),
            'link' => self::LINK,
            'boleto' => $view['bankSlipUrl'] ?? null,
            'fatura' => $view['invoiceUrl'] ?? null,
            'aviso' => $view['notice'] ?? null,
            'proximo' => Js::truthy($view['bankSlipUrl'] ?? null) ? 'Ofereça o PDF '.($group ? 'do carnê' : 'do boleto').' com baixar_boletos (ids ["'.($group ?? $view['id']).'"]).' : null,
        ], static fn ($v) => $v !== null);
    }

    // ---------------------------------------------------------------- alterar

    /** @return array<string, mixed> */
    private function prepareEdit(array $in): array
    {
        $account = $this->account($in);
        [, $gw] = $this->accounts->credentialed($account->id);
        $id = self::str($in, 'id');
        if (str_starts_with($id, 'carnet:')) {
            return ['erro' => 'O carnê não é alterado inteiro: altere cada parcela pelo id dela (ver_cobranca do carnê lista as parcelas).'];
        }
        $p = $this->rules->payment($gw, $id);
        $fine = (array) ($p['fine'] ?? []);
        $discount = (array) ($p['discount'] ?? []);
        $billing = isset($in['forma']) && isset(self::FORMS[self::str($in, 'forma')]) ? self::FORMS[self::str($in, 'forma')] : (string) ($p['billingType'] ?? 'BOLETO');
        $payload = [
            'accountId' => $account->id, 'billingType' => $billing,
            'value' => is_numeric($in['valor'] ?? null) ? self::money($in['valor']) : TenantChargeFormat::fix2($p['value'] ?? 0),
            'dueDate' => self::str($in, 'vencimento') !== '' ? self::str($in, 'vencimento') : (string) ($p['dueDate'] ?? ''),
            'interestPct' => is_numeric($in['jurosPct'] ?? null) ? (float) $in['jurosPct'] : (float) ($p['interest']['value'] ?? 0),
            'fine' => ['type' => self::adjustType($in, 'multaTipo', (string) ($fine['type'] ?? 'PERCENTAGE')), 'value' => is_numeric($in['multa'] ?? null) ? (float) $in['multa'] : (float) ($fine['value'] ?? 0)],
            'discount' => [
                'type' => self::adjustType($in, 'descontoTipo', (string) ($discount['type'] ?? 'PERCENTAGE')),
                'value' => is_numeric($in['desconto'] ?? null) ? (float) $in['desconto'] : (float) ($discount['value'] ?? 0),
                'dueDateLimitDays' => is_numeric($in['descontoDiasAntes'] ?? null) ? (int) $in['descontoDiasAntes'] : (int) ($discount['dueDateLimitDays'] ?? 0),
            ],
            'description' => array_key_exists('descricao', $in) ? (self::str($in, 'descricao') !== '' ? mb_substr(self::str($in, 'descricao'), 0, 500) : null) : ($p['description'] ?? null),
            'postalService' => array_key_exists('correios', $in) ? ($in['correios'] === true) : Js::truthy($p['postalService'] ?? null),
        ];
        $valid = Controller::validated(ChargeSchemas::tenantChargeUpdate(), $payload);
        if (TenantChargeFormat::originOf($p)) {
            return ['erro' => 'Esta cobrança foi gerada por um lançamento ou fatura do Orvya: altere pelo registro de origem.'];
        }
        if (! TenantChargeFormat::isEditable($p['status'] ?? null)) {
            return ['erro' => 'Só cobranças aguardando pagamento ou vencidas podem ser alteradas.'];
        }
        if (strcmp($valid['dueDate'], TenantChargeFormat::todaySP()) < 0 && $valid['dueDate'] !== ($p['dueDate'] ?? null)) {
            return ['erro' => 'O vencimento deve ser hoje ou futuro.'];
        }
        $this->rules->requireEditable($gw, $p, $valid);
        $rows = self::rows([
            ['Forma', ChargeSchemas::CHARGE_BILLING_TYPE_LABEL[$p['billingType'] ?? ''] ?? null, ChargeSchemas::CHARGE_BILLING_TYPE_LABEL[$valid['billingType']] ?? null],
            ['Valor', self::brl(Js::number($p['value'] ?? 0)), self::brl(Js::number($valid['value']))],
            ['Vencimento', self::br((string) ($p['dueDate'] ?? '')), self::br($valid['dueDate'])],
            ['Juros ao mês', self::pct((float) ($p['interest']['value'] ?? 0)), self::pct($valid['interestPct'])],
            ['Multa', self::adjust($fine), self::adjust($valid['fine'])],
            ['Desconto', self::discount($discount), self::discount($valid['discount'])],
            ['Descrição', (string) ($p['description'] ?? '') !== '' ? $p['description'] : '—', (string) ($valid['description'] ?? '') !== '' ? $valid['description'] : '—'],
            ['Correios', Js::truthy($p['postalService'] ?? null) ? 'Sim' : 'Não', $valid['postalService'] ? 'Sim' : 'Não'],
        ]);
        $rows = array_values(array_filter($rows, static fn ($r) => $r['before'] !== $r['after']));
        if ($rows === []) {
            return ['erro' => 'Nada muda: mande o que a pessoa quer alterar.'];
        }

        return [
            'card' => ['title' => 'Alterar cobrança', 'item' => self::item($this->named($account, $gw, $p)), 'changes' => $rows],
            'input' => ['id' => $id, 'payload' => $valid, 'visto' => self::state($p)],
        ];
    }

    /** @return array<string, mixed> */
    private function applyEdit(array $input): array
    {
        $payload = Controller::validated(ChargeSchemas::tenantChargeUpdate(), (array) $input['payload']);
        // A alteração grava todos os campos: os que o cartão não mostrou são os lidos quando ele foi montado.
        if (is_array($input['visto'] ?? null)) {
            [, $gw] = $this->accounts->credentialed($payload['accountId']);
            if ($input['visto'] != self::state($this->rules->payment($gw, (string) $input['id']))) {
                return ['erro' => 'A cobrança mudou depois do pedido e nada foi gravado. Consulte de novo e peça a alteração outra vez.'];
            }
        }
        $view = $this->charges->update((string) $input['id'], $payload);

        return ['ok' => 'Cobrança alterada.', 'id' => $view['id'], 'titulo' => ($view['customerName'] ?? 'Cobrança').' — '.self::brl(Js::number($view['value'])), 'link' => self::LINK];
    }

    // ---------------------------------------------------------------- remover / cancelar carnê

    /** @return array<string, mixed> */
    private function prepareRemove(array $in): array
    {
        $account = $this->account($in);
        [, $gw] = $this->accounts->credentialed($account->id);
        $ids = self::ids($in);
        if ($ids === [] || count($ids) > 50) {
            return ['erro' => 'Informe de 1 a 50 ids.'];
        }
        $rows = [];
        $names = [];
        foreach ($ids as $id) {
            if (str_starts_with($id, 'carnet:')) {
                if (ChargeGatewayUtils::hasDetails($gw)) {
                    $c = $this->charges->carnet(substr($id, 7), $account->id);
                    $open = count(array_filter($c['parcels'], static fn ($p) => ! ($p['canceled'] ?? false) && TenantChargeFormat::isEditable($p['status'] ?? null)));
                    if ($open === 0) {
                        return ['erro' => "O carnê $id não tem parcelas em aberto para cancelar."];
                    }
                    $rows[] = ['Carnê', null, ($c['customer']['name'] ?? 'Carnê').' — '.self::parcels($open).' em aberto de '.$c['parcelsCount']];
                    $names[$id] = 'Carnê de '.($c['customer']['name'] ?? 'cliente não identificado');
                } else {
                    $open = array_values(array_filter($this->installmentParcels($account, substr($id, 7)), static fn ($p) => TenantChargeFormat::isEditable($p['status'] ?? null)));
                    if ($open === []) {
                        return ['erro' => "O carnê $id não tem parcelas em aberto para cancelar."];
                    }
                    $rows[] = ['Carnê', null, ($open[0]['customerName'] ?? 'Carnê').' — '.self::parcels(count($open)).' em aberto, no total de '.self::brl(array_sum(array_map(static fn ($p) => Js::number($p['value']), $open)))];
                }

                continue;
            }
            $p = $this->rules->payment($gw, $id);
            if (TenantChargeFormat::isPaid($p['status'] ?? null)) {
                return ['erro' => "A cobrança $id já foi paga e não pode ser removida."];
            }
            if (! TenantChargeFormat::isEditable($p['status'] ?? null)) {
                return ['erro' => "A cobrança $id não está em aberto e não pode ser removida."];
            }
            $view = $this->named($account, $gw, $p);
            $names[$id] = self::item($view);
            $rows[] = ['Cobrança', null, $names[$id].($view['description'] ? ' — '.$view['description'] : '').($view['origin'] ? ' (de '.($view['origin'] === 'bill' ? 'fatura' : 'lançamento').')' : '')];
        }

        return [
            'card' => [
                'title' => count($ids) === 1 && str_starts_with($ids[0], 'carnet:') ? 'Cancelar carnê' : (count($ids) === 1 ? 'Remover cobrança' : 'Remover '.count($ids).' cobranças'),
                'item' => $account->name, 'danger' => true, 'changes' => self::rows($rows),
                'warning' => 'O cancelamento vai para o provedor e não dá para desfazer. Parcelas já pagas continuam pagas.',
            ],
            'input' => ['accountId' => $account->id, 'ids' => $ids, 'nomes' => $names],
        ];
    }

    /** @return array<string, mixed> */
    private function applyRemove(array $input): array
    {
        $accountId = (string) $input['accountId'];
        [$account, $gw] = $this->accounts->credentialed($accountId);
        $ids = array_values(array_filter((array) $input['ids'], 'is_string'));
        $names = (array) ($input['nomes'] ?? []);
        $done = 0;
        $failed = [];
        $plain = [];
        foreach ($ids as $id) {
            if (! str_starts_with($id, 'carnet:')) {
                $plain[] = $id;

                continue;
            }
            try {
                if (ChargeGatewayUtils::hasDetails($gw)) {
                    $this->charges->cancelCarnet(substr($id, 7), $accountId);
                    $done++;
                } else {
                    foreach ($this->installmentParcels($account, substr($id, 7)) as $p) {
                        if (TenantChargeFormat::isEditable($p['status'] ?? null)) {
                            $plain[] = (string) $p['id'];
                            $names[(string) $p['id']] = self::item($p);
                        }
                    }
                }
            } catch (Throwable $e) {
                $failed[] = ($names[$id] ?? $id).': '.self::failure($e);
            }
        }
        if ($plain !== []) {
            $r = $this->charges->removeMany($accountId, array_values(array_unique($plain)));
            $done += (int) $r['removed'];
            foreach ($r['failed'] as $f) {
                $failed[] = ($names[$f['id']] ?? $f['id']).': '.$f['message'];
            }
        }
        if ($done === 0) {
            return ['erro' => 'Nada foi removido. '.($failed !== [] ? implode('; ', $failed) : 'As parcelas não estão mais em aberto.')];
        }
        $count = count($failed);

        return array_filter(['ok' => $done === 1 ? '1 cobrança removida.' : "$done cobranças removidas.", 'titulo' => 'Cobranças', 'link' => self::LINK, 'aviso' => $count > 0 ? ($count === 1 ? '1 cobrança não foi removida' : "$count cobranças não foram removidas").': '.implode('; ', $failed) : null], static fn ($v) => $v !== null);
    }

    // ---------------------------------------------------------------- baixa, reenvio e anotação (Efí)

    /** @return array<string, mixed> */
    private function prepareSettle(array $in): array
    {
        $account = $this->account($in);
        [, $gw] = $this->accounts->credentialed($account->id);
        $this->rules->withDetails($gw);
        $id = self::str($in, 'id');
        if (str_starts_with($id, 'carnet:')) {
            return ['erro' => 'Dê baixa parcela por parcela, pelo id de cada uma.'];
        }
        $p = $this->rules->payment($gw, $id);
        if (! TenantChargeFormat::isEditable($p['status'] ?? null)) {
            return ['erro' => 'Só cobranças aguardando pagamento ou vencidas podem ser marcadas como pagas.'];
        }
        $view = $this->named($account, $gw, $p);

        return [
            'card' => [
                'title' => 'Marcar como paga', 'item' => self::item($view),
                'changes' => self::rows([['Descrição', null, $view['description']], ['Situação', $view['statusLabel'], 'Paga (baixa manual)']]),
                'warning' => 'A baixa manual vai para o provedor; o boleto deixa de valer.',
            ],
            'input' => ['accountId' => $account->id, 'id' => $id],
        ];
    }

    /** @return array<string, mixed> */
    private function applySettle(array $input): array
    {
        $this->charges->settle((string) $input['id'], (string) $input['accountId']);

        return ['ok' => 'Baixa registrada.', 'id' => $input['id'], 'titulo' => 'Cobranças', 'link' => self::LINK];
    }

    /** @return array<string, mixed> */
    private function prepareResend(array $in): array
    {
        $account = $this->account($in);
        [, $gw] = $this->accounts->credentialed($account->id);
        $this->rules->withDetails($gw);
        $id = self::str($in, 'id');
        $email = self::str($in, 'email');
        if ($email === '') {
            $email = str_starts_with($id, 'carnet:')
                ? (string) ($this->charges->carnet(substr($id, 7), $account->id)['customer']['email'] ?? '')
                : (string) ($this->charges->detail($id, $account->id)['charge']['customerEmail'] ?? '');
        }
        if ($email === '') {
            return ['erro' => 'O cliente não tem e-mail na cobrança: pergunte para qual e-mail reenviar.'];
        }
        $valid = Controller::validated(ChargeSchemas::chargeResend(), ['accountId' => $account->id, 'email' => $email]);

        return [
            'card' => ['title' => str_starts_with($id, 'carnet:') ? 'Reenviar carnê' : 'Reenviar boleto', 'item' => $this->itemOf($account, $gw, $id), 'changes' => self::rows([['Para', null, $valid['email']]])],
            'input' => ['id' => $id] + $valid,
        ];
    }

    /** @return array<string, mixed> */
    private function applyResend(array $input): array
    {
        $id = (string) $input['id'];
        $target = str_starts_with($id, 'carnet:') ? ['carnetId' => substr($id, 7)] : ['chargeId' => $id];
        $this->charges->resend($target, Controller::validated(ChargeSchemas::chargeResend(), ['accountId' => $input['accountId'], 'email' => $input['email']]));

        return ['ok' => 'Reenviado para '.$input['email'].'.', 'titulo' => 'Cobranças', 'link' => self::LINK];
    }

    /** @return array<string, mixed> */
    private function prepareNote(array $in): array
    {
        $account = $this->account($in);
        [, $gw] = $this->accounts->credentialed($account->id);
        $this->rules->withDetails($gw);
        $valid = Controller::validated(ChargeSchemas::chargeNote(), ['accountId' => $account->id, 'description' => self::str($in, 'texto')]);
        $id = self::str($in, 'id');

        return [
            'card' => ['title' => 'Anotar no histórico', 'item' => $this->itemOf($account, $gw, $id), 'changes' => self::rows([['Anotação', null, $valid['description']]])],
            'input' => ['id' => $id] + $valid,
        ];
    }

    /** @return array<string, mixed> */
    private function applyNote(array $input): array
    {
        $id = (string) $input['id'];
        $target = str_starts_with($id, 'carnet:') ? ['carnetId' => substr($id, 7)] : ['chargeId' => $id];
        $this->charges->addNote($target, Controller::validated(ChargeSchemas::chargeNote(), ['accountId' => $input['accountId'], 'description' => $input['description']]));

        return ['ok' => 'Anotação gravada.', 'titulo' => 'Cobranças', 'link' => self::LINK];
    }

    // ---------------------------------------------------------------- vínculos

    /** @return array<string, mixed> */
    private function prepareLinkContact(array $in): array
    {
        $account = $this->account($in);
        $contact = Contact::query()->whereNull('deletedAt')->find(self::str($in, 'contatoId'), ['id', 'name']);
        if ($contact === null) {
            return ['erro' => 'Contato não encontrado.'];
        }
        $id = self::str($in, 'id');
        $valid = Controller::validated(ChargeSchemas::chargeContact(), ['accountId' => $account->id, 'contactId' => $contact->id]);

        return [
            'card' => ['title' => 'Vincular ao contato', 'item' => $this->itemOf($account, $this->accounts->credentialed($account->id)[1], $id), 'changes' => self::rows([['Contato', null, $contact->name]])],
            'input' => ['id' => $id] + $valid,
        ];
    }

    /** @return array<string, mixed> */
    private function applyLinkContact(array $input): array
    {
        $r = $this->charges->linkContact((string) $input['id'], Controller::validated(ChargeSchemas::chargeContact(), ['accountId' => $input['accountId'], 'contactId' => $input['contactId']]));

        return ['ok' => 'Cobrança vinculada ao contato.', 'titulo' => $r['contact']['name'] ?? 'Contato', 'link' => '/app/contacts/'.($r['contact']['id'] ?? $input['contactId'])];
    }

    /** @return array<string, mixed> */
    private function prepareLinkEntry(array $in): array
    {
        $account = $this->account($in);
        $entry = FinancialEntry::query()->whereNull('deletedAt')->find(self::str($in, 'lancamentoId'));
        if ($entry === null) {
            return ['erro' => 'Lançamento não encontrado.'];
        }
        if ($entry->direction !== 'IN' || $entry->accountId !== $account->id) {
            return ['erro' => 'O lançamento precisa ser uma entrada (a receber) da mesma conta da cobrança.'];
        }
        $id = self::str($in, 'id');
        $valid = Controller::validated(ChargeSchemas::chargeLink(), ['accountId' => $account->id, 'entryId' => $entry->id]);

        return [
            'card' => ['title' => 'Vincular ao lançamento', 'item' => $this->itemOf($account, $this->accounts->credentialed($account->id)[1], $id), 'changes' => self::rows([['Lançamento', null, $entry->description.' — '.self::brl((float) $entry->value).' — vence '.self::br($entry->dueDate->format('Y-m-d'))]])],
            'input' => ['id' => $id] + $valid,
        ];
    }

    /** @return array<string, mixed> */
    private function applyLinkEntry(array $input): array
    {
        $this->charges->linkEntry((string) $input['id'], Controller::validated(ChargeSchemas::chargeLink(), ['accountId' => $input['accountId'], 'entryId' => $input['entryId']]));

        return ['ok' => 'Cobrança vinculada ao lançamento.', 'titulo' => 'Lançamentos', 'link' => '/app/financial/entries'];
    }

    // ---------------------------------------------------------------- nota fiscal (Asaas)

    /** @return array<string, mixed> */
    private function prepareInvoice(array $in): array
    {
        $account = $this->account($in);
        [, $gw] = $this->accounts->credentialed($account->id);
        $this->rules->requireInvoices($gw);
        $id = self::str($in, 'id');
        $p = $this->rules->payment($gw, $id);
        $num = static fn (string $k) => is_numeric($in[$k] ?? null) ? (float) $in[$k] : 0.0;
        $valid = Controller::validated(ChargeSchemas::chargeInvoice(), [
            'accountId' => $account->id, 'serviceDescription' => self::str($in, 'descricaoServico'), 'observations' => self::str($in, 'observacoes'),
            'value' => is_numeric($in['valor'] ?? null) ? self::money($in['valor']) : TenantChargeFormat::fix2($p['value'] ?? 0),
            'deductions' => self::money($in['deducoes'] ?? 0), 'effectiveDate' => self::str($in, 'data') !== '' ? self::str($in, 'data') : TenantChargeFormat::todaySP(),
            'municipalServiceId' => self::str($in, 'servicoMunicipalId') ?: null, 'municipalServiceCode' => self::str($in, 'servicoMunicipalCodigo') ?: null,
            'municipalServiceName' => self::str($in, 'servicoMunicipal'),
            'taxes' => ['retainIss' => ($in['retemIss'] ?? false) === true, 'iss' => $num('iss'), 'pis' => $num('pis'), 'cofins' => $num('cofins'), 'csll' => $num('csll'), 'inss' => $num('inss'), 'ir' => $num('ir')],
        ]);
        $taxes = array_filter(['ISS' => $valid['taxes']['iss'], 'PIS' => $valid['taxes']['pis'], 'COFINS' => $valid['taxes']['cofins'], 'CSLL' => $valid['taxes']['csll'], 'INSS' => $valid['taxes']['inss'], 'IR' => $valid['taxes']['ir']], static fn ($v) => $v > 0);

        return [
            'card' => [
                'title' => 'Emitir nota fiscal', 'item' => self::item($this->named($account, $gw, $p)),
                'changes' => self::rows([
                    ['Serviço', null, $valid['serviceDescription']], ['Serviço municipal', null, $valid['municipalServiceName'].(Js::truthy($valid['municipalServiceCode'] ?? null) ? ' ('.$valid['municipalServiceCode'].')' : '')],
                    ['Valor', null, self::brl(Js::number($valid['value']))], ['Deduções', null, Js::number($valid['deductions']) > 0 ? self::brl(Js::number($valid['deductions'])) : null],
                    ['Data de emissão', null, self::br($valid['effectiveDate'])], ['Impostos', null, $taxes !== [] ? implode(', ', array_map(static fn ($k, $v) => "$k ".self::pct($v), array_keys($taxes), $taxes)) : null],
                    ['Retém ISS', null, $valid['taxes']['retainIss'] ? 'Sim' : null], ['Observações', null, $valid['observations'] !== '' ? $valid['observations'] : null],
                ]),
                'warning' => 'A nota é emitida pela prefeitura via provedor e não dá para desfazer pelo Orvya.',
            ],
            'input' => ['id' => $id, 'payload' => $valid],
        ];
    }

    /** @return array<string, mixed> */
    private function applyInvoice(array $input): array
    {
        $this->charges->issueInvoice((string) $input['id'], Controller::validated(ChargeSchemas::chargeInvoice(), (array) $input['payload']));

        return ['ok' => 'Nota fiscal agendada.', 'titulo' => 'Cobranças', 'link' => self::LINK];
    }

    // ================================================================ apoio

    /** @return list<FinancialAccount> */
    private static function credentialedAccounts(): array
    {
        return FinancialAccount::query()->where('chargeEnabled', true)->orderByDesc('isDefault')->orderBy('name')->get()->all();
    }

    /** A conta pelo id ou pelo nome; sem nenhum, a única conta credenciada e ativa. */
    private function account(array $in): FinancialAccount
    {
        $ref = self::str($in, 'conta');
        $rows = self::credentialedAccounts();
        if ($rows === []) {
            throw self::no('Nenhuma conta está credenciada para emitir cobranças. O credenciamento (Asaas ou Efí) é feito em Financeiro › Configurações › Contas.');
        }
        if ($ref !== '') {
            foreach ($rows as $a) {
                if ($a->id === $ref || mb_strtolower($a->name) === mb_strtolower($ref)) {
                    return $a;
                }
            }
            throw self::no('Conta de cobrança não encontrada. Contas credenciadas: '.implode(', ', array_map(static fn ($a) => $a->name, $rows)).'.');
        }
        $active = array_values(array_filter($rows, static fn ($a) => $a->isActive));
        if (count($active) === 1) {
            return $active[0];
        }
        throw self::no('O escritório tem mais de uma conta de cobrança: informe conta ('.implode(', ', array_map(static fn ($a) => $a->name, $rows)).').');
    }

    /**
     * Parcelas de um parcelamento (carnê no Asaas), pela lista da conta.
     *
     * @return list<array<string, mixed>>
     */
    private function installmentParcels(FinancialAccount $account, string $installment): array
    {
        $out = [];
        for ($page = 1; $page <= 20; $page++) {
            $r = $this->charges->list(Controller::validated(ChargeSchemas::chargeListQuery(), ['accountId' => $account->id, 'page' => $page, 'pageSize' => 100, 'sort' => 'dueDate', 'dir' => 'asc']));
            foreach ($r['items'] as $item) {
                if ((string) ($item['installment'] ?? '') === $installment && ($item['kind'] ?? 'CHARGE') === 'CHARGE') {
                    $out[] = $item;
                }
            }
            if ($page * 100 >= (int) $r['total']) {
                break;
            }
        }

        return $out;
    }

    /**
     * A cobrança lida do provedor com o nome do cliente (no Asaas, ele vem do cadastro, e não da cobrança).
     *
     * @param  array<string, mixed>  $p
     * @return array<string, mixed>
     */
    private function named(FinancialAccount $account, object $gw, array $p): array
    {
        return $this->views->view($p, $this->data->customers($account, $gw, [(string) ($p['customer'] ?? '')]), []);
    }

    /** A cobrança no cabeçalho do cartão: de quem é, quanto e quando vence. @param array<string, mixed> $view */
    private static function item(array $view): string
    {
        return $view['customerName'].' — '.self::brl(Js::number($view['value'])).' — vence '.self::br((string) ($view['dueDate'] ?? ''));
    }

    /** O mesmo pelo id, também do carnê. */
    private function itemOf(FinancialAccount $account, object $gw, string $id): string
    {
        if (! str_starts_with($id, 'carnet:')) {
            return self::item($this->named($account, $gw, $this->rules->payment($gw, $id)));
        }
        if (ChargeGatewayUtils::hasDetails($gw)) {
            $c = $this->charges->carnet(substr($id, 7), $account->id);
            [$name, $count, $value] = [$c['customer']['name'] ?? 'cliente não identificado', $c['parcelsCount'], Js::number($c['value'])];
        } else {
            $parcels = $this->installmentParcels($account, substr($id, 7));
            if ($parcels === []) {
                throw self::no('Carnê não encontrado.');
            }
            [$name, $count, $value] = [$parcels[0]['customerName'], count($parcels), array_sum(array_map(static fn ($p) => Js::number($p['value']), $parcels))];
        }

        return 'Carnê de '.$name.' — '.self::parcels($count).' — '.self::brl($value);
    }

    private static function parcels(int $n): string
    {
        return $n === 1 ? '1 parcela' : "$n parcelas";
    }

    /**
     * Os campos que a alteração grava, como estavam no provedor.
     *
     * @param  array<string, mixed>  $p
     * @return array<string, mixed>
     */
    private static function state(array $p): array
    {
        [$fine, $discount] = [(array) ($p['fine'] ?? []), (array) ($p['discount'] ?? [])];

        return [
            'value' => TenantChargeFormat::fix2($p['value'] ?? 0), 'dueDate' => (string) ($p['dueDate'] ?? ''), 'billingType' => (string) ($p['billingType'] ?? ''),
            'description' => (string) ($p['description'] ?? ''), 'postalService' => Js::truthy($p['postalService'] ?? null), 'interest' => self::pct((float) ($p['interest']['value'] ?? 0)),
            'fine' => self::adjust($fine), 'discount' => self::discount($discount),
        ];
    }

    /** O contato do Orvya ligado à primeira cobrança do PDF (para o cartão), quando houver. */
    private function contactOf(FinancialAccount $account, string $id): ?Contact
    {
        try {
            [, $gw] = $this->accounts->credentialed($account->id);
            $pid = $id;
            if (str_starts_with($id, 'carnet:')) {
                $pid = (string) ($this->views->expandCarnets($gw, [$id])[0] ?? '');
            }
            $p = $pid !== '' ? $gw->getPayment($pid) : null;
            $contactId = is_array($p) ? ($p['contactId'] ?? null) : null;

            return is_string($contactId) ? Contact::query()->whereNull('deletedAt')->find($contactId, ['id', 'name']) : null;
        } catch (Throwable) {
            return null;
        }
    }

    /**
     * Troca a descrição das cobranças de lançamento de processo em segredo de justiça (`secret`) antes de irem ao modelo.
     *
     * @param  list<array<string, mixed>>  $rows
     * @return list<array<string, mixed>>
     */
    private static function shield(array $rows): array
    {
        $secret = FinancialEntry::query()->whereIn('matterId', OfficeSecrecy::matterIds())
            ->where(static fn ($q) => $q->whereIn('id', array_filter(array_column($rows, 'originId')))->orWhereIn('chargeExternalId', array_filter(array_column($rows, 'id'))))
            ->get(['id', 'chargeExternalId']);
        $entries = $secret->pluck('id', 'id');
        $charges = $secret->whereNotNull('chargeExternalId')->pluck('id', 'chargeExternalId');

        return array_map(static fn (array $r) => isset($entries[$r['originId'] ?? '']) || isset($charges[$r['id'] ?? '']) ? ['description' => OfficeSecrecy::ENTRY, 'secret' => true] + $r : $r, $rows);
    }

    /**
     * A linha da cobrança para o Assistente, com os nomes em português.
     *
     * @param  array<string, mixed>  $r
     * @return array<string, mixed>
     */
    private static function row(array $r): array
    {
        $carnet = is_array($r['carnet'] ?? null) ? $r['carnet'] : null;

        return array_filter([
            'id' => $r['id'] ?? null,
            'cliente' => $r['customerName'] ?? null,
            'contatoId' => $r['contactId'] ?? null,
            'valor' => $r['value'] ?? null,
            'vencimento' => $r['dueDate'] ?? null,
            'situacao' => $r['statusLabel'] ?? null,
            'forma' => $r['billingTypeLabel'] ?? null,
            'descricao' => $r['description'] ?? null,
            'pagaEm' => $r['paymentDate'] ?? null,
            'parcela' => Js::truthy($r['installmentNumber'] ?? null) ? $r['installmentNumber'] : null,
            'carneId' => Js::truthy($r['installment'] ?? null) && ! $carnet ? 'carnet:'.$r['installment'] : null,
            'carne' => $carnet ? ['parcelas' => $carnet['parcels'], 'pagas' => $carnet['paid'], 'proximoVencimento' => $carnet['nextDueDate']] : null,
            'boleto' => $r['bankSlipUrl'] ?? null,
            'fatura' => $r['invoiceUrl'] ?? null,
            'origem' => isset($r['origin']) ? ($r['origin'] === 'bill' ? 'fatura do Orvya' : 'lançamento do Orvya') : null,
            'emitidaNo' => ($r['source'] ?? null) === 'PROVIDER' ? 'painel do provedor' : null,
            'alteravel' => $r['editable'] ?? null,
            'removivel' => $r['removable'] ?? null,
            'notaFiscal' => is_array($r['invoice'] ?? null) ? ($r['invoice']['status'] ?? null) : null,
        ], static fn ($v) => $v !== null);
    }

    /** @return list<mixed>|null */
    private static function history(mixed $h): ?array
    {
        if (! is_array($h)) {
            return null;
        }
        $shown = array_slice(array_values($h), 0, 15);

        return count($h) > count($shown) ? [...$shown, ['aviso' => 'Mostrando '.count($shown).' de '.count($h).' registros do histórico.']] : $shown;
    }

    /** @return list<string> */
    private static function ids(array $in): array
    {
        $raw = $in['ids'] ?? ($in['id'] ?? []);
        $raw = is_array($raw) ? $raw : [$raw];

        return array_values(array_unique(array_filter(array_map(static fn ($v) => is_scalar($v) ? trim((string) $v) : '', $raw), static fn ($v) => $v !== '')));
    }

    private static function adjustType(array $in, string $key, string $default): string
    {
        return match (self::str($in, $key)) {
            'fixo' => 'FIXED',
            'percentual' => 'PERCENTAGE',
            default => in_array($default, ['FIXED', 'PERCENTAGE'], true) ? $default : 'PERCENTAGE',
        };
    }

    private static function money(mixed $v): string
    {
        if (is_string($v)) {
            $v = str_contains($v, ',') ? str_replace(['.', ','], ['', '.'], $v) : $v;
        }

        return is_numeric($v) ? number_format((float) $v, 2, '.', '') : '';
    }

    private static function date(array $in, string $key): ?string
    {
        $v = self::str($in, $key);

        return preg_match('/^\d{4}-\d{2}-\d{2}$/', $v) ? $v : null;
    }

    private static function brl(float $v): string
    {
        return 'R$ '.number_format($v, 2, ',', '.');
    }

    private static function pct(float|int|string $v): string
    {
        return rtrim(rtrim(number_format((float) $v, 4, ',', '.'), '0'), ',').'%';
    }

    /** Multa ou desconto no tipo em que é gravado: em reais ou em porcentagem. @param array<string, mixed> $a */
    private static function adjust(array $a, string $none = 'Nenhuma'): string
    {
        $value = (float) ($a['value'] ?? 0);

        return $value <= 0 ? $none : (($a['type'] ?? null) === 'FIXED' ? self::brl($value) : self::pct($value));
    }

    /** O desconto e até quando ele vale. @param array<string, mixed> $d */
    private static function discount(array $d): string
    {
        $days = (int) ($d['dueDateLimitDays'] ?? 0);

        return self::adjust($d, 'Nenhum').((float) ($d['value'] ?? 0) <= 0 ? '' : ' até '.($days > 0 ? ($days === 1 ? '1 dia antes do vencimento' : "$days dias antes do vencimento") : 'o vencimento'));
    }

    private static function br(string $date): string
    {
        return preg_match('/^(\d{4})-(\d{2})-(\d{2})/', $date, $m) ? "$m[3]/$m[2]/$m[1]" : $date;
    }

    /** @param list<array{0: string, 1: ?string, 2: ?string}> $rows */
    private static function rows(array $rows): array
    {
        $out = [];
        foreach ($rows as [$label, $before, $after]) {
            if (($before === null || $before === '') && ($after === null || $after === '')) {
                continue;
            }
            $out[] = ['label' => $label, 'before' => $before, 'after' => $after];
        }

        return $out;
    }

    private static function str(array $in, string $key): string
    {
        return is_scalar($in[$key] ?? null) ? trim((string) $in[$key]) : '';
    }

    private static function no(string $message): AppError
    {
        return new AppError(422, 'CAPTAIN_CHARGES', $message);
    }

    /** Motivo da falha, para o Assistente e para o cartão. */
    private static function failure(Throwable $e): string
    {
        if ($e instanceof AppError) {
            $fields = $e->details['fieldErrors'] ?? null;
            if (is_array($fields) && $fields !== []) {
                return 'Dados inválidos: '.implode('; ', array_map(static fn ($f) => (self::FIELD_LABELS[explode('.', (string) ($f['path'] ?? ''))[0]] ?? 'campo').': '.rtrim((string) ($f['message'] ?? 'inválido'), '.'), $fields)).'.';
            }

            return $e->getMessage();
        }
        report($e);

        return 'Não foi possível concluir agora no provedor de cobranças.';
    }
}
