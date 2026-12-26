<?php

namespace Tests\Unit;

use App\Modules\Matters\Schemas as MatterSchemas;
use App\Modules\Repository\Tasks\AdminTaskService;
use App\Modules\Subscription\BillingUtil;
use App\Modules\Superadmin\AuditLabels;
use App\Modules\Superadmin\System\SystemController;
use FilesystemIterator;
use PhpToken;
use PHPUnit\Framework\TestCase;
use RecursiveDirectoryIterator;
use RecursiveIteratorIterator;
use SplFileInfo;

/**
 * Toda ação gravada na auditoria tem nome em português (AuditLabels): sem ele, Atividades mostra o código técnico. O
 * teste lê o código de `app/`: a ação escrita por extenso é conferida direto; a montada em tempo de execução precisa
 * estar em `built()`, com as chaves que pode gerar.
 */
class AuditLabelsTest extends TestCase
{
    private const ACTION = '/^[a-zA-Z_]+(\.[\w-]+)+$/D';

    /** Arquivos que montam a ação (ou a recebem por parâmetro) e tudo o que gravam assim. @return array<string, list<string>> */
    private static function built(): array
    {
        $each = static fn (array $values, string $prefix, string $suffix = ''): array => array_values(array_map(static fn (string $v): string => $prefix.strtolower($v).$suffix, $values));
        // Pago e vencido têm ação própria, escrita por extenso.
        $statuses = array_diff(BillingUtil::KNOWN_INVOICE_STATUSES, BillingUtil::PAID_STATUSES);

        return [
            'Core/Database/DatabaseRuntime.php' => ['database.transfer.rollback', 'database.transfer.complete'],
            'Core/Support/MemberRemoval.php' => ['matter.update', 'consultation.update'],
            'Core/Support/UserDeletion.php' => ['user.delete', 'user.self_delete'],
            'Modules/Asaas/TenantAsaasService.php' => [...$each(['ASAAS', 'EFI'], 'financial.account.', '.settings'), ...$each(['ASAAS', 'EFI'], 'financial.account.', '.remove')],
            'Modules/Billing/BillingService.php' => ['honorary.create', 'honorary.update', 'expense.create', 'expense.update'],
            'Modules/Contacts/PartyDocuments.php' => ['matter.courtPartyAdded'],
            'Modules/History/HistoryService.php' => ['contact.restore', 'matter.restore', 'consultation.restore', 'financial.entry.restore'],
            'Modules/Matters/MatterBulk.php' => $each(MatterSchemas::MATTER_BULK_ACTIONS, 'matter.bulk.'),
            'Modules/Office/MembersService.php' => ['membership.update', 'membership.activate', 'membership.deactivate'],
            'Modules/Repository/Tasks/AdminTaskService.php' => [...AdminTaskService::WRITES, ...$each(AdminTaskService::WRITES, '', '.request'), ...$each(AdminTaskService::WRITES, '', '.failed')],
            'Modules/Subscription/BillingEventsService.php' => $each($statuses, 'billing.invoice.'),
            'Modules/Subscription/PlanChange.php' => ['tenant.plan.change', 'subscription.plan.change'],
            'Modules/Superadmin/Libredesk/LibredeskSyncService.php' => $each(['ADOPT', 'CREATE', 'UPDATE'], 'libredesk.agent.'),
            'Modules/Superadmin/System/CliGateway.php' => ['cli.opened', 'cli.denied', 'cli.blocked', 'cli.closed', 'cli.expired'],
            // `retry-failed` grava `system.queue.retry`.
            'Modules/Superadmin/System/SystemController.php' => $each(array_diff(array_keys(SystemController::ACTIONS), ['retry-failed']), 'system.action.'),
            'Modules/Superadmin/UsersAdminService.php' => ['user.update', 'user.deactivate', 'user.reactivate'],
            'Modules/Trash/TrashService.php' => ['contact.restore', 'matter.restore', 'consultation.restore', 'document.restore'],
        ];
    }

