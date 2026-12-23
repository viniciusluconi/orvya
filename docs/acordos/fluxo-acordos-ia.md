# Fluxograma de acordos: IA no WhatsApp (LibreDesk) + Orvya + ODSign

> **Proposta de dezembro de 2026, não é o que o Orvya faz hoje.** O conector, as ferramentas da IA e os gatilhos descritos
> aqui não existem; a [seção 10](#10-o-que-ainda-precisa-ser-construído-no-orvya) lista o que falta. Até lá, uma pessoa
> da equipe faz cada passo pelas telas do Orvya.

> Revisão do fluxograma de acordos (versão em PDF, de **WhatsApp → Projudi → Negociação → CPJ → ClickSign → Protocolo → EFI/Boletos**).
> O fluxo proposto fica assim: **WhatsApp (LibreDesk) → Orvya → Negociação → Orvya (modelo de acordo) → ODSign → Protocolo no Projudi → EFI pelo Orvya → Agenda de Acordos.**
>
> O executor principal é uma **IA de atendimento** conectada:
> - ao **WhatsApp do escritório pelo LibreDesk**, onde conversa com o devedor e usa as mensagens rápidas;
> - ao **Orvya**, com leitura e escrita, onde consulta o processo, gera o acordo, manda assinar pelo ODSign, emite os boletos, lança o acordo e agenda as tarefas.
>
> Só o que acontece **dentro do Projudi** continua com uma pessoa da equipe: o protocolo com urgência e o print da tela. A IA cria a tarefa para essa pessoa e retoma o atendimento quando ela termina.

---

## 1. O que muda em relação ao fluxo antigo

| Etapa | Antes (PDF) | Proposta |
|---|---|---|
| Atendimento | WhatsApp manual, mensagens rápidas `/CPF`, `/valor`, `/assinatura`, `/boleto` | IA no **LibreDesk** (caixa do WhatsApp do escritório), com as mesmas mensagens rápidas como macros |
| Identificar o devedor | Pesquisa do CPF no Projudi | Busca do CPF nos **Contatos do Orvya** e depois nos processos vinculados ao contato. Se o CPF não estiver no contato, a IA acha o devedor pelo telefone, pelo nome ou pelo número do processo |
| Cadastro do devedor | Não havia (dados ficavam só na conversa) | **Todo dado que o devedor informa no WhatsApp é gravado**: CPF, telefone, e-mail, endereço e qualificação vão para o contato do Orvya, e o CPF e o vínculo com o Orvya vão para o contato do LibreDesk (seção 4) |
| Situação e valores | Consulta manual no Projudi | **Processo no Orvya** (andamentos automáticos do monitoramento, valor da condenação, módulo **Cálculos** para atualizar o débito). O Projudi fica só como conferência |
| Penhora ou bloqueio | Leitura manual no Projudi | Busca nos **andamentos e publicações do Orvya** ("penhora", "bloqueio", "SISBAJUD", "RENAJUD", "alvará"). Se houver dúvida, a IA passa para uma pessoa da equipe |
| Gerar acordo | **CPJ** | **Modelo de documento "Acordo"** no Orvya, gerado no processo com a cláusula de pagamento (modelos 1, 2 e 3 abaixo) |
| Assinatura | **ClickSign** | **ODSign pelo Orvya** (Assinatura digital): envelope com link por WhatsApp para o devedor |
| Baixar o acordo assinado | Entrar no ClickSign e baixar | Automático: o ODSign avisa o Orvya, que **arquiva o PDF assinado nos documentos do processo** |
| Protocolo | Projudi, com urgência e print | Igual, feito por uma pessoa. A IA cria a tarefa **"Acordo - protocolar no Projudi"** e envia o print ao devedor |
| Boletos | Emitidos no EFI | **Cobranças do Orvya** pela conta financeira ligada ao **EFI** (boleto ou carnê). O link vai pelo WhatsApp |
| Lançar o acordo | **CPJ** | **Orvya**: andamento manual "Acordo celebrado", registro no processo, cobranças vinculadas e tarefas na **Agenda de Acordos** |
| Acompanhamento | Não havia no fluxograma | Tarefa **"Acordo - confirmação de recebido"** alguns dias após cada vencimento, cobrança amigável se não pagou e tarefa de extinção ao final |

---

## 2. Visão geral do fluxo

```mermaid
flowchart TD
    A[💬 Mensagem do devedor no WhatsApp<br/>LibreDesk] --> B{É realmente devedor?<br/>já identificado?}
    B -- Não identificado --> C[/CPF<br/>IA pede o CPF/]
    C --> C1[⏳ Aguardar CPF] --> D
    B -- Já identificado --> D[🔎 Orvya: buscar CPF em Contatos<br/>→ processos vinculados]
    D --> D0{Algum contato<br/>tem esse CPF?}
    D0 -- Sim --> D1{Encontrou processo<br/>como devedor?}
    D0 -- Não --> D2[🔎 Buscar pelo telefone da conversa,<br/>pelo nome completo ou pelo nº do processo]
    D2 --> D3{Achou o devedor<br/>sem CPF no cadastro?}
    D3 -- Sim --> D4[🪪 Confirmar identidade<br/>e GRAVAR o CPF no contato do Orvya]
    D4 --> D1
    D3 -- Não --> H1[Transferir para a equipe<br/>ou encerrar]
    D3 -- Achou com outro CPF --> H1
    D1 -- Não --> H1
    D1 -- Sim --> D5[💾 Gravar telefone no Orvya<br/>e CPF + vínculo no LibreDesk]
    D5 --> E[📁 Verificar processo no Orvya<br/>situação, andamentos, valor atualizado]
    E --> F{Data do ajuizamento}
    F -- Antigo --> F1[+ R$ 80 a R$ 120]
    F -- Recente --> F2[+ R$ 40 a R$ 50]
    F1 --> G[🧮 Definir valor final]
    F2 --> G
    G --> G1[/valor<br/>nº do processo + valor atualizado/]
    G1 --> P[🔐 Checar penhora ou bloqueio<br/>andamentos e publicações do Orvya]
    P --> P1{Houve penhora<br/>ou bloqueio?}
    P1 -- Não --> N
    P1 -- Sim --> P2[🏦 Pedir extrato com os valores bloqueados]
    P2 --> P3{Bloqueio cobre<br/>o valor integral?}
    P3 -- Sim --> P4[💵 Quitação integral por alvará<br/>Modelo 1]
    P3 -- Não/parcial --> P5[💰 Bloqueio como entrada por alvará<br/>Modelo 2]
    P5 --> P6[🧾 Saldo restante parcelado]
    P4 --> N
    P6 --> N
    N[💬 Negociar valor, entrada,<br/>parcelas e vencimentos] --> V{Valor do acordo}
    V -- Até R$ 300 --> V1[Até 2 parcelas]
    V -- Acima de R$ 300 --> V2[Até 3 parcelas]
    V1 --> W[📆 Vencimentos: dias 5 a 10<br/>ou 18 a 20]
    V2 --> W
    W --> K{Devedor confirma<br/>gerar o acordo?}
    K -- Não --> K1[🔁 Ajustar proposta<br/>ou deixar pendente] --> N
    K -- Sim --> K2{Cadastro completo<br/>para o acordo?}
    K2 -- Não --> K3[📝 /dados-acordo: pedir o que falta<br/>e GRAVAR no contato do Orvya] --> K2
    K2 -- Sim --> L[📑 Orvya: gerar acordo<br/>pelo modelo no processo]
    L --> M[✍️ Orvya → ODSign: enviar para assinatura<br/>link no WhatsApp do devedor]
    M --> M1[/assinatura/]
    M1 --> Q{Assinou?}
    Q -- Não --> Q1[🔔 Lembrete e reenvio pelo ODSign] --> Q
    Q -- Sim --> R[⬇️ PDF assinado arquivado<br/>no processo, automático]
    R --> S[👤 Tarefa humana: protocolar no Projudi<br/>com urgência + print]
    S --> S1[🖼 IA envia o print ao devedor<br/>/protocolo]
    S1 --> T{Há boletos<br/>a emitir?}
    T -- Sim --> T1[🧾 Orvya: emitir boletos/carnê no EFI] --> T2[/boleto/]
    T -- Não, só alvará --> U
    T2 --> U[📌 Lançar acordo no Orvya<br/>andamento + registro]
    U --> X[📅 Agenda de Acordos:<br/>Acordo - confirmação de recebido<br/>1 tarefa por vencimento]
    X --> Y{Na data: pagamento<br/>confirmado?}
    Y -- Sim --> Y1[Concluir tarefa<br/>com resultado] --> Z{Última parcela?}
    Y -- Não --> Y2[Cobrança amigável no WhatsApp<br/>+ remarcar] --> Y3{Pagou no prazo<br/>de tolerância?}
    Y3 -- Sim --> Y1
    Y3 -- Não --> Y4[👤 Tarefa humana: acordo<br/>descumprido, prosseguir na execução]
    Z -- Não --> X
    Z -- Sim --> ZZ[👤 Tarefa humana: peticionar<br/>cumprimento e extinção] --> FIM((🏁 Fim))
```

Legenda: **👤** é uma etapa de uma pessoa da equipe. Todas as outras a IA faz sozinha. Os textos entre barras (`/CPF`, `/valor`...) são as mensagens rápidas do LibreDesk.

---

## 3. Fluxo detalhado, passo a passo

### Etapa 1: Recebimento e identificação

**1.1 Receber a mensagem**
- A conversa chega na caixa do WhatsApp do escritório no LibreDesk.
- A IA responde em mensagens curtas, como o agente já faz hoje.
- Nada sobre o processo é revelado antes de confirmar a identidade.

**1.2 É realmente devedor?**
- Se o contato do LibreDesk já tiver o atributo `orvya_contato_id` (gravado num atendimento anterior), a IA já sabe quem é: segue para o 1.3 só para confirmar a identidade.
- Se o contato do LibreDesk tiver CPF salvo, ou se o telefone bater com um contato do Orvya, segue para o 1.4.
- Se não, a IA usa a mensagem rápida **`/CPF`** e aguarda a resposta.
- A IA confere o CPF digitado (11 dígitos e dígitos verificadores) antes de pesquisar. CPF inválido: pede de novo, no máximo 2 vezes, e depois passa para a equipe.

**1.3 Confirmar a identidade (LGPD)**
- É preciso **uma segunda confirmação**, além do CPF: o telefone da conversa igual a um dos telefones do contato, ou o devedor informar a data de nascimento, o nome completo ou o número do processo que já constam no Orvya.
- Sem as duas confirmações, a IA não fala de valores nem de processo e passa a conversa para a equipe.
- Quando o devedor foi achado **sem CPF no cadastro** (caso B do 1.4), a confirmação precisa ser mais forte: **nome completo igual ao do processo + mais um dado** (número do processo, cidade do endereço cadastrado ou data de nascimento). Só depois disso o CPF é gravado.

**1.4 Pesquisar o devedor no Orvya**, que substitui a pesquisa no Projudi

*Caso A: o CPF está no Orvya.*
- Busca em `Contatos` pelo CPF.
- Depois, abre os processos vinculados ao contato e escolhe aqueles em que ele está no **polo passivo** (executado ou réu).

*Caso B: nenhum contato tem esse CPF.* Muitos contatos de devedores foram importados sem CPF. A IA tenta achar o devedor de outro jeito, nesta ordem:
1. pelo **telefone da conversa** nos telefones dos contatos;
2. pelo **nome completo**: a IA pede o nome e procura nas partes dos processos;
3. pelo **número do processo**, se o devedor tiver (carta, intimação, mensagem anterior).

Achou um único contato no polo passivo, **sem CPF cadastrado**, e a identidade foi confirmada pela regra reforçada do 1.3:
- a IA **grava o CPF no contato do Orvya**;
- registra no processo: "CPF informado pelo devedor no WhatsApp em 00/00/0000, conversa LibreDesk nº ...";
- segue o fluxo normalmente.

Não grava e passa para a equipe quando:
- achou **mais de um contato** com o mesmo nome (homônimos);
- o contato achado **já tem outro CPF**: o dado informado pelo devedor nunca sobrescreve um CPF existente;
- o CPF informado **já está em outro contato**: possível cadastro duplicado, a equipe decide qual manter.

*Nos dois casos:*
- Se houver mais de um processo, a IA lista os números e pergunta de qual o devedor quer tratar, ou propõe um acordo para cada um.
- Se não houver processo, encerra com uma mensagem padrão ou passa para a equipe.
- A IA grava os dados do atendimento conforme a seção 4 (Cadastro dos dados do devedor):
  - o telefone da conversa no contato do Orvya, como WhatsApp, se ainda não estiver lá;
  - o CPF, o nome e o `orvya_contato_id` no contato do LibreDesk;
  - o número do processo como atributo da conversa, para os próximos atendimentos.

### Etapa 2: Situação do processo e valor

**2.1 Verificar o processo no Orvya**
- Situação: ativo ou arquivado.
- Últimos andamentos automáticos: o processo precisa estar **monitorado** no Orvya.
- Valor da condenação ou da causa.
- Data de distribuição.
- Se o processo estiver arquivado, extinto ou com acordo já lançado, a IA passa a conversa para a equipe.

**2.2 Valor atualizado**
- A IA usa o **cálculo de atualização do débito** já salvo no processo (módulo Cálculos), pegando o mais recente.
- Se não houver cálculo ou se ele tiver mais de 30 dias, a IA cria a tarefa **"Acordo - atualizar cálculo"** para a equipe e avisa o devedor que retorna com o valor.

**2.3 Data do ajuizamento**

| Processo | Critério (definir no escritório) | Acréscimo |
|---|---|---|
| Antigo | distribuído há mais de **N anos** | média de **R$ 80 a R$ 120** |
| Recente | distribuído há **N anos ou menos** | média de **R$ 40 a R$ 50** |

> O PDF não diz a partir de quando um processo é "antigo". Fixe o **N** (por exemplo, 2 anos) nas instruções da IA para que ela não escolha sozinha.

**2.4 Definir o valor final**
- Valor final = valor atualizado + acréscimo da tabela.
- A IA começa pelo **topo da faixa** e só cede até o piso se o devedor pedir desconto.
- Abaixo do piso, a IA não fecha: passa a conversa para a equipe.

**2.5 Enviar `/valor`**
- A mensagem leva o número do processo e o valor atualizado.

### Etapa 3: Penhora ou bloqueio

**3.1 Checar penhora ou bloqueio** nos andamentos e publicações do processo no Orvya. A IA procura estes termos:
- penhora;
- bloqueio;
- SISBAJUD;
- RENAJUD;
- constrição;
- alvará;
- transferência de valores.

**3.2 Se não houver**, a IA prossegue para a negociação normal (etapa 4).

**3.3 Se houver:**
1. **Extrato obrigatório:** a IA pede ao devedor o extrato com os valores bloqueados.
2. **Identificar o bloqueio:** a IA compara o valor bloqueado no extrato com o valor final.
   - **Bloqueio cobre o valor integral:** a primeira tentativa é liberar o bloqueio como **quitação integral** (cláusula **Modelo 1**).
   - **Bloqueio parcial:** a primeira tentativa é liberar o bloqueio como **entrada**, com o saldo parcelado pelas regras da etapa 4 (cláusula **Modelo 2**).
3. Se o extrato for ilegível ou os valores não fecharem, a IA passa a conversa para a equipe.
4. O extrato vai para os documentos do processo no Orvya.

### Etapa 4: Negociação

**4.1 Valor, entrada, parcelas e vencimentos**

| Valor do acordo | Parcelamento autorizado |
|---|---|
| Até R$ 300,00 | à vista ou em até **2 parcelas** |
| Acima de R$ 300,00 | à vista ou em até **3 parcelas** |

- Cada parcela precisa ter **pelo menos R$ 5,00**, o mínimo de cobrança do EFI no Orvya.
- O que fugir dessas regras vai para a equipe: mais parcelas, desconto abaixo do piso, entrada menor ou primeiro vencimento a mais de 30 dias.

**4.2 Definir os vencimentos**
- A IA propõe datas nas janelas **dias 5 a 10** ou **dias 18 a 20** do mês.
- O primeiro vencimento cai no próximo dia dessas janelas que esteja **a pelo menos 3 dias úteis** da data de hoje, para dar tempo de assinar e emitir os boletos.
- As parcelas seguintes ficam no mesmo dia dos meses seguintes.

**4.3 Confirmar com o devedor**
- A IA resume a proposta: valor total, entrada ou alvará, número de parcelas, valor e data de cada uma.
- Pergunta: **"Posso gerar o acordo para assinatura?"**
  - **Sim:** segue para a etapa 5.
  - **Não:** a IA ajusta a proposta dentro das regras ou deixa pendente.
- Se a proposta ficar pendente, a IA cria uma tarefa **"Acordo - retomar negociação"** para daqui a 2 dias úteis e marca a conversa com a etiqueta `acordo-pendente` no LibreDesk.

**4.4 Completar o cadastro para o acordo**

Com o "sim" do devedor, antes de gerar o documento, a IA confere no contato do Orvya os dados que o acordo, a assinatura e o boleto usam (lista completa na seção 4).
- **Faltando algum**, a IA usa **`/dados-acordo`**: pede só o que falta, em uma mensagem, e grava cada resposta no contato do Orvya **na hora**, não só no fim da conversa.
- Endereço: a IA pede o **CEP** e confirma rua, bairro e cidade com o devedor; depois pede número e complemento.
- E-mail: é opcional. Sem e-mail, a assinatura e o boleto vão só pelo WhatsApp.
- Se o devedor não quiser informar um dado **obrigatório**, a IA não gera o acordo e passa para a equipe.
- Se um dado que o devedor informar for **diferente** do que já está no Orvya (outro endereço, outro estado civil), a IA pergunta se mudou. Se mudou, atualiza e registra o valor anterior no histórico do processo.

### Etapa 5: Gerar o acordo no Orvya (substitui o CPJ)

**5.1 Gerar o documento**
- O documento sai do modelo **"Acordo"** em Documentos › Modelos, gerado **dentro do processo** e com o devedor como cliente do documento.
- O modelo usa as variáveis que já existem:
  - nome e qualificação da pessoa;
  - número do processo, tribunal e juízo;
  - polo ativo e polo passivo;
  - data por extenso.
- A **cláusula de pagamento** é montada pela IA a partir de um dos modelos da seção 6. O Orvya ainda não tem variáveis de valor, parcelas e datas de acordo.

**5.2 Conferência automática antes de enviar**
- A IA lê o documento gerado e confere:
  - **nenhum campo da qualificação ficou em branco** ou com linha para preencher. Se ficou, volta ao passo 4.4 (etapa 4);
  - valor por extenso igual ao valor numérico;
  - soma das parcelas igual ao total, descontada a entrada ou o alvará;
  - datas iguais às combinadas;
  - CPF e nome iguais aos do contato.
- Se algo não bater, a IA não envia e passa para a equipe.

### Etapa 6: Assinatura pelo ODSign (substitui o ClickSign)

**6.1 Enviar para assinatura** (Orvya › Assinatura digital, envelope ODSign)
- **Documento:** o acordo gerado no passo 5.1.
- **Vínculos:** o processo e o contato do devedor, com **arquivamento automático ligado**, para o PDF assinado ir sozinho para o processo.
- **Assunto:** `Acordo - Processo nº <CNJ>`.
- **Destinatário 1, o devedor:**
  - assina como "Parte";
  - canal **WhatsApp**, no mesmo número da conversa;
  - autenticação por link + código no WhatsApp;
  - CPF obrigatório (o mesmo gravado no contato);
  - se o contato tiver e-mail, ele vai como segundo canal de aviso.
- **Destinatário 2, o advogado ou advogada do escritório** (se o modelo exigir):
  - assina como "Advogado(a)";
  - canal e-mail;
  - ordem de assinatura **depois** do devedor.

**6.2 Enviar `/assinatura`**
- Mensagem no LibreDesk avisando que o link chegou pelo WhatsApp, enviado pelo ODSign, com instruções curtas: abrir o link, conferir os dados, assinar e informar o código.

**6.3 Aguardar a assinatura**
- O ODSign avisa o Orvya quando o envelope é concluído.
- Enquanto isso, a IA consulta o status do envelope quando o devedor volta a escrever.

**6.4 Assinou?**
- **Não, após 24 h:** a IA manda um lembrete (`/lembrete-assinatura`) e **reenvia o link pelo ODSign**.
- **Não, após 72 h:** cria a tarefa **"Acordo - cobrar assinatura"** para a equipe.
- **Recusou (declined):** volta para a negociação (etapa 4).
- **Envelope expirado:** gera um novo envelope com as datas recalculadas.

**6.5 Baixar o acordo:** não há mais passo manual. Com o envelope concluído, o Orvya **arquiva o PDF assinado nos documentos do processo** e avisa a equipe.

### Etapa 7: Protocolo no Projudi (etapa humana)

**7.1 A IA cria a tarefa de protocolo**

| Campo | Valor |
|---|---|
| Título | **Acordo - protocolar no Projudi (urgência)** |
| Lista | **Agenda de Acordos** |
| Processo | o do acordo |
| Responsável | quem protocola |
| Data | **hoje**, ou o próximo dia útil se já passou do horário |
| Prioridade | alta |

A descrição da tarefa traz:
- o link do documento assinado no Orvya;
- o resumo do acordo;
- o número da conversa no LibreDesk.

**7.2 A pessoa protocola** no Projudi:
1. Junta o acordo assinado.
2. Marca a opção de **urgência**.
3. Tira o print da tela com a urgência marcada.

**7.3 A pessoa conclui a tarefa no Orvya** com o print anexado e o número do protocolo no resultado. O print também vai para a conversa no LibreDesk como **nota privada** (macro `/print-protocolo`), que é onde a IA o encontra.

**7.4 A IA envia o print ao devedor** e informa o protocolo (`/protocolo`): "Seu acordo foi enviado ao fórum com pedido de urgência."

### Etapa 8: Boletos pelo Orvya (EFI)

**8.1 Há boletos a emitir?**
- **Só alvará** (Modelo 1): não há boletos. Segue para a etapa 9.
- **Parcelas** (Modelos 2 e 3): a IA emite as cobranças.

**8.2 Emitir os boletos** (Orvya › Financeiro › Cobranças, conta financeira ligada ao **EFI**)

| Campo | Valor |
|---|---|
| Cliente da cobrança | o contato do devedor |
| Tipo | **Boleto**, ou **Carnê** quando houver mais de uma parcela |
| Valor e parcelas | os combinados |
| Primeiro vencimento | o combinado |
| Descrição | `Acordo - Processo nº <CNJ> - parcela X/Y` |
| Juros e multa | padrão do escritório |

**8.3 Enviar `/boleto`**
- A IA manda pelo WhatsApp o link do boleto ou do carnê e a linha digitável da primeira parcela.
- O e-mail do provedor continua saindo se o devedor tiver e-mail cadastrado.

> A emissão dos boletos **não espera o protocolo**: pode sair logo depois da assinatura, para o devedor já ter o boleto em mãos. O PDF original deixava a emissão depois do protocolo. Mantenha essa ordem se for regra do escritório.

### Etapa 9: Lançar o acordo no Orvya (substitui o lançamento no CPJ)

1. **Andamento manual** no processo:
   - título "Acordo celebrado";
   - texto com o valor total, a forma de pagamento, as datas, o número do envelope do ODSign e os números das cobranças.
2. **Registro** no processo (atividade do tipo registro) com o resumo da negociação e o link da conversa no LibreDesk.
3. O documento assinado e o extrato, se houver, já estão nos documentos do processo.

### Etapa 10: Agenda de Acordos e confirmação de recebimento

**10.1 Agendar a tarefa "Acordo - confirmação de recebido"**
- Uma tarefa **para cada vencimento**: cada parcela ou o alvará.

| Campo | Valor |
|---|---|
| Título cadastrado | **Acordo - confirmação de recebido** |
| Lista | **Agenda de Acordos** |
| Processo | vinculado |
| Responsável | pessoa do setor de acordos |
| Prioridade | normal |
| Data | parcela: **vencimento + 3 dias úteis**; alvará: **protocolo + 15 dias corridos** |
| Alerta | 1 dia antes |

- O prazo de 3 dias úteis cobre a compensação do boleto.
- O prazo de 15 dias para o alvará é uma sugestão: ajuste ao tempo médio da vara.
- Descrição da tarefa: `Parcela X/Y - R$ 0,00 - vencimento 00/00/0000 - cobrança nº ... - conversa LibreDesk nº ...`.

**10.2 Na data da tarefa, confirmar o recebimento**
- **Boleto:** a cobrança no Orvya mostra se foi paga. O webhook do EFI dá baixa sozinho no lançamento.
- **Alvará:** só a equipe confirma o levantamento, conferindo o extrato da conta do escritório.

**10.3 Pagou:** a tarefa é concluída com o resultado "Recebido em 00/00 - R$ 0,00".

**10.4 Não pagou:**
1. A IA manda uma mensagem de cobrança amigável no WhatsApp (`/lembrete-parcela`) com o link do boleto.
2. Se o vencimento já passou, **altera o vencimento da cobrança** e **remarca a tarefa** para +3 dias úteis. Só 1 vez por parcela.
3. Se continuar sem pagar, cria a tarefa humana **"Acordo descumprido - prosseguir na execução"** com prioridade alta.

**10.5 Última parcela recebida:** a IA cria a tarefa humana **"Acordo cumprido - peticionar quitação/extinção"** e manda ao devedor a mensagem de quitação (`/quitado`).

---

## 4. Cadastro dos dados do devedor

**Regra geral:** todo dado que o devedor informa no WhatsApp e que falta no Orvya **é gravado no contato do Orvya na mesma hora**, e não só citado na conversa. O próximo atendimento, da IA ou da equipe, começa com o cadastro completo. Isso vale em qualquer etapa, inclusive depois do acordo: por exemplo, um telefone novo informado na cobrança de uma parcela.

### 4.1 O que a IA grava e quando pede

| Dado | Campo no contato do Orvya | Quando a IA pede | Obrigatório para |
|---|---|---|---|
| CPF | Documentos › CPF | Na identificação (`/CPF`) | identificar, gerar o acordo, assinar (CPF exigido no ODSign) e emitir boleto |
| Nome completo | Nome | Na identificação, se o contato não tiver CPF, ou se o nome do cadastro estiver abreviado | acordo e boleto |
| Telefone de WhatsApp | Telefones, tipo **WhatsApp** | Não pede: grava o número da conversa | assinatura por WhatsApp e cobrança |
| Outros telefones | Telefones, tipo **Celular** ou **Fixo** | Quando o devedor informar | — |
| E-mail | E-mails | No `/dados-acordo`, como opcional | — (cópia da assinatura e do boleto por e-mail) |
| Endereço (CEP, rua, número, complemento, bairro, cidade, UF) | Endereços | No `/dados-acordo` | qualificação no acordo e boleto |
| Nacionalidade, estado civil, profissão | Dados pessoais | No `/dados-acordo` | qualificação no acordo |
| RG (número e órgão emissor) | Documentos › RG | No `/dados-acordo`, só se o modelo do acordo usar | qualificação no acordo, se o modelo usar |
| Data de nascimento | Dados pessoais | Na confirmação de identidade, se for o dado usado | — |
| Extrato do bloqueio | Documento no processo, não no contato | Na etapa 3 | acordo com alvará |

A lista de obrigatórios é a do **modelo de acordo** do escritório: se o modelo não usa RG, a IA não pede RG. A ferramenta `dados_faltantes` (seção 7) devolve, para cada contato, o que falta para o acordo, e a IA pergunta só isso.

### 4.2 Regras de gravação

- **Completar, nunca apagar:** a IA só preenche campos vazios ou **acrescenta** itens (um telefone, um e-mail, um endereço novo). Ela nunca apaga um telefone, e-mail ou endereço que já está no Orvya.
- **CPF nunca é sobrescrito:** se o contato já tem CPF e o devedor informou outro, a IA não grava e passa para a equipe (seção 3, passo 1.4).
- **Dado que mudou:** se o devedor diz que mudou de endereço ou de estado civil, a IA confirma com ele. Depois grava o novo, marca o endereço novo como **principal** e mantém o antigo.
- **Conferência antes de gravar:**
  - CPF: dígitos verificadores;
  - e-mail: formato válido;
  - CEP: endereço buscado pelo CEP e confirmado com o devedor;
  - telefone: com DDD.
- **Repetir para o devedor** o que foi entendido antes de gravar dados longos, como o endereço: "Confirma: Rua X, 123, apto 4, Centro, Cascavel/PR, CEP 85800-000?"
- **Rastro:**
  - cada gravação fica no histórico do Orvya em nome do usuário "IA Acordos";
  - um registro no processo resume os dados atualizados: "Dados atualizados pelo devedor no WhatsApp em 00/00/0000: CPF, endereço, e-mail. Conversa LibreDesk nº ...".

### 4.3 O que vai para o LibreDesk

Atributos do **contato** no LibreDesk, para a IA reconhecer o devedor no próximo atendimento sem pedir o CPF de novo:

| Atributo | Valor |
|---|---|
| `cpf` | CPF confirmado |
| `orvya_contato_id` | id do contato no Orvya |
| e-mail do contato | o e-mail informado, se houver |
| nome do contato | nome completo do cadastro do Orvya |

Atributos da **conversa**: `processo_cnj`, `envelope_odsign` e `cobranca_id`, além da etiqueta da fase (`acordo-pendente`, `acordo-assinatura`, `acordo-ativo`, `acordo-quitado`, `acordo-descumprido`).

### 4.4 Cuidado técnico

No Orvya, a edição de contato **substitui o cadastro inteiro** pelo que for enviado: um campo que não for mandado é apagado. Por isso a ferramenta `atualizar_contato` do conector precisa:
1. ler o contato completo;
2. juntar os dados novos;
3. enviar tudo de volta.

O histórico de auditoria do Orvya hoje só guarda o antes e depois do nome, do tipo e da marcação de cliente. Por isso o registro no processo é o que mostra quais dados a IA mudou (seção 10, lacuna 10).

---

## 5. Mensagens rápidas (macros do LibreDesk)

A IA usa o mesmo texto das macros, para a equipe e a IA falarem igual. Sugestões:

| Macro | Quando | Texto sugerido |
|---|---|---|
| `/CPF` | identificação | "Olá! Para localizar seu processo, me informe por favor o seu CPF (só os números)." |
| `/valor` | após calcular | "Localizei o processo nº {cnj}. O valor atualizado para acordo é de R$ {valor}. Podemos parcelar em até {n}x. Como fica melhor para você?" |
| `/nome` | contato sem CPF no Orvya | "Não localizei esse CPF no nosso cadastro. Para eu procurar de outro jeito, me informe seu nome completo e, se tiver, o número do processo." |
| `/dados-acordo` | faltam dados para o acordo | "Para preparar o acordo, preciso completar seu cadastro. Pode me informar: {lista do que falta}?" |
| `/confirmar-endereco` | após o CEP | "Pelo CEP, o endereço é {rua}, {bairro}, {cidade}/{UF}. Está certo? Me informe também o número e o complemento." |
| `/extrato` | penhora ou bloqueio | "Consta um bloqueio de valores no processo. Para usarmos esse valor no acordo, preciso do extrato bancário que mostra o valor bloqueado. Pode me enviar uma foto ou PDF?" |
| `/assinatura` | após enviar o envelope | "Enviei o acordo para assinatura. Você vai receber aqui no WhatsApp um link da ODSign. É só abrir, conferir os dados e assinar." |
| `/lembrete-assinatura` | 24 h sem assinar | "Passando para lembrar do acordo do processo nº {cnj}. Reenviei o link de assinatura agora há pouco." |
| `/protocolo` | após o protocolo | "Seu acordo foi protocolado no fórum com pedido de urgência. Segue o comprovante." + imagem |
| `/boleto` | após emitir | "Segue o boleto da 1ª parcela (vencimento {data}): {link}. Linha digitável: {linha}." |
| `/lembrete-parcela` | parcela em aberto | "Não identificamos o pagamento da parcela {x}/{y} de R$ {valor}, vencida em {data}. Segue o boleto atualizado: {link}." |
| `/quitado` | acordo cumprido | "Recebemos todas as parcelas do acordo. Vamos informar o juízo do cumprimento. Obrigado!" |

> **Janela de 24 h do WhatsApp:** fora da janela de 24 h desde a última mensagem do devedor, o WhatsApp oficial só aceita **modelos aprovados pela Meta**. Os casos são os lembretes de assinatura e de parcela e o aviso de quitação. Esses três textos precisam ser cadastrados como modelos (`lembrete_assinatura`, `lembrete_parcela`, `acordo_quitado`) no LibreDesk.

---

## 6. Modelos da cláusula de pagamento

**Modelo 1: quitação integral por alvará (bloqueio cobre tudo)**

> Dessa forma, para colocar fim ao processo, concordam em celebrar acordo no valor total de R$ 0,00 (zero reais), que será pago através de expedição de ALVARÁ DE LEVANTAMENTO dos valores bloqueados através do sistema SISBAJUD. Os dados bancários para expedição do alvará são: [conta do escritório].

**Modelo 2: bloqueio como entrada + parcelas**

> Dessa forma, para colocar fim ao processo, concordam em celebrar acordo no valor total de R$ 0,00 (zero reais), que será pago da seguinte forma:
> a) Expedição de ALVARÁ DE LEVANTAMENTO do valor de R$ 0,00 (zero reais) bloqueados através do sistema SISBAJUD. Os dados bancários para expedição do alvará são: [conta do escritório].
> b) X (zero) parcelas de R$ 0,00 (zero reais), com primeiro vencimento em 00/00/0000, que serão pagas através de boleto bancário encaminhado no ato de assinatura do presente acordo.

