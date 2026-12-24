import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { Pressable, Share, StyleSheet, View } from 'react-native';
import { formatBRL } from '@orvya/shared';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Card, Divider } from '@/components/Card';
import { Icon } from '@/components/Icon';
import { MenuRow } from '@/components/Row';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';
import { confirm } from '@/lib/dialogs';
import { ApiError } from '@/lib/errors';
import { openFile } from '@/lib/files';
import { openExternalLink } from '@/lib/links';
import { colors, space } from '@/theme';
import {
  chargeStatusLabel,
  chargeTone,
  hasActiveCharge,
  hasCharge,
  isOpenCharge,
  isPixExpired,
  SLOW_CHARGES,
  type ChargeFields,
} from './charges';
import type { FinancialActions } from './useFinancialAction';

/** Emite boleto e Pix: `UNDEFINED` deixa a forma de pagamento para o cliente, como no web. */
export const issueCharge = (path: string) =>
  api.post(`${path}/charge`, { billingType: 'UNDEFINED' }, { timeout: SLOW_CHARGES });

/**
 * Cobrança de um lançamento ou de uma fatura: situação, códigos para copiar, envio do link, boleto em PDF, cancelamento e,
 * enquanto não há nenhuma valendo, a emissão. Sem cobrança e sem poder emitir, não ocupa espaço.
 */
