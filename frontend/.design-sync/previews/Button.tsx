import { Button, Icon } from '@orvya/ui';

export const Variants = () => (
  <div className="flex flex-wrap items-center gap-3">
    <Button>Salvar</Button>
    <Button variant="outline">Cancelar</Button>
    <Button variant="secondary">Duplicar</Button>
    <Button variant="ghost">Ver detalhes</Button>
    <Button variant="destructive">Excluir</Button>
    <Button variant="link">Abrir processo</Button>
  </div>
);

export const Sizes = () => (
  <div className="flex flex-wrap items-center gap-3">
    <Button size="xs">Extra pequeno</Button>
    <Button size="sm">Pequeno</Button>
    <Button>Padrão</Button>
    <Button size="lg">Grande</Button>
  </div>
);

export const WithIcons = () => (
  <div className="flex flex-wrap items-center gap-3">
    <Button icon={<Icon name="plus" size={16} />}>Novo cliente</Button>
    <Button variant="outline" icon={<Icon name="download" size={16} />}>
      Exportar
    </Button>
    <Button variant="filter" iconRight={<Icon name="angle-down" size={20} />}>
      Responsável
    </Button>
    <Button variant="link" size="sm" icon={<Icon name="plus" size={16} />}>
      Adicionar tarefa
    </Button>
  </div>
);

export const States = () => (
  <div className="flex flex-wrap items-center gap-3">
    <Button loading>Salvando</Button>
    <Button variant="outline" loading>
      Atualizando
    </Button>
    <Button disabled>Indisponível</Button>
    <Button variant="outline" disabled>
      Desabilitado
    </Button>
  </div>
);

export const Block = () => (
  <div className="w-80">
    <Button size="lg" block>
      Entrar
    </Button>
  </div>
);
