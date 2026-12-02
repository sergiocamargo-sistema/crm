import { basename, dirname, resolve } from 'node:path';
import { runAdministrativeCli, readPrivateFile } from './administrative-cli';
import { createDatabase } from './config/persistence';
import { FirebaseFiles } from './infrastructure/firebase-files';
import { FilesService } from './application/files';
import { ApplicationError } from './application/error';
import { setCitizenAvatarDirect } from './application/direct-citizen-avatar';
import { MAX_ATTACHMENT_SIZE } from '../../src/app/features/requests/models/attachment-files';

const HELP = `Definição administrativa de avatar de um munícipe já confirmado.

Uso:
  npm run citizen:avatar -- --project PROJETO --input /privado/avatar.json --bucket BUCKET_CONFIRMADO

avatar.json: {requestId, citizenId, photo:{path,name?,label?}}
Usa a identidade administrativa ADC/IAM, sem login no CRM.
--session-file é opcional para compatibilidade com sessão Google/Firebase já fornecida.

O bucket é obrigatório. Caminho relativo da foto usa o diretório de avatar.json.
A imagem deve ser arquivo local regular, privado 0600, pertencer ao usuário atual
e ter até 20 MB. O comando usa a imagem original, sem recorte ou conversão.
Não baixa URLs Trello nem aceita miniaturas como substituto do arquivo original.
Retorno JSON: {result:{kind:"updated",id,photo:{reference,label}},revision}.
`;

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

runAdministrativeCli({
  help: HELP,
  allowBucket: true,
  execute: async ({ input, inputFile, identity, executorToken, bucket }) => {
    if (
      !object(input) ||
      Object.keys(input).some((key) => !['requestId', 'citizenId', 'photo'].includes(key)) ||
      !object(input['photo'])
    )
      throw new ApplicationError(400, 'INVALID_INPUT', 'Confira o arquivo do avatar.');
    const photo = input['photo'];
    if (
      Object.keys(photo).some((key) => !['path', 'name', 'label'].includes(key)) ||
      typeof photo['path'] !== 'string' ||
      !photo['path'].trim() ||
      (photo['name'] !== undefined &&
        (typeof photo['name'] !== 'string' || !photo['name'].trim())) ||
      (photo['label'] !== undefined &&
        (typeof photo['label'] !== 'string' || !photo['label'].trim()))
    )
      throw new ApplicationError(
        400,
        'INVALID_INPUT',
        'Informe um caminho local e, opcionalmente, nome e rótulo da foto.',
      );
    if (!bucket)
      throw new ApplicationError(
        400,
        'BUCKET_REQUIRED',
        'Informe --bucket com o destino confirmado do avatar.',
      );
    const path = resolve(dirname(inputFile), photo['path']);
    const database = createDatabase();
    return setCitizenAvatarDirect(
      {
        database,
        identity,
        files: new FilesService(database, new FirebaseFiles()),
      },
      executorToken,
      {
        ...input,
        photo: {
          name: (photo['name'] as string | undefined) ?? basename(path),
          data: await readPrivateFile(path, MAX_ATTACHMENT_SIZE),
          ...(photo['label'] === undefined ? {} : { label: photo['label'] }),
        },
      },
    );
  },
});
