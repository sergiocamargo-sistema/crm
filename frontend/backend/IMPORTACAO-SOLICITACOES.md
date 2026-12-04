# Cadastro administrativo de solicitação com anexos

Pedido de 30/11/2026: a skill de um cartão Trello identifica a “Solicitação do munícipe” como demanda e as imagens reconhecidas como seus comprovantes como anexos dessa solicitação. Essa classificação não transforma imagens em fotos da pessoa, novas demandas ou tarefas. A regra está na skill pessoal `importar-trello-crm`; dados particulares do cartão permanecem no progresso privado.

## Função e comando

`src/application/direct-request-registration.ts` exporta:

```ts
createRequestDirect(
  { database, identity, files },
  executorToken,
  { requestId, citizenId, request, attachments?: [{ name, data: Uint8Array }] },
)
```

`database` usa `createDatabase()` de `config/persistence.ts`; `identity` é `GoogleIamIdentity` por padrão via `administrative-cli.ts`, sem sessão CRM, e `files` é `FilesService` com o adaptador real de armazenamento. `FirebaseIdentity` fica disponível com `--session-file` legado opcional. A função não consulta Trello. O chamador fornece os arquivos selecionados; a CLI abaixo carrega seus bytes e faz a chamada única.

Executar de `backend/`:

```sh
npm run request:create -- --project PROJETO_CONFIRMADO --input /privado/solicitacao.json --bucket BUCKET_CONFIRMADO
```

`--project` é explícito e `--bucket` é obrigatório com anexos. O destino atual da aplicação publicada é o projeto `sergio-6ceff`, bucket `sergio-6ceff.firebasestorage.app`, conforme `src/index.ts`; conferir o ambiente autorizado antes da gravação. O comando compila apenas a CLI ao ser invocado, sem deploy e sem criar uma rota HTTP.

Pré-requisitos iguais ao [cadastro de munícipe](IMPORTACAO-MUNICIPES.md): Node 22, dependências do backend e ADC/IAM com acesso ao banco/arquivos. A CLI verifica a identidade Google real em `userinfo`, confere o provedor Google da conta Firebase existente e resolve seu UID; o backend exige administrador ativo com `records.read` e `records.write`. Anexos também exigem `files.upload`. Não é necessário login no site ou sessão CRM. A auditoria registra o executor real e `authenticationMethod: "google-iam"`; não aceita `executorUid` livre. `--session-file /privado/sessao.json` é alternativa legada opcional com `{"idToken":"TOKEN_DA_SESSAO_ADMINISTRATIVA"}` fornecido por via autorizada; só esse modo usa a janela de oito horas e revogação da sessão Firebase. A API HTTP continua exigindo Google e App Check, sem exceções.

## Entrada da CLI

Exemplo fictício, sem dados do cartão em análise:

```json
{
  "requestId": "trello_exemplo_solicitacao_01",
  "citizenId": "person_ID_JA_CONFIRMADO",
  "request": {
    "title": "Reparo de iluminação pública",
    "description": "Relato integral aprovado da demanda do munícipe.",
    "department": "",
    "occurredAt": "2026-11-30T13:00:00.000Z",
    "direction": "passive"
  },
  "attachments": [
    { "path": "anexos/comprovante.png", "name": "nome-original.png" }
  ]
}
```

- `citizenId` é obrigatório e deve existir; usar o ID já confirmado no cadastro/consulta. Esta função não cria o munícipe, não cadastra usuários e não altera uma solicitação existente.
- `request` segue o schema atual de `createRequest` e `NewCitizenRequest`: título obrigatório até 120, descrição obrigatória até 5.000, `department` (`""` sem setor), `occurredAt` válido e `direction` (`passive` para demanda que partiu do munícipe, `active` para iniciativa do gabinete). O campo data é obrigatório: não usar data de upload como data do pedido sem evidência.
- Opcionais: `departmentId`, `patternId`, `dueAt`, `status` (`pending|completed`) e `priority` (`Baixa|Normal|Alta`). Catálogos e vínculos são validados no domínio. Sem situação/prioridade, aplicam-se os padrões normais `pending` e `Normal`, que não comprovam o estado histórico do cartão. A receita ainda precisa fechar os demais campos com o usuário antes da execução real.
- `attachments` é opcional, até 20 arquivos de até 20 MB cada. `path` é caminho local, relativo ao diretório do JSON ou absoluto; `name` pode ser omitido para usar o nome do arquivo local. Não aceita URL Trello, miniatura, `blob:`, base64 ou uma referência arbitrária como substituto dos bytes.
- JSON de entrada e, se usado, arquivo de sessão legado: arquivos regulares de até 1 MiB, modo `0600`, do usuário atual, fora do Git. Os binários também devem ser regulares, modo `0600`, do usuário atual. Links simbólicos finais são recusados. O conteúdo é validado por assinatura/extensão pelo mesmo serviço de arquivos da API, sem afirmar análise antimalware.

