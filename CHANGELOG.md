# Histórico de versões

## [1.0.3] — 11/11/2026

### Notas da revisão

A versão 1.0.3 descontinua a assinatura digital, os certificados A1, o WhatsApp e as intimações eletrônicas. Ela também reformula o Super Admin em nove áreas, com troca de versão, dados da VPS e recursos do servidor ao vivo. Em publicações, a captura mostra falhas por pesquisa, sugere o processo de mesmo número e inclui os tribunais superiores no DJEN.

Os dados removidos ficam arquivados. Cada escritório afetado recebe um aviso com 90 dias para pedir a exportação. A Política de Privacidade e os Termos de Uso foram atualizados.

Na publicação, aplique as migrations 2026_11_11_100000 e 2026_11_11_110000 e instale os agentes do servidor (scripts/install-host-agents.sh). Com SMTP_HOST vazio, o e-mail usa o provedor configurado no painel.

### Alterações realizadas

- Remoção da assinatura digital de documentos, dos certificados A1 do escritório, da integração com WhatsApp e das intimações eletrônicas, com os dados arquivados e a via assinada mantida como documento
- Aviso único aos administradores dos escritórios afetados, por e-mail e notificação, com prazo de 90 dias para pedir a exportação dos dados arquivados
- Inclusão dos dados arquivados, PDFs e fotos na exportação completa do escritório, sem os arquivos de certificado A1, e bloqueio do expurgo definitivo enquanto houver aviso pendente ou prazo em curso
- Atualização da Política de Privacidade e dos Termos de Uso, versão 2026-11-10, com os recursos descontinuados, o canal do encarregado e os contatos institucionais
- Reformulação do Super Admin em nove áreas, com redirecionamento das URLs antigas e retirada das telas Ops, terminal do engine e página de banco
- Novas listas no Super Admin com indicadores, filtros, abas, paginação e gavetas, além de avisos no canto inferior esquerdo, central de integrações, catálogo de funcionalidades e ações em lote
- Troca de versão pelo Super Admin com build, recriação dos contêineres, atualização do CHANGELOG, volta à versão anterior em caso de falha, histórico, log ao vivo, cancelamento e textos gerados por IA
- Execução das ações de servidor por agentes instalados na VPS, que atendem aos pedidos do sistema
- Revisões por IA com a API da Anthropic ou o Claude Code, verificações isoladas em contêiner, guarda dos originais e do diff, e operações de Git de escrita só por ação explícita
- Commit e envio ao GitHub sempre visíveis no Super Admin, com o motivo quando indisponíveis
- Detalhes da VPS e alteração do nome do host e do DNS em Configurações › Servidor, com backup e reversão
- Painel com vCPUs, memória, disco e tráfego ao vivo, ações de limpar cache, reiniciar workers e reprocessar tarefas com falha, e lista dos últimos erros
- Registro e exibição das falhas de captura de publicações por pesquisa, com aviso e selo "Falha na captura"
- Sugestão do processo com o mesmo número na publicação recebida quando não há vínculo automático
- Inclusão dos tribunais superiores na abrangência por estado do DJEN
- Remoção dos destinatários inativos ao salvar a pesquisa de publicação e trava do limite de nomes de publicação contra pedidos simultâneos
- Encerramento das conexões em tempo real durante a manutenção de banco, sem entrega de eventos e com reconexão automática ao final
- Recusa de uploads com arquivo em campo não esperado ou acima da quantidade permitida, em vez de ignorá-los
- Correção da prévia do checkout com preço negociado fora do catálogo, que passa a pedir outro ciclo em vez de dar erro interno
- Correção das dicas e do onboarding sem escritório ativo, que passam a pedir a seleção de um escritório em vez de dar erro interno
- Correção da coluna "Provisão (%)" na exportação de valores, que fica vazia quando não há percentual
- SMTP configurável, com desativação do Mailpit quando SMTP_HOST está vazio e provedor real definido pelo painel
- Modelos de proxy HTTPS do nginx para os domínios app e admin e opção de recarga do frontend em produção com conexão segura
- Ajuste do peso da unidade nos cards de recursos do sistema
- Ajustes de estilo e análise estática do backend, verificações de CI, testes mais estáveis e documentação da revisão funcional e do monitoramento atualizadas

