# Documentação do Orvya

O [README](../README.md) explica como instalar, rodar e testar. Aqui fica o que ajuda a entender e a operar o sistema. Esta pasta é pública: nada de segredo, dado real, endereço de servidor ou falha aberta.

## Para começar

- [Arquitetura](arquitetura.md): camadas, decisões que valem para código novo, filas e rotinas.
- [Módulos do backend](modulos/README.md): o que cada um faz.
- [Serviço engine](../services/engine/README.md): rotas de PDF, DOCX e tribunais.

## Operação

- [Publicação](publicacao.md): troca de versão, volta para a anterior e conferência.
- [Backup e restauração](restauracao.md): o que é copiado e como voltar.

## Assuntos com página própria

- [ODSign](modulos/odsign.md): assinatura digital pela conta do escritório.
- [CLI do Super Admin](modulos/cli.md): o terminal do servidor no navegador, como root.
- [Cálculos previdenciários](modulos/calculos-previdenciarios.md): integração com a Fábrica de Cálculos.
- [Site e central de ajuda](modulos/site-externo.md): o que fica fora do app e a API que o site usa. O tema do site está em [site](../site/README.md).
- [Recursos descontinuados](modulos/descontinuados.md): o que saiu, o que ficou guardado e o expurgo.
- Assistente: [base jurídica](captain-base-juridica.md) e [cores](identidade-visual/assistente-cores.md).

## Registros e propostas

Contam como uma decisão foi tomada ou o que se pretendia fazer; não descrevem o sistema de hoje.

- [Migração do Assistente](captain-migracao.md) e o [plano](plano.md) dela (dezembro de 2026).
- [Acordos com IA](acordos/fluxo-acordos-ia.md): proposta de fluxo.
- [Login pelo Firebase](autenticacao/prompt-migracao-firebase.md): roteiro de uma migração que não foi feita.
