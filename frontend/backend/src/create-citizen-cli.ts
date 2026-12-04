import { createDatabase } from './config/persistence';
import { createCitizenDirect } from './application/direct-citizen-registration';
import { runAdministrativeCli } from './administrative-cli';

const HELP = `Cadastro administrativo de um munícipe com responsável explícito.

Uso:
  npm run citizen:create -- --project PROJETO --input /privado/cadastro.json

cadastro.json: {requestId, registrationId?, responsibleUserId OU responsibleAccessId OU unassigned:true, draft: {name, ...}, review?}

Arquivos devem pertencer ao usuário atual, ser regulares e ter modo 0600.
O banco usa ADC/IAM; não é necessário estar logado no CRM.
--session-file é opcional para compatibilidade com sessão Google/Firebase já fornecida.
Retorno JSON: {result:{kind:"created",id}|{kind:"review",token,candidates},revision}.
`;

runAdministrativeCli({
  help: HELP,
  execute: async ({ input, identity, executorToken }) =>
    createCitizenDirect({ database: createDatabase(), identity }, executorToken, input),
});
