<?php

namespace App\Modules\Asaas;

use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Support\Js;
use Throwable;

/** Gateway real: AsaasClient por credencial (plataforma ou conta do escritório). */
class RealAsaasGateway implements AsaasGateway
{
    public string $provider = 'ASAAS';

    public array $capabilities = self::ASAAS_CAPABILITIES;

    public function __construct(public AsaasClient $client, public string $mode) {}

    /** Resposta inconclusiva (`e.network || e.ambiguous`): a criação pode ter acontecido. */
    private static function uncertain(Throwable $e): bool
    {
        return Js::truthy($e->network ?? null) || Js::truthy($e->ambiguous ?? null);
    }

    /**
     * Consulta que confirma uma criação sem resposta conclusiva. Se ela também falhar, a criação segue incerta: quem
     * chamou recebe o erro original, com a marca, e não o da consulta (que pareceria uma recusa).
     *
     * @param  callable(): mixed  $find
     */
    private static function lookup(callable $find): mixed
    {
        try {
            return $find();
        } catch (Throwable) {
            return null;
        }
    }

    private static function confirmedCreation(mixed $value): array
    {
        if (! is_array($value) || ! is_string($value['id'] ?? null) || $value['id'] === '') {
            throw AsaasUpstreamError::make('O Asaas não confirmou o identificador da criação.', null, ambiguous: true);
        }

        return $value;
    }

    /** Traduz o filtro neutro para os parâmetros de GET /v3/payments. */
    private static function asaasPaymentQuery(array $f): array
    {
        return [
            'dueDate[ge]' => $f['dueFrom'] ?? null,
            'dueDate[le]' => $f['dueTo'] ?? null,
            'externalReference' => $f['externalReference'] ?? null,
        ];
    }

    private static function rows(array $r): array
    {
        return is_array($r['data'] ?? null) ? array_values($r['data']) : [];
    }

    public function test(): array
    {
        return $this->client->test();
    }

    public function createCustomer(array $input): array
    {
        return $this->client->request('POST', '/customers', $input);
    }

    public function updateCustomer(string $id, array $input): array
    {
        return $this->client->request('PUT', "/customers/$id", $input);
    }

    public function getCustomer(string $id): ?array
    {
        try {
            return $this->client->request('GET', "/customers/$id");
        } catch (AppError $e) {
            if ($e->status === 404) {
                return null;
            }
            throw $e;
        }
    }

    public function listCustomers(): array
    {
        $out = [];
        for ($offset = 0; $offset < 10000; $offset += 100) {
            $r = $this->client->request('GET', '/customers', null, ['offset' => $offset, 'limit' => 100]);
            array_push($out, ...self::rows($r));
            if (! Js::truthy($r['hasMore'] ?? null)) {
                break;
            }
        }

        return $out;
    }

    public function createSubscription(array $input): array
    {
        try {
            return self::confirmedCreation($this->client->request('POST', '/subscriptions', $input));
        } catch (Throwable $e) {
            // Nunca repete POST às cegas: resposta inconclusiva exige consulta por externalReference (doc 06 §A.1.3).
            if (self::uncertain($e) && Js::truthy($input['externalReference'] ?? null)) {
                $found = self::lookup(fn () => $this->findSubscriptionByExternalReference($input['externalReference']));
                if ($found) {
                    return self::confirmedCreation($found);
                }
            }
            throw $e;
        }
    }

    public function updateSubscription(string $id, array $input): array
    {
        return $this->client->request('PUT', "/subscriptions/$id", $input);
    }

    public function deleteSubscription(string $id): void
    {
        try {
            $this->client->request('DELETE', "/subscriptions/$id");
        } catch (AppError $e) {
            if ($e->status !== 404) {
                throw $e;
            }
        }
    }

    public function getSubscription(string $id): ?array
    {
        try {
            return $this->client->request('GET', "/subscriptions/$id");
        } catch (AppError $e) {
            if ($e->status === 404) {
                return null;
            }
            throw $e;
        }
    }

    public function subscriptionPayments(string $id): array
    {
        $out = [];
        for ($offset = 0; ; $offset += 100) {
            $r = $this->client->request('GET', "/subscriptions/$id/payments", null, ['offset' => $offset, 'limit' => 100]);
            $data = self::rows($r);
            array_push($out, ...$data);
            if (! Js::truthy($r['hasMore'] ?? null)) {
                return $out;
            }
            if ($data === []) {
                throw Errors::upstream('Paginação inválida das cobranças do Asaas.');
            }
        }
    }

