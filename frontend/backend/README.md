# Backend do Gabinete CRM

## Simplificação dos filtros +20 — 17/12/2026

Esta revisão substitui a interface e a regra de avaliação da seção de filtros abaixo. O modal contém somente **Buscar pai**, **Com mais de quantos filhos** e **Com mais de quantas estrelas**. A busca por texto é única; a lista inicial mantém todos os pais, inclusive quem também é filho. A alternância entre filhos diretos e todos os descendentes permanece na própria lista de um pai, fora do modal.

Conforme confirmação do usuário, o limite de estrelas se refere aos **filhos diretos**, com comparação estrita. `ReferralTreeQuery.starsMoreThan` é opcional, de 0 a 5 ou null. Quando preenchido, somente filhos com avaliação superior a esse valor entram na contagem comparada a `childrenMoreThan`. Exemplo: quantidade 20 e estrelas 3 exige pelo menos 21 filhos diretos com 4 ou 5 estrelas. Sem quantidade e com estrelas, exige ao menos um filho acima da nota. Sem estrelas, a quantidade considera todos os filhos diretos, inclusive sem avaliação; ausência de avaliação nunca satisfaz o limite de estrelas. Ambos vazios não restringem os pais.

Os campos anteriores `rating` e `ratedChildrenMoreThan` continuam aceitos para compatibilidade com abas antigas; o novo frontend os envia como null e não os apresenta. O contrato/schema é regenerado na compilação de publicação. A API e o frontend precisam ser publicados nessa ordem. Sem migração ou alteração de registros, permissões ou índices; somente compilações necessárias ao deploy, sem testes, navegador ou consultas funcionais reais. Validação pelo usuário.

