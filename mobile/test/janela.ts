/** Janela dos testes: a de um iPhone, até um teste pedir a de um iPad. Cada teste começa de novo no iPhone. */
const PHONE = { x: 0, y: 0, width: 402, height: 874 };
let current = PHONE;

export const windowFrame = () => current;
export const resetWindow = () => {
  current = PHONE;
};

/** Janela de iPad: deitado, com o menu fixo, ou, com 834 de largura, em pé. */
export const onTablet = (width = 1194) => {
  current = { x: 0, y: 0, width, height: width > 1000 ? 834 : 1194 };
};