    /**
     * Uma única tentativa (o Asaas não trata o pagamento com cartão como idempotente) e prazo de 60 s, o mínimo
     * pedido para cartão. Resposta inconclusiva sobe com `network`/`ambiguous`: quem chama consulta a cobrança antes
     * de permitir outra tentativa.
     */
    public function payWithCreditCard(string $id, #[\SensitiveParameter] array $input): array
    {
        return $this->client->request('POST', "/payments/$id/payWithCreditCard", $input, null, 60);
    }

    public function findSubscriptionByExternalReference(string $ref): ?array
    {
        $r = $this->client->request('GET', '/subscriptions', null, ['externalReference' => $ref]);
        foreach (self::rows($r) as $s) {
            if (is_array($s) && ! Js::truthy($s['deleted'] ?? null) && ($s['status'] ?? null) === 'ACTIVE' && ($s['externalReference'] ?? null) === $ref) {
                return $s;
            }
        }

        return null;
    }

    public function createPayment(array $input): array
    {
        try {
            return self::confirmedCreation($this->client->request('POST', '/payments', $input));
        } catch (Throwable $e) {
            if (self::uncertain($e) && Js::truthy($input['externalReference'] ?? null)) {
                $found = self::lookup(fn () => $this->findPaymentByExternalReference($input['externalReference']));
                if ($found) {
                    return self::confirmedCreation($found);
                }
            }
            throw $e;
        }
    }

    public function getPayment(string $id): ?array
    {
        try {
            return $this->client->request('GET', "/payments/$id");
        } catch (AppError $e) {
            if ($e->status === 404) {
                return null;
            }
            throw $e;
        }
    }

    public function findPaymentByExternalReference(string $ref): ?array
    {
        $r = $this->client->request('GET', '/payments', null, ['externalReference' => $ref]);
        foreach (self::rows($r) as $p) {
            if (is_array($p) && ! Js::truthy($p['deleted'] ?? null)) {
                return $p;
            }
        }

        return null;
    }

    public function listPayments(array $filter): array
    {
        $out = [];
        for ($offset = 0; $offset < 10000; $offset += 100) {
            $r = $this->client->request('GET', '/payments', null, self::asaasPaymentQuery($filter) + ['offset' => $offset, 'limit' => 100]);
            array_push($out, ...self::rows($r));
            if (! Js::truthy($r['hasMore'] ?? null)) {
                break;
            }
        }

        return $out;
    }

    public function updatePayment(string $id, array $input): array
    {
        return $this->client->request('PUT', "/payments/$id", $input);
    }

    public function deletePayment(string $id): void
    {
        try {
            $this->client->request('DELETE', "/payments/$id");
        } catch (AppError $e) {
            if ($e->status !== 404) {
                throw $e;
            }
        }
    }

    public function receiveInCash(string $id, array $input): array
    {
        return $this->client->request('POST', "/payments/$id/receiveInCash", $input);
    }

    public function undoReceivedInCash(string $id): array
    {
        return $this->client->request('POST', "/payments/$id/undoReceivedInCash", []);
    }

    public function refund(string $id, array $input): array
    {
        return $this->client->request('POST', "/payments/$id/refund", $input);
    }

    public function identificationField(string $id): ?array
    {
        try {
            return $this->client->request('GET', "/payments/$id/identificationField");
        } catch (Throwable) {
            return null;
        }
    }

    public function pixQrCode(string $id): ?array
    {
        try {
            return $this->client->request('GET', "/payments/$id/pixQrCode");
        } catch (Throwable) {
            return null;
        }
    }

    public function listInvoices(array $filter): array
    {
        $out = [];
        for ($offset = 0; $offset < 5000; $offset += 100) {
            $r = $this->client->request('GET', '/invoices', null, ['offset' => $offset, 'limit' => 100] + $filter);
            array_push($out, ...self::rows($r));
            if (! Js::truthy($r['hasMore'] ?? null)) {
                break;
            }
        }

        return $out;
    }

    public function createInvoice(array $input): array
    {
        try {
            return self::confirmedCreation($this->client->request('POST', '/invoices', $input));
        } catch (Throwable $e) {
            if (self::uncertain($e) && Js::truthy($input['externalReference'] ?? null)) {
                $first = self::lookup(fn () => self::rows($this->client->request('GET', '/invoices', null, ['externalReference' => $input['externalReference']]))[0] ?? null);
                if (Js::truthy($first)) {
                    return self::confirmedCreation($first);
                }
            }
            throw $e;
        }
    }

    public function municipalServices(string $description): array
    {
        $r = $this->client->request('GET', '/fiscalInfo/services', null, ['description' => $description !== '' ? $description : null, 'limit' => 50]);

        return self::rows($r);
    }

    public function listWebhooks(): array
    {
        $r = $this->client->request('GET', '/webhooks');
        $data = $r['data'] ?? null;
        $invalid = ! is_array($data) || ! array_is_list($data);
        foreach ($invalid ? [] : $data as $w) {
            if (! is_array($w) || ! is_string($w['id'] ?? null) || $w['id'] === '' || ! is_string($w['name'] ?? null)) {
                $invalid = true;
                break;
            }
        }
        if ($invalid) {
            throw Errors::upstream('Resposta de webhooks inválida do Asaas.');
        }

        return $data;
    }

    public function saveWebhook(array $cfg): array
    {
        $existing = null;
        foreach ($this->listWebhooks() as $w) {
            if ($w['name'] === ($cfg['name'] ?? null)) {
                $existing = $w;
                break;
            }
        }
        // O Asaas recusa PUT sem e-mail ("O parâmetro email deve ser informado"): mantém o já cadastrado.
        if ($existing !== null && Js::truthy($existing['id'] ?? null)) {
            $email = Js::truthy($cfg['email'] ?? null) ? $cfg['email'] : (Js::truthy($existing['email'] ?? null) ? $existing['email'] : null);

            return $this->client->request('PUT', "/webhooks/{$existing['id']}", array_merge($cfg, ['email' => $email]));
        }

        return $this->client->request('POST', '/webhooks', $cfg);
    }

    public function deleteWebhook(string $id): void
    {
        try {
            $this->client->request('DELETE', "/webhooks/$id");
        } catch (Throwable) {
            // melhor esforço
        }
    }

    public function removeBackoff(string $id): void
    {
        $this->client->request('POST', "/webhooks/$id/removeBackoff", []);
    }

    public function sandboxConfirm(string $id): void
    {
        if ($this->mode !== 'SANDBOX') {
            throw Errors::conflict('NOT_SANDBOX', 'Disponível somente no ambiente Sandbox.');
        }
        $this->client->request('POST', "/sandbox/payment/$id/confirm", []);
    }

    public function sandboxOverdue(string $id): void
    {
        if ($this->mode !== 'SANDBOX') {
            throw Errors::conflict('NOT_SANDBOX', 'Disponível somente no ambiente Sandbox.');
        }
        $this->client->request('POST', "/sandbox/payment/$id/overdue", []);
    }
}
