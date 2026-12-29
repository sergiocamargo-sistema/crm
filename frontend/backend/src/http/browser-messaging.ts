import Ajv from 'ajv';
import schema from '../generated/browser-messaging.schema.json';
import type { BrowserInvocation } from '../../../src/app/domain/contracts/browser-messaging';
import { ApplicationError } from '../application/error';

const validate = new Ajv({ strict: false }).compile<BrowserInvocation>(schema);
export function readBrowserInvocation(bytes: Uint8Array): BrowserInvocation {
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown;
  } catch {
    throw new ApplicationError(400, 'INVALID_JSON', 'Envie JSON válido.');
  }
  if (bytes.byteLength > 700_000 || !validate(value))
    throw new ApplicationError(400, 'INVALID_BRIDGE_INPUT', 'Dados da extensão inválidos.');
  if (value.operation === 'poll') {
    if (value.heartbeat.messages.length > 30)
      throw new ApplicationError(400, 'INVALID_BRIDGE_INPUT', 'Divida as mensagens sincronizadas.');
  }
  if (value.operation === 'complete' && value.result.kind === 'contacts') {
    const { items, next } = value.result;
    if (
      items.length > 100 ||
      (next && next.length > 160) ||
      items.some(
        (item) =>
          item.name.length > 120 ||
          !/^[\w-]{1,120}@(c\.us|s\.whatsapp\.net|lid)$/u.test(item.address) ||
          (item.phone !== '' && !/^\d{10,15}$/u.test(item.phone)),
      )
    )
      throw new ApplicationError(
        400,
        'INVALID_CONTACTS',
        'Os contatos recebidos precisam de revisão no conector.',
      );
  }
  return value;
}
