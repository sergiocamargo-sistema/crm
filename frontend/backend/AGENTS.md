# Backend do Gabinete CRM

## Etiquetas de solicitações — 07/12/2026

Ler [ETIQUETAS-SOLICITACOES.md](ETIQUETAS-SOLICITACOES.md). Solicitações usam o catálogo e os controles de etiquetas dos cards, com vínculos próprios, filtro no backend e histórico de edições. Não duplicar seletores/catálogos ou propagar etiquetas às tarefas. Proteger exclusão em uso e respeitar acesso ao módulo na gestão compartilhada.

## Troca do solicitante — 07/12/2026

Ler [TROCA-SOLICITANTE.md](TROCA-SOLICITANTE.md). A edição de solicitação pode trocar/remover o munícipe pelo seletor compartilhado; validar o novo vínculo, registrar antes/depois no histórico e preservar as atividades por `requestId`, sem copiar ou reatribuir atendimentos antigos.

## Histórico de edições — 07/12/2026

Ler [HISTORICO-EDICOES.md](HISTORICO-EDICOES.md). Escopo corrigido pelo usuário: alterações dos dados cadastrais e reversões em histórico próprio; atendimentos/comentários e outras ações permanecem na linha do tempo. Não capturar criação de registro, ações de atendimento ou tarefas neste histórico. Eventos são transacionais e permanentes, com antes/depois e autoria verificada. Reversão exige permissões, confirmação e validação de conflito/vínculos. Preservar backups e cache por revisão; não executar reversões reais como demonstração.

## Endereço próprio da solicitação — 07/12/2026

Ler [ENDERECOS-SOLICITACOES.md](ENDERECOS-SOLICITACOES.md). `CitizenRequest.address` é opcional e independente do munícipe. Não copiar/inferir endereços nem migrar os registros reais. Preservar ausência do campo em clientes antigos, remoção explícita por `null`, filtros no backend antes da paginação, revisão/cache e o componente/schema compartilhados de endereço.

## Acesso por módulo — 07/12/2026

Ler [ACESSO-MODULOS.md](ACESSO-MODULOS.md). Acesso à home, rotas filhas, atalhos e operações exige o módulo e a permissão de ação correspondente. Preservar a lista fechada de operações, checagem transacional e invalidação de caches por permissões. Listas personalizadas não herdam novos módulos automaticamente. Não alterar acessos reais para demonstrar a implementação.

## Paginação e caches — 07/12/2026

Listas de munícipes/solicitações e busca compartilhada agora usam os contratos paginados de [PAGINACAO.md](PAGINACAO.md). Filtros e buscas são do backend; `PageLoaderComponent` é o único carregador de scroll infinito. Preservar cursor por época/revisão/consulta, descarte de respostas antigas, seleção e impressão de todos os resultados. O cliente usa cache limitado de páginas em memória, separado por ator/permissões/revisão, e não reutiliza nem baixa o índice completo em IndexedDB. Esta atualização supera as orientações históricas desse índice para esses consumidores. A compatibilidade administrativa das operações antigas continua protegida. Sem testes ou navegador por iniciativa própria.

## Backup local — 04/12/2026

Implementação autorizada pelo usuário: `/configuracoes/backups`, cadastro/revogação de máquinas, aviso no login, revisão por instalação e notificação após uma semana sem cópia. Ler `BACKUP-LOCAL.md`. Contrato compartilhado `local-backup.ts`, API administrativa autenticada, exportação consistente JSON + SQLite e arquivos originais, cópia local cifrada e ferramenta de recuperação independente. Nunca avançar a revisão de sucesso antes da confirmação da gravação integral. A atualização reaproveita arquivos locais íntegros; o snapshot de dados é completo. Temporários privados expiram em 24h e são removidos por `crmMaintenance`; publicar API e manutenção ao alterar esse fluxo. Isso não autoriza exportar dados reais automaticamente, restaurar sobre o banco atual ou alterar agendas nativas de backup. A validação funcional é do usuário; executar somente compilação necessária ao deploy.

