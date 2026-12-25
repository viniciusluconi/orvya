import * as AppleAuthentication from 'expo-apple-authentication';
import { router, useCanGoBack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { loginSchema } from '@orvya/shared';
import { Avatar } from '@/components/Avatar';
import { Button, IconButton } from '@/components/Button';
import { Checkbox, PasswordField, TextField, type TextInputRef } from '@/components/Field';
import { GlassPressable } from '@/components/Glass';
import { KeyboardScroll, MainAction } from '@/components/KeyboardScroll';
import { GoogleMark, Logo } from '@/components/Logo';
import { StatusBarCover } from '@/components/Screen';
import { Banner } from '@/components/States';
import { Block, Divider } from '@/components/Surface';
import { Text } from '@/components/Text';
import { ApiError } from '@/lib/api';
import { useAuth, useAuthState } from '@/lib/auth';
import { SITE_LINKS } from '@/lib/config';
import { errorMessage, isStale } from '@/lib/errors';
import { haptics } from '@/lib/haptics';
import { lastLogin, type LoginMethod } from '@/lib/last-login';
import { goBack } from '@/lib/navigation';
import { usePublicSettings } from '@/lib/publicSettings';
import {
  appleSignInAvailable,
  ProviderError,
  signInWithApple,
  signInWithGoogle,
  signInWithPassword,
} from '@/lib/sign-in';
import { colors, size, space, useLayout, useScheme } from '@/theme';

/** Recusas em que o servidor indica uma página do web; no app, o caminho é outro. */
const REFUSALS: Record<string, string> = {
  'APPLE_LOGIN_FAILED vinculo-necessario':
    'Já existe uma conta Orvya com este e-mail. Entre com e-mail e senha e conecte a Apple em Meu perfil.',
  'APPLE_LOGIN_FAILED sem-conta':
    'Não há conta Orvya ligada a este ID Apple. Entre com e-mail e senha e conecte a Apple em Meu perfil.',
  'GOOGLE_LOGIN_FAILED vinculo-necessario':
    'Já existe uma conta Orvya com este e-mail. Entre com e-mail e senha. Para usar o Google, conecte a conta pelo navegador, em Meu perfil.',
};

const refusalOf = (error: unknown) =>
  error instanceof ProviderError
    ? error.message
    : (error instanceof ApiError && REFUSALS[`${error.code} ${String(error.details?.reason)}`]) ||
      errorMessage(error);

/**
 * Entrada: Apple e Google para as contas conectadas, ou e-mail e senha. O cadastro de um escritório novo, com ele aberto, é
 * o do navegador; os outros acessos, quem administra o escritório cria.
 */
export default function SignInScreen() {
  const insets = useSafeAreaInsets();
  const state = useAuthState();
  const { signIn } = useAuth();
  const scheme = useScheme();
  const { wide } = useLayout();
  // Quem acabou de criar uma nova senha volta com o e-mail.
  const { email: arrived } = useLocalSearchParams<{ email?: string }>();
  const [handled, setHandled] = useState(arrived);
  const [previous, setPrevious] = useState(() => lastLogin.read());
  const [switched, setSwitched] = useState(false);
  const [email, setEmail] = useState(arrived ?? previous?.email ?? '');
  const [password, setPassword] = useState('');
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState<LoginMethod | null>(null);
  const [errors, setErrors] = useState<{ email?: string; password?: string; provider?: string }>({});
  const [apple, setApple] = useState(false);
  /** O texto mais novo de cada campo: num aparelho lento, o toque em "Entrar" chega antes de a tela se redesenhar. */
  const typed = useRef<{ email?: string; password?: string }>({});
  const emailInput = useRef<TextInputRef>(null);
  const passwordInput = useRef<TextInputRef>(null);
  const remembered = previous?.method === 'password' ? previous.email : undefined;

  if (arrived !== handled) {
    setHandled(arrived);
    if (arrived) setEmail(arrived);
  }
  const write = (field: 'email' | 'password', text: string) => {
    typed.current[field] = text;
    (field === 'email' ? setEmail : setPassword)(text);
    setErrors({});
  };
  useFocusEffect(
    useCallback(() => {
      // O e-mail que chegou de outra tela vale mais que o digitado antes.
      typed.current = {};
      if (handled) passwordInput.current?.focus();
    }, [handled]),
  );

  const { google, signup } = usePublicSettings();
  // Sem a apresentação por baixo (sessão vencida, senha nova), não há para onde voltar.
  const back = useCanGoBack();

  useEffect(() => {
    void appleSignInAvailable().then(setApple);
  }, []);

  const enter = async (method: LoginMethod, action: () => Promise<boolean | void>, address?: string) => {
    if (busy) return;
    setBusy(method);
    setErrors({});
    try {
      if (!(await signIn(action))) return;
      lastLogin.remember({
        method,
        email: keep ? address?.toLowerCase() : undefined,
      });
      haptics.success();
    } catch (error) {
      if (isStale(error)) return;
      haptics.error();
      if (method === 'password' && error instanceof ApiError) {
        setErrors({ password: errorMessage(error) });
        passwordInput.current?.focus();
      } else {
        // O aviso fica no topo: sem o teclado, a tela volta para lá.
        Keyboard.dismiss();
        setErrors({ provider: refusalOf(error) });
      }
    } finally {
      setBusy(null);
    }
  };

  const submit = () => {
    const values = { email, password, ...typed.current };
    const parsed = loginSchema.safeParse({ ...values, remember: keep });
    if (parsed.success) {
      const { email: address } = parsed.data;
      void enter('password', () => signInWithPassword(address, values.password, keep), address);
      return;
    }
    const fields = new Set(parsed.error.issues.map((issue) => issue.path[0]));
    setErrors({
      email: !fields.has('email')
        ? undefined
        : values.email.trim()
          ? 'Confira o e-mail digitado.'
          : 'Informe seu e-mail.',
      password: fields.has('password') ? 'Informe sua senha.' : undefined,
    });
    haptics.error();
    (fields.has('email') ? emailInput : passwordInput).current?.focus();
  };

  return (
    <>
      <KeyboardScroll
        style={styles.screen}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.content,
          wide && styles.centered,
          { paddingTop: insets.top + size.touch + space.lg, paddingBottom: insets.bottom + space.xxl },
        ]}
      >
        <View style={styles.brand}>
          <Logo width={132} />
          <View style={styles.words}>
            <Text variant="title" align="center" accessibilityRole="header">
              Entrar no Orvya
            </Text>
            <Text variant="input" tone="muted" align="center">
              Que bom ter você aqui
            </Text>
          </View>
        </View>

        {state.status === 'signedOut' && state.expired && !handled && !errors.provider && (
          <Banner tone="warning">Sua sessão terminou. Entre de novo para continuar.</Banner>
        )}
        {errors.provider && <Banner tone="danger">{errors.provider}</Banner>}

        {(apple || google) && (
          <>
            <View style={styles.providers}>
              {apple && (
                <AppleAuthentication.AppleAuthenticationButton
                  buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
                  // Os dois desenhos são da Apple: preto no claro, branco no escuro.
                  key={scheme}
                  buttonStyle={
                    AppleAuthentication.AppleAuthenticationButtonStyle[scheme === 'dark' ? 'WHITE' : 'BLACK']
                  }
                  cornerRadius={size.large / 2}
                  style={styles.apple}
                  onPress={() => void enter('apple', () => signInWithApple(keep))}
                />
              )}
              {google && (
                <GlassPressable
                  height={size.large}
                  accessibilityRole="button"
                  accessibilityLabel="Continuar com o Google"
                  accessibilityState={{ busy: busy === 'google', disabled: !!busy }}
                  disabled={!!busy}
                  onPress={() => void enter('google', () => signInWithGoogle(keep))}
                  contentStyle={styles.google}
                >
                  <GoogleMark size={18} />
                  <Text variant="heading" style={styles.providerText}>
                    Continuar com o Google
                  </Text>
                </GlassPressable>
              )}
              {previous && previous.method !== 'password' && (
                <Text variant="small" tone="muted" align="center">
                  {`Você entrou com ${previous.method === 'apple' ? 'a Apple' : 'o Google'} da última vez`}
                </Text>
              )}
            </View>
            <View style={styles.or}>
              <Divider style={styles.line} />
              <Text variant="small" tone="muted">
                ou
              </Text>
              <Divider style={styles.line} />
            </View>
          </>
        )}

        <View style={styles.form}>
          {remembered && email === remembered ? (
            <Block style={styles.account}>
              <Avatar name={remembered} size={40} tone="soft" />
              <View style={styles.accountText}>
                <Text variant="small" tone="muted">
                  Continuar como
                </Text>
                <Text variant="medium" numberOfLines={1}>
                  {remembered}
                </Text>
              </View>
              <Button
                title="Trocar"
                variant="neutral"
                size="sm"
                onPress={() => {
                  lastLogin.forget();
                  setPrevious(null);
                  setSwitched(true);
                  write('email', '');
                }}
              />
            </Block>
          ) : (
            <TextField
              label="E-mail"
              required
              inputRef={emailInput}
              value={email}
              onChangeText={(text) => write('email', text)}
              error={errors.email}
              placeholder="voce@escritorio.com.br"
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="username"
              textContentType="username"
              returnKeyType="next"
              submitBehavior="submit"
              autoFocus={switched}
              disabled={!!busy}
              onSubmitEditing={() => passwordInput.current?.focus()}
              testID="email"
            />
          )}
          <PasswordField
            label="Senha"
            required
            inputRef={passwordInput}
            value={password}
            onChangeText={(text) => write('password', text)}
            error={errors.password}
            // Com o e-mail já conhecido, só falta a senha: o iPhone oferece a guardada acima do teclado.
            autoFocus={!!handled || !!remembered}
            returnKeyType="go"
            disabled={!!busy}
            onSubmitEditing={submit}
            testID="senha"
          />
          <Checkbox
            checked={keep}
            onChange={setKeep}
            label="Manter conectado neste aparelho"
            disabled={!!busy}
          />
          <MainAction>
            <Button
              title="Entrar"
              size="lg"
              block
              loading={busy === 'password'}
              disabled={!!busy}
              onPress={submit}
              testID="entrar"
            />
          </MainAction>
          <Button
            title="Esqueceu a senha?"
            variant="neutral"
            hug
            disabled={!!busy}
            onPress={() => {
              write('password', '');
              router.push({ pathname: '/recuperar-senha', params: { email: email.trim() } });
            }}
          />
        </View>

        {signup ? (
          <Text tone="muted" align="center">
            Ainda não tem conta?{' '}
            <Text
              variant="strong"
              tone="primary"
              accessibilityRole="link"
              onPress={() => void WebBrowser.openBrowserAsync(SITE_LINKS.signup)}
            >
              Criar conta
            </Text>
          </Text>
        ) : (
          <Text tone="muted" align="center">
            Seu acesso é criado pelo administrador do escritório.
          </Text>
        )}
        <Text align="center">
          Ao acessar, você aceita os{' '}
          <Text
            style={styles.link}
            accessibilityRole="link"
            onPress={() => void WebBrowser.openBrowserAsync(SITE_LINKS.terms)}
          >
            Termos de Uso
          </Text>{' '}
          e a{' '}
          <Text
            style={styles.link}
            accessibilityRole="link"
            onPress={() => void WebBrowser.openBrowserAsync(SITE_LINKS.privacy)}
          >
            Política de Privacidade
          </Text>{' '}
          do Orvya.
        </Text>
      </KeyboardScroll>
      <StatusBarCover />
      {back && (
        <IconButton
          icon="back"
          label="Voltar"
          onPress={goBack}
          testID="voltar-da-entrada"
          style={[styles.back, { top: insets.top + space.xs }]}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: {
    flexGrow: 1,
    gap: space.xl,
    width: '100%',
    maxWidth: 400,
    alignSelf: 'center',
    alignItems: 'stretch',
    paddingHorizontal: space.xl,
  },
  centered: { justifyContent: 'center' },
  brand: { alignItems: 'center', gap: space.xxl, paddingBottom: space.sm },
  words: { gap: space.xs },
  back: { position: 'absolute', left: space.lg },
  providers: { gap: space.sm },
  apple: { height: size.large },
  google: { flexDirection: 'row', gap: space.sm },
  providerText: { color: colors.action },
  or: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  line: { flex: 1 },
  form: { gap: space.lg },
  account: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
  },
  accountText: { flex: 1, gap: 1 },
  link: { textDecorationLine: 'underline', color: colors.muted },
});