Nome, MIME, tamanho e tipo do anexo são derivados do upload validado; ID, autoria e data de anexação vêm do servidor. O vínculo usa `taskId:null`: o arquivo pertence à solicitação. Imagens usam `kind:photo` **dentro dos anexos da solicitação**, sem acrescentar fotos ao cadastro da pessoa. Outros formatos suportados reutilizam o mesmo catálogo do app.

## Gravação, automações e autoria

A função reutiliza `createCrmEngine(...).createRequest(...)` e `addRequestAttachments(...)`. Solicitação, vínculos duráveis `crm-file://...`, metadados `attached`, tarefas/notificações das automações, recibo, auditoria, revisão e journal são confirmados em um único `WorkspaceRepository.commit`. O contexto de equipe e menções é compartilhado com o `Dispatcher`; não há cópia de motor nem desativação de gatilhos.

As automações ativas de `request-created` continuam sendo executadas. A skill precisa consultar os planos e considerar efeitos ainda não autorizados antes da chamada, sem criar em duplicidade tarefas geradas. Não há flag de importação silenciosa. A função não envia mensagens externas.

Solicitação não possui responsável próprio. `createdBy` da solicitação e `author` dos anexos usam o executor autenticado, assim como a auditoria. A atribuição de origem do cadastro de munícipe não troca o ator desta operação. Autoria histórica da solicitação a outro usuário ainda não foi definida; não simular o login do criador Trello. `createdAt` da solicitação segue o `occurredAt` informado, como a operação comum; data dos anexos e da auditoria é atual.

Executor e permissões são reconfirmados na transação. Conflitos de revisão repetem o cálculo do domínio até quatro vezes, reutilizando os mesmos uploads daquela chamada. Uma falha impede cadastro parcial da solicitação no banco.

## Retorno e retomada

```json
{
  "result": {
    "kind": "created",
    "id": "request_ID_GERADO",
    "attachmentCount": 1,
    "attachments": [
      { "id": "attachment_ID_GERADO", "name": "nome-original.png", "reference": "crm-file://UUID" }
    ]
  },
  "revision": 42
}
```

Somente esse resultado confirma a criação. A skill compara `attachmentCount` com os anexos previstos e guarda origem → ID da solicitação e dos arquivos no progresso privado. `attachments` mantém a ordem de entrada e fornece IDs/referências para relacionar cada ID Trello sem uma nova consulta. O retorno não contém links públicos/assinados; a tela usa o fluxo normal de leitura dos arquivos.

`requestId` aceita 8–160 caracteres alfanuméricos, `_` e `-`. Usar o mesmo executor, `requestId`, campos, nomes e bytes para repetir uma operação. O fingerprint inclui o hash dos conteúdos, sem depender do caminho local. Repetição confirmada retorna o recibo anterior antes de reenviar arquivos ou revalidar catálogos. Mesma chave com outro conteúdo é conflito. Recibos duram 30 dias; após essa janela ou troca de executor, reconciliar pela origem/ID antes de qualquer criação. Esta função não tem uma chave durável Trello nem busca automática por título.

Storage e banco não participam da mesma transação: os bytes são enviados antes do commit. Uma falha de upload/commit ou concorrência pode deixar arquivos ainda não vinculados; a manutenção existente limpa esses registros após sete dias. Não apagar uploads após uma resposta incerta, pois a gravação pode já ter sido confirmada. Não trocar o `requestId` para tentar novamente. A consulta e o reenvio continuam exigindo acesso administrativo válido.

## Anexos excedentes ao lote inicial