Leia `README.md` deste diretório e `../AGENTS.md` antes de alterar os fluxos. A autorização atual, de 25/11/2026, abrange os módulos ativos existentes; as restrições antigas de adiar backend estão superadas nesse escopo.

- Trabalhar na branch `homologacao`. Preservar `main` e seu GitHub Pages. Novo pedido explícito de 27/11/2026 autoriza publicar o frontend dessa branch no site Firebase Hosting já existente `sergio-6ceff-homologacao` e configurar o GitHub Actions; ver `HOMOLOGACAO.md`. Essa autorização supera a restrição anterior de não reativar outro site somente neste escopo.
- `src/config/persistence.ts` seleciona o banco. Os repositórios dependem de `DocumentDatabase`, nunca de tipos do Firebase. Identidade e arquivos têm portas separadas.
- Regras de negócio compartilhadas vivem em `../src/app/domain/`; não recriar cópias no frontend/backend. Mocks antigos estão arquivados localmente, sem participação na aplicação.
- A entrada HTTP comum é `src/http/api.ts`; `src/index.ts` é o adaptador Firebase e `src/local.ts` é só desenvolvimento em loopback/memória. Nunca ligar a identidade local ao Functions. Testes ficam em `tests/`, sem acessar a nuvem.
- Nova operação: atualizar contrato `BackendApi`/operações de domínio, implementar regra, regenerar contrato com `npm run generate:contract`, registrar consumidor via Service → Repository. Não expor métodos internos do motor.
- API autenticada e autorização por `teamAccess/{uid}` em toda requisição; conferir novamente dentro da transação das gravações. Autoria vem da identidade verificada.
- Não persistir `blob:`, URLs assinadas ou objetos SDK. Arquivos persistem como `crm-file://UUID`; URLs temporárias são produzidas na resposta HTTP. A CLI `action:run` retorna somente referências duráveis.
- Avaliação do gabinete: nota informada pelo munícipe, `cabinetRating` = 1–5 ou null, `saveCabinetRating` e filtro `cabinetRatings`. Não inferir voto nem converter o campo legado para estrelas; ver README.
- Preservar atomicidade, recibos de idempotência, histórico, snapshots das automações, cursores e exclusões no cache. Nenhuma persistência apenas otimista com falha silenciosa.
- Não exportar dados reais, executar restore, alterar faturamento, provisionar acessos ou enviar arquivos ao Drive sem autorização específica. Restaurar primeiro em banco vazio e isolado.
- Preferência do usuário: não executar testes, builds manuais ou navegador por iniciativa própria; solicitar quando necessário. Não afirmar validação que não ocorreu.

Atualização de 26/11/2026: Blaze ativo confirmado; API/job, regras/índices e bucket privado publicados no projeto existente. Backend compilado e 15 testes locais passaram nesta sessão com autorização para continuar após a pergunta de validação. Checagens HTTP sem dados reais confirmaram 401 sem login e 204 ao preflight permitido. Não houve login real/CRUD autenticado em produção, build do frontend ou navegador. Naquela etapa, backups/PITR/Drive, RBAC e auditoria ainda estavam pendentes; a atualização de 27/11 abaixo supera esse estado para os controles implementados. Ver README para identidade IAM, execução local e limites reais de validação.

## Segurança — pedido de 27/11/2026