export function ChargeSection({
  path,
  record,
  value,
  accountId,
  canIssue,
  canCancel,
  action: { busy, run },
  onChanged,
}: {
  /** Endereço do registro na API. */
  path: string;
  record: ChargeFields;
  value: string;
  accountId: string | null;
  canIssue: boolean;
  canCancel: boolean;
  /** As alterações da tela: enquanto a cobrança é emitida ou cancelada, a baixa do mesmo valor espera. */
  action: FinancialActions;
  /**
   * Busca o registro de novo. A resposta da cobrança não o traz, e o botão de emitir só pode voltar a responder quando a tela
   * já mostrar a cobrança nova.
   */
  onChanged: () => Promise<unknown>;
}) {
  const toast = useToast();
  const [opening, setOpening] = useState(false);
  const [issuing, setIssuing] = useState(false);
  const [now] = useState(() => Date.now());
  const issued = hasCharge(record);
  if (!issued && !canIssue) return null;
  const open = isOpenCharge(record);
  // Paga, a página mostra o comprovante; cancelada, os endereços deixam de servir.
  const alive = hasActiveCharge(record);
  const { chargeUrl, boletoUrl } = record;
  const link = chargeUrl ?? boletoUrl;

  const share = async () => {
    try {
      await Share.share({
        // Sem o vencimento: a cobrança de um valor atrasado vence no dia da emissão, e não na data do lançamento.
        message: `Olá! Segue o link para pagamento (${formatBRL(value)}): ${link}`,
      });
    } catch {
      toast.error('Não foi possível abrir o compartilhamento.');
    }
  };
  const openPage = (url: string) =>
    openExternalLink(url).catch(() => toast.error('Não foi possível abrir a página.'));
  const openBoleto = async (url: string) => {
    setOpening(true);
    try {
      await openFile({
        path: '/financial/charges/boletos',
        query: { accountId, ids: record.chargeExternalId },
        name: 'boleto.pdf',
        title: 'Boleto',
      });
    } catch (error) {
      // A conta pode ter deixado de emitir cobranças: o boleto continua no endereço dele.
      if (error instanceof ApiError) await openPage(url);
      else toast.error(error);
    } finally {
      setOpening(false);
    }
  };
  const cancel = async () => {
    const agreed = await confirm({
      title: 'Cancelar cobrança?',
      message: 'O cliente não poderá mais pagar por ela. O valor continua a receber.',
      confirmLabel: 'Cancelar cobrança',
      cancelLabel: 'Voltar',
      destructive: true,
    });
    if (!agreed) return;
    await run({
      loading: 'Cancelando cobrança…',
      done: 'Cobrança cancelada.',
      send: () => api.del(`${path}/charge`, undefined, { timeout: SLOW_CHARGES }).then(onChanged),
    });
  };
  const issue = async () => {
    setIssuing(true);
    await run({
      loading: 'Emitindo cobrança…',
      done: 'Cobrança emitida.',
      send: () => issueCharge(path).then(onChanged),
    });
    setIssuing(false);
  };

  const codes = [
    { label: 'Linha digitável', value: record.identificationField, done: 'Linha digitável copiada.' },
    {
      label: 'Pix copia e cola',
      value: isPixExpired(record, now) ? null : record.pixPayload,
      done: 'Código Pix copiado.',
    },
    { label: 'Link de pagamento', value: chargeUrl, done: 'Link copiado.' },
  ].filter((code): code is typeof code & { value: string } => open && !!code.value);

  return (
    <Card title="Cobrança (boleto/Pix)" flush>
      <View style={styles.block}>
        {issued && (
          <View style={styles.status}>
            <Text tone="muted">Situação da cobrança</Text>
            <Badge tone={chargeTone(record.chargeStatus)}>{chargeStatusLabel(record.chargeStatus)}</Badge>
          </View>
        )}
        {codes.length > 0 && (
          <View>
            {codes.map((code) => (
              <CopyRow key={code.label} {...code} />
            ))}
          </View>
        )}
        {open && link && (
          <Button title="Compartilhar cobrança" icon="share-alt" size="lg" onPress={() => void share()} />
        )}
        {canIssue && (
          <>
            {!issued && (
              <Text tone="muted">
                Emita a cobrança e envie o link para o cliente pagar por boleto ou Pix.
              </Text>
            )}
            <Button
              title="Emitir boleto/Pix"
              icon="qrcode"
              variant="neutral"
              size="lg"
              loading={issuing}
              disabled={busy && !issuing}
              onPress={() => void issue()}
            />
          </>
        )}
      </View>
      {alive && link && (
        <View style={styles.actions}>
          <Divider inset={space.lg} end={space.lg} />
          {boletoUrl && (
            <MenuRow
              icon="file-pdf"
              label="Ver boleto"
              value={opening ? 'Abrindo…' : undefined}
              disabled={opening}
              last={!chargeUrl && !canCancel}
              onPress={() => void openBoleto(boletoUrl)}
            />
          )}
          {chargeUrl && (
            <MenuRow
              icon="external-link"
              label="Abrir página de pagamento"
              last={!canCancel}
              onPress={() => void openPage(chargeUrl)}
            />
          )}
          {canCancel && (
            <MenuRow
              icon="ban"
              label="Cancelar cobrança"
              danger
              last
              disabled={busy}
              onPress={() => void cancel()}
            />
          )}
        </View>
      )}
    </Card>
  );
}

/** Código longo com o copiar: a linha inteira copia. */
function CopyRow({ label, value, done }: { label: string; value: string; done: string }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const ok = await Clipboard.setStringAsync(value).catch(() => false);
    if (!ok) {
      toast.error('Não foi possível copiar. Tente de novo.');
      return;
    }
    setCopied(true);
    toast.success(done);
  };
  return (
    <>
      <Divider />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Copiar ${label.toLowerCase()}`}
        onPress={() => void copy()}
        style={({ pressed }) => [styles.code, pressed && { backgroundColor: colors.pressed }]}
      >
        <View style={styles.codeText}>
          <Text variant="small" tone="muted">
            {label}
          </Text>
          <Text numberOfLines={1} ellipsizeMode="middle">
            {value}
          </Text>
        </View>
        <Icon name={copied ? 'copy-check' : 'copy'} color={copied ? colors.success : colors.action} />
      </Pressable>
    </>
  );
}

const styles = StyleSheet.create({
  block: { gap: space.md, paddingHorizontal: space.lg },
  // As linhas vão até o fim do bloco, sem o respiro de baixo.
  actions: { marginTop: space.lg, marginBottom: -space.lg },
  status: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  code: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 56,
    paddingVertical: space.sm,
  },
  codeText: { flex: 1, gap: 2 },
});
