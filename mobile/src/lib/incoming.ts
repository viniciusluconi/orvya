export interface Incoming {
  path: string;
  /** O endereço que abriu o app; `false` com ele já aberto. */
  initial: boolean;
}

/** Endereço de fora que o sistema entrega ao app. No iPhone, segue como veio; os do web são do Android (incoming.android.ts). */
export const redirectSystemPath = ({ path }: Incoming): string | null => path;
