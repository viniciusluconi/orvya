# Identidade visual Orvya (v1.0 · novembro de 2026)

Referência: canvas "Orvya — Identidade visual" no Claude Design (https://claude.ai/code/artifact/75ddfc43-cc38-4539-9daa-c82a0975e7a5), com as pranchas de logo, versões, construção, paleta, tipografia, aplicações, redes sociais, Painel SuperAdmin e template de e-mail. Os arquivos oficiais estão em [arquivos-da-marca](arquivos-da-marca/) (SVGs com o manifesto C2PA original; `orvya-logo-original.svg` é o arquivo do CorelDRAW).

## Paleta

| Cor | Hex | Uso | Token |
| --- | --- | --- | --- |
| Azul Orvya | `#007EBD` | Logo, ícones, gráficos e títulos grandes. Texto branco sobre ele só a partir de 24 px (4,45:1) | `--identity-primary`, `--primary` |
| Azul Profundo | `#006BA4` | Botões primários, links, textos em azul e controles ativos (5,8:1 com branco) | `--identity-deep`, `--primary-action`, `--button-primary`, `--primary-text` |
| Marinho | `#0B2236` | Textos, títulos e fundos escuros (16,2:1) | `--identity-navy`, `--foreground`, fundo do tema escuro |
| Céu | `#6CC6F2` | Logo e destaques sobre Marinho (8,5:1) | `--identity-sky`, links e botões primários do tema escuro |
| Bruma | `#EBF5FB` | Superfícies, cartões e seleção | `--identity-mist`, `--primary-soft`, `--accent` |
| Grafite | `#56626E` | Texto secundário e legendas (6,2:1) | `--identity-graphite`, `--muted-foreground` |

Status, só na interface do produto e sempre com texto ou ícone: verde `#067D4D` (em dia), âmbar `#A35C00` (atenção) e vermelho `#BA3630` (atrasado), com os badges em `#E3F3EA`/`#046A41`, `#FCEFD9`/`#8F5100` e `#FBE7E5`/`#A82E28`. Linhas: borda `#DCE4EA`, divisória `#EDF1F4` e fundo de campo `#F6F9FB`. Proporção de uso: 60% branco, 20% Marinho, 12% Azul Orvya e 8% cores de apoio.

A fonte única é [`frontend/packages/tokens/tokens.json`](../../frontend/packages/tokens/tokens.json) (grupo `identity`), que gera `dist/identity.css` para o navegador e `dist/flat.json` para os PDFs do engine. Os e-mails leem a cópia [`backend/resources/orvya/tokens.json`](../../backend/resources/orvya/tokens.json): depois de mudar os tokens, rode `node frontend/packages/tokens/build.mjs` e copie `dist/flat.json` para lá. As escalas intermediárias (`identity-primary-*`, `identity-neutral-*`, `identity-green-*`, `identity-amber-*`, `identity-red-*`) são misturas em OKLab entre os tons oficiais, e todas as paletas do Tailwind (`neutral`, `gray`, `green`, `amber`, `red`, `violet`…) apontam para elas em [`styles/shadcn.css`](../../frontend/apps/web/src/styles/shadcn.css): nenhuma classe de cor sai da paleta.

## Tipografia

- **Outfit** (Google Fonts, OFL): títulos, destaques e números grandes. No app, a classe `font-heading` (PageHeader, títulos de card, modal, painel e estado vazio, KPIs).
- **Inter**: textos, interface e dados, com algarismos tabulares (aplicados no `html`).
- Escala: Display 56/64 (Outfit 600, −2%), Título 32/40 (Outfit 600, −1%), Subtítulo 20/28 (Outfit 500), Corpo 16/26 (Inter 400), Legenda 13/20 (Inter 500). A interface usa 14 px no corpo; os pesos são 400, 500 e 600.
- As fontes são servidas pelo próprio app (`@fontsource-variable/inter` e `@fontsource-variable/outfit`), sem Google Fonts em tempo de execução (CSP `font-src 'self'`). Os e-mails não carregam fontes remotas: usam Outfit e Inter quando instaladas, com Segoe UI, Helvetica e Arial como reserva.

## Logo e símbolo

- Componentes em [`Illustration.tsx`](../../frontend/packages/ui/src/components/Illustration.tsx): `Logo` (`tone`: `theme` — Azul Orvya no claro e branco no escuro —, `white`, `sky`, `navy`), `LogoSymbol` e `SuperAdminLogo` (`stacked`, `tone`: `theme`, `negative`, `white`, `navy`). Os traçados vêm dos arquivos oficiais ([`logoPaths.ts`](../../frontend/packages/ui/src/components/logoPaths.ts)).
- Versões aprovadas: cor sobre fundos claros; branco sobre fundos escuros, Azul Orvya e fotos; Céu sobre Marinho; Marinho monocromático. Não distorcer, girar, aplicar sombras ou efeitos, usar cores fora da paleta nem remover o ponto. Área de proteção de 2p; mínimo de 96 px no horizontal e 16 px no símbolo.
- Painel SuperAdmin: barra superior clara com o horizontal em cor (mínimo de 32 px de altura; o símbolo no celular) e barra lateral escura com o empilhado negativo (mínimo de 120 px de largura).
- Favicon: símbolo sem fundo em Azul Orvya (`public/favicon.svg` e `favicon.png`). Ícone do aplicativo: símbolo branco sobre Azul Orvya (`public/apple-touch-icon.png`, sem cantos, que o iOS arredonda).

## Componentes

Botões e filtros no tamanho compacto (sm, o padrão; não há tamanho "default"): 36 px de altura, 10 px de padding lateral e 6 px de raio nos quatro cantos, em regular (400) (xs com 31 px e 7 px, lg com 40 px); botão primário em Azul Profundo; campos com 36 px de altura e 6 px de raio; superfícies com 10 px; badges em pílula de 12 px semibold com o fundo suave do status; avatares em Bruma com as iniciais em Azul Profundo; ícones Lucide 1.72.0 em SVG (traço 1,75), com 16 px nos botões com texto e nos chevrons, 18 px nos botões só de ícone e no menu lateral; cabeçalhos de tabela em 13 px semibold, sem caixa alta, e divisórias `#EDF1F4` entre linhas. O tema escuro usa Marinho de fundo, logo negativo, links em Céu e botões em Céu com texto Marinho. As telas públicas (login, cadastro, senha, convite e instalação) têm o painel da marca em Marinho, com logo negativo e o símbolo em Céu.

## Ilustrações

- Cenas próprias em SVG, sem pessoas e iguais para todos os usuários (o app não guarda mais o gênero do usuário), em [`illustrations.tsx`](../../frontend/packages/ui/src/components/illustrations.tsx). Cada lugar tem a sua: processos (pasta com balança), contatos, agenda, documentos, financeiro, cobranças, faturas, publicações, atendimentos, comentários, notificações, CRM, workflows, relatórios, cálculos, anexos, histórico, equipe, sessões, cadastros, portal, planos, cupons, exportações, suporte e vídeos, além dos estados de busca, filtros sem resultado, registro não encontrado, falha ao carregar, acesso restrito e tudo em dia. A galeria completa fica em `/dev/styleguide`.
- Grade de 240×160 (3:2): o `EmptyState` usa 240×160 nas páginas e 120×80 no modo compacto (abas, cartões e listas filtradas); até 40 px a ilustração vira o ícone Lucide do lugar. O `IllustrationArt` desenha a cena em outros tamanhos (página de suporte).
- Cores pelas classes de [`illustrations.css`](../../frontend/packages/ui/illustrations.css): fundo em Bruma, objetos em Azul Orvya, Azul Profundo e Céu, detalhes em Marinho e status em verde e âmbar; no tema escuro, fundo `#0D3A5A`, superfícies Marinho e destaques em Céu.

## E-mails

Um único layout para todos os e-mails ([`MailTemplates.php`](../../backend/app/Core/Services/MailTemplates.php)), com 600 px:

1. Cabeçalho: logo horizontal de 132 px com link para a plataforma.
2. Destaque sobre Marinho: ícone do modelo (quadro Céu de 48 px), título em Outfit, frase de apoio (o preheader) e botão em Céu com texto Marinho.
3. Mensagem: saudação em semibold, texto do modelo e quadro de detalhes ou código em Bruma.
4. Segurança: "Por segurança, o Orvya nunca pede sua senha por e-mail", o endereço do botão como alternativa e o suporte.
5. Rodapé: símbolo, "Copyright © {ano} Orvya Digital Ltda.", endereço, motivo do envio, LGPD e links (plataforma, preferências de notificação quando houver, Política de Privacidade e Termos de Uso).

O ícone segue a categoria do modelo (segurança, convite, escritório, cobrança, operação e notificações) ou o tipo do alerta (publicação, andamento, tarefa, agenda…). As imagens são PNG 2x em [`backend/resources/orvya/brand`](../../backend/resources/orvya/brand), embutidas por Content-ID (`MailTemplates::inlineImages`).

## Derivados

[`scripts/tools/brand-assets.cjs`](../../scripts/tools/brand-assets.cjs) gera, a partir de `arquivos-da-marca`, o favicon, o ícone do aplicativo, os SVGs públicos de `public/brand`, os PNGs dos e-mails e o logo dos PDFs do engine. Precisa do sharp, que já está na imagem do engine:

```bash
docker run --rm -u "$(id -u):$(id -g)" -v "$PWD:/repo" -w /repo --entrypoint node orvya-php/engine:1.0.3 scripts/tools/brand-assets.cjs
```
