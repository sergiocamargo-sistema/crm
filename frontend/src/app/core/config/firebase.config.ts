import type { FirebaseOptions } from 'firebase/app';

// Identificação pública do app Web; autorização é definida no servidor.
export const firebaseConfig = {
  apiKey: 'AIzaSyBcssGv3DFYhKnIxwgBZA5OpxwhAgH1Nt8',
  authDomain: 'sergio-6ceff.firebaseapp.com',
  projectId: 'sergio-6ceff',
  storageBucket: 'sergio-6ceff.firebasestorage.app',
  messagingSenderId: '364283541545',
  appId: '1:364283541545:web:1d9b9315cef070a2c48438',
} satisfies FirebaseOptions;

const sameOriginAuthDomains: ReadonlySet<string> = new Set([
  'sergio-6ceff-homologacao.web.app',
  'sergio-6ceff-homologacao.firebaseapp.com',
]);

/** Somente os hosts de Hosting com callback OAuth explicitamente configurado. */
export function firebaseConfigForHost(hostname: string): FirebaseOptions {
  return sameOriginAuthDomains.has(hostname)
    ? { ...firebaseConfig, authDomain: hostname }
    : firebaseConfig;
}