Publicação concluída em 17/12/2026: API `crm:crmApi` compilada e atualizada pelo Firebase CLI; frontend do commit `caed7ec` compilado e publicado pelo [GitHub Actions, execução 50185391513](https://github.com/sergiocamargo-sistema/crm/actions/runs/50185391513), com sucesso.

## Filtros da lista +20 — 17/12/2026

`loadReferralBranch` aceita um segundo argumento opcional `ReferralTreeQuery`. Sem ele, conserva a consulta anterior para clientes já abertos. O frontend novo lista todos os pais por padrão, inclusive os que também são filhos, e oferece o recorte anterior de pais sem indicador. Ao selecionar um pai pela busca compartilhada ou pela lista, é possível listar seus filhos diretos ou todos os descendentes. Busca nominal ignora acentos/caixa e combina os termos; resultados ficam em ordem alfabética.

Os filtros combinados de quantidade usam **mais de X**, estritamente, com inteiros não negativos. As duas contagens são de filhos diretos. A contagem por avaliação considera exclusivamente filhos com a nota exata selecionada, conforme confirmação do usuário, sem usar a nota do pai nem tratar ausência de avaliação como estrela. Campo vazio desativa a respectiva quantidade; informar quantidade por avaliação exige escolher de 1 a 5 estrelas.

O backend lê uma projeção leve do grafo (ID, nome, iniciais, indicador e avaliação), mais as avaliações editadas, para calcular os filtros antes de devolver os resultados. Não devolve o grafo integral ao navegador, nem carrega fichas completas; este fluxo ainda percorre todos os munícipes na consulta filtrada, sem paginação nova. Travessia de descendentes usa IDs únicos, exclui o próprio selecionado e termina em ciclos; pais que também são filhos não são ocultados. A API conserva permissões/App Check e os índices existentes, sem migração ou alteração de registros.

Interface reutiliza `ManagementDialogComponent`, `CitizenSearchComponent` em modo picker, `CheckboxOptionComponent`, `CabinetRatingComponent` e Signal Forms. Consultas passam por Service → Repository, com store por consulta, atraso de 250 ms e descarte de respostas anteriores. Valores inválidos suspendem o envio e exibem orientação junto aos filtros. Somente compilações necessárias à publicação, sem testes, navegador, consultas funcionais reais ou smoke checks; validação funcional pelo usuário.

Publicação concluída em 17/12/2026: API `crm:crmApi` atualizada pelo Firebase CLI, com compilação estrita/bundle; frontend do commit `2993b80` compilado e publicado pelo [GitHub Actions, execução 50182159930](https://github.com/sergiocamargo-sistema/crm/actions/runs/50182159930), concluída com sucesso. Não houve publicação da manutenção, regras ou índices nesta alteração.

## Resumo do munícipe nos rascunhos — 17/12/2026

O serviço compartilhado `RegistrationDraftService` projeta explicitamente ID, nome, iniciais, bairro e telefone antes de enviar o indicador do cadastro de munícipe ou o solicitante do cadastro de solicitação. O picker retorna `CitizenSearchResult`, com ações e avatar adicionais, enquanto esses vínculos do rascunho aceitam apenas `CitizenSummary`. A tipagem estrutural não remove propriedades extras em execução; enviá-las fazia a validação fechada da API recusar `saveRegistrationDraft`.

A projeção preserva o formulário, as fotos preparadas pelo fluxo existente e os IDs dos vínculos, sem modificar a seleção em memória. O schema da API, controle de versão, idempotência e autorização permanecem iguais. Correção somente no frontend, sem migração nem reenvio de dados reais. Compilação incluída na publicação; sem testes, navegador ou smoke checks. Validação funcional pelo usuário.

Compilação e publicação de Hosting concluídas pelo [GitHub Actions, execução 50135008394](https://github.com/sergiocamargo-sistema/crm/actions/runs/50135008394), commit `8dce7e3`, em 17/12/2026.

## Abertura dos ramos da Árvore — 17/12/2026

Relato do usuário: erro ao abrir `/arvore/:id`. Os logs mostram a consulta da raiz concluída e falhas nas aberturas seguintes. O recorte de `loadReferralBranch` consulta `crmRecords` por `group` e `value.referrerId`, mas o segundo campo herda a exclusão de índices de `value`; não havia índice composto correspondente na configuração local nem no banco publicado.

Adicionado o índice composto ascendente `group` + `value.referrerId` em `firebase/firestore.indexes.json`, utilizado tanto para os filhos diretos quanto para contar o próximo nível. Publicação somente de `firestore:indexes` concluída no projeto `sergio-6ceff`, com estado `READY` confirmado pela consulta administrativa de índices. Nenhuma alteração de registros, permissões, API ou frontend, sem necessidade de compilação. Não foram executados testes, consultas funcionais de registros, navegador ou smoke checks; validação funcional pelo usuário.

## Abertura da ficha de munícipe — 14/12/2026

`loadDetail` passa a ler a metadata de solicitações em lote com somente o departamento e a identificação do indicador com ID/nome. A linha do tempo deixa de reconstruir fichas e solicitações de terceiros para apresentar um vínculo de ciência; projeta apenas os campos dos eventos e preserva todos os eventos apresentados. Formulários fechados deixam de disparar catálogos; consultas repetidas usam o cache limitado por sessão/permissões/revisão. Detalhes em [MUNICIPES-DESEMPENHO.md](MUNICIPES-DESEMPENHO.md). Não há migração nem alteração de registros reais; somente compilações necessárias à publicação, com validação funcional e temporal pelo usuário.

## Carregamento do quadro de Tarefas — 14/12/2026

O quadro usa `loadKanbanBoard`, separado do catálogo de solicitações (`listTaskRequestChoices`) e do histórico do relatório. A leitura seletiva elimina a consulta de comentários, anexos e fichas de solicitações sem tarefas. Editor e filtros passam a carregar seus dados quando abertos; o cliente compartilha consultas iguais e reutiliza respostas recentes no cache limitado por sessão/permissões/revisão. Detalhes, compatibilidade e limites da meta de um segundo em [TAREFAS-DESEMPENHO.md](TAREFAS-DESEMPENHO.md). Não há migração, alteração de registros reais ou nova configuração de cobrança. Somente compilações necessárias ao deploy; validação funcional e temporal pelo usuário.

Implementação iniciada em 25/11/2026 na branch `homologacao`, autorizada para todos os módulos ativos existentes. Firestore é o primeiro provedor de persistência; o navegador usa uma API por ações de negócio. A `main` e sua publicação no GitHub Pages permanecem na versão anterior.

## Publicação de todas as alterações — 02/12/2026

Pedido do usuário: subir todas as alterações para homologação. Commit [658477f](https://github.com/sergiocamargo-sistema/crm/commit/658477f8eee39ca270a5c28c4e3abf5e4fda612d) enviado para `origin/homologacao`, incluindo a edição local do login. API `crmApi`, manutenção `crmMaintenance` e índices/TTL do Firestore publicados com sucesso pelo Firebase CLI no projeto existente. A URL pública da API permanece a mesma. Não houve importação, migração de registros ou provisionamento de acessos nesta publicação.

O push foi confirmado na branch remota, mas nenhuma execução nova do GitHub Actions apareceu nas consultas feitas durante esta tarefa, apesar do workflow ativo. O frontend foi então compilado e publicado pelo procedimento manual de [HOMOLOGACAO.md](HOMOLOGACAO.md), somente no target `hosting:homologacao`: **https://sergio-6ceff-homologacao.web.app**. O CLI confirmou a liberação da versão. A ausência do disparo automático permanece sem causa identificada; não foi alterada a configuração do workflow.

Compilação estrita/bundle do backend e compilação de produção do frontend concluídas. Corrigido o objeto de teste de identidade IAM para incluir `UserInfo.toJSON`, exigido pela tipagem do Firebase durante a compilação. O frontend apresentou somente o aviso CommonJS conhecido de `pako`/`pdf-lib`. Não foram executados testes, requisições HTTP de páginas/rotas/login, navegador ou CRUD autenticado; a validação funcional permanece com o usuário. `main` e GitHub Pages preservados. Este registro usa `[skip ci]` para não repetir a publicação por documentação.

## Homologação do frontend — 27/11/2026

Publicação autorizada pelo usuário em endereço próprio: **https://sergio-6ceff-homologacao.web.app**. A branch `homologacao` é publicada automaticamente pelo GitHub Actions no Firebase Hosting; a main segue no GitHub Pages. Configuração e identidade de deploy em [HOMOLOGACAO.md](HOMOLOGACAO.md). O frontend usa o banco/API já existentes do projeto, sem criar outro banco.

Publicação concluída em 27/11/2026 pelo [GitHub Actions, execução 46061629599](https://github.com/sergiocamargo-sistema/crm/actions/runs/46061629599), commit publicado `c0f86e1`. A compilação e o deploy de Hosting terminaram com sucesso usando identidade federada. Os domínios foram autorizados em Auth/App Check e a API foi atualizada para CORS. O usuário assumiu a validação: não foram executados testes, probes HTTP de telas/rotas/login ou navegador nesta tarefa. Compilação/publicação não equivalem à validação de login real ou CRUD.

## Administração de usuários — 30/11/2026

Implementação da tela **Configurações → Usuários e permissões**, rota `/configuracoes/usuarios`, com cadastro de e-mail pendente, ativação/desativação, perfis, permissões personalizadas e histórico. Proteção por administrador ativo com `access.manage`, versão/idempotência, último administrador e vínculo Google verificado. Arquitetura, catálogos, convites, backup e limites em [USUARIOS.md](USUARIOS.md).

O login Google permanece como estava. Não há lista pública pré-login nem ativação de MFA. A implementação não cadastrou contas reais ou enviou mensagens. Validação manual da aplicação continua com o usuário; testes novos foram escritos para autorização, concorrência e cache, mas ainda não foram executados nesta tarefa.

## Notificações

O sino lista menções para o próprio usuário e lembretes de backup autorizados por `backups.notify`. A API confere o acesso atual ao registro mencionado e persiste as leituras. Menções novas são gravadas junto ao registro. O navegador pede permissão pelo botão da central e entrega avisos do sistema enquanto houver uma aba do CRM aberta. Veja [Backup local](BACKUP-LOCAL.md) para a regra de vencimento.

## Estado atual

Programação no Kanban, pedido de 04/12/2026: `TaskStatus` inclui `programming`, apresentado após Concluída na visão por status e disponível na criação/edição. É um estado aberto: não define `completedAt`, não libera tarefas dependentes de automações e não contabiliza horas; esses critérios continuam exclusivos de `completed` e `in-progress`, respectivamente. Contrato, histórico e persistência usam o mesmo modelo compartilhado, sem migração dos registros existentes.

Avatar na importação: `setCitizenAvatarDirect` e `npm run citizen:avatar` aplicam a capa fotográfica ao munícipe já criado/reutilizado, como primeira foto, sem alterar autoria ou remover a galeria. Upload validado, recibo por hash e commit transacional; uso em [IMPORTACAO-MUNICIPES.md](IMPORTACAO-MUNICIPES.md). Em 01/12/2026, execução autorizada sem sessão CRM gravou e conferiu cadastro/avatar, solicitação com anexos, comentário e tarefas pelo fluxo administrativo IAM. Compilados somente os executáveis usados; sem build completo, testes de aplicação, navegador ou deploy nessa importação.

Tarefas sem responsável, decisão de 30/11/2026: criação/edição de tarefas concretas no Kanban e em solicitações aceitam `assigneeIds:[]`. UIDs informados continuam validados; o mesmo helper de domínio é usado pela API e pelo frontend. Formulários, seletor, rótulos acessíveis e histórico representam “Sem responsáveis”. A receita Trello preserva comentários e também extrai ações concretas; execução continua por um único cartão. Casos de teste preparados, sem execução/build/deploy ou tarefas reais nesta alteração.

Cadastro administrativo de solicitação com anexos autorizado em 30/11/2026: `createRequestDirect` e `npm run request:create` recebem munícipe, demanda e arquivos locais. Upload validado pelo serviço existente; solicitação, anexos, automações e recibo são gravados pelo repositório transacional. Não houve execução real, build/testes ou deploy nesta tarefa. Uso e limites em [IMPORTACAO-SOLICITACOES.md](IMPORTACAO-SOLICITACOES.md).

Cadastro administrativo direto de munícipe autorizado em 30/11/2026: `createCitizenDirect` e `npm run citizen:create -- --project PROJETO --input ARQUIVO` recebem exatamente um responsável por UID vinculado ou `responsibleAccessId` real. Um pré-cadastro autorizado ativo pode ser autor de origem antes do primeiro login, sem criar UID nem reivindicar convite. Domínio, duplicidade, recibos e transação permanecem compartilhados; executor real e atribuição de origem ficam separados. Não houve cadastro real, deploy, compilação manual ou execução de testes nesta implementação. Receita, requisitos e limites em [IMPORTACAO-MUNICIPES.md](IMPORTACAO-MUNICIPES.md).

Administração local atualizada em 01/12/2026: `administrative-cli.ts` usa ADC/IAM com `GoogleIamIdentity` por padrão, sem login no site ou sessão CRM. A identidade Google real é verificada em `userinfo` e confrontada com o provedor Google da conta Firebase existente; o backend exige administrador ativo e permissões da operação. A auditoria registra `authenticationMethod: "google-iam"`. Não há `executorUid` livre, identidade fictícia nem alteração da API pública/Google/App Check. `--session-file ARQUIVO` é compatibilidade legada opcional com sessão Firebase válida.

`npm run action:run -- --project PROJETO --input /privado/acao.json` executa somente consultas e operações de comentários/tarefas/anexos da lista fechada em `src/run-administrative-action-cli.ts`, com o schema e o `Dispatcher` existentes. JSON `{operation,args,requestId}`; exige o mesmo administrador verificado. Retorna referências duráveis `crm-file://...`, sem gerar URLs assinadas. Não oferece CRUD arbitrário, mutações de gestão de acesso ou bypass das permissões. Uso em [IMPORTACAO-SOLICITACOES.md](IMPORTACAO-SOLICITACOES.md).

Código preparado para cadastro/ficha/busca/listagem de munícipes, categorias e indicação, interações e detalhes de conversas/agendamentos já existentes, solicitações, departamentos, padrões, ciências, comentários, anexos, tarefas/Kanban, etiquetas de tarefas, histórico/horas, automações, notificações internas e impressão de etiquetas. Os botões de módulos que ainda não tinham implementação não passam a existir por este trabalho. A antiga caixa de entrada continua arquivada: não há integração WhatsApp/156/e-mail, envio ao munícipe ou novos módulos legislativos.

Atualização de 26/11/2026: faturamento Blaze confirmado ativo. API `crmApi`, função programada `crmMaintenance`, regras/índices e bucket privado foram preparados/publicados no projeto existente, em São Paulo. A URL da API é `https://southamerica-east1-sergio-6ceff.cloudfunctions.net/crmApi`. O site e a `main` permanecem preservados. Em 27/11/2026 foram ativados backups nativos diários/semanais e PITR. Cópia externa continua sem agendamento.

Na etapa de 26/11/2026, a compilação do backend e **15 testes locais** passaram, incluindo autorização, contrato HTTP fechado, CORS, persistência/rollback, concorrência, idempotência, estrelas, solicitações/tarefas, automações com dependências, fotos e sincronização incremental. Os testes usam adaptadores em memória, sem dados reais ou acesso à nuvem. A API publicada respondeu HTTP 401 sem login e 204 ao preflight permitido; isso não equivale a validar login real e CRUD autenticado em produção. Não foram executados build/testes do frontend ou navegador naquela etapa. Na tarefa de segurança de 27/11/2026, o usuário autorizou compilação e testes locais do frontend/backend; resultados e limites abaixo.

O frontend seleciona repositórios HTTP, sem fallback para dados fictícios. O banco permanece sem importação de munícipes reais. A integração ainda precisa de validação do fluxo autenticado e do frontend antes de substituir a versão da `main`.

## Proteções e operação — 27/11/2026

Ver [SECURITY.md](SECURITY.md) para permissões por operação, App Check, limites e custos, auditoria/TTL, cache cifrado, anexos, backups e resposta a incidentes. Não remover esses controles para contornar um erro de integração. A autenticação Google real com reCAPTCHA ainda requer validação pelo usuário antes de migrar a main.

- Backups: diário sete dias + semanal/domingo quatro semanas, PITR ativo. A janela histórica passa a existir progressivamente; o agendamento não comprova primeira cópia concluída.
- App Check/reCAPTCHA Enterprise cadastrado para o app existente e seus domínios, score 0,5 e token de uma hora. A entrada de produção exige comprovação da aplicação antes de verificar identidade/vínculo.
- Alertas de orçamento configurados para este projeto, em BRL, referência mensal inicial de R$ 50, avisos em 50%, 80% e 100%. Referência escolhida e comunicada durante o trabalho enquanto a preferência opcional estava pendente. Não é limite de cobrança. Destinatários padrão da conta de faturamento; nenhum serviço é interrompido pelo alerta.
- Permissões substituem a antiga equivalência total de administrador e membro; não foram criados usuários ou ampliados acessos na nuvem. Sessão máxima de sete dias desde o login Google. Por decisão explícita do usuário em 27/11/2026, manter somente o login Google; a verificação em duas etapas fica para depois e não é requisito desta entrega. Retomar somente mediante novo pedido. Configurações já existentes nas contas Google seguem sob controle dos titulares.
- Banco e código continuam sem importação de munícipes reais. Análise antimalware, WAF e cópia externa agendada não estão implementados.

Validação em 27/11/2026: compilação estrita/bundle do backend e build de produção do frontend concluídos; **27 testes locais do backend e quatro do frontend passaram**. O frontend mantém o aviso já existente de dependência CommonJS `pako` usada pelo `pdf-lib`; sem erro de build. Não houve teste de navegador nem login Google real.

API e manutenção foram publicadas no projeto existente, com a identidade IAM documentada abaixo. O estado final foi conferido como `ACTIVE`. Regras e índices/TTL foram publicados. As duas políticas TTL foram confirmadas `ACTIVE`; a manutenção diária também limpa vencidos. A remoção por TTL é eventual; não foi observado um ciclo de expiração com dados reais.

Seis verificações HTTP passaram sem dados de negócio: 401 sem login; 403 sem App Check; 403 com App Check inválido; 401 com App Check real de teste e sessão inválida (confirma que a atestação foi aceita); 403 no endereço direto Cloud Run sem App Check; preflight 204 permitindo o header. Tokens de debug foram temporários e removidos; a listagem final confirmou zero. Isso não valida a pontuação reCAPTCHA real de uma sessão do usuário.

Ensaio PITR: clone isolado `crm-restore-check-1795773670694`, instante `2026-11-27T09:59:00Z`, comparação concluída em `2026-11-27T10:11:34Z` (UTC). Todas as coleções existentes no instante foram comparadas por ID/conteúdo; havia somente um documento de autorização em `teamAccess`, que correspondeu. Nenhum munícipe/anexo foi importado ou exportado para o disco. O ensaio valida clonagem e leitura dessa base inicial, não recuperação de uma base populada, anexos, Authentication ou uma cópia diária ainda não executada. A exclusão da cópia temporária foi concluída e confirmada pela operação gerenciada. O banco original continua com proteção contra exclusão e não foi sobrescrito.

A auditoria `npm audit --omit=dev` terminou sem avisos conhecidos nas dependências de produção do frontend/backend. Foi aplicado override de `@grpc/grpc-js` para 1.14.7 no frontend, eliminando o aviso transitivo do Firebase sem fazer downgrade do SDK. Explicação e fonte em SECURITY.md.

Na conferência inicial, zero backups agendados já haviam concluído. Manter a verificação da primeira execução como pendência operacional; as duas agendas e PITR estão ativos.

## Fluxo e desacoplamento

```text
Componente → Service → contrato do repositório → ApiClient → API
                                     Service → Store → Componente
API → Dispatcher → motor de domínio → WorkspaceRepository → DocumentDatabase
                                                            ↓
                                                       FirestoreDatabase
```

- `../src/app/domain/`: regras sem Angular, SDK do Firebase ou fixtures. Cadastro, duplicidade, filtros, Kanban, histórico, horas, automações e etiquetas reutilizam as regras extraídas das implementações anteriores.
- `../src/app/domain/contracts/backend-api.ts`: contrato tipado por ações/consultas; `ApiInvocation` é uma união fechada.
- `../src/app/core/backend/providers.ts`: composição dos repositórios do frontend; nenhum componente ou service conhece o Firestore.
- `src/ports/document-database.ts`: operações JSON, filtros neutros e transações. Sem snapshots, FieldValue ou Timestamp do SDK.
- **`src/config/persistence.ts`: único arquivo de seleção do banco.** `FirestoreDatabase` é o adaptador atual; `MemoryDatabase` exemplifica outra implementação do mesmo contrato.
- `IdentityProvider` e `FileStorage` são contratos independentes. Trocar o banco não exige trocar login Google nem armazenamento de arquivos.

Trocar para PostgreSQL exige implementar seu adaptador, migrar os dados e então mudar a seleção nesse arquivo. O adaptador deve cumprir isolamento transacional, filtros e leitura das próprias escritas. Uma tabela de documentos com chave `(collection,id)` e corpo JSONB pode preservar o formato inicialmente; um modelo relacional exige migração explícita. Alterar uma linha de configuração não converte os dados nem cria o novo adaptador.

Os contratos antigos de `docs/api` draft.3 no repositório são planejamento histórico, não uma lista de endpoints já publicados. A implementação atual é o contrato de ações acima. O build agora executa o TypeScript estrito antes de empacotar; não basta o esbuild aceitar o código.

## API e acesso

Funções publicadas: `crmApi` e `crmMaintenance`, região `southamerica-east1`, Node 22. API com mínimo zero e máximo duas instâncias, até quatro chamadas simultâneas por instância. Não há configuração de Hosting.

- `GET /v1/session`: valida token Google e vínculo ativo, devolve perfil da equipe/autorização.
- `POST /v1/actions`: `{operation,args,requestId}`. Operações são geradas dos contratos, sem execução de métodos arbitrários. JSON Schema valida argumentos e campos; domínio valida regras de negócio. Resposta `{result,revision}`; erros usam `application/problem+json`.
- `POST /v1/files`: binário, `X-File-Name` codificado por `encodeURIComponent`, MIME aceito e até 20 MB. Devolve referência durável.

Toda chamada HTTP recebe Bearer token e verifica revogação, login Google verificado, `teamAccess/{uid}.active`, e-mail correspondente e papel `admin`/`member`. O papel não é escolhido no frontend. A equipe efetiva vem desses documentos; preencher `name` e, opcionalmente, `handle` ao provisionar membros. O fallback usa o e-mail protegido e UID, mantendo nomes/menções consistentes entre usuários. O primeiro administrador provisionado na etapa anterior é `comunicacaosergiocamargo@gmail.com`, UID `SoxIKikGouVIFQzsRDLUSirudpp2`. Somente uma autorização administrativa pendente pode ser vinculada automaticamente ao primeiro Google verificado; as demais contas continuam negadas.

Os membros ativos têm permissões por operação conforme SECURITY.md; o perfil comum não administra catálogos/automações/modelos nem prepara impressão sem permissão específica. A leitura continua compartilhada entre os módulos autorizados; não há separação por campo/departamento. Notificações são consultadas e marcadas apenas para o usuário autenticado. As sessões comuns não recebem os dados completos de `teamAccess`; somente gestores consultam os DTOs administrativos pela nova API. Novas autorizações podem ser cadastradas pelo site antes do primeiro login; o backend vincula apenas um convite explicitamente ativo a um Google verificado. Ver USUARIOS.md.

Firestore e Storage negam acesso direto do navegador. O backend usa IAM. CORS inclui a origem atual do GitHub Pages e localhost; CORS não substitui autorização. O limite por usuário em memória é uma proteção básica por instância, não um limite global de cobrança.

## Persistência e concorrência

- `crmRecords`: entidades separadas por grupo e chave; comentários, anexos, tarefas, contatos e eventos não crescem em um único documento do pai. Catálogos vazios têm marcador explícito; coleções vazias de uma solicitação ficam na própria metadata, evitando cinco documentos extras por solicitação. A reconstrução clona os dados e não modifica os documentos usados na comparação de alterações. Configurações canônicas iniciais incluem Gabinete, tipos de documento/gênero e modelo de etiquetas; não incluem pessoas, tarefas ou automações fictícias.
- `crmMeta/head`: época e revisão global para sincronização e backup. Em uma gravação com leitura delimitada, se a revisão avançou, a transação confere novamente os documentos e resultados das consultas dos quais a operação depende. Uma alteração fora desse conjunto pode coexistir. A atualização da revisão ainda passa pelo mesmo documento. A transação revalida autorização e grava os documentos alterados, journal, arquivos vinculados, notificações, auditoria e recibo. Um conflito real refaz a operação sobre a versão atual.
- `crmJournal`: IDs dos documentos/munícipes alterados, com vencimento em 30 dias.
- `crmReceipts`: resultado por usuário/requestId e impressão digital dos argumentos. Repetição com outros dados é rejeitada. Ações podem ser repetidas pela rede com a mesma chave.
- `crmNotifications`, `crmFiles`: notificações por destinatário e metadados de arquivos.

As operações principais usam `workspace-scope.ts` para carregar fichas, solicitações, tarefas e catálogos por ID, grupo e vínculo. Consultas maiores leem os grupos necessários em páginas internas por cursor. A resposta das listagens mantém os totais, filtros, busca e contrato atuais. O domínio e os IDs persistidos são compartilhados com os registros existentes. Comandos administrativos de importação usam o mesmo repositório com recortes em `workspace-import-scope.ts`. A deduplicação de cadastro ainda compara o conjunto de munícipes. A numeração de protocolos lê as solicitações do ano correspondente.

Operações que dependem de regras mais amplas, como reordenação do Kanban, exclusão de catálogos em uso e execução manual de automações, continuam usando o snapshot integral. Ele é mantido em memória por instância e atualizado pelos IDs do journal. Sem cache ou com lacuna no journal esse caminho pode ler toda a coleção. Listagens e relatórios que precisam de toda uma dimensão continuam percorrendo essa dimensão.

Antes de publicar a API ou usar as CLIs atualizadas com o banco remoto, publique os índices de `firebase/firestore.indexes.json` e aguarde ficarem prontos. Os índices usam campos já presentes nos documentos. Compare leituras do Firestore, latência e memória da API em homologação, incluindo a primeira consulta de uma instância, e acompanhe os conflitos durante lotes antes de aumentar a concorrência.

Validação local em 02/12/2026: build e 102 testes do backend passaram. Com 205 registros fictícios no emulador do Firestore, foram conferidas as duas páginas da busca, o cursor por campo e ID, o delta de registros editados e a rejeição de uma gravação concorrente sobre o mesmo registro. O emulador não verifica índices compostos.

Publicação em homologação em 02/12/2026: sete índices de `crmRecords` confirmados em `READY` no projeto `sergio-6ceff`. As consultas indexadas passaram no banco real depois de uma recusa temporária durante a disponibilização de um dos índices. O código da API também foi conferido em modo de leitura com a identidade administrativa existente para busca, ficha e solicitação. Foi publicada somente a função `crmApi` com os ajustes de persistência e busca, revisão `crmapi-00009-vad`. A API publicada respondeu 204 ao preflight de homologação, 401 sem sessão e 403 para App Check ausente ou inválido e origem não autorizada. Login Google na interface e CRUD autenticado pela API pública não fizeram parte desta checagem.

O limite é de 400 alterações, notificações e vínculos de arquivos por ação, com reserva para metadados. Registro individual limita conteúdo a aproximadamente 700 KB. Esse limite falha explicitamente, sem salvar parcialmente. Grandes operações devem ser divididas em casos de uso apropriados. O máximo de instâncias e os limites não são um teto financeiro: CPU, chamadas, leituras, arquivos e rede continuam medidos.

## Busca e impressão

Atualização de 07/12/2026: munícipes, solicitações e busca compartilhada usam páginas do backend e scroll infinito. Listagens carregam 40 registros; buscas, 20; seleção/impressão de todos percorre IDs em páginas de 200. Filtros, totais, ordenação e busca permanecem no servidor. Cursores são vinculados à consulta, ator, dia e época/revisão; alterações invalidam a continuação e reiniciam a lista.

O cache do navegador agora contém somente páginas em memória, por até 30 segundos, 24 respostas/2 MiB, separado por ator/permissões/revisão e limpo nas trocas. O índice integral em IndexedDB não é mais baixado nem reutilizado por esses consumidores; a limpeza das versões antigas é de melhor esforço. O backend reutiliza fontes e resultados por revisão com limite de oito entradas/12 MiB/30 segundos, sem persistir dados novos. A primeira avaliação de filtros complexos e buscas por trechos ainda percorre o conjunto necessário no servidor. A busca global lê uma projeção mínima em páginas internas, sem observações, documentos ou histórico. A hidratação de fotos é limitada à página devolvida.

Impressão conserva seleção entre buscas e o preparo de destinatários em lotes de 200, sem restringir todos os resultados à página visível. Regras, contratos, cache, limites de leitura inicial e preferências de validação em [PAGINACAO.md](PAGINACAO.md). A API de sincronização antiga permanece para clientes anteriores; não reativar o download integral no frontend novo.

## Avaliação do gabinete — 25/11/2026

A avaliação agora representa a nota efetivamente informada pelo munícipe sobre o gabinete. `cabinetRating` aceita exclusivamente 1, 2, 3, 4, 5 ou `null` (Sem avaliação). Cadastro e ficha usam o mesmo `CabinetRatingComponent`, com cinco estrelas/rádios nativos, limpeza, teclado e toque; a ficha mantém salvamento explícito. A Árvore reutiliza o componente em modo somente leitura e a listagem filtra por múltiplas notas, inclusive ausência.

`CabinetRating`, `isCabinetRating` e os níveis ficam em `src/app/core/models/cabinet-rating.ts`. O contrato usa `saveCabinetRating`; o filtro é `cabinetRatings`. Frontend e API compartilham a validação. Não é previsão, probabilidade ou classificação de preferência política.

O antigo `voteEstimate` não é lido como avaliação nem convertido para estrelas. Cadastros legados sem o novo campo aparecem Sem avaliação, e o campo anterior é excluído da resposta da ficha. Nenhuma migração/exclusão foi executada em banco ou backup real; dados legados eventualmente existentes exigem uma decisão administrativa própria sobre retenção/eliminação. Os formatos de backup continuam versionados e preservam o conteúdo original, sem reinterpretá-lo. O schema da API é regenerado para aceitar o novo domínio e retirar a operação anterior.

## Arquivos

Adaptador de produção: Cloud Storage, bucket `sergio-6ceff.firebasestorage.app`, criado em `southamerica-east1` com acesso uniforme, prevenção de acesso público e soft delete de sete dias. O backend valida extensão, tipo aceito, tamanho, propriedade do upload pendente e existência; autoria, tamanho e MIME gravados vêm do servidor. Agora também confere assinatura dos formatos, recusa conteúdo disfarçado e fixa MIME canônico. Não inclui antivírus nem garante que um documento de formato válido seja seguro.

Persistência usa `crm-file://UUID`, nunca `blob:` ou URL assinada. Respostas da API HTTP recebem URL de leitura com dez minutos de validade (áudios preservam uma hora para reprodução por trechos) e referência durável para futuras edições. Reconsultar o registro renova a URL. URLs não são públicas permanentes; quem possuir uma URL assinada pode lê-la até vencer. A assinatura exige que a identidade de execução possa assinar blobs, além de ler os objetos.

A revisão de duplicidade mantém fotos ainda não usadas como pendentes. Somente referências efetivamente presentes nos registros salvos marcam o arquivo como vinculado; texto livre não é convertido em URL nem vincula arquivos. Uploads sem vínculo são limpos depois de sete dias pelo job diário; objetos vinculados não entram nessa limpeza. Um marcador impede disputar exclusão com uma gravação. Áudios mantêm os players compartilhados, sem transcodificação. Google Drive não é o adaptador de arquivos ativos implementado nesta etapa.

## Instalação e publicação

Dependências do backend têm lockfile próprio. Usar Node 22 e `npm ci` neste diretório. `npm run generate:contract` regenera tipos concretos e JSON Schema; `npm run build` gera os bundles da função e do CLI de backup. São rotinas distintas: gerar contrato não substitui compilar ou testar.

As APIs de Functions, Cloud Build, Artifact Registry, Cloud Run, Eventarc, Pub/Sub, Scheduler, Storage e IAM Credentials foram habilitadas. A identidade de execução é `crm-backend@sergio-6ceff.iam.gserviceaccount.com`, com `roles/datastore.user` e `roles/firebaseauth.viewer` no projeto, `roles/storage.objectAdmin` somente no bucket e `roles/iam.serviceAccountTokenCreator` sobre si mesma para assinar URLs. A API HTTP permite invocação pública na infraestrutura e exige token Firebase/vínculo ativo na aplicação; o job programado não compartilha essa abertura. O repositório de imagens de deploy tem limpeza automática após sete dias. Alertas de cobrança foram configurados separadamente em 27/11/2026; App Check, auditoria, cotas e TTL estão descritos em SECURITY.md. Não escolher conta global de outro projeto nem baixar chave de serviço para o repositório.

O deploy, quando autorizado e validado, parte de `frontend/`:

```sh
firebase deploy --only functions:crm,firestore,storage --project sergio-6ceff --account comunicacaosergiocamargo@gmail.com
```

O predeploy executa o build do backend; não publica GitHub Pages. Confirmar a URL retornada e ajustar `../src/app/core/config/backend.config.ts` se necessário. Aplicar as regras que bloqueiam acesso direto somente junto da migração para a API; o login antigo publicado em outra branch ainda usa leitura da própria autorização. A `main` permanece no mock e não foi migrada por esta branch.

## Desenvolvimento sem nuvem

A entrada HTTP comum está em `src/http/api.ts`, com dependências por contrato. `src/index.ts` apenas liga essa aplicação ao Firebase. `src/local.ts` liga a mesma aplicação a banco/arquivos em memória e a uma identidade de desenvolvimento isolada:

```sh
cd backend
npm ci
npm run dev:local
```

A API local escuta somente em `127.0.0.1:4400` e mostra no terminal um token temporário, renovado a cada execução. Usá-lo como Bearer em chamadas HTTP a `/v1/session`, `/v1/actions` e `/v1/files`. `CRM_LOCAL_PORT` permite outra porta. Esse modo não usa login Google real nem se conecta ao Firebase; é desenvolvimento da API, não um modo de produção do frontend. Banco, uploads e usuário local somem ao encerrar. A entrada local é bloqueada em ambiente de produção/Functions e é excluída do pacote enviado ao Firebase.

```sh
npm run build
npm test
```

`npm test` compila os arquivos de teste e executa casos com `node:test`; `.tests/` é artefato local ignorado. Não instalar outro runner nem publicar fixtures no projeto. Nesta sessão, o usuário autorizou continuar após a pergunta sobre compilação/testes do backend e informou o upgrade para Blaze; isso não autoriza novas execuções automáticas em tarefas futuras nem testes de navegador/frontend.

## Backups, cópia física e migração

Atualização de 04/12/2026: o fluxo administrativo de backup local agora cadastra instalações, acompanha revisões por máquina e prepara snapshots consistentes com JSON e SQLite, além dos arquivos originais. Transferências usam a API autenticada em blocos; o navegador confirma a conclusão após gravar toda a geração. Formato, criptografia, reaproveitamento e limites em [BACKUP-LOCAL.md](BACKUP-LOCAL.md). Esta implementação não exporta dados reais por iniciativa do agente nem desativa os agendamentos nativos existentes. O estado de publicação é registrado na entrega desta tarefa.

Política ativa desde 27/11/2026: backup nativo diário com retenção de sete dias e semanal/domingo com quatro semanas. O Google escolhe o horário exato. As cópias ficam no serviço gerenciado, na mesma região e projeto, separadas do banco ativo; restauram para um novo banco. São cobradas à parte e não são ativadas só por assinar Blaze. **Os dois agendamentos foram criados e conferidos; a primeira execução deve ser confirmada separadamente.**

Configuração administrativa após Blaze, a partir da CLI autenticada:

```sh
firebase firestore:backups:schedules:create --database '(default)' --recurrence DAILY --retention 7d --project sergio-6ceff --account comunicacaosergiocamargo@gmail.com
firebase firestore:backups:schedules:create --database '(default)' --recurrence WEEKLY --day-of-week SUNDAY --retention 4w --project sergio-6ceff --account comunicacaosergiocamargo@gmail.com
```

Conferir agendamentos existentes antes de criar, sem duplicar. PITR de sete dias também foi habilitado em 27/11/2026; a janela passa a se formar a partir da ativação. A proteção contra exclusão do banco já existia da etapa anterior. Soft delete do Storage foi configurado para sete dias; backup do banco não inclui bytes dos anexos, usuários do Firebase Authentication, IAM, TTLs ou todas as configurações externas.

O CLI administrativo `src/backup-cli.ts` produz uma cópia independente em diretório local, usando ADC/credencial administrativa fora do projeto. Exige `GOOGLE_CLOUD_PROJECT`, `CRM_STORAGE_BUCKET` e `CRM_BACKUP_KEY` (32 bytes aleatórios em hexadecimal, fornecidos pelo gerenciador de segredos, nunca no Git ou em argumento de processo):

```sh
npm run backup -- export /caminho/privado/backup-AAAA-MM-DD
npm run backup -- decrypt /caminho/backup/database.json.gz.enc /caminho/privado/database.json
```

Cada arquivo é comprimido e criptografado com AES-256-GCM, nonce próprio e chave separada do pacote. O manifesto lista hashes dos arquivos criptografados. O banco inclui versão do formato, data e checksum; anexos vinculados são copiados separadamente. O export confere a revisão antes/depois; em uso intenso deve rodar em janela sem gravações. Falha não gera manifesto de conclusão. Não substituir a última cópia boa por diretório incompleto. Guardar em disco protegido/HD externo e manter a chave em outro local. Perder a chave inviabiliza recuperar a cópia.

O formato inclui dados do domínio, metadados de arquivos, equipe, notificações e, nos novos pacotes, auditoria de segurança; recibos temporários/journal são reconstruíveis. Não inclui credenciais ou exportação do Firebase Authentication. Identidades precisam ser preservadas/revinculadas ao migrar de projeto/provedor. Uma cópia local só permanece atualizada se a rotina de exportação for executada regularmente.

Pode-se enviar esse pacote criptografado ao Drive de outra conta, via OAuth e API do Drive. **Envio e agendamento no Drive não foram implementados/configurados**, porque ainda faltam conta de destino, consentimento e política de retenção externa. Não usar links públicos. Guardar a chave de criptografia fora desse Drive. Outra conta no mesmo provedor reduz dependência do projeto, mas ainda compartilha o provedor Google; cópia física pode complementá-la.

Restauração: preservar o banco atual, criar um banco vazio isolado, recuperar backup nativo ou descriptografar o pacote independente, verificar versão/integridade e anexos, importar os documentos/dados pelo adaptador do destino, restabelecer acessos e só então mudar a configuração da API. O CLI desta etapa exporta/descriptografa; **não oferece comando de restauração automática** nem migração SQL pronta. Validar uma restauração em ambiente isolado antes do uso em produção, mediante autorização do usuário.

Referências oficiais consultadas em 25/11/2026: [backups](https://firebase.google.com/docs/firestore/backups), [PITR](https://firebase.google.com/docs/firestore/pitr), [cobrança](https://firebase.google.com/docs/firestore/pricing), [soft delete](https://docs.cloud.google.com/storage/docs/soft-delete), [upload no Drive](https://developers.google.com/workspace/drive/api/guides/manage-uploads).

## Histórico de edições — 07/12/2026

Munícipes e solicitações possuem histórico próprio das edições cadastrais, com antes/depois, autoria verificada, data/hora e reversão transacional registrada como nova edição. A linha do tempo mantém atendimentos, comentários e demais ações; estes não fazem parte do histórico de edições. Ver [HISTORICO-EDICOES.md](HISTORICO-EDICOES.md) para escopo, permissões, limites de reversão, retenção e backups.

## Documentos do munícipe — 15/12/2026

Cadastro e edição usam a seção Documentos para CPF, RG, CRA e CNS. CRA não tem mais um controle nos dados gerais. O catálogo retornado pelo domínio inclui as opções atuais mesmo quando a configuração persistida é anterior, preservando tipos adicionais. Não há migração de configuração ou de registros reais na publicação.

O formulário projeta o CRA legado como documento ao editar/recuperar rascunhos antigos. Na gravação explícita, o valor do documento CRA alimenta também o campo compatível `cra`, usado pelos resumos existentes. Remover o CRA envia a limpeza explícita desse campo. Apenas um CRA é permitido, com o limite anterior de 60 caracteres; o limite de vinte outros documentos é preservado para permitir editar acervos que já tinham vinte documentos e um CRA separado. A projeção não grava nada durante a leitura.

Documento `other` recebe `name` opcional no contrato para leitura de dados anteriores, obrigatório ao concluir um documento desse tipo no novo fluxo, com até 100 caracteres. O nome aparece no cadastro e na projeção da ficha; identidade de documento `other` considera também o nome normalizado. Documentos antigos sem nome podem ser lidos e exigem identificação ao editar seus documentos pelo novo formulário.

Órgão emissor foi retirado da interface; o campo legado `issuer` permanece no contrato e nos registros para evitar exclusão de informação existente. A nova projeção de dados pessoais mostra o número sem acrescentar órgão emissor. Rascunhos automáticos reutilizam os mesmos campos e a conclusão continua explícita. Foram executadas somente compilações necessárias à publicação; validação funcional pelo usuário.

## Data e redes sociais no cadastro — 15/12/2026

O `BrazilianDateFieldComponent` compartilhado passa a inserir `/` após os dois dígitos do dia e os dois do mês, preservando o valor ISO no contrato. O cursor é reposicionado por quantidade de dígitos; apagar, editar e colar continuam usando o mesmo campo, incluindo colagem de uma data ISO completa e o calendário nativo. Datas incompletas/inválidas mantêm o erro de formato e não viram uma data de negócio válida.

Cadastro e edição de munícipes incluem a coleção opcional `CitizenRegistrationDraft.socialLinks`, com chave de apresentação, descrição da rede, URL e ícone. O domínio retorna o catálogo de Instagram, Facebook, LinkedIn, YouTube e X em `socialNetworks`, independentemente de configuração persistida anterior. Os links continuam no mesmo `CitizenDetail.socialLinks` usado pela ficha e ações da busca; não há cadastro paralelo, consulta externa ou integração com essas plataformas.

URLs vazias são ignoradas na conclusão. Links preenchidos devem usar HTTP/HTTPS, sem credenciais; endereço web sem protocolo recebe HTTPS. Até vinte perfis, com links de até 2.048 caracteres; mesma rede/URL normalizada repetida é rejeitada. Ícone/descrição das redes conhecidas são definidos pelo catálogo no servidor. Redes existentes fora do catálogo podem ser preservadas/editadas pelo registro original. Comandos antigos sem `socialLinks` preservam os vínculos atuais na edição. O campo integra os rascunhos privados existentes e o histórico transacional de edição. Não houve migração de dados reais. Somente compilação de publicação; validação funcional pelo usuário.

## Nomenclatura de etiquetas — 15/12/2026 (superada pela decisão abaixo)

Pedido do usuário: padronizar o nome das antigas categorias de munícipes como **Etiquetas**. Cadastro, ficha, listagem, filtros, busca/criação/remoção do controle compartilhado, erros da API, descrições de permissões, histórico e opção de campo do modelo de impressão usam a nova nomenclatura.

Contratos, campos `categories`, operações addCategory/removeCategory/createCitizenCategory, chaves de layout/IDs e coleções existentes permanecem compatíveis. A mudança não une os catálogos de etiquetas de munícipes com os de tarefas/solicitações e não modifica os nomes informados pelo usuário. Eventos novos usam “Etiquetas editadas”; o título técnico antigo “Categorias editadas” é adaptado ao ler a lista, incluindo a referência de reversão, sem alterar os eventos/snapshots persistidos. Componentes compartilhados atuais são reutilizados; não há migração, alteração de dados reais ou nova consulta.

## Etiquetas em lote nos munícipes — 15/12/2026

A seleção acumulada da listagem permite adicionar etiquetas usando o mesmo controle da ficha. A confirmação captura os IDs selecionados, inclusive de outras páginas e buscas. Cada envio usa `addCitizenCategories`, limitado no servidor a 50 munícipes e 20 etiquetas existentes no catálogo. A criação opcional de etiqueta continua pelo fluxo compartilhado, com `catalogs.manage`; a aplicação exige `records.write` e `citizens.access`.

O domínio une as etiquetas às atuais, preserva os demais dados e ignora vínculos já existentes. O recorte lê somente identificação/nome/etiquetas dos munícipes, suas edições e o catálogo. Cada lote é transacional, com recibo, auditoria e evento de histórico separado por munícipe efetivamente alterado, permitindo reversão individual. Nenhuma automação é disparada.

O frontend envia os lotes sequencialmente, mostra progresso e suspende a consulta da listagem durante a aplicação. Em falha, mantém os lotes confirmados e permite retomar a partir do lote pendente, com as mesmas etiquetas; repetir uma adição não duplica vínculos nem gera histórico sem alteração. A operação completa não é uma transação única: fechar após uma falha conserva o que já foi aplicado. A seleção permanece disponível ao concluir. Compilação incluída na publicação; validação funcional a cargo do usuário, sem testes ou CRUD de demonstração.

## Nomenclatura atual: categorias e impressão — 15/12/2026

O usuário revisou a decisão anterior para evitar confusão com a impressão: **Categorias** identifica a classificação de munícipes e solicitações. O catálogo compartilhado de solicitações/tarefas e seus controles, automações, filtros, confirmações, ações em lote, permissões e erros usam também Categorias. **Etiquetas** permanece nos recursos de impressão, seus modelos/formatos e permissões. O campo `categories` do modelo de impressão é apresentado como Categorias.

A mudança é de apresentação: preserva catálogos, nomes cadastrados, IDs, campos `categories`/`labelIds`, operações e rotas existentes. Eventos novos usam Categorias; títulos técnicos antigos “Etiquetas editadas” são apresentados como “Categorias editadas” na leitura, inclusive em reversões. O histórico de tarefas apresenta o campo `labelIds` como Categorias também nos eventos anteriores, preservando seus valores. Nenhuma migração ou fusão de dados. A ação recém-implementada na seleção de munícipes passa a se chamar **Adicionar categorias**, com o mesmo comportamento de adição sem substituição. Compilação de publicação; validação funcional pelo usuário.

## Listagem leve de munícipes — 15/12/2026

Pedido do usuário: remover CRA e resumos de atividade da listagem. As linhas passam a conter identificação/contato/categorias e ações, sem CRA, contadores de solicitações ou última interação. `CitizenListItem` deixa de transportar esses campos. A montagem da página lê somente os cadastros selecionados e suas categorias editadas; não consulta contatos, solicitações, departamentos ou catálogo novamente para apresentar as linhas. Metadados/filtros continuam no snapshot próprio.

A seleção filtrada é calculada antes da paginação e a projeção final preserva exatamente a ordem dos IDs. Não há nova filtragem da página, evitando exigir uma segunda leitura das interações para repetir o filtro ou a ordenação. Interações são lidas na consulta apenas com filtro de quantidade ativo ou ordenação explícita por interação recente; solicitações são lidas apenas para filtros de situação/departamento. CRA permanece disponível na busca textual e no cadastro/ficha, sem ser retornado na linha. O endpoint antigo não paginado segue a mesma leitura condicional e mantém catálogos/total independentes dos resultados. Sem migração de dados; somente compilação necessária à publicação, validação funcional pelo usuário.

## Redução automática de fotos e vídeos — 15/12/2026

Novos uploads de mídia passam pelo processamento central descrito em [MIDIA-ANEXOS.md](MIDIA-ANEXOS.md): fotos WebP de até 1920 px e vídeos MP4/H.264 de até 720p, com áudio. O original não é persistido. Limite de entrada continua em 20 MiB; documentos e áudios permanecem intactos. Abrange anexos das telas e helpers administrativos, com metadata final canônica, temporários privados e erros explícitos em conversões que excedem os limites. Esta decisão supera a descrição anterior do comando de avatar como upload sem conversão. Nenhuma alteração nos arquivos existentes.

## Avatar na busca compartilhada — 15/12/2026

`CitizenSearchResult.avatar` é opcional para manter compatibilidade; a consulta paginada acrescenta a referência da primeira foto, ou null, depois de filtrar/paginar os resultados. O índice textual continua com a projeção leve anterior, sem fotos. Uma leitura em lote somente de ID/galeria para os resultados da página substitui qualquer necessidade de buscar fichas individuais. A revisão do recorte é conferida contra a consulta e URLs privadas são hidratadas pelo serviço existente de arquivos, com prazo de dez minutos. Nenhuma URL temporária é gravada no cadastro.

O mesmo `CitizenSearchComponent` mostra a imagem circular de 36 px no cabeçalho e nos seletores picker, com NgOptimizedImage, carregamento lazy e recorte cover. Sem foto ou falha de carregamento, mostra as iniciais; o erro fica associado à URL atual e permite nova tentativa quando a referência muda. O avatar é decorativo, pois o nome já está no resultado. Não altera seleção, navegação ou menus de ações. Somente compilação de publicação; validação funcional pelo usuário.

## Contatos WhatsApp — 28/12/2026

Iniciada a implementação da proposta v1.1 em Configurações → WhatsApp. Contrato neutro de provedor, adaptador de leitura/conexão WAHA, prévia paginada, revisão de contatos sem nome, cadastro pelo domínio existente e progresso transacional retomável. Administrador com access.manage e acesso a Munícipes; revisão e criação também exigem records.write. Detalhes em WHATSAPP.md.

A hospedagem do conector segue pendente. O usuário perguntou se é possível concentrar tudo no Firebase; a arquitetura mantém o CRM independente dessa escolha. Sem serviço configurado, a tela apresenta unconfigured. Caixa, pergunta de nome por mensagem, consentimento e envio de comunicados ainda são etapas pendentes. Os limites ficam configuráveis, sem execução de envios nesta primeira entrega. Compilações necessárias ao deploy foram executadas, com correções do gerador de contrato e dos atributos de validação dos Signal Forms. Sem testes, navegador, vinculação de conta ou importação real. Validação funcional pelo usuário.

Publicação inicial concluída em 28/12/2026: crmApi e crmMessagingMaintenance atualizadas pelo Firebase CLI, Hosting publicado e código do commit 684445a enviado à branch homologacao. A publicação automática também concluiu com sucesso na execução 52430984575. A hospedagem do conector continua pendente de definição. Sem consultas funcionais a dados reais ou navegador.

## Extensão no computador e controle pelo celular — 29/12/2026

Pedido confirmado para executar a conexão do WhatsApp no navegador do gabinete, mantendo a fila no Firebase. Implementados vínculo/revogação da instalação, sincronização pelo BrowserProvider, autorizações por destino, preparação de comunicados com nome/primeiroNome, pausa/início/cancelamento, cota diária e espaçamento transacionais, conferência de tentativas incertas e conversas de texto/notas internas. O frontend reutiliza os componentes arquivados de lista, painel e composição de conversa com novos inputs. Os lotes preparados aguardam início explícito. O ingresso de máquina usa credencial própria por instalação, isolado das ações humanas autenticadas com Google/App Check.

O empacotamento da extensão faz parte do build de homologação. Instalação local e uso em browser-extension/README.md, arquitetura em WHATSAPP.md e acompanhamento em WHATSAPP-TAREFAS.md. Conector WAHA permanece como adaptador opcional. A configuração padrão utiliza a extensão. Instalação no computador e validação real dependem do usuário. Somente compilações necessárias à publicação, sem testes, navegador, importação de contatos ou envio real nesta tarefa.

Publicação de 29/12/2026 concluída para API crmApi, job crmMessagingMaintenance, índices e Hosting. Commit 3cfac53 enviado à homologacao, com workflow 52493483685 concluído com sucesso. O build empacotou a extensão e seu ZIP para download. Somente compilações necessárias à publicação, sem testes, navegador ou conexão real de WhatsApp. Instalação e validação com o usuário permanecem nos cartões 13 e 14 do controle.

## Exclusão de comunicados — 30/12/2026

Pedido do usuário substitui autorizações positivas pelo campo “Não deseja receber comunicados no WhatsApp” na ficha e no cadastro/edição de munícipes. O filtro correspondente é aplicado no backend antes da paginação. A seleção geral de Comunicados inclui todos os munícipes elegíveis, com um telefone válido por ficha e deduplicação por destino. Preparação e transmissão verificam exclusão novamente no servidor. A alteração não produz evidência de consentimento.

Painel/modal de autorização, formulário de evidências, tipos e operações antigas foram removidos. Recusas anteriores e pedidos de saída recebidos são preservados e apresentados no check sem migração em lote de cadastros. A retirada explícita do check ajusta a exclusão técnica transacionalmente e preserva recusas de outra ficha com o mesmo telefone. Cota diária, intervalo, pausa/cancelamento, revisão de tentativas incertas e atendimento permanecem disponíveis. Arquitetura e controle em WHATSAPP.md e WHATSAPP-TAREFAS.md. Somente compilação necessária à publicação; validação funcional pelo usuário.

Publicação concluída em 30/12/2026. Commit 45d085d enviado à homologacao, API e manutenção atualizadas pelo Firebase CLI e Hosting confirmado pelo workflow 52744292574, concluído com sucesso. O ajuste final de concorrência foi republicado em crmApi. Sem testes, navegador, importação de dados ou envio real de WhatsApp. Instalação e validação pelo usuário permanecem no controle de tarefas.

## Modelos de comunicados e Envios — 30/12/2026

A comunicação passa a ter duas telas administrativas: /comunicados/modelos, Modelos de comunicados, e /comunicados, Envios. Modelos oferecem adicionar/editar/excluir, formatação nativa de texto WhatsApp, campos do cadastro, partes ordenadas, mídia e grupo padrão. Envios selecionam modelo/grupo e mantêm cópia do conteúdo, situação e status por parte/destinatário, com início, pausa, retomada, cancelamento de pendentes, edição e exclusão da lista. A preferência de apresentação em cards foi aplicada.

Grupos reutilizam filtros e busca de Munícipes. Campos de solicitação foram expressamente adiados pelo usuário. Ausência de dados necessários impede a transmissão e aparece na conferência. Editar um envio cria geração de preparação, pausa e preserva todo o conteúdo de quem já iniciou alguma tentativa. Excluir preserva o histórico. Arquivos privados usam o processamento central de até 20 MB. Uma parte por mensagem mantém cota/intervalo e confirmação de predecessora; uncertain exige revisão humana.

Extensão 1.1.0 mantém o ID e o ZIP é empacotado na publicação. Atualizar a instalação e recarregar o WhatsApp Web para usar mídias. Conteúdos disponíveis e limitações em WHATSAPP.md; tarefas 15–22 no controle WHATSAPP-TAREFAS.md. Somente compilações de publicação, sem testes/navegador, conta real ou envio durante o desenvolvimento. Validação funcional pelo usuário.

Publicação concluída em 30/12/2026 para o commit 8a4df26 na homologacao. Firebase CLI confirmou API, manutenção, índices e Hosting; a atualização final da API protege também repetição de gravações por falha de rede. Workflow 52757699741 concluiu com sucesso o frontend/ZIP. Tarefa 21 concluída; atualização da extensão e validação real permanecem com o usuário.