- Ler `SECURITY.md` antes de alterar API, permissões, cache, anexos, auditoria ou backup.
- Produção exige App Check do app correto; não criar bypass por Origin, localhost, e-mail ou token de desenvolvimento. AppAttestation é uma porta separada; banco continua selecionado apenas em persistence.ts.
- Permissões fechadas por operação em security.ts. Novas operações precisam de mapeamento explícito; revalidar permissão e vínculo na transação. Membro não gerencia catálogos/automações/modelos nem imprime sem permissão específica. Criar categoria por addCategory também exige catalogs.manage.
- Auditoria sem argumentos/textos pessoais; gravações incluem evento confirmado atomicamente. Expiração de 90 dias; contadores curtos. Timestamp de TTL fica exclusivamente no adaptador Firestore, mantendo ISO no contrato.
- Índice de busca v2 mínimo e cifrado, chave separada no sessionStorage, validade oito horas; não repor observações/categorias/e-mails/documentos no índice. Preservar deltas, limpeza, limites e busca remota. Criptografia do cache não protege sessão aberta de XSS.
- Anexos conferem assinatura/formato, sem antivírus. URLs novas de imagens/documentos duram dez minutos; áudio preserva uma hora para reprodução por trechos. Documentos usam download. Não afirmar que revogação de usuário invalida links já emitidos.
- Backups diário/semanal e PITR foram ativados por esta autorização; alertas mensais R$ 50 configurados. Não duplicar agendamentos. Drive externo segue sem destino/consentimento configurado. Não sobrescrever o banco atual em ensaio de recuperação.
- O usuário autorizou compilação e testes locais de backend/frontend nesta tarefa; isso não altera a preferência permanente para tarefas futuras. Estado de deploy/ensaios/resultados e pendências no README.

- Dependências de produção auditadas nesta tarefa; override gRPC 1.14.7 no frontend corrige aviso transitivo do Firebase. Não fazer downgrade automático do SDK nem remover o override sem revisar advisory, lockfile e validação.

- Decisão explícita do usuário em 27/11/2026, após a entrega de segurança: manter somente login Google e adiar verificação em duas etapas. Não implementar/exigir MFA nem pedir confirmação de sua ativação como requisito desta etapa; retomar apenas com novo pedido. Preservar App Check, permissões e demais controles. Não desativar configurações de segurança já existentes nas contas Google.

- Deploy da homologação, 27/11/2026: o usuário dispensou verificações e assumiu a validação. Somente compilação necessária à publicação está incluída; não executar testes, HTTP de site/rotas/login ou navegador nesta tarefa. CORS/Auth/App Check devem incluir os dois domínios de homologação sem afrouxar os controles. Workflow publica apenas Hosting; API/regras continuam separadas.

## Usuários e permissões — pedido de 30/11/2026

- Ler `USUARIOS.md` ao alterar gestão, sessão, convites, histórico ou backups. Tela `/configuracoes/usuarios`, somente admin ativo com `access.manage`, sem lista de e-mails antes do login, novo provedor ou MFA.
- `saveUserAccess` é versionado/idempotente, protege último gestor vinculado e autodestituição. Revalidar ator e permissões dentro da transação. Não contar convite pendente como administrador efetivo, nem permitir gestão por membro com campo indevido.
- Convites privados `crmAccessInvitations` são reivindicados atomicamente pelo primeiro Google com e-mail verificado. Administrador pode alterar o e-mail de acessos pendentes e vinculados, mantendo o ID CRM e o handle. Em contas vinculadas, a alteração define `authenticationUid:null`; o próximo login Google verificado com o endereço autorizado revincula o acesso, preservando autoria e histórico. Vínculos desativados continuam sem acesso.
- Histórico `crmAccessHistory` é administrativo, protegido e transacional, com TTL de 90 dias. `crmAccessMeta/head` deve avançar em toda alteração efetiva/claim e ser conferido no backup portátil. Não confundir esse histórico com a auditoria genérica sem PII.
- `search.sync` depende de `records.read`; mudanças de política invalidam o cache mesmo com o mesmo UID. Leitura sem cache usa busca remota. Dados administrativos são descartados após perda de gestão.
- Reutilizar `ManagementDialogComponent` (também gestão de etiquetas) e `CheckboxOptionComponent` (também seletor de etiquetas). Catálogos de perfis/permissões vêm da API; não fixar listas de negócio nos componentes.
- A implementação não autoriza cadastrar pessoas/e-mails reais para demonstrar, enviar e-mails ou alterar IAM/Auth dos usuários. A alteração local pré-existente em login.component.html pertence ao usuário e deve ser preservada, sem incluir no commit desta feature.

## Cadastro direto de munícipes — pedido de 30/11/2026

