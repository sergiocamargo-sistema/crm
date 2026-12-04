import { randomUUID } from 'node:crypto';
import Ajv from 'ajv';
import schema from './generated/api.schema.json';
import type { ApiInvocation, BackendOperation } from '../../src/app/domain/contracts/backend-api';
import { runAdministrativeCli } from './administrative-cli';
import { createDatabase } from './config/persistence';
import { FirebaseFiles } from './infrastructure/firebase-files';
import { FilesService } from './application/files';
import { AccessService } from './application/access';
import { requireAdministrator, validateAdministrator } from './application/administrative-access';
import { Dispatcher } from './application/dispatcher';
import { ApplicationError } from './application/error';

const allowed = new Set<BackendOperation>([
  'loadTeam',
  'loadUserManagement',
  'loadWorkspaceVersion',
  'searchCitizens',
  'loadCitizenForEdit',
  'loadDetail',
  'loadRequestWorkspace',
  'loadAutomationWorkspace',
  'listRequestAutomationPlans',
  'listDepartments',
  'listRequestPatterns',
  'loadKanbanWorkspace',
  'listTaskLabels',
  'addRequestComment',
  'addRequestTask',
  'addRequestAttachments',
]);
const validateInvocation = new Ajv({ strict: false }).compile<ApiInvocation>(schema);

/** A CLI retorna referências duráveis; links assinados são produzidos pela API do site. */
class ReferenceOnlyFiles extends FilesService {
  override async hydrate(value: unknown): Promise<unknown> {
    return value;
  }
}

runAdministrativeCli({
  help: `Ações administrativas locais para a importação de um cartão.

Uso:
  npm run action:run -- --project PROJETO --input /privado/acao.json [--bucket BUCKET]

JSON: {operation,args,requestId}, no contrato das ações existentes.
Usa ADC/IAM por padrão, sem login no CRM; --session-file é compatibilidade opcional.
Operações limitadas a consultas necessárias à importação e comentários/tarefas/anexos.
Retorna referências de arquivo duráveis, sem gerar URLs públicas ou assinadas.
`,
  allowBucket: true,
  execute: async ({ input, identity, executorToken }) => {
    if (!validateInvocation(input) || !allowed.has(input.operation))
      throw new ApplicationError(
        400,
        'INVALID_ADMIN_ACTION',
        'Informe uma ação permitida com os argumentos previstos no contrato.',
      );
    const database = createDatabase();
    const context = await new AccessService(identity, database).authorize(
      executorToken,
      randomUUID(),
    );
    requireAdministrator(context, context.member);
    const files = new ReferenceOnlyFiles(database, new FirebaseFiles());
    return new Dispatcher(database, files, validateAdministrator).execute(
      { ...context, operation: input.operation, additionalPermissions: ['records.read'] },
      input,
    );
  },
});