**Modelo 3: sem bloqueio, à vista ou parcelado.** O PDF não tem este modelo. É o caso mais comum.

> Dessa forma, para colocar fim ao processo, concordam em celebrar acordo no valor total de R$ 0,00 (zero reais), que será pago em X (zero) parcela(s) de R$ 0,00 (zero reais), com primeiro vencimento em 00/00/0000 e as demais no mesmo dia dos meses subsequentes, através de boleto bancário encaminhado no ato de assinatura do presente acordo.

A **conta do escritório** deve ficar fixa no modelo ou nas instruções da IA, nunca digitada pela IA a cada acordo.

---

## 7. Como a IA se conecta (arquitetura)

```mermaid
flowchart LR
    D[📱 Devedor<br/>WhatsApp] <--> L[LibreDesk<br/>caixa WhatsApp do escritório<br/>agente de IA + macros]
    L -- ferramentas HTTP<br/>GET leitura / POST escrita<br/>token do escritório --> O[Orvya<br/>conector de acordos]
    O --> C[Contatos, Processos,<br/>Andamentos, Cálculos]
    O --> DOC[Modelos e Documentos]
    O --> S[ODSign<br/>envelopes]
    O --> F[Financeiro<br/>cobranças EFI]
    O --> AG[Atividades<br/>Agenda de Acordos]
    S -- webhook assinado --> O
    F -- webhook pago --> O
    S -- link por WhatsApp --> D
    H[👤 Equipe<br/>Projudi] <--> AG
```

