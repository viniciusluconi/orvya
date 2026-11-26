<?php

namespace Tests\Feature;

use App\Models\Comment;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\Document;
use App\Models\Expense;
use App\Models\Honorary;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\Membership;
use App\Models\StakeholderRole;
use App\Models\Tenant;
use App\Models\TenantExport;
use App\Models\User;
use Closure;
use Illuminate\Support\Facades\DB as Database;
use Tests\TestCase;
use Throwable;

/**
 * Isolamento na camada de banco, independente da aplicação (intenção de isolation.database.test.ts): as escritas usam
 * a conexão administrativa, que ignora o RLS, para provar que as FKs compostas, os gatilhos de arrays de IDs e as
 * restrições de chave S3 do `rls.sql` recusam sozinhos a referência a outro escritório.
 */
class IsolamentoBancoTest extends TestCase
{
    /** @return array{tenant: Tenant, user: User} */
    private function office(): array
    {
        ['tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();

        return ['tenant' => $tenant, 'user' => $user];
    }

    private function contact(array $o, string $name = 'Contato'): Contact
    {
        return Contact::admin()->create(['tenantId' => $o['tenant']->id, 'kind' => 'PERSON', 'name' => $name, 'createdById' => $o['user']->id]);
    }

    /** Executa a escrita e devolve o SQLSTATE da recusa, ou null se foi aceita. */
    private static function sqlState(Closure $write): ?string
    {
        return self::refusal($write)[0] ?? null;
    }

    /** @return array{0: string, 1: string}|null SQLSTATE e mensagem da recusa */
    private static function refusal(Closure $write): ?array
    {
        try {
            $write();
        } catch (Throwable $e) {
            $previous = $e->getPrevious() ?? $e;
            $code = $previous instanceof \PDOException ? ($previous->errorInfo[0] ?? (string) $previous->getCode()) : (string) $e->getCode();
            if (Database::connection('admin')->transactionLevel() > 0) {
                Database::connection('admin')->rollBack();
            }

            return [(string) $code, $e->getMessage()];
        }

        return null;
    }

    private const TRIGGER = 'Referência inexistente ou fora do escritório';

    private function assertTrigger(Closure $write, string $label = ''): void
    {
        $r = self::refusal($write);
        $this->assertSame('23503', $r[0] ?? null, $label);
        $this->assertStringContainsString(self::TRIGGER, $r[1], $label);
    }

    private function assertCheck(Closure $write, string $constraint, string $label = ''): void
    {
        $r = self::refusal($write);
        $this->assertSame('23514', $r[0] ?? null, $label);
        $this->assertStringContainsString($constraint, $r[1], $label);
    }

    public function test_toda_fk_entre_tabelas_de_escritorio_tem_a_companheira_com_tenant_id(): void
    {
        $missing = Database::connection('owner')->select(<<<'SQL'
            WITH t AS (SELECT attrelid FROM pg_attribute WHERE attname = 'tenantId' AND NOT attisdropped),
            fk AS (
              SELECT c.conrelid, c.confrelid, c.conname,
                     array(SELECT attname::text FROM pg_attribute WHERE attrelid = c.conrelid AND attnum = ANY (c.conkey) ORDER BY 1) AS cols
              FROM pg_constraint c
              WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
                AND c.conrelid IN (SELECT attrelid FROM t) AND c.confrelid IN (SELECT attrelid FROM t))
            SELECT a.conname FROM fk a
            WHERE NOT ('tenantId' = ANY (a.cols))
              AND NOT EXISTS (SELECT 1 FROM fk b WHERE b.conrelid = a.conrelid AND b.confrelid = a.confrelid AND 'tenantId' = ANY (b.cols) AND b.cols @> a.cols)
            ORDER BY 1
            SQL);
        $this->assertSame([], array_column($missing, 'conname'), 'relação entre tabelas de escritório sem a FK composta (tenantId, coluna)');
    }

    public function test_fk_composta_recusa_processo_de_outro_escritorio_mesmo_pelo_admin(): void
    {
        $a = $this->office();
        $b = $this->office();
        $matterB = Matter::admin()->create(['tenantId' => $b['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Processo de B', 'responsibleId' => $b['user']->id, 'createdById' => $b['user']->id]);
        $doc = ['tenantId' => $a['tenant']->id, 'kind' => 'LINK', 'description' => 'Documento', 'responsibleId' => $a['user']->id, 'createdById' => $a['user']->id];

        $this->assertSame('23503', self::sqlState(static fn () => Document::admin()->create($doc + ['matterId' => $matterB->id])));
        $matterA = Matter::admin()->create(['tenantId' => $a['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Processo de A', 'responsibleId' => $a['user']->id, 'createdById' => $a['user']->id]);
        $this->assertNull(self::sqlState(static fn () => Document::admin()->create($doc + ['matterId' => $matterA->id])));
    }

    public function test_vinculos_com_atendimento_sao_desfeitos_quando_ele_e_excluido(): void
    {
        $defs = Database::connection('owner')->select(<<<'SQL'
            SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
            WHERE conname IN ('Document_consultationId_tenant_fkey', 'Expense_consultationId_tenant_fkey', 'Honorary_consultationId_tenant_fkey')
            ORDER BY conname
            SQL);
        $this->assertSame(['Document_consultationId_tenant_fkey', 'Expense_consultationId_tenant_fkey', 'Honorary_consultationId_tenant_fkey'], array_column($defs, 'conname'));
        foreach ($defs as $row) {
            $this->assertStringContainsString('ON DELETE SET NULL ("consultationId")', $row->def, $row->conname);
            $this->assertStringContainsString('DEFERRABLE INITIALLY DEFERRED', $row->def, $row->conname);
        }

        $a = $this->office();
        $tid = $a['tenant']->id;
        $uid = $a['user']->id;
        $client = $this->contact($a, 'Cliente do atendimento');
        $consultation = Consultation::admin()->create(['tenantId' => $tid, 'subject' => 'Atendimento excluído', 'responsibleId' => $uid, 'createdById' => $uid, 'clientIds' => [$client->id]]);
        $link = ['tenantId' => $tid, 'consultationId' => $consultation->id, 'responsibleId' => $uid];
        $doc = Document::admin()->create($link + ['kind' => 'LINK', 'description' => 'Documento do atendimento', 'createdById' => $uid]);
        $expense = Expense::admin()->create($link + ['kind' => 'REIMBURSABLE', 'date' => '2026-11-26', 'value' => '10.00', 'description' => 'Despesa do atendimento', 'clientId' => $client->id, 'attachmentKeys' => []]);
        $honorary = Honorary::admin()->create($link + ['kind' => 'FIXED', 'description' => 'Honorário do atendimento', 'value' => '100.00', 'clientId' => $client->id]);

        $this->assertNull(self::sqlState(static fn () => Consultation::admin()->where('id', $consultation->id)->delete()));
        $this->assertNull(Consultation::admin()->find($consultation->id));
        $this->assertNull(Document::admin()->find($doc->id)->consultationId);
        $this->assertNull(Expense::admin()->find($expense->id)->consultationId);
        $this->assertNull(Honorary::admin()->find($honorary->id)->consultationId);
    }

    public function test_arrays_de_ids_recusam_alvo_de_outro_escritorio(): void
    {
        $a = $this->office();
        $b = $this->office();
        $mine = $this->contact($a);
        $foreign = $this->contact($b);
        $consultation = static fn (array $clientIds) => Consultation::admin()->create(['tenantId' => $a['tenant']->id, 'subject' => 'Atendimento', 'responsibleId' => $a['user']->id, 'createdById' => $a['user']->id, 'clientIds' => $clientIds]);
        $comment = static fn (array $mentions) => Comment::admin()->create(['tenantId' => $a['tenant']->id, 'authorId' => $a['user']->id, 'kind' => 'MANUAL', 'text' => 'Comentário', 'mentions' => $mentions]);

        $this->assertTrigger(static fn () => $consultation([$mine->id, $foreign->id]));
        $this->assertTrigger(static fn () => $comment([$b['user']->id]));
        $this->assertTrigger(static fn () => $comment(['usuario-inexistente']));
        $this->assertNull(self::sqlState(static fn () => $consultation([$mine->id])));
        $this->assertNull(self::sqlState(static fn () => $comment([$a['user']->id])));
        $this->assertSame(0, Consultation::admin()->where('tenantId', $a['tenant']->id)->whereRaw('? = ANY("clientIds")', [$foreign->id])->count());
    }

    public function test_alvo_citado_em_array_nao_some_nem_muda_de_escritorio(): void
    {
        $a = $this->office();
        $b = $this->office();
        $client = $this->contact($a, 'Cliente citado');
        Consultation::admin()->create(['tenantId' => $a['tenant']->id, 'subject' => 'Atendimento', 'responsibleId' => $a['user']->id, 'createdById' => $a['user']->id, 'clientIds' => [$client->id]]);
        // Vínculo sem lista de tarefas nem outra referência: só a menção o prende ao escritório.
        $mentioned = User::admin()->create(['email' => 'mencao-'.self::uid().'@teste.local', 'name' => 'Pessoa mencionada', 'passwordHash' => password_hash(self::PASSWORD, PASSWORD_BCRYPT, ['cost' => 4])]);
        Membership::admin()->create(['tenantId' => $a['tenant']->id, 'userId' => $mentioned->id, 'profile' => 'AUTONOMOUS_LAWYER', 'status' => 'ACTIVE']);
        Comment::admin()->create(['tenantId' => $a['tenant']->id, 'authorId' => $a['user']->id, 'kind' => 'MANUAL', 'text' => 'Menção', 'mentions' => [$mentioned->id]]);

        $this->assertTrigger(static fn () => Contact::admin()->where('id', $client->id)->delete());
        $this->assertNotNull(self::sqlState(static fn () => Contact::admin()->where('id', $client->id)->update(['tenantId' => $b['tenant']->id])));
        $this->assertTrigger(static fn () => Membership::admin()->where('tenantId', $a['tenant']->id)->where('userId', $mentioned->id)->delete());
        $this->assertSame($a['tenant']->id, Contact::admin()->find($client->id)->tenantId);
        $this->assertSame(1, Membership::admin()->where('tenantId', $a['tenant']->id)->where('userId', $mentioned->id)->count());
    }

    public function test_qualificacao_global_vale_e_a_de_outro_escritorio_nao(): void
    {
        $a = $this->office();
        $b = $this->office();
        $matter = Matter::admin()->create(['tenantId' => $a['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Processo', 'responsibleId' => $a['user']->id, 'createdById' => $a['user']->id]);
        $party = fn (string $roleId) => MatterParty::admin()->create(['tenantId' => $a['tenant']->id, 'matterId' => $matter->id, 'contactId' => $this->contact($a)->id, 'roleId' => $roleId]);
        $global = StakeholderRole::admin()->whereNull('tenantId')->value('id');
        $foreignRole = StakeholderRole::admin()->create(['tenantId' => $b['tenant']->id, 'name' => 'Qualificação de B '.self::uid()]);

        $this->assertNotNull($global, 'o banco de teste precisa das qualificações globais do seed');
        $this->assertNull(self::sqlState(static fn () => $party($global)));
        $this->assertTrigger(static fn () => $party($foreignRole->id));
    }

    public function test_referencias_em_array_exigem_read_committed(): void
    {
        $a = $this->office();
        $admin = Database::connection('admin');
        $state = self::refusal(static function () use ($admin, $a) {
            $admin->beginTransaction();
            $admin->statement('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
            Comment::admin()->create(['tenantId' => $a['tenant']->id, 'authorId' => $a['user']->id, 'kind' => 'MANUAL', 'text' => 'Snapshot fixo', 'mentions' => [$a['user']->id]]);
            $admin->commit();
        });
        $this->assertSame('23503', $state[0] ?? null);
        $this->assertStringContainsString('exigem READ COMMITTED', $state[1]);
        $this->assertSame(0, Comment::admin()->where('tenantId', $a['tenant']->id)->where('text', 'Snapshot fixo')->count());
    }

    public function test_chave_s3_precisa_do_prefixo_do_proprio_escritorio(): void
    {
        $a = $this->office();
        $b = $this->office();
        $ta = $a['tenant']->id;
        $tb = $b['tenant']->id;
        $doc = fn (?string $key) => Document::admin()->create(['tenantId' => $ta, 'kind' => 'FILE', 'description' => 'Arquivo', 'responsibleId' => $a['user']->id, 'createdById' => $a['user']->id, 'storageKey' => $key]);

        $this->assertNull(self::sqlState(static fn () => $doc("tenants/$ta/documents/ok.pdf")));
        $this->assertNull(self::sqlState(static fn () => $doc(null)));
        foreach (["tenants/$tb/documents/alheio.pdf", "tenants/$ta/../$tb/x.pdf", "tenants/$ta/./x.pdf", "tenants/$ta/sub\\x.pdf", 'platform/documents/x.pdf', "exports/$ta/x.zip", "tenants/{$ta}x/y.pdf"] as $bad) {
            $this->assertCheck(static fn () => $doc($bad), 'Document_storageKey_tenant_check', $bad);
        }

        $client = $this->contact($a);
        $expense = static fn (array $keys) => Expense::admin()->create(['tenantId' => $ta, 'kind' => 'REIMBURSABLE', 'date' => '2026-11-10', 'value' => '10.00', 'description' => 'Despesa', 'clientId' => $client->id, 'responsibleId' => $a['user']->id, 'attachmentKeys' => $keys]);
        $this->assertCheck(static fn () => $expense(["tenants/$ta/expenses/a.pdf", "tenants/$tb/expenses/b.pdf"]), 'Expense_attachmentKeys_tenant_check');
        $this->assertNull(self::sqlState(static fn () => $expense(["tenants/$ta/expenses/a.pdf"])));

        $export = static fn (string $key) => TenantExport::admin()->create(['tenantId' => $ta, 'requestedById' => $a['user']->id, 'status' => 'READY', 'fileKey' => $key]);
        $this->assertNull(self::sqlState(static fn () => $export("exports/$ta/export.zip")));
        $this->assertCheck(static fn () => $export("tenants/$ta/export.zip"), 'TenantExport_fileKey_tenant_check');
    }
}