    /**
     * Valores de `'action' =>` em `app/`: as ações por extenso e, nas chamadas da auditoria, os arquivos que as montam.
     *
     * @return array{written: array<string, string>, built: list<string>}
     */
    private static function scan(): array
    {
        $root = dirname(__DIR__, 2).'/app/';
        $written = [];
        $built = [];
        /** @var SplFileInfo $file */
        foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root, FilesystemIterator::SKIP_DOTS)) as $file) {
            $code = $file->getExtension() === 'php' ? (string) file_get_contents($file->getPathname()) : '';
            if (! str_contains($code, "'action'")) {
                continue;
            }
            $path = substr($file->getPathname(), strlen($root));
            $tokens = array_values(array_filter(PhpToken::tokenize($code), static fn (PhpToken $t): bool => ! $t->isIgnorable()));
            foreach ($tokens as $i => $token) {
                if ($token->text !== "'action'" || ($tokens[$i + 1]->text ?? '') !== '=>') {
                    continue;
                }
                $value = self::value($tokens, $i + 2);
                $strings = array_map(static fn (PhpToken $t): string => trim($t->text, "'"), array_filter($value, static fn (PhpToken $t): bool => $t->id === T_CONSTANT_ENCAPSED_STRING));
                $actions = array_filter($strings, static fn (string $s): bool => preg_match(self::ACTION, $s) === 1);
                foreach ($actions as $action) {
                    $written[$action] ??= $path.':'.$token->line;
                }
                // Por extenso: uma ação, ou a escolha entre ações (`$x ? 'a.b' : 'a.c'`).
                $literal = $actions !== [] && (count($value) === 1 || array_filter($value, static fn (PhpToken $t): bool => $t->text === '?') !== []);
                if (! $literal && self::audited($tokens, $i)) {
                    $built[$path] = $path;
                }
            }
        }

        return ['written' => $written, 'built' => array_values($built)];
    }

    /** @param list<PhpToken> $tokens @return list<PhpToken> a expressão que começa em `$from`, até a vírgula ou o fim do array */
    private static function value(array $tokens, int $from): array
    {
        $out = [];
        for ($depth = 0, $i = $from; isset($tokens[$i]); $i++) {
            $text = $tokens[$i]->text;
            if ($depth === 0 && in_array($text, [',', ']', ')'], true)) {
                break;
            }
            $depth += in_array($text, ['[', '(', '{'], true) ? 1 : (in_array($text, [']', ')', '}'], true) ? -1 : 0);
            $out[] = $tokens[$i];
        }

        return $out;
    }

    /**
     * A chave está no array principal de `log(`, `logMany(`, `insertRows(` ou `create(` da auditoria? Dentro de `before`
     * ou `after`, `action` é só um dado do registro.
     *
     * @param  list<PhpToken>  $tokens
     */
    private static function audited(array $tokens, int $key): bool
    {
        $arrays = 0;
        for ($depth = 0, $i = $key - 1; $i > 0; $i--) {
            $text = $tokens[$i]->text;
            if (in_array($text, [']', ')', '}'], true)) {
                $depth++;
            } elseif (in_array($text, ['[', '(', '{'], true) && $depth-- === 0) {
                $depth = 0;
                if ($text === '{') {
                    return false;
                }
                $arrays += $text === '[' ? 1 : 0;
                if ($text === '(' && in_array($tokens[$i - 1]->text, ['log', 'logMany', 'insertRows', 'create'], true)) {
                    $target = implode('', array_map(static fn (PhpToken $t): string => $t->text, array_slice($tokens, max(0, $i - 8), min(8, $i))));

                    return $arrays === 1 && preg_match('/audit/i', $target) === 1;
                }
            }
        }

        return false;
    }

    public function test_toda_acao_escrita_no_codigo_tem_nome(): void
    {
        $written = self::scan()['written'];
        // A leitura do código continua achando as ações: um número baixo seria o teste passando sem conferir nada.
        $this->assertGreaterThan(300, count($written));
        $this->assertSame([], array_diff_key($written, AuditLabels::LABELS), 'Ação da auditoria sem nome: inclua em AuditLabels::LABELS.');
    }

    public function test_acao_montada_em_tempo_de_execucao_tem_nome(): void
    {
        $expected = array_keys(self::built());
        $found = self::scan()['built'];
        sort($expected);
        sort($found);
        $this->assertSame($expected, $found, 'Este arquivo monta a ação da auditoria: inclua em built() as chaves que ele grava.');
        $this->assertSame([], array_values(array_diff(array_merge(...array_values(self::built())), array_keys(AuditLabels::LABELS))), 'Ação da auditoria sem nome: inclua em AuditLabels::LABELS.');
    }

    /** Áreas do menu de Atividades (frontend): cada uma traz ação que o sistema grava, e nenhuma ação cai em duas. */
    public function test_area_de_atividades_tem_acao_propria(): void
    {
        $file = dirname(__DIR__, 3).'/frontend/apps/web/src/modules/superadmin/pages/activity/areas.ts';
        if (! is_file($file)) {
            $this->markTestSkipped('Sem o frontend nesta cópia do repositório.');
        }
        $code = (string) file_get_contents($file);
        preg_match_all("/\\{ value: '([^']+)', label: '[^']+'(?:, except: '([^']+)')? \\}/", $code, $areas, PREG_SET_ORDER);
        $this->assertNotEmpty($areas);
        $this->assertCount(substr_count($code, 'value: \''), $areas, 'Área escrita em outro formato: o teste não a leu.');
        // Só o que o código grava: AuditLabels também dá nome a registro antigo de recurso que saiu do sistema.
        $actions = array_unique([...array_keys(self::scan()['written']), ...array_merge(...array_values(self::built()))]);
        $owner = [];
        foreach ($areas as $area) {
            $except = $area[2] ?? null;
            $own = array_filter($actions, static fn (string $a): bool => str_starts_with($a, $area[1]) && ($except === null || ! str_starts_with($a, $except)));
            $this->assertNotEmpty($own, "A área {$area[1]} não traz nenhuma ação gravada pelo sistema.");
            foreach ($own as $action) {
                $this->assertArrayNotHasKey($action, $owner, "$action aparece em duas áreas.");
                $owner[$action] = $area[1];
            }
        }
        $this->assertSame('billing.invoice.', $owner['billing.invoice.paid'] ?? null);
        $this->assertSame('billing.', $owner['billing.dunning.pause'] ?? null);
    }

    public function test_nome_e_texto_para_a_pessoa(): void
    {
        foreach (AuditLabels::LABELS as $action => $label) {
            $this->assertMatchesRegularExpression('/^\p{Lu}/u', $label, $action);
            $this->assertDoesNotMatchRegularExpression('/[a-z]\.[a-z]|_|\(s\)|captain|libredesk|webhook/i', $label, $action);
        }
    }
}
