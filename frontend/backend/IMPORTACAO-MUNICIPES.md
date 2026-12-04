# Cadastro administrativo de munícipe e atribuição de origem

Pedido de 30/11/2026: uma função que a skill possa chamar para gravar o munícipe diretamente pelo backend, informando o usuário responsável. O comando é administrativo, local e separado da API HTTP. Não cria contas da equipe, não envia mensagens e não importa solicitações/tarefas.

## Função e comando

`src/application/direct-citizen-registration.ts` exporta:

```ts
createCitizenDirect(
  { database, identity },
  executorToken,
  { requestId, registrationId?, responsibleUserId?, responsibleAccessId?, unassigned?: true, draft, review? },
)
```

`database` é a porta `DocumentDatabase`; o comando real a obtém exclusivamente de `src/config/persistence.ts`. `administrative-cli.ts` seleciona `GoogleIamIdentity` com ADC/IAM por padrão, sem sessão do CRM. O parâmetro `executorToken` permanece no contrato, mas a identidade IAM verifica as credenciais reais em vez de usar um token do site. Com `--session-file` opcional, a CLI seleciona `FirebaseIdentity` e usa o `idToken` legítimo informado; token Trello não autentica no CRM. A função retorna `{result, revision}`; `result.kind` é `created` com o ID ou `review` com candidatos/token de duplicidade.

Executar a partir de `backend/`:

```sh
npm run citizen:create -- --project sergio-6ceff --input /caminho/privado/cadastro.json
```

O runner compila somente esse comando ao ser chamado. Não depende de deploy nem oferece uma nova rota pública. O projeto é explícito para evitar usar a configuração global do Firebase CLI de outro ambiente. O banco selecionado continua sendo o de `persistence.ts`; o projeto acima é o banco real, não um emulador.

Pré-requisitos: Node 22, dependências do backend e ADC/IAM de uma conta Google administrativa já vinculada ao CRM, com acesso IAM ao banco e leitura da identidade Firebase. `GoogleIamIdentity` consulta Google `userinfo`, exige e-mail verificado e confronta o identificador Google com o provedor `google.com` da conta Firebase existente/habilitada. O backend resolve o UID e exige administrador ativo com `records.read` e `records.write`, revalidando o acesso na transação. Não é necessário login no site nem sessão CRM para executar a CLI. A auditoria mantém o executor real com `authenticationMethod: "google-iam"`; o agente não fornece `executorUid` ou e-mail como comprovação de identidade.

Compatibilidade legada opcional: acrescentar `--session-file /caminho/privado/sessao.json`, cujo conteúdo é `{"idToken":"TOKEN_DA_SESSAO_ADMINISTRATIVA"}`, fornecido por mecanismo autorizado. Esse modo usa `FirebaseIdentity`, verifica revogação e a janela de oito horas do login Google/Firebase e ainda exige ADC/IAM para acesso ao banco. Não extrair sessão do navegador nem usar token Trello, identidade fictícia ou UID escolhido. A API HTTP continua exigindo login Google e App Check; os comandos são entradas administrativas locais e a identidade IAM não é ligada a Functions/Cloud Run.

Arquivo de entrada e, se usado, arquivo de sessão legado devem ser regulares, pertencentes ao usuário atual, modo `0600`, até 1 MiB, fora do Git. O comando recusa links simbólicos e não imprime a sessão. A saída pode conter candidatos de duplicidade, que são dados pessoais; guardar respostas apenas em área privada. A skill não inclui credenciais.

## Payload

Exemplo fictício do arquivo `cadastro.json`:

```json
{
  "requestId": "trello_cartao_exemplo_cadastro_01",
  "registrationId": "trello_cartao_exemplo_municipe",
  "responsibleUserId": "UID_CRM_CONFIRMADO_DO_CRIADOR",
  "draft": {
    "name": "Pessoa de exemplo",
    "birthDate": "1980-01-20",
    "occupation": "Profissão informada",
    "phones": [
      { "key": "telefone-1", "number": "12900000000", "label": "Celular", "whatsapp": true }
    ],
    "addresses": [
      {
        "key": "endereco-1",
        "street": "Rua de exemplo",
        "number": "10",
        "complement": "",
        "neighborhood": "Bairro de exemplo",
        "city": "São José dos Campos",
        "state": "SP",
        "postalCode": "12200000",
        "reference": ""
      }
    ]
  }
}
```

Somente `name` é obrigatório no `draft`; demais campos omitidos recebem os vazios do cadastro normal (`cabinetRating:null`, coleções vazias etc.). Campos fornecidos seguem o schema atual e as regras do domínio, inclusive catálogos existentes, datas, contatos e limites de conteúdo. Não cortar informações para fazê-las caber. A criação da pessoa não recebe fotos: após confirmar/reutilizar o ID, aplicar a capa pelo comando de avatar abaixo. Os comprovantes pertencem à solicitação.