- O agente de IA do LibreDesk já aceita **ferramentas HTTP próprias**:
  - só os métodos **GET** e **POST**;
  - cabeçalho de autenticação guardado criptografado;
  - opção **"exige aprovação de um atendente"** por ferramenta.
- O Orvya **ainda não tem uma API por token para o escritório**: a API atual só funciona com o login de um usuário no navegador.
- Por isso, o caminho é um **conector de acordos** no Orvya, nos moldes das ferramentas que o LibreDesk já chama no suporte:
  - token próprio por escritório;
  - age como um usuário técnico **"IA Acordos"**, para o histórico mostrar quem fez cada coisa;
  - expõe só as ferramentas abaixo.

### Ferramentas que a IA precisa

| Ferramenta (LibreDesk) | Método | O que faz no Orvya | Rota interna que reaproveita |
|---|---|---|---|
| `buscar_devedor` | GET | contato pelo CPF, telefone, nome completo ou nº do processo + processos em que é parte no polo passivo; diz se o contato tem ou não CPF | `contacts?q=` + `contacts/{id}/related/matters` + `matters/search` |
| `dados_faltantes` | GET | o que falta no contato para o acordo, segundo o modelo do escritório (seção 4.1) | **novo** |
| `atualizar_contato` | POST | grava CPF, telefone, e-mail, endereço e qualificação **sem apagar o que existe** (lê, junta e envia tudo; seção 4.4) e registra no processo o que mudou | `contacts/{id}` (PUT) + `activities/records` |
| `buscar_cep` | GET | endereço pelo CEP, para confirmar com o devedor | **novo** (ou serviço de CEP já usado no cadastro do app) |
| `vincular_libredesk` | POST | grava `cpf`, `orvya_contato_id`, nome e e-mail no contato do LibreDesk | API de contatos do LibreDesk (`PUT /api/v1/contacts/{id}`), chamada pelo conector |
| `ver_processo` | GET | situação, valores, distribuição, partes, monitoramento | `matters/{id}/overview` |
| `buscar_andamentos` | GET | andamentos e publicações com termos (penhora, bloqueio...) | `matters/{id}/movements?q=`, `publications` |
| `ver_calculo` | GET | último cálculo de atualização do processo | módulo Cálculos |
| `simular_acordo` | GET | aplica as regras do escritório (acréscimo, parcelas, janelas de vencimento) e devolve as opções válidas | **novo**: regra fixa no servidor, não no prompt |
| `gerar_acordo` | POST | gera o documento pelo modelo "Acordo" com a cláusula escolhida | `documents/from-template` |
| `enviar_para_assinatura` | POST | cria e envia o envelope ODSign vinculado ao processo | `odsign/envelopes` |
| `ver_assinatura` | GET | status do envelope e eventos | `odsign/envelopes/{id}`, `/events` |
| `reenviar_assinatura` | POST | reenvia o link | `odsign/envelopes/{id}/resend` |
| `emitir_boletos` | POST | cobrança ou carnê no EFI para o devedor | `financial/charges` |
| `ver_cobranca` | GET | situação das parcelas, link e linha digitável | `financial/charges/{id}/detail` |
| `alterar_vencimento` | POST | nova data da parcela em aberto | `financial/charges/{id}/due-date` |
| `lancar_acordo` | POST | andamento "Acordo celebrado" + registro | `matters/{id}/movements`, `activities/records` |
| `agendar_tarefa` | POST | tarefa com título cadastrado, na lista Agenda de Acordos | `activities` |
| `concluir_tarefa` / `remarcar_tarefa` | POST | conclui com resultado ou remarca | `activities/{id}/complete`, `/reschedule` |
| `anexar_ao_processo` | POST | salva o extrato enviado pelo devedor | `documents` |

