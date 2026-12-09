import { TextInput, Icon } from '@orvya/ui';

export const Default = () => (
  <div className="flex w-80 flex-col gap-3">
    <TextInput placeholder="Nome completo" />
    <TextInput defaultValue="Maria Aparecida Souza" />
  </div>
);

export const WithIcon = () => (
  <div className="flex w-80 flex-col gap-3">
    <TextInput icon={<Icon name="search" />} iconPosition="left" placeholder="Pesquisar clientes" />
    <TextInput icon={<Icon name="envelope" />} iconPosition="right" placeholder="nome@escritorio.com.br" />
  </div>
);

export const ClickableIcon = () => (
  <div className="w-80">
    <TextInput
      icon={<Icon name="calendar-alt" />}
      onIconClick={() => undefined}
      iconLabel="Abrir calendário"
      placeholder="dd/mm/aaaa"
    />
  </div>
);

export const States = () => (
  <div className="flex w-80 flex-col gap-3">
    <TextInput invalid defaultValue="123.456.789-0" aria-label="CPF inválido" />
    <TextInput disabled value="Somente leitura" readOnly />
  </div>
);
