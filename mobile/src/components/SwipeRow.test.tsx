import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { colors } from '@/theme';
import { SwipeRow, type SwipeAction } from './SwipeRow';
import { Text } from './Text';

const mockClose = jest.fn();
const mockRow: { props: Record<string, any> } = { props: {} };
jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () => {
  const { useImperativeHandle } = jest.requireActual('react');
  const { SwipeDirection } = { SwipeDirection: { LEFT: 'left', RIGHT: 'right' } };
  const Swipeable = ({ ref, children, ...props }: { ref: never; children: ReactNode }) => {
    useImperativeHandle(ref, () => ({ close: mockClose }));
    mockRow.props = props;
    return children;
  };
  return { __esModule: true, default: Swipeable, SwipeDirection };
});

const action = (label: string): SwipeAction => ({
  label,
  icon: 'check',
  color: colors.primary,
  onPress: jest.fn(),
});
const show = (props: Partial<Parameters<typeof SwipeRow>[0]>) =>
  render(
    <SwipeRow {...props}>
      <Text>Linha</Text>
    </SwipeRow>,
  );
const progress = { get: () => 1 };

beforeEach(() => mockClose.mockClear());

test('os botões fecham a linha e fazem a ação', async () => {
  const [archive, remove] = [action('Arquivar'), action('Excluir')];
  await show({ trailing: [archive, remove] });
  expect(mockRow.props.enabled).toBe(true);
  expect(mockRow.props.renderLeftActions).toBeUndefined();
  mockRow.props.onSwipeableWillOpen('left');
  expect(archive.onPress).not.toHaveBeenCalled();
  await render(mockRow.props.renderRightActions(progress, progress, { close: mockClose }));
  await fireEvent.press(screen.getByText('Excluir', { includeHiddenElements: true }));
  expect(mockClose).toHaveBeenCalledTimes(1);
  expect(remove.onPress).toHaveBeenCalledTimes(1);
});

test('do lado direto, soltar já faz a ação e a linha volta', async () => {
  const [complete, remove] = [action('Concluir'), action('Excluir')];
  await show({ leading: [complete], trailing: [remove], direct: 'leading' });
  mockRow.props.onSwipeableWillOpen('left');
  expect(remove.onPress).not.toHaveBeenCalled();
  mockRow.props.onSwipeableWillOpen('right');
  expect(complete.onPress).toHaveBeenCalledTimes(1);
  expect(mockClose).toHaveBeenCalled();
});

test('sem ações, ou desligada, a linha não se move', async () => {
  await show({});
  expect(mockRow.props.enabled).toBe(false);
  await show({ trailing: [action('Excluir')], enabled: false });
  expect(mockRow.props.enabled).toBe(false);
});
