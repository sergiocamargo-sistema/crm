import { Service } from '@angular/core';

/** Propaga o cancelamento durante a entrada síncrona de uma consulta. */
@Service()
export class ReadRequestContext {
  signal: AbortSignal | undefined;

  run<T>(signal: AbortSignal, action: () => T): T {
    const previous = this.signal;
    this.signal = signal;
    try {
      return action();
    } finally {
      this.signal = previous;
    }
  }
}

export function readAbortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('Consulta cancelada.', 'AbortError');
}
