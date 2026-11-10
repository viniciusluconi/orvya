<?php

namespace Database\Seeders\Demo;

use App\Core\Shared\Validators;
use App\Models\Contact;
use App\Models\ContactNotification;
use App\Models\Team;
use App\Models\TeamMember;
use Illuminate\Support\Carbon;
use Normalizer;

/** seed/demo/contacts.ts: 40 contatos fictícios (PF/PJ, ~15 clientes) por unidade de escala + 2 equipes. */
final class DemoContacts
{
    private const FIRST = ['Maria', 'João', 'Ana', 'Pedro', 'Juliana', 'Carlos', 'Fernanda', 'Rafael', 'Beatriz', 'Lucas', 'Camila', 'Marcos', 'Patrícia', 'Gustavo', 'Larissa', 'André', 'Renata', 'Thiago', 'Aline', 'Bruno', 'Vanessa', 'Ricardo', 'Letícia', 'Eduardo'];

    private const LAST = ['Souza', 'Oliveira', 'Pereira', 'Lima', 'Carvalho', 'Ferreira', 'Rodrigues', 'Almeida', 'Costa', 'Gomes', 'Martins', 'Araújo', 'Ribeiro', 'Barbosa', 'Rocha', 'Dias', 'Teixeira', 'Moreira'];

    private const COMPANIES = [
        ['Construtora Horizonte S.A.', 'Horizonte'], ['Mercado Bom Preço Ltda.', 'Bom Preço'], ['Transportes Rápido Sul Ltda.', 'Rápido Sul'],
        ['Clínica Vida Plena Ltda.', 'Vida Plena'], ['Padaria Pão Dourado ME', 'Pão Dourado'], ['Tech Solutions Brasil Ltda.', 'Tech Solutions'],
        ['Auto Peças Estrela Ltda.', 'Estrela'], ['Imobiliária Casa Nova Ltda.', 'Casa Nova'], ['Escola Aprender Mais Ltda.', 'Aprender Mais'],
        ['Restaurante Sabor da Terra Ltda.', 'Sabor da Terra'], ['Farmácia Saúde Total Ltda.', 'Saúde Total'], ['Metalúrgica Aço Forte S.A.', 'Aço Forte'],
        ['Agropecuária Campo Verde Ltda.', 'Campo Verde'], ['Hotel Mar Azul Ltda.', 'Mar Azul'],
    ];

    private const CITIES = [
        ['São Paulo', 'SP', '01310-100', 'Av. Paulista'], ['Rio de Janeiro', 'RJ', '20040-020', 'Av. Rio Branco'], ['Belo Horizonte', 'MG', '30130-010', 'Av. Afonso Pena'],
        ['Curitiba', 'PR', '80020-000', 'Rua XV de Novembro'], ['Porto Alegre', 'RS', '90010-000', 'Rua dos Andradas'], ['Salvador', 'BA', '40020-000', 'Av. Sete de Setembro'],
        ['Recife', 'PE', '50010-000', 'Av. Guararapes'], ['Campinas', 'SP', '13010-000', 'Rua Barão de Jaguara'],
    ];

    private const PROFESSIONS = ['Engenheiro(a)', 'Professor(a)', 'Comerciante', 'Médico(a)', 'Motorista', 'Analista de sistemas', 'Autônomo(a)', 'Aposentado(a)', 'Contador(a)'];

    private const ORIGINS = ['Indicação de cliente', 'Site', 'Redes sociais', 'OAB', 'Evento'];

    private const MARITAL = ['SINGLE', 'MARRIED', 'STABLE_UNION', 'DIVORCED', 'WIDOWED'];

    private const DDD = ['SP' => '11', 'RJ' => '21', 'MG' => '31', 'PR' => '41', 'RS' => '51', 'BA' => '71', 'PE' => '81'];

    private static function strip(string $s): string
    {
        $n = Normalizer::normalize($s, Normalizer::FORM_D);
        $n = preg_replace('/[\x{0300}-\x{036f}]/u', '', is_string($n) ? $n : $s);
        $n = preg_replace('/[^a-z0-9]+/', '.', mb_strtolower((string) $n, 'UTF-8'));

        return (string) preg_replace('/^\.|\.$/D', '', (string) $n);
    }