**Sugestão de aprovação humana**, nas primeiras semanas: marcar **`enviar_para_assinatura`** e **`emitir_boletos`** como "exige aprovação de um atendente" no LibreDesk. A IA prepara tudo e uma pessoa só aprova. Quando o índice de acerto estiver bom, a aprovação é desligada.

---

## 8. Configuração no Orvya antes de ligar

1. **Lista de tarefas "Agenda de Acordos"**
   - Criar na conta da pessoa responsável pelo setor de acordos.
   - No Orvya as listas são por usuário. A pessoa vê as tarefas porque é a responsável e a dona da lista; o resto da equipe vê pelo filtro de responsável ou pelo calendário.
2. **Títulos cadastrados de tarefa** (Configurações › títulos de atividades, tipo Tarefa):
   - Acordo - confirmação de recebido
   - Acordo - protocolar no Projudi (urgência)
   - Acordo - cobrar assinatura
   - Acordo - retomar negociação
   - Acordo - atualizar cálculo
   - Acordo descumprido - prosseguir na execução
   - Acordo cumprido - peticionar quitação/extinção
3. **Modelo de documento "Acordo"**: subir o DOCX com as variáveis do processo e das partes e um marcador onde entra a cláusula de pagamento.
4. **ODSign conectado** em Assinatura digital, com cota de envelopes compatível com o volume de acordos. O plano Starter tem só 5 envelopes por mês.
5. **Conta financeira com EFI** ligada como provedor de cobrança, com juros e multa padrão.
6. **Processos monitorados**: os processos da carteira precisam estar no monitoramento para os andamentos (penhora, bloqueio, alvará) chegarem sozinhos.
7. **Contatos dos devedores** cadastrados como partes do polo passivo nos processos, com o **nome completo**. Quem já tiver CPF e telefone acelera a identificação. Os que não têm são completados pela própria IA conforme os devedores escrevem (seção 4).
8. **Usuário técnico "IA Acordos"** e o token do conector (ver seção 7).

