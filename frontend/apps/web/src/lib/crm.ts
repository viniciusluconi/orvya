/** Normaliza somente a apresentação; rotas de API e permissões mantêm os contratos existentes. */
export const DEFAULT_CRM_BOARD_NAME = 'CRM padrão';
export function crmText(value: string): string {
  return value.replace(/quadro\s+kanban\s+padr[aã]o/gi, DEFAULT_CRM_BOARD_NAME).replace(/kanban/gi, 'CRM');
}
export function crmBoardName(board: { name: string; isDefault?: boolean }): string {
  return board.isDefault ? DEFAULT_CRM_BOARD_NAME : crmText(board.name);
}
