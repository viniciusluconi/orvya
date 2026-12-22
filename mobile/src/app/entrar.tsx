import { useQuery } from '@tanstack/react-query';
import * as AppleAuthentication from 'expo-apple-authentication';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { Checkbox, PasswordField, TextField, type TextInputRef } from '@/components/Field';
import { GoogleMark, Logo } from '@/components/Logo';
import { Banner } from '@/components/States';
import { Text } from '@/components/Text';
import { api, ApiError } from '@/lib/api';
import { useAuth, useAuthState } from '@/lib/auth';
import { SITE_LINKS } from '@/lib/config';
import { errorMessage, isStale } from '@/lib/errors';
import { haptics } from '@/lib/haptics';
import { lastLogin, type LoginMethod } from '@/lib/last-login';
import {
  appleSignInAvailable,
  ProviderError,
  signInWithApple,
  signInWithGoogle,
  signInWithPassword,
} from '@/lib/sign-in';
import { colors, hairline, radius, size, space } from '@/theme';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Entrada: Apple e Google para as contas conectadas, ou e-mail e senha. Não há cadastro no app: quem administra o
 * escritório cria os acessos.
 */
export default function SignInScreen() {
  const insets = useSafeAreaInsets();
  const state = useAuthState();
  const { signIn } = useAuth();
  const [previous, setPrevious] = useState(() => lastLogin.read());
  const [email, setEmail] = useState(previous?.email ?? '');
  const [password, setPassword] = useState('');
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState<LoginMethod | null>(null);
  const [errors, setErrors] = useState<{ email?: string; password?: string; provider?: string }>({});
  const [apple, setApple] = useState(false);
  const passwordInput = useRef<TextInputRef>(null);
  const remembered = previous?.method === 'password' ? previous.email : undefined;

  const settings = useQuery({
    queryKey: ['public', 'settings'],
    queryFn: () => api.get<{ googleLoginEnabled: boolean }>('/public/settings'),
    staleTime: Infinity,
  });
  const google = settings.data?.googleLoginEnabled === true;

  useEffect(() => {
    void appleSignInAvailable().then(setApple);
  }, []);

  const enter = async (method: LoginMethod, action: () => Promise<boolean | void>) => {
    if (busy) return;
    setBusy(method);
    setErrors({});
    try {
      if (!(await signIn(action))) return;
      lastLogin.remember({
        method,
        email: method === 'password' && keep ? email.trim().toLowerCase() : undefined,
      });
      haptics.success();
    } catch (error) {
      if (isStale(error)) return;
      haptics.error();
      const message = error instanceof ProviderError ? error.message : errorMessage(error);
      if (method !== 'password' || !(error instanceof ApiError)) setErrors({ provider: message });
      else {
        setErrors({ password: message });
        passwordInput.current?.focus();
      }
    } finally {
      setBusy(null);
    }
  };

  const submit = () => {
    const address = email.trim();
    const found = {
      email: !address
        ? 'Informe seu e-mail.'
        : !EMAIL.test(address)
          ? 'Confira o e-mail digitado.'
          : undefined,
      password: password ? undefined : 'Informe sua senha.',
    };
    if (found.email || found.password) {
      setErrors(found);
      haptics.error();
      return;
    }
    void enter('password', () => signInWithPassword(address, password, keep));
  };

  return (
    <KeyboardAwareScrollView
      style={styles.screen}
      bottomOffset={space.xxl}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[
        styles.content,
        { paddingTop: insets.top + 40, paddingBottom: insets.bottom + space.xxl },
      ]}
    >
      <Logo width={112} />
      <Text variant="section" align="center" accessibilityRole="header" style={styles.title}>
        Entrar no Orvya
      </Text>

      {state.status === 'signedOut' && state.expired && !errors.provider && (
        <Banner tone="warning">Sua sessão terminou. Entre de novo para continuar de onde parou.</Banner>
      )}
      {errors.provider && <Banner tone="danger">{errors.provider}</Banner>}

      {(apple || google) && (
        <>
          <View style={styles.providers}>
            {apple && (
              <AppleAuthentication.AppleAuthenticationButton
                buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
                buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
                cornerRadius={radius.control}
                style={styles.apple}
                onPress={() => void enter('apple', signInWithApple)}
              />
            )}
            {google && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Continuar com o Google"
                accessibilityState={{ busy: busy === 'google', disabled: !!busy }}
                disabled={!!busy}
                onPress={() => void enter('google', signInWithGoogle)}
                style={({ pressed }) => [styles.google, pressed && { backgroundColor: colors.pressed }]}
              >
                <GoogleMark size={18} />
                <Text variant="medium" style={styles.providerText}>
                  Continuar com o Google
                </Text>
              </Pressable>
            )}
            {previous && previous.method !== 'password' && (
              <Text variant="small" tone="muted" align="center">
                {`Você entrou com ${previous.method === 'apple' ? 'a Apple' : 'o Google'} da última vez`}
              </Text>
            )}
          </View>
          <View style={styles.or}>
            <View style={styles.line} />
            <Text variant="small" tone="muted">
              ou
            </Text>
            <View style={styles.line} />
          </View>
        </>
      )}

      <View style={styles.form}>
        {remembered && email === remembered ? (
          <View style={styles.account}>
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
              variant="link"
              size="sm"
              onPress={() => {
                lastLogin.forget();
                setPrevious(null);
                setEmail('');
              }}
            />
          </View>
        ) : (
          <TextField
            label="E-mail"
            required
            value={email}
            onChangeText={setEmail}
            error={errors.email}
            placeholder="voce@escritorio.com.br"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="username"
            textContentType="username"
            returnKeyType="next"
            submitBehavior="submit"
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
          onChangeText={setPassword}
          error={errors.password}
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
        <Button
          title="Entrar"
          size="lg"
          block
          loading={busy === 'password'}
          disabled={!!busy}
          onPress={submit}
          testID="entrar"
        />
        <Button
          title="Esqueceu a senha?"
          variant="link"
          onPress={() =>
            router.push({ pathname: '/recuperar-senha' as '/entrar', params: { email: email.trim() } })
          }
        />
      </View>

      <Text variant="support" tone="muted" align="center">
        Seu acesso é criado pelo administrador do escritório.
      </Text>
      <Text align="center" style={styles.legal}>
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
    </KeyboardAwareScrollView>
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
  title: { fontSize: 24, lineHeight: 32, marginTop: space.xl },
  providers: { gap: space.sm },
  apple: { height: size.button + 2 },
  google: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    height: size.button + 2,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.control,
    backgroundColor: colors.background,
  },
  providerText: { fontSize: 17, lineHeight: 22 },
  or: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  line: { flex: 1, height: hairline, backgroundColor: colors.border },
  form: { gap: space.lg },
  account: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.sm,
    paddingLeft: space.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.card,
  },
  accountText: { flex: 1, gap: 1 },
  legal: { lineHeight: 22 },
  link: { textDecorationLine: 'underline', color: colors.muted },
});