---

## 9. Limites e salvaguardas da IA

- **Passar para a equipe sempre que:**
  - a identidade não for confirmada;
  - houver mais de um credor ou situação atípica (falência, óbito, recuperação judicial);
  - o devedor pedir condições fora das regras;
  - o extrato for duvidoso;
  - o processo estiver arquivado ou já tiver acordo;
  - o devedor pedir para falar com uma pessoa;
  - houver ameaça, reclamação ou menção a advogado da outra parte.
- **Nunca:**
  - prometer prazo do juízo;
  - alterar o valor depois do documento gerado sem gerar um novo;
  - enviar dados bancários digitados na conversa;
  - apagar envelopes, cobranças ou tarefas.
- **Rastro:** toda ação no Orvya fica no histórico em nome do usuário "IA Acordos". O link da conversa do LibreDesk vai na descrição das tarefas e no registro do processo.
- **Cadastro:**
  - nunca apagar nem sobrescrever CPF;
  - nunca gravar dado de terceiro: se quem escreve diz ser parente ou procurador do devedor, a IA passa para a equipe;
  - nunca gerar o acordo com qualificação incompleta.
- **Valores e regras** (acréscimos, limite de parcelas, janelas, mínimo por parcela, critério de processo antigo) ficam na ferramenta `simular_acordo`, no servidor, e não só no texto do prompt. Assim a IA não tem como fechar fora da regra.

