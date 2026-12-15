import { inject, Service } from '@angular/core';
import type { Auth, User } from 'firebase/auth';
import { firebaseApplication } from '../backend/firebase-app';
import { AppCheckTokenProvider } from '../backend/app-check-token';
import { backendConfig } from '../config/backend.config';
import { SessionContext } from '../backend/session-context';
import type { TeamProfile } from '../../domain/contracts/backend-api';
import type { AuthSession, AuthUser, TeamAccessRole } from '../models/auth-session';
import type { AuthRepository } from './auth.repository';
import type { WorkspaceVersion } from './workspace-sync.repository';
import { BackendActivityService } from '../services/backend-activity.service';

interface FirebaseRuntime {
  readonly auth: Auth;
  readonly sdk: typeof import('firebase/auth');
}
@Service()
export class FirebaseAuthRepository implements AuthRepository {
  private readonly session = inject(SessionContext);
  private readonly appCheck = inject(AppCheckTokenProvider);
  private readonly activity = inject(BackendActivityService);
  private runtime: Promise<FirebaseRuntime> | undefined;
  private readyRuntime: FirebaseRuntime | undefined;
  private expiringSession: Promise<void> | undefined;
  private invalidateObservedSession: (() => void) | undefined;
  observe(listener: (session: AuthSession) => void): () => void {
    let disposed = false;
    let revision = 0;
    let stop: (() => void) | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    const invalidate = (): void => {
      if (disposed) return;
      ++revision;
      clearInterval(timer);
      this.session.set(null);
      listener({ status: 'signed-out', user: null, role: null, error: null });
    };
    this.invalidateObservedSession = invalidate;
    void this.load()
      .then(({ auth, sdk }) => {
        if (disposed) return;
        stop = sdk.onIdTokenChanged(
          auth,
          (firebaseUser) => {
            clearInterval(timer);
            const current = ++revision;
            const active = (): boolean => !disposed && current === revision;
            if (this.session.profile()?.actor.id !== firebaseUser?.uid) this.session.set(null);
            if (!firebaseUser) {
              listener({ status: 'signed-out', user: null, role: null, error: null });
              return;
            }
            const user = this.userSummary(firebaseUser);
            if (!this.session.profile())
              listener({ status: 'loading', user, role: null, error: null });
            let checking = false;
            const confirm = async (): Promise<void> => {
              if (checking) return;
              checking = true;
              const finish = this.activity.start();
              try {
                const [token, appToken] = await Promise.all([
                  firebaseUser.getIdToken(),
                  this.appCheck.token(),
                ]);
                const response = await fetch(`${backendConfig.url}/v1/session`, {
                  headers: { Authorization: `Bearer ${token}`, 'X-Firebase-AppCheck': appToken },
                  cache: 'no-store',
                  signal: AbortSignal.timeout(15_000),
                });
                if (!active()) return;
                if (response.status === 401) {
                  await this.expireSession(token);
                  return;
                }
                if (response.status === 403) {
                  const failure = (await response.json().catch(() => null)) as {
                    code?: string;
                  } | null;
                  if (!active()) return;
                  if (failure?.code !== 'ACCESS_DENIED')
                    throw new Error('Falha ao confirmar o acesso.');
                  this.session.set(null);
                  listener({ status: 'denied', user, role: null, error: null });
                  return;
                }
                if (!response.ok) throw new Error('Falha ao confirmar o acesso.');
                const data = (await response.json()) as {
                  role: TeamAccessRole;
                  profile: TeamProfile;
                  workspaceVersion?: Partial<WorkspaceVersion>;
                };
                if (!active()) return;
                if (!['admin', 'member'].includes(data.role) || data.profile.actor.id !== user.uid)
                  throw new Error('Sessão inválida.');
                // Não recriar stores em cada confirmação periódica sem mudança no perfil.
                const profile = this.session.profile();
                const version = data.workspaceVersion;
                this.session.set(
                  JSON.stringify(profile) === JSON.stringify(data.profile) ? profile : data.profile,
                  typeof version?.epoch === 'string' &&
                    typeof version.revision === 'number' &&
                    Number.isSafeInteger(version.revision) &&
                    version.revision >= 0
                    ? { epoch: version.epoch, revision: version.revision }
                    : null,
                );
                listener({ status: 'authorized', user, role: data.role, error: null });
              } catch (error: unknown) {
                if (active()) {
                  if (isInvalidSession(error)) {
                    await this.expireSession();
                  } else {
                    this.session.set(null);
                    listener(this.accessError(user));
                  }
                }
              } finally {
                finish();
                checking = false;
              }
            };
            void confirm();
            timer = setInterval(() => {
              if (document.visibilityState === 'visible') void confirm();
            }, 60_000);
          },
          () => {
            if (!disposed) {
              this.session.set(null);
              listener(this.accessError(null));
            }
          },
        );
      })
      .catch(() => {
        if (!disposed) listener(this.accessError(null));
      });
    return () => {
      disposed = true;
      ++revision;
      stop?.();
      clearInterval(timer);
      if (this.invalidateObservedSession === invalidate) this.invalidateObservedSession = undefined;
    };
  }
  async getToken(forceRefresh = false): Promise<string> {
    await this.expiringSession;
    const { auth } = await this.load();
    const user = auth.currentUser;
    if (!user) throw new Error('Entre novamente para continuar.');
    try {
      return await user.getIdToken(forceRefresh);
    } catch (error: unknown) {
      if (auth.currentUser === user && isInvalidSession(error)) await this.expireSession();
      throw error;
    }
  }
  async signInWithGoogle(): Promise<void> {
    // No fluxo normal o observer já preparou o SDK. Abrir a janela ainda no toque
    // evita que o Safari perca a ativação transitória enquanto aguarda inicialização.
    if (this.readyRuntime && !this.expiringSession) return this.openGoogleSignIn(this.readyRuntime);
    await this.expiringSession;
    return this.openGoogleSignIn(await this.load());
  }
  private async openGoogleSignIn({ auth, sdk }: FirebaseRuntime): Promise<void> {
    requireAuthSessionStorage();
    const provider = new sdk.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    await sdk.signInWithPopup(auth, provider);
  }
  expireSession(token?: string): Promise<void> {
    this.expiringSession ??= (async () => {
      const { auth, sdk } = await this.load();
      const user = auth.currentUser;
      if (token && user) {
        const currentToken = await user.getIdToken().catch(() => null);
        // Uma resposta antiga não pode encerrar um login que já foi renovado.
        if (auth.currentUser !== user || (currentToken && currentToken !== token)) return;
      }
      this.session.set(null);
      this.invalidateObservedSession?.();
      await sdk.signOut(auth);
    })()
      .catch(() => {
        // O estado local já foi encerrado; um novo login pode ser iniciado.
      })
      .finally(() => {
        this.expiringSession = undefined;
      });
    return this.expiringSession;
  }
  async signOut(): Promise<void> {
    const { auth, sdk } = await this.load();
    await sdk.signOut(auth);
    this.session.set(null);
  }
  private load(): Promise<FirebaseRuntime> {
    this.runtime ??= (async () => {
      const [app, sdk] = await Promise.all([firebaseApplication(), import('firebase/auth')]);
      const auth = sdk.getAuth(app);
      auth.languageCode = 'pt-BR';
      await sdk.setPersistence(auth, sdk.browserLocalPersistence);
      return (this.readyRuntime = { auth, sdk });
    })().catch((error: unknown) => {
      this.runtime = undefined;
      throw error;
    });
    return this.runtime;
  }
  private userSummary(user: User): AuthUser {
    const name = user.displayName?.trim() || user.email?.split('@')[0] || 'Usuário';
    const parts = name.split(/\s+/u);
    return {
      uid: user.uid,
      name,
      email: user.email ?? '',
      initials: [parts[0], ...(parts.length > 1 ? [parts.at(-1)] : [])]
        .map((part) => part?.[0] ?? '')
        .join('')
        .toUpperCase(),
    };
  }
  private accessError(user: AuthUser | null): AuthSession {
    return {
      status: 'error',
      user,
      role: null,
      error: 'Não foi possível confirmar seu acesso. Verifique a conexão e tente novamente.',
    };
  }
}

function requireAuthSessionStorage(): void {
  const key = `crm.auth.storage-check.${crypto.randomUUID()}`;
  try {
    sessionStorage.setItem(key, key);
    if (sessionStorage.getItem(key) !== key) throw new Error('Armazenamento indisponível.');
  } catch {
    throw Object.assign(new Error('O navegador bloqueou o armazenamento necessário ao login.'), {
      code: 'auth/web-storage-unsupported',
    });
  } finally {
    try {
      sessionStorage.removeItem(key);
    } catch {
      // Nunca limpar outras chaves da sessão ou os dados mantidos pelo Firebase.
    }
  }
}

function isInvalidSession(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) return false;
  return [
    'auth/user-token-expired',
    'auth/invalid-user-token',
    'auth/user-disabled',
    'auth/user-not-found',
  ].includes(String(error.code));
}
