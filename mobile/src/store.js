// Small values kept on the phone: the server address, the phone's id and the last username.
// On the phone they go into the encrypted store; in the web preview into the browser's storage.
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

const web = Platform.OS === 'web';

export async function getItem(key) {
  try {
    return web ? window.localStorage.getItem(key) : await SecureStore.getItemAsync(key);
  } catch {
    return null;
  }
}

export async function setItem(key, value) {
  try {
    if (web) window.localStorage.setItem(key, value);
    else await SecureStore.setItemAsync(key, value);
  } catch {
    /* the phone refused: the value is simply not remembered */
  }
}

export async function delItem(key) {
  try {
    if (web) window.localStorage.removeItem(key);
    else await SecureStore.deleteItemAsync(key);
  } catch {
    /* nothing to forget */
  }
}
