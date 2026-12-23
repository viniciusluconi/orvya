import { useRef } from 'react';
import { fireEvent, openScreen, screen, waitFor } from '../../test/telas';
import { ApiError } from '@/lib/errors';
import { TextField } from './Field';
import { FormScreen, useForm, type FormScrollRef } from './FormScreen';
import { Text } from './Text';

const scrollTo = jest.fn();
const send = jest.fn<Promise<boolean>, []>();

/** Formulário com dois campos obrigatórios e a rolagem espiada. */
function Form() {
  const scroll: FormScrollRef = useRef(null);
  const form = useForm({ name: '', city: '' });
  const { values, errors, set } = form;
  return (
    <FormScreen
      title="Cadastro"
      scrollRef={scroll}
      invalid={Object.keys(errors)}
      onSubmit={() => {
        if (scroll.current) Object.assign(scroll.current, { scrollTo });
        return form.submit(
          () => ({
            ...(values.name ? {} : { name: 'Informe o nome' }),
            ...(values.city ? {} : { city: 'Informe a cidade' }),
          }),
          // A tela já explicou por que não salvou: continua aberta, sem outro aviso.
          async () => false,
        );
      }}
    >
      <TextField
        label="Nome"
        value={values.name}
        onChangeText={(name) => set({ name })}
        error={errors.name}
      />
      <TextField
        label="Cidade"
        value={values.city}
        onChangeText={(city) => set({ city })}
        error={errors.city}
      />
    </FormScreen>
  );
}

/** Formulário sem nada a conferir: só interessa a resposta do envio. */
function Direct() {
  const form = useForm({});
  return (
    <FormScreen title="Cadastro" onSubmit={() => form.submit(() => ({}), send)}>
      <Text>Pronto para salvar</Text>
    </FormScreen>
  );
}

const save = () => fireEvent.press(screen.getByLabelText('Salvar'));

test('sobe até o aviso a cada envio recusado, e não quando um dos campos é corrigido', async () => {
  await openScreen('/cadastro', { cadastro: Form }, {}, { others: ['inicio'] });
  await screen.findByLabelText('Nome');
  await save();
  expect(await screen.findByText('Informe o nome')).toBeTruthy();
  await waitFor(() => expect(scrollTo).toHaveBeenCalledTimes(1));

  await fireEvent.changeText(screen.getByLabelText('Nome'), 'Marina');
  await waitFor(() => expect(screen.queryByText('Informe o nome')).toBeNull());
  expect(scrollTo).toHaveBeenCalledTimes(1);

  await save();
  await waitFor(() => expect(scrollTo).toHaveBeenCalledTimes(2));

  await fireEvent.changeText(screen.getByLabelText('Cidade'), 'Cascavel');
  await save();
  expect(screen).toHavePathname('/cadastro');
  expect(scrollTo).toHaveBeenCalledTimes(2);
});

test('a nova tentativa tira da tela o aviso da falha anterior', async () => {
  const failure = 'O tribunal não respondeu agora.';
  send.mockRejectedValueOnce(new ApiError(502, 'UPSTREAM_ERROR', failure)).mockResolvedValueOnce(false);
  await openScreen('/cadastro', { cadastro: Direct }, {}, { others: ['inicio'] });
  await screen.findByText('Pronto para salvar');
  await save();
  expect(await screen.findByText(failure)).toBeTruthy();
  await save();
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(screen.queryByText(failure)).toBeNull();
});
