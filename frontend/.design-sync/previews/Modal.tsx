import { Modal, Button, Field, TextInput, Textarea, Select, FormRow, FormStack } from '@orvya/ui';

export const Default = () => (
  <Modal
    open
    onClose={() => undefined}
    title="Adicionar tarefa"
    accent="var(--chart-3)"
    footer={
      <>
        <Button variant="outline">Cancelar</Button>
        <Button>Salvar</Button>
      </>
    }
  >
    <FormStack>
      <Field label="Descrição da tarefa" required htmlFor="m-1">
        <Textarea id="m-1" defaultValue="Protocolar contestação no processo da Construtora Horizonte" />
      </Field>
      <FormRow>
        <Field label="Responsável" htmlFor="m-2">
          <Select
            id="m-2"
            options={[
              { value: 'ana', label: 'Ana Lima' },
              { value: 'joao', label: 'João Pereira' },
            ]}
            defaultValue="ana"
          />
        </Field>
        <Field label="Prazo" htmlFor="m-3">
          <TextInput id="m-3" defaultValue="18/11/2026" />
        </Field>
      </FormRow>
    </FormStack>
  </Modal>
);

export const Drawer = () => (
  <Modal
    open
    placement="drawer"
    onClose={() => undefined}
    title="Detalhes do contato"
    footer={<Button>Salvar alterações</Button>}
  >
    <FormStack>
      <Field label="Nome" htmlFor="d-1">
        <TextInput id="d-1" defaultValue="Maria Aparecida Souza" />
      </Field>
      <Field label="E-mail" htmlFor="d-2">
        <TextInput id="d-2" defaultValue="maria.souza@exemplo.com.br" />
      </Field>
      <Field label="Telefone" htmlFor="d-3">
        <TextInput id="d-3" defaultValue="(11) 98888-7777" />
      </Field>
    </FormStack>
  </Modal>
);

export const Small = () => (
  <Modal
    open
    width={480}
    onClose={() => undefined}
    title="Arquivar processo?"
    description="O processo sai das listas ativas, mas continua disponível na busca."
    footer={
      <>
        <Button variant="outline">Cancelar</Button>
        <Button variant="destructive">Arquivar</Button>
      </>
    }
  >
    <p className="text-sm text-muted-foreground">
      Ação de cobrança – Mercado Bom Preço Ltda. (0012345-67.2026.8.26.0100)
    </p>
  </Modal>
);