Quando o cartão tiver mais de 20 anexos, criar a solicitação uma única vez com o lote inicial e vincular os demais à mesma solicitação com `addRequestAttachments`, em lotes de até 20. Não dividir a demanda em solicitações artificiais para acomodar arquivos.

`npm run file:upload -- --project PROJETO_CONFIRMADO --input /privado/arquivo.json --bucket BUCKET_CONFIRMADO` envia um arquivo por vez. Entrada: `{"path":"/privado/original.pdf","name":"nome-original.pdf"}`, com `name` opcional e caminho relativo ao diretório do JSON. Exige os arquivos privados `0600`, dono atual, até 20 MB, bucket explícito e a identidade administrativa ADC/IAM já usada pelos outros comandos. A CLI valida administrador com leitura/escrita e `files.upload`, relê esse vínculo antes do envio e usa `FilesService`/`FirebaseFiles` com as validações e a auditoria existentes. Não aceita identidade livre nem cria rota pública.

Retorno: `{reference,name,mimeType,size}`, com referência durável `crm-file://UUID`, sem URL assinada. Registrar o retorno em arquivo privado e relacioná-lo ao ID do anexo de origem antes de preparar a ação `addRequestAttachments` no contrato existente. O comando não cria solicitação nem confirma vínculo; o arquivo fica pendente até o commit da ação de anexação. Nome, MIME e tamanho da ação final são conferidos com os metadados reais do upload. Preservar a ordem e os IDs das operações no manifesto.

O upload isolado não oferece recibo de idempotência. Reutilizar a referência de um upload confirmado, sem reenviá-lo; resultado incerto exige reconciliação antes de tentar novamente. Não apagar upload após resposta incerta. Arquivos sem vínculo seguem a limpeza já existente de sete dias. O comando compila apenas seu próprio executável quando invocado, sem deploy.

## Consultas, comentários e tarefas sem sessão CRM

`npm run action:run -- --project PROJETO_CONFIRMADO --input /privado/acao.json` usa a mesma identidade administrativa ADC/IAM, sem login no site. `--session-file` é apenas compatibilidade legada opcional. A entrada é `{operation,args,requestId}`, validada pelo schema gerado existente; `args` é o array ordenado dos parâmetros do contrato. Exemplo de consulta, sem dados pessoais:

```json
{"operation":"loadTeam","args":[],"requestId":"trello_exemplo_equipe_01"}
```

A lista fechada de `src/run-administrative-action-cli.ts` permite somente `loadTeam`, `loadUserManagement`, `loadWorkspaceVersion`, `searchCitizens`, `loadCitizenForEdit`, `loadDetail`, `loadRequestWorkspace`, `loadAutomationWorkspace`, `listRequestAutomationPlans`, `listDepartments`, `listRequestPatterns`, `loadKanbanWorkspace`, `listTaskLabels`, `addRequestComment`, `addRequestTask` e `addRequestAttachments`. Não habilita mutações de gestão de acesso, novos métodos ou CRUD arbitrário. A consulta administrativa `loadUserManagement` continua exigindo suas permissões próprias. Além de administrador ativo, valem as permissões de cada operação e a leitura de registros exigida pela CLI.

As ações passam pelo `Dispatcher`, pelas regras de domínio e pelo repositório transacional/auditoria existentes. `ReferenceOnlyFiles` conserva referências duráveis `crm-file://...` na resposta, sem gerar URLs assinadas ou exigir assinatura de blobs para conferir os registros. O site preserva sua hidratação normal de arquivos na API HTTP, ainda protegida por Google e App Check. A CLI não baixa anexos Trello automaticamente nem transforma URL externa em referência durável.

Comentários humanos importados usam `addRequestComment(crmRequestId,{text,taskId:null,parentId:null})`, mantendo `text` exatamente igual à origem, inclusive menções, espaços e quebras de linha. Autor/data/ID originais têm destino separado no CRM; os campos nativos permanecem do executor/data atuais. O agente analisa o contexto separadamente e cria tarefas quando couber; na dúvida sobre abrir tarefa, cria, preservando o comentário intacto. `addRequestTask` aceita `assigneeIds:[]`; só UIDs reais vinculados podem ser responsáveis. Pré-cadastro ativo por `responsibleAccessId` é válido para autoria de origem do munícipe, não como UID de responsável de tarefa. Tarefa vinculada já aparece na solicitação e no Kanban; não duplicar. Reconciliar respostas incertas com a mesma identidade/chave/payload.

