import { initializeApp, deleteApp } from 'firebase-admin/app';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ApplicationError } from './application/error';
import type { IdentityProvider } from './ports/identity-provider';
import { GoogleIamIdentity } from './infrastructure/google-iam-identity';
import { FirebaseIdentity } from './infrastructure/firebase-identity';

interface AdministrativeCliContext {
  readonly project: string;
  readonly input: unknown;
  readonly inputFile: string;
  readonly identity: IdentityProvider;
  readonly executorToken: string;
  readonly bucket: string | undefined;
}

interface AdministrativeCliOptions {
  readonly help: string;
  readonly allowBucket?: boolean;
  readonly execute: (context: AdministrativeCliContext) => Promise<unknown>;
}

export async function readPrivateFile(
  filename: string,
  maximumBytes = 1024 * 1024,
): Promise<Uint8Array> {
  const file = await open(resolve(filename), constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const metadata = await file.stat();
    if (
      !metadata.isFile() ||
      (metadata.mode & 0o777) !== 0o600 ||
      (process.getuid !== undefined && metadata.uid !== process.getuid()) ||
      metadata.size > maximumBytes
    )
      throw new ApplicationError(
        400,
        'PRIVATE_FILE_REQUIRED',
        'Use arquivos privados 0600, dentro do limite de tamanho e pertencentes ao usuário atual.',
      );
    const bytes = await file.readFile();
    if (bytes.byteLength > maximumBytes)
      throw new ApplicationError(400, 'FILE_TOO_LARGE', 'O arquivo excede o tamanho permitido.');
    return bytes;
  } finally {
    await file.close();
  }
}

async function readPrivateJson(filename: string): Promise<unknown> {
  const data = await readPrivateFile(filename);
  try {
    return JSON.parse(Buffer.from(data).toString('utf8')) as unknown;
  } catch {
    throw new ApplicationError(
      400,
      'INVALID_JSON',
      'Um dos arquivos informados não contém JSON válido.',
    );
  }
}

async function main(configuration: AdministrativeCliOptions): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help') {
    console.log(configuration.help);
    return;
  }
  if (process.env['FUNCTION_TARGET'] || process.env['K_SERVICE'])
    throw new ApplicationError(
      403,
      'ADMIN_CLI_ONLY',
      'Este comando é exclusivo da administração local.',
    );
  const allowed = ['--project', '--input', '--session-file'];
  if (configuration.allowBucket) allowed.push('--bucket');
  const options = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index],
      value = args[index + 1];
    if (!allowed.includes(key) || !value || value.startsWith('--') || options.has(key))
      throw new ApplicationError(
        400,
        'INVALID_ARGUMENTS',
        'Confira os argumentos do comando. Consulte --help.',
      );
    options.set(key, value);
  }
  const project = options.get('--project'),
    inputFile = options.get('--input'),
    sessionFile = options.get('--session-file'),
    bucket = options.get('--bucket');
  if (
    !project ||
    !/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/u.test(project) ||
    !inputFile ||
    (bucket !== undefined && !/^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/u.test(bucket))
  )
    throw new ApplicationError(
      400,
      'INVALID_ARGUMENTS',
      'Informe explicitamente o projeto, o cadastro e, quando usado, um bucket válido.',
    );
  const input = await readPrivateJson(inputFile);
  let executorToken = '';
  if (sessionFile) {
    const session = await readPrivateJson(sessionFile);
    if (
      !session ||
      typeof session !== 'object' ||
      Array.isArray(session) ||
      !('idToken' in session) ||
      typeof session.idToken !== 'string' ||
      !session.idToken.trim()
    )
      throw new ApplicationError(
        401,
        'INVALID_SESSION_FILE',
        'O arquivo de sessão opcional precisa conter um idToken válido.',
      );
    executorToken = session.idToken;
  }
  const app = initializeApp({ projectId: project, ...(bucket ? { storageBucket: bucket } : {}) });
  try {
    const result = await configuration.execute({
      project,
      input,
      inputFile: resolve(inputFile),
      identity: sessionFile ? new FirebaseIdentity() : new GoogleIamIdentity(),
      executorToken,
      bucket,
    });
    console.log(JSON.stringify(result));
  } finally {
    await deleteApp(app);
  }
}

/** Apenas as entradas executáveis chamam este helper; módulos de negócio não iniciam a CLI. */
export function runAdministrativeCli(configuration: AdministrativeCliOptions): void {
  void main(configuration).catch((error: unknown) => {
    console.error(
      JSON.stringify(
        error instanceof ApplicationError
          ? { code: error.code, message: error.message }
          : {
              code: 'ADMIN_CREATE_FAILED',
              message:
                'Não foi possível concluir o cadastro administrativo. Confira arquivos, credenciais ADC e o projeto.',
            },
      ),
    );
    process.exitCode = 1;
  });
}