- Entrada administrativa local autorizada: `application/direct-citizen-registration.ts` e `npm run citizen:create`. Ler `IMPORTACAO-MUNICIPES.md` antes de usá-la. Aceitar exatamente um entre UID responsável realmente vinculado e `responsibleAccessId` real de acesso ativo, inclusive pré-cadastro antes do primeiro login. Criar a função não autoriza cadastrar um caso real; um pedido explícito de importar o cartão autoriza executar as regras confirmadas desse cartão, sem nova permissão por etapa.
- Usar `createDatabase()` e `WorkspaceRepository.commit`; revalidar executor administrativo e responsável na transação. Preservar duplicidade, recibos, revisão e journal/cache. Não escrever um documento solto para pular o domínio.
- CLI usa ADC/IAM com `GoogleIamIdentity` por padrão, sem login no site ou sessão CRM: verificar Google `userinfo` e correspondência com o provedor Google do Firebase existente, depois exigir administrador ativo e permissões. `--session-file` é compatibilidade legada opcional com sessão Google/Firebase válida. Nunca aceitar `executorUid` livre ou identidade fictícia. Auditoria distingue `authenticationMethod: "google-iam"`. API HTTP/Google/App Check não recebem exceção nem nova rota.
- `responsible` vem do registro de acesso no banco; `responsibleAccessId` e `createdByAccessId` guardam a origem. `responsibleUserId`/`createdByUserId` só recebem UID realmente vinculado e ficam ausentes no pré-cadastro pendente. Não reivindicar convites, criar UID ou alterar permissões para atribuir a origem. Auditoria continua com o executor real. A função não consulta Trello; a correspondência com o criador do cartão é declarada pelo operador administrativo, não uma origem verificada remotamente.
- Avatar de capa: `application/direct-citizen-avatar.ts#setCitizenAvatarDirect` e `npm run citizen:avatar` são operação posterior ao ID confirmado, exigindo também `files.upload`. Preservar demais fotos e autoria, colocar a capa em `photos[0]` e usar arquivos/repositório comuns. Não misturar reupload com a assinatura de revisão de duplicidade nem aplicar avatar a candidato ainda não resolvido.

## Solicitação e anexos diretos — pedido de 30/11/2026

- `application/direct-request-registration.ts#createRequestDirect` e `npm run request:create` são a entrada administrativa da skill para demanda e anexos vinculados ao munícipe. Ler `IMPORTACAO-SOLICITACOES.md` para campos/retomada quando necessário. Criar a função não autoriza importar o cartão real.
- Usar o domínio, `FilesService`, `workspaceTeam` e `WorkspaceRepository.commit` compartilhados. Solicitação, vínculos, automações, notificações, recibo e auditoria ficam na mesma transação do banco; uploads Storage são anteriores e podem sobrar sem vínculo em falhas. Não apagar arquivos após resposta incerta.
- Preservar automações `request-created`. Solicitação/anexos usam o executor real; não estender automaticamente a atribuição histórica do cadastro de munícipe nem criar responsável próprio da solicitação.
- `administrative-cli.ts` compartilha flags, identidade ADC/IAM padrão, sessão legada opcional e leitura privada com os comandos. Projeto explícito; bucket explícito com anexos; somente arquivos locais privados, sem download automático de URLs. API pública e App Check permanecem intactos.
- `npm run action:run` é entrada administrativa local com lista fechada de consultas e comentários/tarefas/anexos em `run-administrative-action-cli.ts`. Validar `{operation,args,requestId}` pelo schema existente, exigir administrador e executar pelo `Dispatcher`; não expor métodos arbitrários ou liberar mutações de gestão de acesso. Retornar referências `crm-file://...` sem gerar URLs assinadas; o site conserva seu fluxo normal de arquivos.

## Responsáveis opcionais em tarefas — pedido de 30/11/2026

