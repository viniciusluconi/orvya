import { requireNativeModule } from 'expo';

export interface NativeMenuItem {
  label: string;
  description?: string;
  icon?: string;
  filled: boolean;
  danger: boolean;
  disabled: boolean;
  selected: boolean;
  divided: boolean;
}

export interface NativeMenuContent {
  title?: string;
  items: NativeMenuItem[];
  colors: Record<string, string>;
  stroke: number;
}

/** A parte do Android escrita para o app: modules/orvya-android. */
export const orvya = requireNativeModule<{
  showMenu: (anchor: number, content: NativeMenuContent) => Promise<number>;
  hideFromRecents: (hidden: boolean) => Promise<void>;
}>('Orvya');
