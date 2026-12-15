import { ReadRequestContext, readAbortReason } from './read-request-context';
import { mutationTopics } from '../../domain/contracts/operation-impact';
import { SessionContext } from './session-context';
import { inject, Service } from '@angular/core';
import { AUTH_REPOSITORY } from '../repositories/auth.repository';
import { backendConfig } from '../config/backend.config';
import type { ApiResult, BackendApi, BackendOperation } from '../../domain/contracts/backend-api';
import { DataConnection } from './data-connection';
import { AppCheckTokenProvider } from './app-check-token';
import { BackendActivityService } from '../services/backend-activity.service';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
@Service()
export class ApiClient {
  private readonly session = inject(SessionContext);
  private readonly readContext = inject(ReadRequestContext);
  private readonly auth = inject(AUTH_REPOSITORY);
  private readonly connection = inject(DataConnection);
  private readonly appCheck = inject(AppCheckTokenProvider);
  private readonly activity = inject(BackendActivityService);
  async call<K extends BackendOperation>(
    operation: K,
    ...args: Parameters<BackendApi[K]>
  ): Promise<Awaited<ReturnType<BackendApi[K]>>> {
    const started = performance.now();
    const finish = this.activity.start();
    try {
      const requestId = crypto.randomUUID();
      const body = JSON.stringify({ operation, args: persistentReferences(args), requestId });
      const mutation = !/^(load|list|prepare|search|sync)/u.test(operation);
      const signal = mutation ? undefined : this.readContext.signal;
      // Repetições de rede usam a mesma chave; o servidor devolve o resultado já confirmado.
      let payload: ApiResult<Awaited<ReturnType<BackendApi[K]>>> | undefined;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          payload = await this.request<ApiResult<Awaited<ReturnType<BackendApi[K]>>>>(
            '/v1/actions',
            { method: 'POST', headers: { 'Content-Type': 'application/json' }, body },
            attempt > 0,
            signal,
          );
          break;
        } catch (error) {
          if (
            signal?.aborted ||
            error instanceof ApiError ||
            error instanceof SyntaxError ||
            attempt === 1
          )
            throw error;
        }
      }
      if (!payload) throw new Error('Resposta indisponível.');
      const topics = mutationTopics(operation);
      if (mutation && topics.length) {
        const epoch = this.session.workspaceVersion()?.epoch;
        this.connection.refresh(
          epoch && payload.revision > 0 ? { epoch, revision: payload.revision } : undefined,
          topics,
        );
      }

      return payload.result;
    } finally {
      try {
        if (sessionStorage.getItem('crm.performance') === 'on')
          console.debug('crm_performance', {
            operation,
            durationMs: Math.round(performance.now() - started),
          });
      } catch {
        /* Armazenamento opcional. */
      }
      finish();
    }
  }
  async upload(file: File): Promise<string> {
    return this.activity.track(async () => {
      const response = await this.request<{ reference: string }>('/v1/files', {
        method: 'POST',
        headers: {
          'Content-Type': file.type || 'application/octet-stream',
          'X-File-Name': encodeURIComponent(file.name),
        },
        body: file,
      });
      return response.reference;
    });
  }
  private async request<T>(
    path: string,
    init: RequestInit,
    forceRefresh = false,
    signal?: AbortSignal,
  ): Promise<T> {
    if (signal?.aborted) throw readAbortReason(signal);
    const controller = new AbortController();
    const cancel = () => controller.abort(signal ? readAbortReason(signal) : undefined);
    signal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(
      () => controller.abort(new DOMException('Tempo esgotado.', 'TimeoutError')),
      path === '/v1/files' ? 170_000 : 60_000,
    );
    try {
      const authorization = Promise.all([this.auth.getToken(forceRefresh), this.appCheck.token()]);
      const [token, appToken] = await new Promise<[string, string]>((resolve, reject) => {
        const aborted = () => {
          controller.signal.removeEventListener('abort', aborted);
          reject(readAbortReason(controller.signal));
        };
        controller.signal.addEventListener('abort', aborted, { once: true });
        authorization
          .then(resolve, reject)
          .finally(() => controller.signal.removeEventListener('abort', aborted));
        if (controller.signal.aborted) aborted();
      });
      if (controller.signal.aborted) throw readAbortReason(controller.signal);
      const response = await fetch(`${backendConfig.url}${path}`, {
        ...init,
        headers: {
          ...(init.headers as Record<string, string> | undefined),
          Authorization: `Bearer ${token}`,
          'X-Firebase-AppCheck': appToken,
        },
        signal: controller.signal,
      });
      if (!response.ok) {
        const error = (await response.json().catch(() => null)) as {
          code?: string;
          title?: string;
        } | null;
        if (response.status === 401) await this.auth.expireSession(token);
        throw new ApiError(
          response.status,
          error?.code ?? 'REQUEST_FAILED',
          error?.title ?? 'Não foi possível concluir a operação. Tente novamente.',
        );
      }
      return (await response.json()) as T;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    }
  }
}

function persistentReferences(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(persistentReferences);
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(record)
        .filter(([key]) => key !== 'fileReference')
        .map(([key, item]) => [
          key,
          ['src', 'url'].includes(key) && typeof record['fileReference'] === 'string'
            ? record['fileReference']
            : persistentReferences(item),
        ]),
    );
  }
  return value;
}