Informar **exatamente um** modo de atribuição:

- `responsibleUserId`: UID já vinculado em `teamAccess/{uid}`; continua rejeitando convite pendente, nome, e-mail e ID Trello.
- `responsibleAccessId`: ID real do registro do CRM em `teamAccess` ou `crmAccessInvitations`. Aceita pré-cadastro ativo mesmo antes do primeiro login Google. Para esse caso, substituir o campo `responsibleUserId` do exemplo pelo ID de acesso confirmado no mapa Trello → CRM.
- `unassigned:true`: cadastro sem responsável de origem, autorizado explicitamente pelo usuário em 02/12/2026 para cartões cujo criador não possua associação CRM confirmada ou cuja autoria original não esteja comprovada em uma cópia. Não enviar `responsibleUserId` ou `responsibleAccessId` junto; `unassigned:false` é recusado.

Nos modos por UID ou acesso, o backend exige registro único, ativo e válido, resolve o nome no servidor e repete a validação na transação. Se o mesmo ID existir nas duas coleções, recusa a atribuição ambígua. Não aceita nome de responsável enviado no rascunho, não reivindica o convite, não cria usuário/permissões nem inventa UID. O registro novo recebe:

- `responsible`: nome do usuário resolvido pelo backend, apresentado na ficha;
- `responsibleAccessId` e `createdByAccessId`: ID real do acesso atribuído como responsável/criador de origem;
- `responsibleUserId` e `createdByUserId`: UID real do mesmo usuário, somente se o acesso já estiver vinculado; esses campos ficam ausentes para pré-cadastro pendente;
- `registeredAt`: data atual de cadastro; não é retrodatada para a criação do cartão.

No modo `unassigned:true`, o backend grava `responsible:""` e omite `responsibleAccessId`, `createdByAccessId`, `responsibleUserId` e `createdByUserId`. Não aceita nome livre para simular autoria nem atribui ao importador. A identidade administrativa real continua obrigatória, com revalidação do executor na transação. Não consulta um responsável inexistente nem cria contas/permissões. A skill registra o nome e o papel da pessoa de origem em **novo comentário separado no CRM** e no histórico anexado; os comentários originais são copiados sem alteração. Em cartões copiados, identificar o operador como operador da cópia, sem afirmar autoria original não comprovada. Esse registro não exige nem autoriza escrever comentário no Trello.

O executor autenticado permanece como ator da auditoria e da eventual confirmação de duplicidade, mesmo que o criador de origem seja outra pessoa. A atribuição é declarada por administrador: esta função genérica não consulta o Trello nem comprova o evento de criação. A skill obtém esse evento, resolve o mapa confirmado Trello → CRM e passa o identificador de acesso ou UID apropriado; o backend valida o acesso e fixa a atribuição. O primeiro login do criador de origem não é requisito para esse cadastro. Verificação independente do cartão no servidor não foi implementada e não deve ser alegada.

Cadastros existentes não são modificados, fundidos ou reatribuídos por esta função. Os campos novos de acesso/UID são opcionais para manter legados; não há migração automática. Edições normais preservam a atribuição existente. A comparação de autoria considera os campos reais e o tipo de vínculo: reutilizar a mesma intenção com outro responsável, trocar atribuição por ausência de responsável (ou o inverso) ou substituir uma origem pendente por vinculada gera conflito, sem reatribuição silenciosa.

## Duplicidade, repetição e transação

O comando usa o mesmo `createCrmEngine(...).createCitizen(...)` do app e os mesmos limites de entrada. Possíveis duplicidades retornam `kind:"review"`, **sem cadastrar uma pessoa**. O estado dessa revisão é persistido; não usar nova chave interna para pular a conferência.

Se a pessoa existente for a mesma, reutilizar seu ID no fluxo da importação e não confirmar pessoa distinta. Se o operador confirmar que é outra pessoa, enviar o mesmo `registrationId`, mesmo cadastro e responsável, um novo `requestId` externo e:

```json
"review": {"token": "TOKEN_DE_REVISAO_RETORNADO", "reason": "Motivo confirmado de serem pessoas distintas"}
```

`requestId` e `registrationId` aceitam 8–160 caracteres alfanuméricos, `_` ou `-`. Se `registrationId` for omitido, inicialmente assume o `requestId`; guardar esse valor e fornecê-lo explicitamente ao confirmar revisão. A chave interna inclui o executor e um namespace administrativo. Uma intenção já concluída não pode ser reatribuída a outro responsável nem alternada entre responsável explícito e `unassigned:true`. Os fingerprints anteriores dos modos por UID/acesso são preservados; o novo modo inclui `unassigned:true` no seu fingerprint.

