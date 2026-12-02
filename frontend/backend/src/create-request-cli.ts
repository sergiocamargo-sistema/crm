import { basename, dirname, resolve } from 'node:path';
import { runAdministrativeCli, readPrivateFile } from './administrative-cli';
import { createDatabase } from './config/persistence';
import { FirebaseFiles } from './infrastructure/firebase-files';
import { FilesService } from './application/files';
import { ApplicationError } from './application/error';
import { createRequestDirect } from './application/direct-request-registration';
import { MAX_ATTACHMENT_SIZE } from '../../src/app/features/requests/models/attachment-files';

const HELP = `Cadastro administrativo de solicitação com anexos locais.

Uso:
  npm run request:create -- --project PROJETO --input /privado/solicitacao.json [--bucket BUCKET_CONFIRMADO]

solicitacao.json: {requestId, citizenId, request, attachments?:[{path,name?}]}
request: NewCitizenRequest completo, conforme a documentação do backend.
Usa a identidade administrativa ADC/IAM, sem login no CRM.
--session-file é opcional para compatibilidade com sessão Google/Firebase já fornecida.

--bucket é obrigatório quando houver anexos. Caminhos relativos dos anexos usam
o diretório de solicitacao.json. Os arquivos devem ser privados 0600, regulares,
pertencer ao usuário atual e ter até 20 MB cada.
O comando lê arquivos locais; não baixa URLs Trello nem aceita referências externas.
Retorno JSON: {result:{kind:"created",id,attachmentCount,attachments:[{id,name,reference}]},revision}.
`;

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

runAdministrativeCli({
  help: HELP,
  allowBucket: true,
  execute: async ({ input, inputFile, identity, executorToken, bucket }) => {
    if (
      !object(input) ||
      Object.keys(input).some(
        (key) => !['requestId', 'citizenId', 'request', 'attachments'].includes(key),
      ) ||
      (input['attachments'] !== undefined && !Array.isArray(input['attachments']))
    )
      throw new ApplicationError(400, 'INVALID_INPUT', 'Confira o arquivo da solicitação.');
    const attachments = input['attachments'] ?? [];
    if (!Array.isArray(attachments) || attachments.length > 20)
      throw new ApplicationError(400, 'INVALID_INPUT', 'Informe até 20 anexos por solicitação.');
    if (attachments.length && !bucket)
      throw new ApplicationError(
        400,
        'BUCKET_REQUIRED',
        'Informe --bucket com o destino confirmado dos anexos.',
      );
    const loaded: { name: string; data: Uint8Array }[] = [];
    for (const attachment of attachments) {
      if (
        !object(attachment) ||
        Object.keys(attachment).some((key) => !['path', 'name'].includes(key)) ||
        typeof attachment['path'] !== 'string' ||
        !attachment['path'].trim() ||
        (attachment['name'] !== undefined &&
          (typeof attachment['name'] !== 'string' || !attachment['name'].trim()))
      )
        throw new ApplicationError(
          400,
          'INVALID_INPUT',
          'Cada anexo precisa de um caminho local e, opcionalmente, um nome.',
        );
      const path = resolve(dirname(inputFile), attachment['path']);
      loaded.push({
        name: (attachment['name'] as string | undefined) ?? basename(path),
        data: await readPrivateFile(path, MAX_ATTACHMENT_SIZE),
      });
    }
    const database = createDatabase();
    return createRequestDirect(
      {
        database,
        identity,
        files: new FilesService(database, new FirebaseFiles()),
      },
      executorToken,
      { ...input, attachments: loaded },
    );
  },
});
