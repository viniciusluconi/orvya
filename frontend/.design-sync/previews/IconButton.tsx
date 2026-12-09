import { IconButton, Icon } from '@orvya/ui';

export const Ghost = () => (
  <div className="flex items-center gap-1">
    <IconButton label="Editar">
      <Icon name="pencil" />
    </IconButton>
    <IconButton label="Duplicar">
      <Icon name="copy" />
    </IconButton>
    <IconButton label="Excluir">
      <Icon name="trash-alt" />
    </IconButton>
    <IconButton label="Mais ações">
      <Icon name="ellipsis-v" />
    </IconButton>
  </div>
);

export const Variants = () => (
  <div className="flex items-center gap-3">
    <IconButton label="Adicionar" variant="default">
      <Icon name="plus" />
    </IconButton>
    <IconButton label="Filtrar" variant="outline">
      <Icon name="filter" />
    </IconButton>
    <IconButton label="Baixar" variant="secondary">
      <Icon name="download" />
    </IconButton>
    <IconButton label="Remover" variant="destructive">
      <Icon name="trash-alt" />
    </IconButton>
  </div>
);

export const Sizes = () => (
  <div className="flex items-center gap-3">
    <IconButton label="Fechar" size="icon-xs">
      <Icon name="times" size={14} />
    </IconButton>
    <IconButton label="Fechar" size="icon-sm">
      <Icon name="times" size={18} />
    </IconButton>
    <IconButton label="Fechar">
      <Icon name="times" />
    </IconButton>
    <IconButton label="Fechar" size="icon-lg">
      <Icon name="times" />
    </IconButton>
  </div>
);

export const States = () => (
  <div className="flex items-center gap-3">
    <IconButton label="Sincronizando" loading icon={<Icon name="sync-alt" />} />
    <IconButton label="Excluir" disabled>
      <Icon name="trash-alt" />
    </IconButton>
  </div>
);
