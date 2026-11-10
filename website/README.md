# Website institucional do Orvya

Website estático independente em `apps/website`, gerado com Node 22+ e servido por `server.mjs`. As alterações deste módulo não modificam o aplicativo ou a API. Font Awesome 3.2.1 é a única dependência de produção. Fontes, ícones, imagens e scripts são servidos localmente.

## Desenvolvimento

Na raiz do repositório:

```sh
pnpm --filter @orvya/website build
node apps/website/server.mjs
```

Acesse `http://127.0.0.1:4173`. Para consultar os serviços **locais** existentes:

```sh
ACQUISITION_API_URL=http://127.0.0.1:3000 \
PLANS_API_URL=http://127.0.0.1:3000/api/v1/plans \
node apps/website/server.mjs
```

Sem esses serviços, o website continua navegável: planos mostram indisponibilidade e as preferências de privacidade não são sincronizadas. Não há dados comerciais inventados.

O build limpa `dist/` antes de gerar arquivos, evitando rotas e assets obsoletos. Não execute um build sobre arquivos que estejam sendo servidos em produção: publique a nova imagem pelo fluxo de implantação existente. Nenhuma alteração externa é necessária para desenvolver ou validar o website.

## Organização

| Arquivo | Responsabilidade |
| --- | --- |
| `src/components.mjs` | Navegação, rodapé, botões, cartões e barra de contato |
| `src/pages.mjs`, `src/data.mjs` | Home, recursos, planos, soluções e páginas institucionais |
| `src/help-data.mjs`, `src/help-guides.mjs` | Tutoriais ilustrados, categorias e caminhos de aprendizado |
| `src/help-support.mjs` | Acesso, assinatura, relatórios, workflows, cobranças, portal e honorários |
| `src/help-pages.mjs` | Busca, navegação, etapas, conteúdos relacionados e ajuda contextual em todos os artigos |
| `src/legal-content.mjs`, `src/legal-pages.mjs` | Leitura dos documentos do aplicativo, sem alterações no texto jurídico |
| `public/app.js` | Menus, pesquisa, planos, filtros, privacidade e comportamentos de apresentação |
| `public/support.js` | Botão de contato compartilhado entre o build e o navegador |
| `public/help.js`, `public/help.css` | Pesquisa e leitura da central, carregadas somente nas rotas de ajuda |

São 52 rotas: home, plataforma, seis páginas de recursos, soluções, planos, segurança, integrações, sobre, contato, guia de recursos, acesso, privacidade, termos, central de ajuda e 33 artigos. `/whatsapp` redireciona permanentemente para `/contato`; endereços com barra final redirecionam para a versão canônica, preservando a consulta.

## Atendimento

O atendimento do website é feito por e-mail, em `suporte@orvya.net`. Os botões de contato levam à página `/contato`, que apresenta o endereço com link `mailto:`. O website não oferece WhatsApp, telefone ou formulário como canais de atendimento.

- Os documentos legais são exibidos sem alterações, com os contatos institucionais e de proteção de dados do aplicativo.
- Em produção, o nginx encaminha a API pública de aquisição (`/api/v1/public/acquisition`) para o serviço existente. Em desenvolvimento, `server.mjs` faz esse encaminhamento quando `ACQUISITION_API_URL` está definida.

## Conteúdo e central de ajuda

A central reúne 33 artigos em 9 categorias. Todos usam pré-requisitos, etapas, resultado esperado, dúvidas, relacionados e um convite para falar com a equipe. A busca considera títulos, descrições, etapas e perguntas, aceita termos sem acentos e mantém a consulta na URL. O índice da pesquisa geral é carregado somente quando alguém digita.

Os 24 tutoriais ilustrados mantêm capturas reais da interface com dados de demonstração. Os 9 novos artigos usam instruções textuais: não há capturas inventadas para telas não recapturadas. Referências consultadas no aplicativo, exclusivamente em leitura:

| Assuntos | Fontes |
| --- | --- |
| Rotina e cadastros | `apps/web/src/modules/workspace`, `contacts`, `matters`, `calendar`, `consultations`, `kanban` |
| Documentos, buscas e cálculos | `documents`, `signatures`, `lawsuitSearch`, `publications`, `calculations` |
| Financeiro e gestão | `financial`, `billing`, `charges`, `reports`, `workflows` |
| Conta, portal e assinatura | `admin/AccessTab.tsx`, `profile`, `portal`, `plan`, `pages/public/PasswordPages.tsx` |

Para refazer capturas com dados locais simulados, use os scripts existentes `e2e/capture-help.mjs` e `e2e/capture-website.mjs`, com o aplicativo local. Os manifestos em `public/assets/ajuda/` e `public/assets/mockups/` registram as telas.

## Planos, SEO e desempenho

`/planos.json` consulta o catálogo público existente, com cache de 60 segundos. O navegador respeita esse cache e trata indisponibilidade. Ofertas só aparecem após confirmação do catálogo. A campanha não substitui os títulos específicos de cada página. A alegação de integração ativa com WhatsApp foi retirada dos cartões de planos, pois o indicador não comprova um provedor conectado.

Para gerar canonical, sitemap, Open Graph e robots de publicação:

```sh
SITE_ORIGIN=https://orvya.net APP_ORIGIN=https://app.orvya.net node apps/website/build.mjs
```

Sem `SITE_ORIGIN`, o build bloqueia indexação. `/acessar` e 404 usam `noindex`; 404 continua respondendo HTTP 404. O Dockerfile já define as origens de produção. Os arquivos possuem gzip pré-gerado, ETag, revalidação e cache longo para recursos versionados.

O CSS de ajuda foi separado do CSS comum. Na revisão, o CSS comum passou de 91.097 bytes para aproximadamente 83 KB, e o JS principal de 36.043 para aproximadamente 35 KB. A pesquisa geral não transfere seu índice até ser utilizada. Foram retirados a seção repetida de introdução, o movimento contínuo da faixa de recursos e trechos excessivos de rolagem nas seções fixas. Essas medidas não substituem uma medição de Core Web Vitals com tráfego real.

## Validação local

Com o website em execução:

```sh
pnpm --filter @orvya/website test
node apps/website/scripts/check-site.mjs
node apps/website/scripts/check-performance.mjs
pnpm --filter @orvya/website test:browser
pnpm --filter @orvya/website audit:browser
```

Os testes de navegador usam as dependências de desenvolvimento já instaladas em `e2e`. Planos e API de aquisição são interceptados; não há operações em contas reais.

A configuração em `scripts/playwright.config.mjs` reúne os testes atuais do website e os testes reutilizáveis de navegação e leitura. Os testes antigos que fixavam a central em 24 artigos e oito categorias são substituídos pelos cenários do conteúdo ampliado.

A auditoria percorre todas as rotas em 360, 768 e 1440 px. Verifica transbordamento, imagens, títulos, erros de JavaScript, ausência de canais alternativos e acessibilidade automatizada em páginas representativas, com movimento reduzido para não medir cores durante transições. Os relatórios locais `verificacao-*.json` são ignorados pelo Git. Capturas ficam em `/tmp/orvya-contato-*.png` e falhas de testes em `/tmp/orvya-website-tests`.

Limites: os testes locais não validam credenciais, cobertura de fontes ou operações financeiras de produção.

