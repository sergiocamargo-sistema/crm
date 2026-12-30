import { createGenerator } from 'ts-json-schema-generator';
import ts from 'typescript';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
const output = path.resolve('src/generated/invocation.ts');
const imports = new Map();
const methods = [];
for (const [filename, interfaceName] of [
  ['../src/app/domain/contracts/communication-templates.ts', 'CommunicationTemplateOperations'],
  ['../src/app/domain/contracts/browser-messaging.ts', 'BrowserMessagingOperations'],
  ['../src/app/domain/contracts/messaging.ts', 'MessagingOperations'],
  ['../src/app/domain/contracts/citizen-operations.ts', 'CitizenDetailOperations'],
  ['../src/app/domain/contracts/record-history.ts', 'RecordHistoryOperations'],
  ['../src/app/domain/contracts/registration-draft.ts', 'RegistrationDraftOperations'],
  ['../src/app/domain/contracts/automation-operations.ts', 'AutomationOperations'],
  ['../src/app/domain/contracts/user-management.ts', 'UserManagementOperations'],
  ['../src/app/domain/contracts/local-backup.ts', 'LocalBackupOperations'],
  ['../src/app/domain/contracts/backend-api.ts', 'BackendApi'],
]) {
  const source = ts.createSourceFile(
    filename,
    await readFile(filename, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  source.forEachChild((node) => {
    // Operation contracts may declare their input types beside the interface itself.
    if (
      (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) &&
      (filename.endsWith('/browser-messaging.ts') ||
        filename.endsWith('/communication-templates.ts') ||
        [
          'MessagingLimits',
          'ContactImportState',
          'ContactReviewCommand',
          'BackupCredentials',
          'BackupChunkRequest',
          'RegistrationDraftKey',
          'RegistrationDraftData',
          'RecordHistorySubject',
        ].includes(node.name.text))
    ) {
      let relative = path
        .relative(path.dirname(output), path.resolve(filename))
        .replaceAll('\\', '/')
        .replace(/\.ts$/u, '');
      if (!relative.startsWith('.')) relative = `./${relative}`;
      if (!imports.has(relative)) imports.set(relative, new Set());
      imports.get(relative).add(node.name.text);
    }
    if (
      ts.isImportDeclaration(node) &&
      node.importClause?.namedBindings &&
      ts.isNamedImports(node.importClause.namedBindings)
    ) {
      let relative = path
        .relative(
          path.dirname(output),
          path.resolve(path.dirname(filename), node.moduleSpecifier.text),
        )
        .replaceAll('\\', '/');
      if (!relative.startsWith('.')) relative = `./${relative}`;
      if (!imports.has(relative)) imports.set(relative, new Set());
      for (const item of node.importClause.namedBindings.elements)
        imports.get(relative).add(item.name.text);
    }
    if (ts.isInterfaceDeclaration(node) && node.name.text === interfaceName) {
      for (const method of node.members)
        if (ts.isMethodSignature(method))
          methods.push({
            name: method.name.getText(source),
            parameters: method.parameters
              .map(
                (parameter) =>
                  `${parameter.name.getText(source)}${parameter.questionToken ? '?' : ''}: ${parameter.type.getText(source)}`,
              )
              .join(', '),
          });
    }
  });
}
await mkdir(path.dirname(output), { recursive: true });
await writeFile(
  output,
  '// Gerado de BackendApi e seus contratos. Não editar manualmente.\n' +
    [...imports]
      .map(([module, names]) => `import type { ${[...names].join(', ')} } from '${module}';`)
      .join('\n') +
    '\nexport type ConcreteInvocation =\n' +
    methods
      .map(
        ({ name, parameters }) =>
          `  | { readonly operation: '${name}'; readonly requestId: string; readonly args: [${parameters}] }`,
      )
      .join('\n') +
    ';\n' +
    'type RequireComplete<T extends never> = T;\n' +
    "export type MissingApiOperations = RequireComplete<Exclude<keyof import('../../../src/app/domain/contracts/backend-api').BackendApi, ConcreteInvocation['operation']>>;\n",
);
const schema = createGenerator({
  path: output,
  tsconfig: 'tsconfig.json',
  type: 'ConcreteInvocation',
  expose: 'all',
  skipTypeCheck: true,
  additionalProperties: false,
}).createSchema('ConcreteInvocation');
if (!schema.definitions?.ConcreteInvocation?.anyOf?.length)
  throw new Error('O contrato precisa conter a união fechada das operações.');
await writeFile('src/generated/api.schema.json', JSON.stringify(schema, null, 2) + '\n');

const browserSchema = createGenerator({
  path: '../src/app/domain/contracts/browser-messaging.ts',
  tsconfig: 'tsconfig.json',
  type: 'BrowserInvocation',
  expose: 'all',
  skipTypeCheck: true,
  additionalProperties: false,
}).createSchema('BrowserInvocation');
await writeFile(
  'src/generated/browser-messaging.schema.json',
  JSON.stringify(browserSchema, null, 2) + '\n',
);
