import { Platform } from 'react-native';

/** O aparelho em uso, para os textos que falam dele. */
export const THIS_DEVICE = Platform.OS === 'ios' && Platform.isPad ? 'iPad' : 'iPhone';
