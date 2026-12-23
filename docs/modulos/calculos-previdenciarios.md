# Cálculos previdenciários (RGPS)

Em **Cálculos** ficam as calculadoras em cartões: Atualização judicial (módulo `Calculations`), RGPS Benefícios, RGPS Atrasados, Utilidades e Meus cálculos (módulo `Rgps`). RGPS Benefícios e RGPS Atrasados usam a API pública da **Fábrica de Cálculos**, mantida pelo TRF3; as utilidades aritméticas rodam no próprio Orvya.

## Por que a API, e não o código deles

O código da Fábrica é aberto sob uma licença que proíbe uso comercial e obra derivada: não pode ser copiado nem adaptado aqui. Reescrever as regras faria o resultado divergir do que a Justiça Federal usa. Por isso as telas, o salvamento, os vínculos e os documentos são do Orvya, e a conta vem da API.

Pontos dos Termos de Uso da Fábrica que o código respeita:

- o resultado é estimativa, sem caráter oficial, e não pode ser apresentado como oficial;
- a chave de API é pessoal, sigilosa e intransferível: quem a pede é o dono da plataforma, e o uso dela pelos escritórios é decisão dele;
- os dados do cálculo são processados nos servidores da Fábrica: vai só o necessário.

## Ligar

1. Peça a chave no portal da Fábrica.
2. Guarde-a em Super Admin › Integrações › Fábrica de Cálculos ou em `FABRICA_CALCULOS_API_KEY`, que vale mais que o painel, e use o teste de conexão.
3. Escolha em Super Admin › Planos os planos com a função `rgpsCalculations`.

Sem chave, as calculadoras que dependem da Fábrica ficam indisponíveis, e as utilidades locais continuam. A cota é por chave, então todos os escritórios a dividem; só os cálculos contam, as consultas não.

## Como funciona

1. O rascunho fica em `RgpsCalculation`, com a entrada no formato da Fábrica.
2. **Salvar e calcular** confere os campos no Orvya e põe o cálculo na fila (`rgps.calculate`, até 6 tentativas com espera crescente).
3. Concluído, o Orvya guarda o resultado, os links da Fábrica e os demonstrativos em PDF, que podem ir para Documentos.
4. Cota esgotada ou Fábrica fora do ar repete sozinho. Dados ou chave recusados terminam em falha, com a explicação.
5. Editar no meio do caminho descarta o resultado que chegar depois (`runToken`).
6. Parado na fila há mais de 20 minutos, o cálculo pode ser editado, enviado de novo ou excluído.

Situações: `DRAFT`, `QUEUED`, `RUNNING`, `COMPUTED` e `FAILED`.

A leitura de documentos (CNIS, carta de concessão, contagem do INSS e arquivos `.calc`) roda no job `rgps.reading`, com arquivos de até 20 MB; o resultado fica disponível por 1 hora, só para quem enviou.

## Código

| Parte | Onde |
| --- | --- |
| API e jobs | `backend/app/Modules/Rgps`: `FabricaClient` (chamadas), `FabricaSettings` (chave), `RgpsCalculationsService` (cálculos), `RgpsToolsService` (leitura, tabelas e segmentador) |
| Telas | `frontend/apps/web/src/modules/calculations` e a subpasta `rgps` |
| Utilidades (tempo, conversor, prescrição, simuladores) | `frontend/packages/shared/src/calc/rgps` |
| Segmentador de PDF | rota `/v1/pdf/split` do engine |
| Testes | `backend/tests/Feature/RgpsCalculationsTest.php`, com a Fábrica simulada |
