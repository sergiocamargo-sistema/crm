import { randomUUID } from 'node:crypto';
import { basename, dirname, resolve } from 'node:path';
import { readPrivateFile, runAdministrativeCli } from './administrative-cli';
import { AccessService } from './application/access';
import { requireAdministrator, validateAdministrator } from './application/administrative-access';
import { ApplicationError } from './application/error';
import { FilesService } from './application/files';
import { createDatabase } from './config/persistence';
import { FirebaseFiles } from './infrastructure/firebase-files';
import { MAX_ATTACHMENT_SIZE } from '../../src/app/features/requests/models/attachment-files';

const HELP = `Upload administrativo de um arquivo local para vinculação posterior.

Uso:
  npm run file:upload -- --project PROJETO --input /privado/arquivo.json --bucket BUCKET_CONFIRMADO

arquivo.json: {path,name?}
O caminho relativo usa o diretório do JSON. O arquivo deve ser local, regular,
privado 0600, do usuário atual e ter até 20 MB. Nome e conteúdo são validados
pelo mesmo serviço de arquivos da API. O comando não baixa URLs.
Usa ADC/IAM por padrão, sem login no CRM; --session-file é compatibilidade opcional.
Exige administrador ativo com leitura/escrita e files.upload.

Retorno JSON: {reference,name,mimeType,size}; reference é crm-file://UUID.
O upload não cria solicitação ou vínculo. Guarde o retorno privado antes de
usar addRequestAttachments; não repita um upload confirmado ou de resultado incerto.
`;

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

runAdministrativeCli({
  help: HELP,
  allowBucket: true,
  execute: async ({ input, inputFile, identity, executorToken, bucket }) => {
    if (
      !object(input) ||
      Object.keys(input).some((key) => !['path', 'name'].includes(key)) ||
      typeof input['path'] !== 'string' ||
      !input['path'].trim() ||
      (input['name'] !== undefined && (typeof input['name'] !== 'string' || !input['name'].trim()))
    )
      throw new ApplicationError(
        400,
        'INVALID_INPUT',
        'Informe um caminho local e, opcionalmente, o nome original do arquivo.',
      );
    if (!bucket)
      throw new ApplicationError(
        400,
        'BUCKET_REQUIRED',
        'Informe --bucket com o destino confirmado do arquivo.',
      );
    const database = createDatabase();
    const context = await new AccessService(identity, database).authorize(
      executorToken,
      randomUUID(),
    );
    requireAdministrator(context, context.member, ['files.upload']);
    const path = resolve(dirname(inputFile), input['path']);
    const data = await readPrivateFile(path, MAX_ATTACHMENT_SIZE);
    await validateAdministrator(database, context, ['files.upload']);
    return new FilesService(database, new FirebaseFiles()).upload(
      context,
      (input['name'] as string | undefined) ?? basename(path),
      '',
      data,
    );
  },
});
