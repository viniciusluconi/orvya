import { websiteLegalSource } from './legal-content.mjs';
import { breadcrumb, compactHero, esc, icon } from './components.mjs';

// Uma única fonte para o website e o aplicativo; sem duplicar ou alterar o texto jurídico.
const source = websiteLegalSource;
const paragraph = value => value.split(/(\[[^\]]+\]\([^)]+\))/g).map(part => {
  const match = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
  if (!match) return esc(part);
  const href = match[2];
  return /^(\/[^/]|https:\/\/|mailto:)/.test(href) ? `<a href="${esc(href)}">${esc(match[1])}</a>` : esc(part);
}).join('');

function legalDocument(name) {
  const blocks = source(name).trim().split(/\n\s*\n/);
  const sections = blocks.filter(block => block.startsWith('## '));
  let section = 0;
  const title = blocks[0].slice(2);
  const content = blocks.map(block => {
    if (block.startsWith('# ')) return '';
    if (block.startsWith('## ')) return `<h2 id="secao-${++section}">${esc(block.slice(3))}</h2>`;
    if (block.startsWith('### ')) return `<h3>${esc(block.slice(4))}</h3>`;
    return `<p>${paragraph(block)}</p>`;
  }).join('');
  return `${breadcrumb(name === 'privacidade' ? 'Política de Privacidade' : 'Termos de Uso')}${compactHero('INFORMAÇÕES LEGAIS', esc(title))}<div class="container legal-layout"><aside class="legal-toc"><details open><summary>Neste documento ${icon('down')}</summary><nav aria-label="Seções do documento">${sections.map((section,index) => `<a href="#secao-${index+1}">${esc(section.slice(3))}</a>`).join('')}${name === 'privacidade' ? '<a href="#cookies-do-website">Cookies deste website</a>' : ''}</nav></details></aside><article class="legal-document">${content}${name === 'privacidade' ? `<section id="cookies-do-website" class="legal-website-note"><h2>Cookies e armazenamento deste website</h2><p>Análise do percurso de cadastro e marketing são opcionais e começam desativados. Com consentimento de marketing, podemos enviar marcos de cadastro, avaliação e primeira contratação à Meta, sem conteúdo jurídico. A pesquisa é executada no seu navegador. Para atendimento, utilize <a href="mailto:suporte@orvya.net">suporte@orvya.net</a>.</p><p>O cookie próprio <code>orvya_acquisition</code> guarda uma referência protegida às preferências e à escolha de plano por até 90 dias, compartilhada entre website e aplicativo. Somente com consentimento guardamos UTMs e referência externa; identificadores publicitários exigem consentimento de marketing. Você pode recusar ou revogar pelo botão Privacidade. A revogação interrompe novos envios e remove os identificadores publicitários armazenados pelo Orvya. A atribuição do escritório e os marcos confirmados são mantidos como registros do percurso comercial; pedidos de acesso e exclusão seguem os canais desta política.</p><p>Ao entrar no aplicativo, aplicam-se os cookies de sessão e segurança descritos na seção 9 desta política.</p><button type="button" class="button outline" data-cookie-settings>Preferências de privacidade</button></section>` : ''}<div class="legal-next"><a href="/${name === 'privacidade' ? 'termos' : 'privacidade'}">${name === 'privacidade' ? 'Leia os Termos de Uso' : 'Leia a Política de Privacidade'} ${icon('arrow')}</a><a href="#top">Voltar ao topo ${icon('up')}</a></div></article></div>`;
}
export const legalPages = [
  { path:'/privacidade',title:'Política de Privacidade',description:'Consulte a Política de Privacidade da Orvya, o tratamento de dados pessoais e as informações sobre cookies.',render:()=>legalDocument('privacidade') },
  { path:'/termos',title:'Termos de Uso',description:'Consulte os Termos de Uso da plataforma Orvya e as condições de acesso e utilização do serviço.',render:()=>legalDocument('termos') },
];
