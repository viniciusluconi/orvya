<?php

namespace Tests\Feature;

use App\Core\Shared\Validators;
use App\Models\Activity;
use App\Models\Contact;
use App\Models\FinancialEntry;
use App\Models\Matter;
use App\Models\Publication;
use App\Models\PublicationSearch;
use App\Models\Tenant;
use Illuminate\Support\Carbon;

/** Processos, publicações, prazos, agenda e financeiro pelo atendimento: isolamento, permissão, segredo de justiça e escrita. */
class AtendeOfficeToolsTest extends AtendeTestCase
{
    private static function cnj(): string
    {
        $n7 = (string) random_int(1_000_000, 9_999_999);

        return $n7.Validators::cnjCheckDigits($n7, '2025', '8', '26', '0100').'20258260100';
    }

    /** @param array<string, mixed> $owner @param array<string, mixed> $extra */
    private function matter(array $owner, array $extra = []): Matter
    {
        return Matter::admin()->create($extra + ['tenantId' => $owner['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Processo '.self::uid(), 'responsibleId' => $owner['user']->id, 'createdById' => $owner['user']->id, 'cnjNumber' => self::cnj()]);
    }

    /** @param array<string, array<string, int>> $limits */
    private function limits(array $owner, array $limits): void
    {
        Tenant::admin()->where('id', $owner['tenant']->id)->update(['customLimits' => json_encode($limits)]);
    }

    public function test_processo_de_outro_escritorio_ou_sem_acesso_nao_aparece(): void
    {
        $a = $this->createTenantWithOwner();
        $b = $this->createTenantWithOwner();
        $foreign = $this->matter($b);
        $private = $this->matter($a, ['visibility' => 'PRIVATE']);
        $talk = $this->signedIn($a['user']->id);
        $this->assertStringContainsString('não encontrado', $this->refused('orvya_ver_processo', ['processo_id' => $foreign->id], $talk));
        $this->assertArrayNotHasKey('processos', $this->ok('orvya_buscar_processos', ['busca' => $foreign->cnjNumber], $talk));
        $this->assertSame($private->id, $this->ok('orvya_buscar_processos', ['busca' => $private->cnjNumber], $talk)['processos'][0]['id']);

        $member = $this->signedIn($this->addMember($a['tenant']->id, 'AUTONOMOUS_LAWYER')['user']->id);
        $this->assertStringContainsString('não encontrado', $this->refused('orvya_ver_processo', ['processo_id' => $private->id], $member));
        $this->refused('orvya_corrigir_processo', ['processo_id' => $private->id, 'assunto' => 'x'], $member);
        $this->assertArrayNotHasKey('processos', $this->ok('orvya_buscar_processos', ['busca' => $private->cnjNumber], $member));
    }

    public function test_segredo_de_justica_fica_fora_de_tudo(): void
    {
        $owner = $this->createTenantWithOwner();
        $talk = $this->signedIn($owner['user']->id);
        $base = ['tenantId' => $owner['tenant']->id];
        $secret = $this->matter($owner, ['title' => 'Guarda reservada', 'judicialSecrecy' => true]);
        $deadline = Activity::admin()->create($base + ['type' => 'DEADLINE', 'title' => 'Contestar guarda', 'dueDate' => '2030-01-10', 'status' => 'OPEN', 'matterId' => $secret->id, 'responsibleId' => $owner['user']->id, 'createdById' => $owner['user']->id]);
        $publication = Publication::admin()->create($base + ['publishedAt' => Carbon::now(), 'journal' => 'DJE', 'content' => 'Intimação da guarda reservada', 'cnjNumber' => $secret->cnjNumber, 'status' => 'RECEIVED', 'source' => 'MANUAL']);

        foreach ([['orvya_buscar_processos', ['busca' => 'Guarda reservada']], ['orvya_prazos', []], ['orvya_buscar_publicacoes', []]] as [$name, $arguments]) {
            $answer = $this->ok($name, $arguments, $talk);
            $this->assertStringContainsString('segredo de justiça', $answer['nao_mostrados'], $name);
            $this->assertStringNotContainsStringIgnoringCase('guarda', json_encode($answer), $name);
        }
        $refused = [
            ['orvya_ver_processo', ['processo_id' => $secret->id]], ['orvya_corrigir_processo', ['processo_id' => $secret->id, 'assunto' => 'x']], ['orvya_monitoramento_do_processo', ['processo_id' => $secret->id, 'acao' => 'ligar']],
            ['orvya_verificar_processo_agora', ['processo_id' => $secret->id]], ['orvya_prazos', ['processo_id' => $secret->id]], ['orvya_gerenciar_prazo', ['acao' => 'concluir', 'prazo_id' => $deadline->id]],
            ['orvya_gerenciar_prazo', ['acao' => 'criar', 'titulo' => 'x', 'data' => '2030-01-10', 'processo_id' => $secret->id]], ['orvya_ver_publicacao', ['publicacao_id' => $publication->id]],
        ];
        foreach ($refused as [$name, $arguments]) {
            $this->assertStringContainsString('segredo de justiça', $this->refused($name, $arguments, $talk), $name);
        }
    }

    public function test_cadastra_corrige_e_monitora_um_processo(): void
    {
        $owner = $this->createTenantWithOwner();
        $this->limits($owner, ['monitoredLawsuits' => ['value' => 5]]);
        $talk = $this->signedIn($owner['user']->id);
        $client = Contact::admin()->create(['tenantId' => $owner['tenant']->id, 'kind' => 'PERSON', 'name' => 'Cliente '.self::uid(), 'createdById' => $owner['user']->id]);
        $cnj = self::cnj();
        $this->assertStringContainsString('CNJ', $this->refused('orvya_cadastrar_processo', ['numero' => '123', 'cliente' => 'X', 'qualificacao_do_cliente' => 'Autor'], $talk));
        $done = $this->confirmed('orvya_cadastrar_processo', ['numero' => $cnj, 'cliente' => mb_strtoupper($client->name), 'qualificacao_do_cliente' => 'Autor', 'parte_contraria' => 'Empresa Ré', 'qualificacao_da_parte_contraria' => 'Réu', 'classe' => 'Procedimento Comum', 'monitorar' => 'nao'], $talk);
        $id = $done['processo']['id'];
        $view = $this->ok('orvya_ver_processo', ['processo_id' => $id], $talk);
        $this->assertSame('desligado', $view['monitoramento']['situacao']);
        $this->assertCount(2, $view['partes']);
        $this->assertSame(1, Contact::admin()->where('tenantId', $owner['tenant']->id)->where('name', $client->name)->count());
        $this->assertStringContainsString('já está cadastrado', $this->refused('orvya_cadastrar_processo', ['numero' => $cnj, 'cliente' => 'X', 'qualificacao_do_cliente' => 'Autor'], $talk));

        $this->confirmed('orvya_corrigir_processo', ['processo_id' => $id, 'assunto' => 'Rescisão', 'valor_da_causa' => 'R$ 1.500,50'], $talk);
        $matter = Matter::admin()->with('parties')->find($id);
        $this->assertSame(['Rescisão', 1500.5, 'Procedimento Comum', $cnj], [$matter->subject, (float) (string) $matter->claimValue, $matter->actionType, $matter->cnjNumber]);
        $this->assertCount(2, $matter->parties);

        $this->confirmed('orvya_monitoramento_do_processo', ['processo_id' => $id, 'acao' => 'ligar'], $talk);
        $this->assertTrue(Matter::admin()->find($id)->isMonitored);
        $this->assertSame('ligado', $this->ok('orvya_ver_processo', ['processo_id' => $id], $talk)['monitoramento']['situacao']);
        $this->assertStringContainsString('monitoramento desligado', $this->refused('orvya_corrigir_processo', ['processo_id' => $id, 'numero' => self::cnj()], $talk));
        $this->assertTrue($this->ok('orvya_verificar_processo_agora', ['processo_id' => $id], $talk)['feito']);
        $this->assertStringContainsString('30 minutos', $this->refused('orvya_verificar_processo_agora', ['processo_id' => $id], $this->next($talk)));
        $this->confirmed('orvya_monitoramento_do_processo', ['processo_id' => $id, 'acao' => 'desligar'], $talk);
        $this->assertFalse(Matter::admin()->find($id)->isMonitored);
    }

    public function test_publicacoes_e_oab_acompanhada(): void
    {
        $owner = $this->createTenantWithOwner();
        $this->limits($owner, ['publicationNames' => ['value' => 3]]);
        $talk = $this->signedIn($owner['user']->id);
        $done = $this->confirmed('orvya_gerenciar_oab_monitorada', ['acao' => 'incluir', 'nome' => 'Ana Ribeiro Prado', 'oab_numero' => '123.456', 'oab_uf' => 'sp'], $talk);
        $this->confirmed('orvya_gerenciar_oab_monitorada', ['acao' => 'corrigir', 'oab_id' => $done['id'], 'oab_uf' => 'PR'], $talk);
        $row = PublicationSearch::admin()->find($done['id']);
        $this->assertSame(['Ana Ribeiro Prado', '123456', 'PR', [$owner['user']->id]], [$row->name, $row->oabNumber, $row->oabUf, $row->recipientIds]);

        $long = str_repeat('Fica a parte intimada. ', 60);
        $publication = Publication::admin()->create(['tenantId' => $owner['tenant']->id, 'searchId' => $row->id, 'publishedAt' => Carbon::now(), 'journal' => 'DJE', 'content' => "<p>$long</p>", 'status' => 'RECEIVED', 'source' => 'MANUAL']);
        $listed = $this->ok('orvya_buscar_publicacoes', ['situacao' => 'recebida', 'periodo' => '7_dias'], $talk)['publicacoes'];
        $this->assertSame([$publication->id], array_column($listed, 'id'));
        $this->assertLessThan(400, mb_strlen($listed[0]['trecho']));
        $this->assertSame(trim($long), $this->ok('orvya_ver_publicacao', ['publicacao_id' => $publication->id], $talk)['texto_integral']);
        $this->refused('orvya_ver_publicacao', ['publicacao_id' => $publication->id], $this->signedIn($this->createTenantWithOwner()['user']->id));

        PublicationSearch::admin()->where('id', $row->id)->update(['lastError' => 'DJEN indisponível', 'lastErrorAt' => Carbon::now()]);
        $diagnosis = $this->ok('orvya_diagnostico_djen', [], $talk)['acompanhados'][0];
        $this->assertSame(['OAB/PR 123456', 'DJEN indisponível', 1], [$diagnosis['oab'], $diagnosis['falha'], $diagnosis['publicacoes_em_7_dias']]);
        $this->confirmed('orvya_gerenciar_oab_monitorada', ['acao' => 'retirar', 'oab_id' => $row->id], $talk);
        $this->assertNull(PublicationSearch::admin()->find($row->id));
    }

    public function test_prazos_e_compromissos(): void
    {
        $owner = $this->createTenantWithOwner();
        $talk = $this->signedIn($owner['user']->id);
        $matter = $this->matter($owner);
        $this->assertStringContainsString('Nunca calcule', $this->refused('orvya_gerenciar_prazo', ['acao' => 'criar', 'titulo' => 'Contestação'], $talk));
        $new = $this->ok('orvya_gerenciar_prazo', ['acao' => 'criar', 'titulo' => 'Contestação', 'data' => '2030-03-15'], $talk);
        $this->assertArrayHasKey('titulo_novo', $new['previa']);
        $this->assertSame([], $owner['client']->get('/activity-title-items/DEADLINE')->json());
        $id = $this->confirmed('orvya_gerenciar_prazo', ['acao' => 'criar', 'titulo' => 'Contestação', 'data' => '2030-03-15', 'processo_id' => $matter->id], $talk)['registro']['id'];
        $listed = $this->ok('orvya_prazos', ['processo_id' => $matter->id], $talk)['prazos'];
        $this->assertSame([[$id, '15/03/2030 (sexta)']], [[$listed[0]['id'], $listed[0]['data']]]);
        $this->confirmed('orvya_gerenciar_prazo', ['acao' => 'corrigir', 'prazo_id' => $id, 'data' => '2030-03-18', 'titulo' => 'contestação'], $talk);
        $this->assertCount(1, $owner['client']->get('/activity-title-items/DEADLINE')->json());
        $this->assertSame('2030-03-18', Activity::admin()->find($id)->dueDate->format('Y-m-d'));
        $this->confirmed('orvya_gerenciar_prazo', ['acao' => 'concluir', 'prazo_id' => $id], $talk);
        $this->assertSame('DONE', Activity::admin()->find($id)->status);
        $this->confirmed('orvya_gerenciar_prazo', ['acao' => 'reabrir', 'prazo_id' => $id], $talk);
        $this->assertSame('OPEN', Activity::admin()->find($id)->status);
        $this->refused('orvya_gerenciar_compromisso', ['acao' => 'cancelar', 'compromisso_id' => $id], $talk);

        $event = $this->confirmed('orvya_gerenciar_compromisso', ['acao' => 'criar', 'titulo' => 'Reunião', 'inicio' => '2030-04-10 14:30'], $talk)['registro']['id'];
        $row = Activity::admin()->find($event);
        $this->assertSame(['2030-04-10 17:30', '2030-04-10 18:30'], [$row->startAt->utc()->format('Y-m-d H:i'), $row->endAt->utc()->format('Y-m-d H:i')]);
        $this->confirmed('orvya_gerenciar_compromisso', ['acao' => 'corrigir', 'compromisso_id' => $event, 'inicio' => '2030-04-11 09:00'], $talk);
        $row->refresh();
        $this->assertSame(['2030-04-11 12:00', '2030-04-11 13:00'], [$row->startAt->utc()->format('Y-m-d H:i'), $row->endAt->utc()->format('Y-m-d H:i')]);
        $this->assertSame('Reunião', $this->ok('orvya_agenda', ['ate' => '2030-12-31'], $talk)['compromissos'][0]['titulo']);
        // 21h de Brasília é meia-noite UTC: a prévia e a agenda mostram o dia e a hora certos.
        $late = ['acao' => 'corrigir', 'compromisso_id' => $event, 'inicio' => '2030-04-12 21:00'];
        $this->assertSame(['de' => '11/04/2030 09:00 (quinta)', 'para' => '12/04/2030 21:00 (sexta)'], $this->ok('orvya_gerenciar_compromisso', $late, $talk)['previa']['mudancas']['inicio']);
        $this->assertSame('12/04/2030 21:00 (sexta)', $this->ok('orvya_gerenciar_compromisso', ['acao' => 'criar', 'titulo' => 'Reunião', 'inicio' => '2030-04-12 21:00'], $talk)['previa']['inicio']);
        $this->confirmed('orvya_gerenciar_compromisso', $late, $talk);
        $this->assertSame('12/04/2030 21:00 (sexta)', $this->ok('orvya_agenda', ['ate' => '2030-12-31'], $talk)['compromissos'][0]['inicio']);
        $this->confirmed('orvya_gerenciar_compromisso', ['acao' => 'cancelar', 'compromisso_id' => $event], $talk);
        $this->assertSame('CANCELED', $row->refresh()->status);
        $this->assertStringContainsString('processo', $this->refused('orvya_gerenciar_compromisso', ['acao' => 'criar', 'tipo' => 'audiencia', 'titulo' => 'Audiência', 'inicio' => '2030-04-10 14:30'], $talk));
    }

    public function test_financeiro_exige_acesso_e_escreve_com_previa(): void
    {
        $owner = $this->createTenantWithOwner();
        $talk = $this->signedIn($owner['user']->id);
        $contact = Contact::admin()->create(['tenantId' => $owner['tenant']->id, 'kind' => 'PERSON', 'name' => 'Fornecedor '.self::uid(), 'createdById' => $owner['user']->id]);
        $account = $owner['client']->post('/financial/accounts', ['name' => 'Conta principal', 'isDefault' => true])->assertSuccessful()->json('id');
        $owner['client']->post('/financial/categories', ['name' => 'Aluguel do atendimento'])->assertSuccessful();
        $this->assertSame($contact->id, $this->ok('orvya_buscar_contatos', ['busca' => $contact->name], $talk)['contatos'][0]['id']);
        $create = ['acao' => 'criar', 'tipo' => 'saida', 'descricao' => 'Aluguel', 'valor' => '1.200,00', 'vencimento' => '2030-02-10', 'contato_id' => $contact->id, 'categoria' => 'aluguel do atendimento'];
        $this->assertStringContainsString('Opções', $this->refused('orvya_gerenciar_lancamento', ['categoria' => 'inexistente'] + $create, $talk));
        $id = $this->confirmed('orvya_gerenciar_lancamento', $create, $talk)['lancamento_id'];
        $entry = FinancialEntry::admin()->find($id);
        $this->assertSame([1200.0, 'OUT', $account], [(float) (string) $entry->value, $entry->direction, $entry->accountId]);
        $this->assertSame($id, $this->ok('orvya_financeiro', ['de' => '2030-02-01', 'ate' => '2030-02-28'], $talk)['lancamentos'][0]['id']);
        $this->confirmed('orvya_gerenciar_lancamento', ['acao' => 'corrigir', 'lancamento_id' => $id, 'valor' => '1300'], $talk);
        // Outro contato com o mesmo nome é outro contato.
        $namesake = Contact::admin()->create(['tenantId' => $owner['tenant']->id, 'kind' => 'PERSON', 'name' => $contact->name, 'createdById' => $owner['user']->id]);
        $this->confirmed('orvya_gerenciar_lancamento', ['acao' => 'corrigir', 'lancamento_id' => $id, 'contato_id' => $namesake->id], $talk);
        $this->assertSame($namesake->id, $entry->refresh()->counterpartId);
        $this->assertStringContainsString('diferente do atual', $this->refused('orvya_gerenciar_lancamento', ['acao' => 'corrigir', 'lancamento_id' => $id, 'contato_id' => $namesake->id], $talk));
        $this->confirmed('orvya_gerenciar_lancamento', ['acao' => 'dar_baixa', 'lancamento_id' => $id, 'data_do_pagamento' => '2026-01-05'], $talk);
        $this->assertSame([1300.0, true], [(float) (string) $entry->refresh()->value, $entry->settled]);
        $this->confirmed('orvya_gerenciar_lancamento', ['acao' => 'excluir', 'lancamento_id' => $id], $talk);
        $this->assertNotNull(FinancialEntry::admin()->find($id)?->deletedAt);

        $member = $this->signedIn($this->addMember($owner['tenant']->id, 'AUTONOMOUS_LAWYER')['user']->id);
        $this->refused('orvya_financeiro', [], $member);
        $this->refused('orvya_gerenciar_lancamento', ['acao' => 'excluir', 'lancamento_id' => $id], $member);
    }
}
