<?php

namespace Tests\Feature;

use App\Models\Activity;
use App\Models\Contact;
use App\Models\ContactNotification;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\Movement;
use App\Models\OutboundMessage;
use App\Modules\Contacts\ContactNotifications;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Avisos ao cliente (aba Notificações do contato): o que conta como novidade desde o último envio. */
class ContactNotificationsTest extends TestCase
{
    /** @return array{0: array<string, mixed>, 1: Matter, 2: ContactNotification} */
    private function setupClient(string $type, ?Carbon $lastSentAt = null): array
    {
        $t = $this->createTenantWithOwner();
        $u = $t['user']->id;
        $contact = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => 'Ana', 'isClient' => true, 'createdById' => $u]);
        $matter = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'CASE', 'title' => 'Ana x Banco', 'responsibleId' => $u, 'createdById' => $u, 'visibility' => 'PUBLIC']);
        MatterParty::admin()->create(['tenantId' => $t['tenant']->id, 'matterId' => $matter->id, 'contactId' => $contact->id, 'isClient' => true]);
        $n = ContactNotification::admin()->create(['tenantId' => $t['tenant']->id, 'contactId' => $contact->id, 'type' => $type, 'email' => 'ana@exemplo.com.br', 'lastSentAt' => $lastSentAt]);

        return [$t, $matter, $n];
    }

    /** Assuntos dos e-mails da rodada. @return list<string> */
    private function round(array $t, Carbon $now): array
    {
        $before = OutboundMessage::admin()->where('tenantId', $t['tenant']->id)->pluck('id')->all();
        $r = app(ContactNotifications::class)->run($now, $t['tenant']->id);
        $this->assertSame(0, $r['failed']);

        return OutboundMessage::admin()->where('tenantId', $t['tenant']->id)->whereNotIn('id', $before)->pluck('subject')->all();
    }

    public function test_andamento_compartilhado_depois_de_criado_chega_ao_cliente(): void
    {
        $now = Carbon::now()->startOfSecond();
        [$t, $matter] = $this->setupClient('MOVEMENTS', $now->copy()->subDay());
        // Criado há 10 dias como anotação interna.
        $movement = Movement::admin()->create(['tenantId' => $t['tenant']->id, 'matterId' => $matter->id, 'source' => 'MANUAL', 'occurredAt' => $now->copy()->subDays(10), 'createdAt' => $now->copy()->subDays(10), 'contentHtml' => '<p>Acordo proposto</p>', 'createdById' => $t['user']->id, 'responsibleId' => $t['user']->id]);
        $this->assertSame([], $this->round($t, $now->copy()->addMinute()));

        $body = ['date' => '2026-12-10', 'time' => '10:00', 'contentHtml' => '<p>Acordo proposto</p>', 'shareWithClient' => true];
        $t['client']->put("/matters/{$matter->id}/movements/{$movement->id}", $body)->assertOk();
        $subjects = $this->round($t, Carbon::now()->addMinutes(2));
        $this->assertCount(1, $subjects);
        $this->assertStringContainsString('1 andamento novo', $subjects[0]);
        // Corrigir o texto não repete o aviso.
        $t['client']->put("/matters/{$matter->id}/movements/{$movement->id}", ['contentHtml' => '<p>Acordo proposto.</p>'] + $body)->assertOk();
        $this->assertSame([], $this->round($t, Carbon::now()->addMinutes(3)));
    }

    public function test_audiencia_remarcada_avisa_de_novo_e_a_igual_nao(): void
    {
        $now = Carbon::now()->startOfSecond();
        [$t, $matter, $n] = $this->setupClient('HEARINGS');
        $hearing = Activity::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'HEARING', 'title' => 'Audiência de conciliação', 'startAt' => $now->copy()->addDays(20), 'matterId' => $matter->id, 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $this->assertStringContainsString('audiência agendada para', $this->round($t, $now->copy()->addMinute())[0]);
        $hearing->update(['title' => 'Conciliação']);
        $this->assertSame([], $this->round($t, $now->copy()->addDay()));

        $hearing->update(['startAt' => $now->copy()->addDays(25)]);
        $day = $now->copy()->addDays(25)->setTimezone('America/Sao_Paulo')->format('d/m/Y');
        $subjects = $this->round($t, $now->copy()->addDays(2));
        $this->assertCount(1, $subjects);
        $this->assertStringContainsString("audiência remarcada para $day", $subjects[0]);
        $this->assertSame([], $this->round($t, $now->copy()->addDays(3)));

        $hearing->update(['location' => 'Fórum Central, sala 3']);
        $this->assertStringContainsString("audiência de $day atualizada", $this->round($t, $now->copy()->addDays(4))[0]);
        $this->assertCount(1, $n->fresh()->sentHearings);
    }

    public function test_cadastro_anterior_a_regra_nao_repete_o_que_ja_foi_enviado(): void
    {
        $now = Carbon::now()->startOfSecond();
        [$t, $matter, $n] = $this->setupClient('HEARINGS', $now->copy()->subDay());
        $hearing = Activity::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'HEARING', 'title' => 'Instrução', 'startAt' => $now->copy()->addDays(20), 'createdAt' => $now->copy()->subDays(5), 'matterId' => $matter->id, 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        // A simulação não grava nada.
        $this->assertSame([], app(ContactNotifications::class)->run($now, $t['tenant']->id, true)['preview']);
        $this->assertNull($n->fresh()->sentHearings);
        $this->assertSame([], $this->round($t, $now));
        $this->assertTrue($n->fresh()->lastSentAt->equalTo($now->copy()->subDay()), 'Sem e-mail, o último envio não muda');
        $hearing->update(['startAt' => $now->copy()->addDays(22)]);
        $this->assertStringContainsString('remarcada', $this->round($t, $now->copy()->addDay())[0]);
    }

    public function test_audiencia_reaberta_sem_mudanca_nao_avisa_de_novo(): void
    {
        $now = Carbon::now()->startOfSecond();
        [$t, $matter, $n] = $this->setupClient('HEARINGS');
        $hearing = static fn (string $title, int $days) => Activity::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'HEARING', 'title' => $title, 'startAt' => $now->copy()->addDays($days), 'matterId' => $matter->id, 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        [$first, $second] = [$hearing('Conciliação', 20), $hearing('Perícia', 3)];
        $this->assertStringContainsString('2 audiências', $this->round($t, $now->copy()->addMinute())[0]);

        // Concluída por engano, e outra audiência é avisada nesse meio-tempo.
        $first->update(['status' => 'DONE']);
        $third = $hearing('Instrução', 30);
        $this->assertCount(1, $this->round($t, $now->copy()->addDay()));
        $first->update(['status' => 'OPEN']);
        $this->assertSame([], $this->round($t, $now->copy()->addDays(2)));

        // Remarcada enquanto estava concluída: é novidade. A que já passou sai do registro.
        $first->update(['startAt' => $now->copy()->addDays(25)]);
        $this->assertStringContainsString('audiência remarcada para', $this->round($t, $now->copy()->addDays(5))[0]);
        $this->assertArrayNotHasKey($second->id, (array) $n->fresh()->sentHearings);

        // Remarcada só depois da data: ainda diz "remarcada".
        $third->update(['startAt' => $now->copy()->addDays(40)]);
        $this->assertStringContainsString('audiência remarcada para', $this->round($t, $now->copy()->addDays(32))[0]);
    }

    public function test_cadastro_anterior_a_regra_lembra_a_audiencia_que_estava_concluida(): void
    {
        $now = Carbon::now()->startOfSecond();
        [$t, $matter] = $this->setupClient('HEARINGS', $now->copy()->subDay());
        $hearing = Activity::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'HEARING', 'title' => 'Instrução', 'status' => 'DONE', 'startAt' => $now->copy()->addDays(20), 'createdAt' => $now->copy()->subDays(5), 'matterId' => $matter->id, 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $this->assertSame([], $this->round($t, $now));
        $hearing->update(['status' => 'OPEN']);
        $this->assertSame([], $this->round($t, $now->copy()->addDay()));
    }
}