## Estado de entrega

Em 01/12/2026, a execução administrativa autorizada por ADC/IAM criou uma solicitação, quatro comprovantes e um histórico de origem anexado, copiou o comentário com texto idêntico e criou duas tarefas sem responsável. Consultas posteriores confirmaram os vínculos na solicitação e no Kanban. Os comandos compilaram os próprios executáveis; não houve build completo, testes da aplicação, navegador ou deploy. Casos de teste em memória permanecem preparados. Confirmar a classificação dos dados ou criar a função não autoriza, por si só, importar um cartão; um pedido explícito de importação autoriza executar as regras confirmadas para aquele cartão, sem nova permissão por operação. Decisões necessárias ainda não cobertas mantêm sua própria definição.

## Vídeos existentes na origem — 02/12/2026

A importação de cartões autorizada contém vídeos MP4. O catálogo compartilhado aceita a extensão original com MIME `video/mp4`; o backend confere o contêiner `ftyp` e a marca compatível, preservando o limite de 20 MB. Os bytes originais são armazenados sem conversão/renomeação e apresentados como arquivo para download pela lista de anexos existente (`kind:document` é a categoria de apresentação para arquivos fora da galeria/áudio). Não há player de vídeo novo, reprodução automática ou alteração das permissões. A API pública continua sem exceções e uma mudança local não equivale a deploy.

## Execução com contexto reduzido — 02/12/2026

A skill pessoal separa interpretação de execução: `scripts/card.py prepare` gera `analise.json` sem ações brutas; o agente escreve apenas o plano do cartão; `apply` chama o executor JSONL `src/trello-card-worker-cli.ts` via `scripts/trello-card-worker.mjs`. A mesma identidade IAM real chama os casos de uso existentes, com permissões, schema, recibos e validação transacional; não há SQL/Firestore avulso, bypass de App Check ou rota pública nova. `apply --verify-only` permite somente consultas, recusando operações remotas de alteração no cliente executor.

O worker aceita apenas cadastro de munícipe, avatar, solicitação, upload e as ações da lista fechada já existente. A skill `gerenciar-migracao-trello-crm` concentra inventário/lotes/relatório. Mapa de usuários, credenciais e dados de execução ficam fora do Git e da receita; a execução normal não precisa carregar este manual. A versão anterior das instruções permanece em backup local.

Na execução autorizada de 02/12/2026, os dez cartões de Atendimentos Munícipes foram importados e conferidos: dez munícipes, 32 solicitações, 45 tarefas, 79 comentários originais e 142 arquivos originais. Seis casos sem vínculo de autoria usam o modo sem responsável e comentário novo de origem, sem alterar os comentários copiados. Os detalhes pessoais e os recibos ficam nos manifestos privados. O novo helper de retomada foi conferido com consultas a um cartão já importado, sem novas mutações; não houve testes ou build completo da aplicação nesta revisão.

Em 03/12/2026, o usuário determinou a etiqueta **VEIO DO TRELLO** nas tarefas migradas e nas futuras. A skill consulta `listTaskLabels` e acrescenta o ID da etiqueta existente ao criar cada tarefa. O worker administrativo também aceita `task-labels`, com entrada `{requestId,taskId,labelIds}`, usando `addTaskLabelsDirect`. A função reúne as etiquetas com o estado atual da tarefa em cada tentativa, reutiliza a edição e o histórico do domínio e confirma recibo, auditoria e autorização administrativa na transação. Conflitos de revisão recarregam o estado antes da nova tentativa. O registro privado da aplicação retroativa fica junto ao controle local da migração.

Em 04/12/2026, o usuário simplificou as próximas importações para um cartão inteiro em uma solicitação, após identificar ou cadastrar o munícipe. O agente lê somente os dados textuais necessários à identidade; o helper transporta descrição, comentários, todos os anexos e histórico integral, sem análise de mídia ou criação de tarefas. Textos longos são divididos em partes literais. A entrada administrativa aceita `skipAutomations:true` para essa criação, preservando a configuração e as execuções existentes. Quando a opção é omitida, continuam valendo o comportamento e os recibos anteriores. A skill usa `pessoa.json` e `identidade.json`, com geração determinística do plano.