Repetição de rede usa **mesmo executor, requestId e payload**. Recibo anterior com fingerprint compatível é devolvido antes de revalidar o domínio; mudança posterior no catálogo ou desativação do responsável não apaga o sucesso passado. O executor continua precisando estar autorizado no momento da consulta. Mesma chave externa com outro payload é conflito. Recibos duram 30 dias; guardar também origem → ID no progresso privado da importação e não criar outra pessoa após uma resposta incerta.

A gravação usa `WorkspaceRepository.commit`: pessoa, atribuição, estado de cadastro/revisão, recibo, auditoria, revisão e journal/cache são confirmados juntos. Executor administrativo é relido na transação em todos os modos; o responsável também é relido quando há atribuição por UID/acesso. Alteração concorrente de nome do responsável ou da revisão força nova tentativa, até quatro; revogação de acesso impede a gravação. Não há `put` isolado em coleção de pessoas nem atualização paralela fora do journal.

## Capa do cartão como avatar

A capa fotográfica, quando houver, é a foto do munícipe por decisão do usuário. A skill resolve `card.cover.idAttachment` para o arquivo original; a primeira imagem na lista de anexos não identifica a capa. Sem capa ou com fundo de cor, não inventar foto. A imagem é preservada sem recorte, conversão ou escolha automática de uma pessoa dentro da foto.

Depois de resolver duplicidade e confirmar o ID de uma pessoa nova ou existente, chamar `src/application/direct-citizen-avatar.ts#setCitizenAvatarDirect({database,identity,files},executorToken,{requestId,citizenId,photo:{name,data:Uint8Array,label?}})`. A CLI carrega a imagem local:

```sh
npm run citizen:avatar -- --project PROJETO_CONFIRMADO --input /privado/avatar.json --bucket BUCKET_CONFIRMADO
```

A identidade é a mesma via ADC/IAM padrão descrita acima, sem sessão CRM; `--session-file` é apenas compatibilidade legada opcional. Entrada JSON: `{"requestId":"trello_cartao_avatar_01","citizenId":"ID_CONFIRMADO","photo":{"path":"/privado/capa.jpg","name":"nome-original.jpg","label":"Foto de capa do cartão"}}`. `name`/`label` são opcionais na CLI; o caminho relativo usa o diretório do JSON. Bucket explícito obrigatório. Arquivo regular de até 20 MB, do usuário atual, modo `0600`, sem link simbólico final. O domínio aceita somente imagem validada pelo mesmo serviço de arquivos da API; exige também `files.upload` e revalida administrador/permissões no commit.

Retorno: `{result:{kind:"updated",id,photo:{reference,label}},revision}`. O backend coloca a nova imagem em `photos[0]`, usada como avatar, preservando demais fotos, dados e autoria do cadastro. Usa `updateCitizen` com `changes:{}`, sem recriar a pessoa. A operação de avatar é separada da criação para manter estável a assinatura da revisão de duplicidade.

Fingerprint inclui cidadão, nome, rótulo e hash dos bytes. Repetir com mesmo executor, chave e conteúdo retorna o recibo sem reenviar a imagem; mesma chave com outro conteúdo é conflito. Guardar o vínculo de origem no progresso privado. Referência durável e metadados `attached`, pessoa, recibo, auditoria e journal são confirmados juntos. Storage recebe os bytes antes do commit; uma falha pode deixar upload sem vínculo para a limpeza existente após sete dias. Não apagar após resposta incerta nem trocar a chave para tentar de novo.

Em 01/12/2026, o avatar foi gravado por execução administrativa autorizada, com bytes originais e referência conferida na ficha. Casos em memória estão preparados; não foram executados testes de aplicação ou navegador.

## Estado de entrega

Em 01/12/2026, cadastro e avatar foram executados no banco autorizado por ADC/IAM, sem sessão CRM. A leitura posterior confirmou autoria de origem pelo acesso pendente, sem UID fictício, e a referência da foto. Os comandos compilaram os próprios executáveis administrativos; não houve build completo, testes da aplicação, navegador ou deploy. Antes de uma operação real, conferir o destino autorizado, as credenciais ADC/IAM e o ID de acesso ou UID realmente vinculado do autor de origem. Criar a função não autoriza importar um caso; um pedido explícito de importar um cartão autoriza aplicar as regras confirmadas nele, sem nova permissão por etapa. A API HTTP/Google/App Check permanece intacta.