    public static function seed(DemoContext $c): void
    {
        $total = 40 * $c->scale;
        $companyCount = 12 * $c->scale;
        $step = (int) ceil($total / $companyCount);
        $used = [];

        for ($i = 0; $i < $total; $i++) {
            $isCompany = $i % $step === 1 && $i / $step < count(self::COMPANIES);
            $isClient = $i % 8 < 3;
            [$city, $uf, $cep, $street] = $c->pick(self::CITIES);
            $nickname = null;
            if ($isCompany) {
                [$name, $nickname] = self::COMPANIES[($i + $c->index * 5) % count(self::COMPANIES)];
            } else {
                do {
                    $l1 = $c->pick(self::LAST);
                    $l2 = $c->pick(self::LAST);
                    while ($l2 === $l1) {
                        $l2 = $c->pick(self::LAST);
                    }
                    $name = $c->pick(self::FIRST)." $l1 $l2";
                } while (isset($used[$name]));
            }
            if (isset($used[$name])) {
                $name = "$name $i";
            }
            $used[$name] = true;
            $mail = $isCompany ? 'contato@'.str_replace('.', '', self::strip($nickname ?? $name)).'.com.br' : self::strip($name).'@exemplo.com.br';
            $ddd = self::DDD[$uf] ?? '11';
            $phone = $isCompany ? "($ddd) 3{$c->digits(3)}-{$c->digits(4)}" : "($ddd) 9{$c->digits(4)}-{$c->digits(4)}";
            $by = 1950 + (int) floor($c->rand() * 50);
            $bm = (int) floor($c->rand() * 12);
            $bd = 1 + (int) floor($c->rand() * 27);
            $birth = Carbon::createFromTimestampUTC(gmmktime(0, 0, 0, $bm + 1, $bd, $by));

            // Mesma ordem de avaliação do literal original: cada chamada ao gerador acontece na mesma sequência.
            $d = ['tenantId' => $c->tenantId, 'createdById' => $c->ownerId, 'kind' => $isCompany ? 'COMPANY' : 'PERSON', 'isClient' => $isClient, 'name' => $name];
            $d['nickname'] = $nickname ?? ($c->rand() < 0.25 ? explode(' ', $name)[0] : null);
            $d['origin'] = $isClient ? $c->pick(self::ORIGINS) : null;
            $d['birthDate'] = $isCompany ? null : $birth;
            $d['maritalStatus'] = $isCompany ? null : $c->pick(self::MARITAL);
            $d['profession'] = $isCompany ? null : $c->pick(self::PROFESSIONS);
            $d['nationality'] = $isCompany ? null : 'Brasileira';
            $d['contactPerson'] = $isCompany ? $c->pick(self::FIRST).' '.$c->pick(self::LAST) : null;
            $d['contactRole'] = $isCompany ? $c->pick(['Sócio(a)', 'Gerente', 'Diretor(a) financeiro(a)']) : null;
            $d['simplesNacional'] = $isCompany && $c->rand() < 0.4;
            $phones = [['type' => $isCompany ? 'PHONE_BUSINESS' : 'MOBILE_PERSONAL', 'number' => $phone, 'operator' => null]];
            if ($c->rand() < 0.3) {
                $phones[] = ['type' => 'WHATSAPP', 'number' => "($ddd) 9{$c->digits(4)}-{$c->digits(4)}", 'operator' => null];
            }
            $d['phones'] = $phones;
            $d['emails'] = $c->rand() < 0.9 ? [['type' => $isCompany ? 'BUSINESS' : 'PERSONAL', 'address' => $mail]] : [];
            $d['websites'] = $isCompany ? [['url' => 'www.'.str_replace('.', '', self::strip($nickname ?? $name)).'.com.br']] : [];
            $number = (string) (10 + (int) floor($c->rand() * 2000));
            $complement = $c->rand() < 0.3 ? 'Sala '.(100 + $i) : null;
            $d['addresses'] = [['type' => $isCompany ? 'BUSINESS' : 'PERSONAL', 'zipCode' => $cep, 'street' => $street, 'number' => $number, 'district' => 'Centro', 'complement' => $complement, 'city' => $city, 'state' => $uf, 'country' => 'Brasil']];
            if ($isCompany) {
                $d['documents'] = ['cnpj' => Validators::cnpjFromBase($c->index.$c->digits(7).'0001')];
            } else {
                $cpf = Validators::cpfFromBase($c->index.$c->digits(8));
                $d['documents'] = ['cpf' => $cpf, 'rg' => ['number' => "{$c->digits(2)}.{$c->digits(3)}.{$c->digits(3)}-{$c->digits(1)}", 'issuer' => "SSP/$uf", 'issuedAt' => null]];
            }
            $contact = Contact::query()->create($d);
            $c->contactIds[] = $contact->id;
            if ($isClient) {
                $c->clientIds[] = $contact->id;
                // `c.emails` é sempre uma lista (verdadeira em JS, mesmo vazia).
                if ($c->rand() < 0.5) {
                    ContactNotification::query()->create(['tenantId' => $c->tenantId, 'contactId' => $contact->id, 'type' => 'MOVEMENTS', 'email' => $mail]);
                }
            }
        }

        // Equipes
        $lawyers = $c->lawyers();
        $teams = [
            ['Equipe Contencioso Cível', [$c->ownerId, ...array_column(array_slice($lawyers, 0, 2), 'id')]],
            ['Equipe Trabalhista', [$c->ownerId, ...array_column(array_slice($c->users, -2), 'id')]],
        ];
        foreach ($teams as [$name, $members]) {
            $team = Team::query()->create(['tenantId' => $c->tenantId, 'name' => $name]);
            TeamMember::insertRows(array_map(static fn ($userId) => ['teamId' => $team->id, 'userId' => $userId, 'tenantId' => $c->tenantId], array_values(array_unique($members))));
        }
    }
}
