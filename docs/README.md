# Documentação do Orvya

Mapa do que está aqui. Regras para quem desenvolve: [CLAUDE.md](../CLAUDE.md). Como subir o ambiente e rodar os portões: [README](../README.md).

## Produto e arquitetura

- [Arquitetura](arquitetura.md): camadas, decisões que valem para todo código novo, filas e publicação.
- Comportamento atual de cada área, em [modulos](modulos/): [acesso](modulos/acesso.md), [contatos](modulos/contatos.md), [processos](modulos/processos.md), [rotina](modulos/rotina.md), [documentos](modulos/documentos.md), [monitoramento e publicações](modulos/monitoramento.md), [financeiro](modulos/financeiro.md), [cálculos](modulos/calculos.md) e [cálculos previdenciários pela Fábrica de Cálculos](modulos/calculos-previdenciarios.md), [análise com IA dos escritórios](modulos/analise-ia.md) (o que analisa, onde ficam os botões, as chaves, o site e a central) e [créditos da IA](modulos/creditos-ia.md), [planos e assinatura](modulos/planos.md), [site e central de ajuda, fora do repositório](modulos/site-externo.md), [Super Admin](modulos/superadmin.md).
- [Identidade visual](identidade-visual/README.md): cores, tipografia e arquivos da marca.

## Integrações

- [ODSign](modulos/odsign.md) (assinatura eletrônica pela conta do escritório), [Asaas](modulos/asaas.md) (assinaturas da plataforma e cobranças dos escritórios), [Efí Bank](modulos/efi.md), o [atendimento pelo WhatsApp e pelo chat do site](modulos/atendimento-whatsapp.md) da plataforma e as [conversões de anúncios](modulos/conversoes-de-anuncios.md) (Google Ads pela Data Manager API ou por arquivo, Meta e Microsoft Ads, pelo servidor).

## Operação

- [Operação](modulos/operacao.md) (filas, agentes do servidor, troca de versão) e [dados de desenvolvimento](modulos/seeds.md).
- [Revisões por IA](modulos/revisoes/README.md): ferramenta de desenvolvimento, desligada em produção.

## Decisões e histórico

- [Recursos descontinuados](modulos/descontinuados.md): o que saiu, o que ficou preservado e o expurgo.
- [Relatórios](relatorios/): relatórios de trabalho, como o alinhamento para a divulgação.
- [Histórico do porte](historico/portabilidade/DOCUMENTO_MESTRE.md) do NestJS para o Laravel: documento mestre, guia, matriz de cobertura, revisões e o inventário do original, congelados. Os artefatos da revisão do porte (`review/`) estão na tag `arquivo/porte-revisao-2026-11-18`.