- O usuário confirmou que uma tarefa pode ficar sem ninguém quando não houver responsável identificado. Aceitar `assigneeIds:[]` em tarefas concretas do Kanban e de solicitações, inclusive na edição. `validateTaskAssignees` em `src/app/domain/team-context.ts` é a regra compartilhada pelo backend/frontend; UIDs informados continuam válidos e únicos.
- Não atribuir ao importador como fallback. Pessoa indicada no Trello sem UID CRM confirmado pode ficar registrada como intenção de origem, mantendo a tarefa sem vínculo; cadastro/vinculação da equipe é tarefa separada.
- Esta mudança não altera os formulários/regras de tarefas modelo de automação. Preservar menções, automações, histórico e relatório sem fabricar responsáveis ou horas.

## WhatsApp pela extensão — 29/12/2026

O usuário autorizou implementar e publicar a conexão por extensão no computador do gabinete, com fila no Firebase e controle pelo celular. Consultar WHATSAPP.md e WHATSAPP-TAREFAS.md. A seleção padrão em config/messaging.ts usa BrowserProvider; WAHA segue como alternativa de servidor. Código da extensão em ../browser-extension, com dependência WA-JS fixada e empacotada no build do Hosting. Preservar o ID público da extensão e o ingresso restrito /v1/messaging/bridge.

Ações humanas seguem Google/App Check e permissões existentes. O ingresso da instalação tem credencial própria, revogação e revalidação do acesso atual do operador, sem bypass da API humana. Conferir exclusão do destino e cota no servidor imediatamente antes de transmitir. Estado incerto exige conferência. Histórico durável, exclusões e filas entram nos backups. Documentos crmMessagingResults são temporários com TTL.

A instalação no navegador do cliente e a validação com a conta real cabem ao usuário. Não conectar conta nem enviar mensagens para demonstrar uma publicação. A entrega atual cobre texto, notas internas, importação e comunicados. Evoluções adicionais estão registradas no controle do plano.

## Exclusão de comunicados — 30/12/2026

Pedido do usuário substitui o fluxo de autorização positiva pelo campo opcional whatsappCommunicationsOptOut na ficha/cadastro e filtro onlyWhatsappCommunicationsOptOut em Munícipes. Ausência do campo equivale a desmarcado, preservando recusas anteriores e pedidos de saída recebidos. Seleção geral inclui todos os munícipes elegíveis; preparação e transmissão revalidam exclusão e telefone no servidor. Não registrar evidência fictícia de consentimento.

Operações loadCommunicationPreferences e saveCommunicationChoice removidas. crmMessagingPreferences guarda somente a compatibilidade técnica de destinos excluídos; entradas positivas antigas são ignoradas. Projeção de recusas nas leituras não reescreve a base. Atualização explícita do check ajusta a exclusão na mesma transação do cadastro, preservando outra ficha recusada com o mesmo número. Não limpar uma recusa em atualização ainda sob revisão de duplicidade ou após retry com resultado diferente. Histórico existente continua no backup. Detalhes em WHATSAPP.md.

## Modelos e Envios — 30/12/2026

Consultar WHATSAPP.md e tarefas 15–22 de WHATSAPP-TAREFAS.md. Modelos em crmCommunicationTemplates, /comunicados/modelos; Envios em /comunicados, com cópia do modelo, grupo e gerações. Campos de solicitação foram expressamente adiados. Personalizar só a partir do cadastro, excluindo da preparação quem não tem dados exigidos. Não usar observações/documentos sem seleção explícita do campo no modelo.

Edição de envio autorizada somente para destinatários sem tentativa iniciada, com pausa e reconstrução paginada; preservar todas as partes de quem já iniciou. Não repetir uncertain automaticamente. Não excluir fisicamente histórico para remover o envio da lista. Quota/intervalo são por parte transmitida, com predecessora confirmada por pessoa. Preservar compatibilidade das filas antigas de texto.

Mídias usam arquivos privados existentes e metadados canônicos do servidor, com URL assinada apenas no preparo do comando. Extensão 1.1.0 precisa ser atualizada pelo usuário; manter key/ID. Sem ligação de conta/envio de demonstração. Compilar só para publicar; validação funcional pelo usuário.