---

## 10. O que ainda precisa ser construído no Orvya

Levantamento feito no código em 14/12/2026. Hoje o fluxo funciona com uma pessoa operando o Orvya. Para a IA fazer tudo sozinha, faltam:

| # | Lacuna | Impacto no fluxo | Proposta |
|---|---|---|---|
| 1 | **Não há API por token para o escritório**: a API só aceita o login do navegador. O MCP de suporte que o LibreDesk já usa só lê e faz reparos | A IA não consegue escrever no Orvya | **Conector de acordos** com token por escritório e as ferramentas da seção 7 |
| 2 | Não há **variáveis de acordo** nos modelos (valor, parcelas, datas, conta) | A cláusula é montada como texto pela IA | Variáveis `Acordo_valor`, `Acordo_parcelas`, `Acordo_vencimentos` e `Acordo_forma_pagamento` |
| 3 | **Assinatura concluída não dispara nada** além de arquivar o PDF e avisar | A IA só sabe da assinatura quando consulta | Gatilho "envelope concluído → avisar o LibreDesk (nota na conversa) e criar a tarefa de protocolo" |
| 4 | **Pagamento recebido não conclui tarefa** | A confirmação de recebido depende de alguém abrir a tarefa | Gatilho "cobrança paga → concluir a tarefa de confirmação vinculada" |
| 5 | A IA do LibreDesk **só age quando o devedor escreve**: não há rotina agendada | Lembretes de assinatura e de parcela não saem sozinhos | Rotina diária no Orvya que lista as tarefas da Agenda de Acordos do dia e aciona o LibreDesk (modelo aprovado da Meta) |
| 6 | **Listas de tarefas são pessoais**: não existe uma "agenda" do escritório | A Agenda de Acordos fica na conta de uma pessoa | Lista compartilhada do escritório, ou filtro salvo por título |
| 7 | Não há **busca de processo direto por CPF** | Duas consultas (contato e processos) | Resolver dentro da ferramenta `buscar_devedor` |
| 8 | Não há **leitura estruturada de penhora ou bloqueio** | Busca por palavras nos andamentos | Usar a triagem de publicações do Assistente para marcar "bloqueio/penhora" |
| 9 | A cobrança **não tem vínculo direto com o processo** (só pelo lançamento) | Relatórios de acordos por processo ficam incompletos | Vincular a cobrança ao processo |
| 10 | A **edição de contato substitui o cadastro inteiro**, e a auditoria só guarda nome, tipo e marcação de cliente | Uma gravação mal feita pode apagar dados, e não fica registro do que a IA mudou | `atualizar_contato` que só completa campos; auditoria com antes e depois de documentos, telefones, e-mails e endereços |
| 11 | Não há busca de contato **pelo telefone** com e sem DDI, nem pelo nome das partes sem CPF | Devedores sem CPF demoram a ser achados | Resolver dentro de `buscar_devedor`, normalizando o telefone |

Prioridade sugerida:
1. Itens 1, 2 e 10: sem eles a IA não opera ou corre o risco de apagar dados do cadastro.
2. Itens 3, 4 e 5: tiram o trabalho manual de acompanhamento.
3. Os demais.
