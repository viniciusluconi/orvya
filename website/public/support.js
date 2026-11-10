const escapeHtml=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
// Atendimento por e-mail: os botões de contato levam à página /contato.
export function contactButton(label='Fale conosco',href='/contato',{variant='primary',className=''}={}){
  return `<a class="button ${escapeHtml(variant)}${className?' '+escapeHtml(className):''}" href="${escapeHtml(href)}">${escapeHtml(label)}</a>`;
}
