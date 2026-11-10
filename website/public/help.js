const query = document.querySelector('#help-query');
const results = document.querySelector('#help-results');
const normalize = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
if (query && results) {
  const rows = [...document.querySelectorAll('[data-help-result]')].map(element => ({ element, text: normalize(element.dataset.helpContent), title: normalize(element.querySelector('strong').textContent) }));
  const status = document.querySelector('#help-search-status');
  function filter() {
    const term = query.value.trim();
    const words = normalize(term).split(/\s+/).filter(Boolean);
    const searching = words.length > 0;
    let count = 0;
    for (const row of rows) {
      const matches = words.every(word => row.text.includes(word));
      row.score = words.filter(word => row.title.includes(word)).length;
      row.element.hidden = !matches;
      if (matches) count++;
    }
    const list = document.querySelector('.help-result-list');
    [...rows].sort((a, b) => b.score - a.score).forEach(row => list.append(row.element));
    results.hidden = !searching;
    document.querySelector('#help-overview').hidden = searching;
    document.querySelector('#help-collections').hidden = searching && count > 0;
    document.querySelector('.help-result-list').hidden = count === 0;
    document.querySelector('#help-empty').hidden = count !== 0;
    status.textContent = `${count} ${count === 1 ? 'tutorial encontrado' : 'tutoriais encontrados'} para “${term}”.`;
    const url = new URL(location.href);
    if (searching) url.searchParams.set('q', term);
    else url.searchParams.delete('q');
    history.replaceState(null, '', url);
  }
  query.value = (new URLSearchParams(location.search).get('q') || '').slice(0, 200);
  if (query.value) filter();
  let searchTimer;
  query.addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(filter,120);});
  query.form.addEventListener('submit', event => { event.preventDefault(); filter(); });
  const reset = () => { clearTimeout(searchTimer); query.value = ''; filter(); query.focus(); };
  document.querySelector('#help-clear').addEventListener('click', reset);
  document.querySelector('[data-help-reset]').addEventListener('click', reset);
  addEventListener('pageshow', () => { if (query.value) filter(); });
}

const imageDialog = document.querySelector('#help-image-dialog');
if (imageDialog) {
  const links = [...document.querySelectorAll('[data-help-image]')];
  let current = 0;
  let trigger;
  const showImage = index => {
    current = (index + links.length) % links.length;
    const source = links[current].querySelector('img');
    const enlarged = imageDialog.querySelector('img');
    enlarged.src = source.src;
    enlarged.alt = source.alt;
    imageDialog.querySelector('p').textContent = source.alt;
    imageDialog.querySelector('[data-help-image-position]').textContent = `Tela ${current + 1} de ${links.length}`;
  };
  links.forEach((link, index) => link.addEventListener('click', event => {
    event.preventDefault();
    trigger = link;
    showImage(index);
    imageDialog.showModal();
    imageDialog.querySelector('[data-help-close]').focus();
  }));
  const close = () => { imageDialog.close(); trigger?.focus({ preventScroll: true }); };
  imageDialog.querySelector('[data-help-prev]').addEventListener('click', () => showImage(current - 1));
  imageDialog.querySelector('[data-help-next]').addEventListener('click', () => showImage(current + 1));
  imageDialog.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      showImage(current + (event.key === 'ArrowRight' ? 1 : -1));
    }
  });
  imageDialog.querySelector('[data-help-close]').addEventListener('click', close);
  imageDialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  imageDialog.addEventListener('click', event => {
    if (event.target !== imageDialog) return;
    const box = imageDialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close();
  });
}

const tocLinks = [...document.querySelectorAll('.help-toc a')];
if (tocLinks.length && 'IntersectionObserver' in window) {
  const observer = new IntersectionObserver(entries => {
    const visible = entries.filter(entry => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
    if (!visible.length) return;
    const target = '#' + visible[0].target.id;
    tocLinks.forEach(link => {
      if (link.getAttribute('href') === target) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
  }, { rootMargin: '-110px 0px -55% 0px' });
  tocLinks.forEach(link => {
    const section = document.querySelector(link.getAttribute('href'));
    if (section) observer.observe(section);
  });
}
