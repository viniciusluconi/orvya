import { IconButton, Icon } from '@orvya/ui';

export const Ghost = () => (
  <div className="flex items-center gap-1">
    <IconButton label="Editar"><Icon name="edit" /></IconButton>
    <IconButton label="Duplicar"><Icon name="content_copy" /></IconButton>
    <IconButton label="Excluir"><Icon name="delete" /></IconButton>
    <IconButton label="Mais ações"><Icon name="more_vert" /></IconButton>
  </div>
);

export const Variants = () => (
  <div className="flex items-center gap-3">
    <IconButton label="Adicionar" variant="default"><Icon name="add" /></IconButton>
    <IconButton label="Filtrar" variant="outline"><Icon name="filter_alt" /></IconButton>
    <IconButton label="Baixar" variant="secondary"><Icon name="download" /></IconButton>
    <IconButton label="Remover" variant="destructive"><Icon name="delete" /></IconButton>
  </div>
);

export const Sizes = () => (
  <div className="flex items-center gap-3">
    <IconButton label="Fechar" size="icon-xs"><Icon name="close" size={14} /></IconButton>
    <IconButton label="Fechar" size="icon-sm"><Icon name="close" size={18} /></IconButton>
    <IconButton label="Fechar"><Icon name="close" /></IconButton>
    <IconButton label="Fechar" size="icon-lg"><Icon name="close" /></IconButton>
  </div>
);

export const States = () => (
  <div className="flex items-center gap-3">
    <IconButton label="Sincronizando" loading icon={<Icon name="refresh" />} />
    <IconButton label="Excluir" disabled><Icon name="delete" /></IconButton>
  </div>
);
