# Usuários e permissões

Pedido autorizado em 30/11/2026: administrar pelo CRM os e-mails permitidos, os perfis e as permissões. A autenticação permanece por Google, com App Check, autorização no servidor e sem MFA próprio ou lista pública antes do login.

## Tela e contratos

Rota lazy `/configuracoes/usuarios`, com `/configuracoes` redirecionando para ela. O cartão Configurações aparece para quem recebe `TeamProfile.access.canManageUsers = true`. A guarda e os controles visuais orientam a navegação; a proteção efetiva é repetida na API.

`UserManagementComponent → UserManagementService → UserManagementRepository`; o service atualiza `UserManagementStore`. O registro HTTP é escolhido em `core/backend/providers.ts`. Componentes não importam Firebase, fixtures ou repositórios. Modelos e permissões tipadas estão em `domain/contracts/user-access.ts`; as operações ficam em `user-management.ts` e integram `BackendApi`/JSON Schema:

- `loadUserManagement(query)`: lista por nome/e-mail, total independente da busca, catálogos de perfis/permissões e as últimas 100 alterações.
- `saveUserAccess(id, version, draft)`: autoriza um e-mail ou altera um acesso existente, com versão e idempotência. Nome, e-mail, perfil, estado ativo e permissões são validados no backend.
- `saveUserAccessBatch(targets, patch)` altera perfil, situação e permissões de 2 a 100 acessos. Cada acesso é identificado pelo ID e pela versão. É possível manter, herdar, acrescentar, retirar ou substituir permissões. Nome, e-mail e vínculo de autenticação são preservados. O lote é validado e gravado em uma transação, com um evento de histórico por mudança efetiva e uma revisão de acesso para o conjunto.

Os seletores recebem seus catálogos da API. `ManagementDialogComponent` foi extraído da gestão de etiquetas e é usado nas duas telas; `CheckboxOptionComponent` foi extraído do seletor de etiquetas e é usado ali e nas permissões. Preservar templates separados, foco, Escape, restauração ao acionador e bloqueio durante gravação. Estrutura de listagem usa `management-catalog.scss`.

## E-mail autorizado e troca de conta Google

Cadastrar não cria senha, conta Google, envio de e-mail ou convite por link. Cria uma autorização pendente em `crmAccessInvitations/pending-SHA256(email_normalizado)`. Normalização é somente `trim/lowercase`; não remover pontos nem sufixos com `+`. Cadastrar o e-mail exato que o Google confirma.

No primeiro acesso autenticado, `AccessService` pode reivindicar essa autorização somente com Google e e-mail verificado. A transação confere novamente o convite ativo, a ausência de vínculo por outro UID e a versão do estado, cria o registro em `teamAccess`, fixa o handle de menção, remove o convite e registra auditoria. Dois logins não consomem o mesmo convite. Uma edição antiga do convite reivindicado retorna conflito, sem recriá-lo. Convites ainda não reivindicados não participam do catálogo de responsáveis.

Enquanto o acesso aguarda o primeiro login, o administrador pode corrigir o e-mail pela edição. O ID do convite permanece estável para preservar vínculos e histórico. O primeiro login localiza o convite pelo e-mail normalizado e o reivindica na mesma transação, conferindo sua unicidade e versão. Novas autorizações usam o hash do e-mail quando a chave está livre e recebem um ID próprio quando esse hash já pertence a um convite cujo endereço foi alterado.

Atualização autorizada em 04/12/2026: o mesmo editor permite ao administrador alterar também o e-mail de uma conta já vinculada. A alteração grava `authenticationUid: null`, interrompendo o acesso da conta Google anterior. O próximo login Google com o novo e-mail verificado pode vincular seu UID ao mesmo registro, em transação que reconfirma estado ativo, e-mail, versão e unicidade do e-mail e do UID. A edição do e-mail não altera perfil ou permissões por si só. Um registro desativado não recupera acesso por convite ou revinculação.

O ID do documento em `teamAccess` é a identidade estável do CRM. `MemberAccess.authenticationUid` ausente mantém a compatibilidade legada, usando esse ID também como UID Google; `null` significa que o registro aguarda o login autorizado; uma string identifica o UID Google vinculado. `AccessService` resolve o vínculo e normaliza `VerifiedIdentity.id` para o ID estável do CRM, preservando o UID original de autenticação para a revalidação. Assim, trocar de conta Google conserva responsáveis, registros, menções e históricos existentes sem migrar seus IDs. Um novo UID não assume um registro apenas por apresentar o mesmo e-mail: a revinculação depende da troca autorizada que deixou o vínculo pendente.

## Gestão e permissões

Somente vínculo ativo, perfil `admin` e permissão efetiva `access.manage` podem consultar ou gravar esta administração. O servidor revalida o ator na transação; um contexto antigo não conserva privilégios. Injetar `access.manage` num registro de membro não transforma o membro em administrador.

`permissions = null` no contrato significa herdar o perfil; no banco isso é a ausência do campo. Uma lista explícita substitui o perfil, e `[]` não concede operações. Administrador padrão recebe todas as permissões, membro padrão recebe consulta/edição, upload e cache. Catálogo e nomes são definidos no backend em `application/user-management.ts`, com lista tipada compartilhada:

- `records.read`: consultas dos módulos.
- `records.write`: gravações de registros, contatos e tarefas.
- `catalogs.manage`: departamentos, padrões, categorias, colunas e etiquetas de tarefas.
- `automations.manage`: configuração das automações.
- `labels.manage`: modelos/formatos de impressão.
- `labels.print`: preparar dados de impressão.
- `files.upload`: fotos/anexos.
- `search.sync`: índice local, dependente de `records.read`.
- `access.manage`: administrar usuários, exclusivo do perfil administrador.
- `backups.notify`: receber lembretes de backup local no sino. O perfil Administrador inclui essa permissão. Ela também pode ser concedida separadamente, sem liberar a área de backups.

Esses controles são por operação. Não constituem separação por departamento, cidadão ou campo. As demais telas continuam sujeitas às negativas do servidor quando uma conta não possuir a operação solicitada. A lista administrativa e seu histórico não são entregues a membros comuns ou visitantes sem login.

As permissões efetivas eliminam `search.sync` sem leitura e `access.manage` em membros, mesmo em dados legados inválidos. Novas gravações rejeitam essas combinações. A tela permite retirar permissões legadas indevidas para reparar o cadastro. O handle anterior de um membro legado é preservado na primeira edição, mantendo menções existentes ao alterar nomes.

## Proteções, concorrência e histórico

Não há exclusão de usuário. Desativar bloqueia novas chamadas do CRM; não apaga tarefas, UIDs ou históricos e não desativa a conta Google. Não invalida arquivos/cópias já obtidos ou links temporários ainda válidos.

A transação impede retirar a gestão do último administrador **vinculado, ativo e capaz de administrar**. Convites pendentes ou registros inválidos não contam. Também impede autodestituição/desativação; outro administrador deve fazê-la, mantendo o mínimo necessário. Alterações simultâneas são serializadas pelo banco. Um futuro adaptador precisa preservar isolamento serializável/controle de conflitos, não apenas agrupar escritas.

Cada acesso tem versão otimista (`0` para registros anteriores sem versão). Conflito retorna `VERSION_CONFLICT`/409; o editor preserva o rascunho e exige recarga explícita/revisão. E-mail repetido é `EMAIL_IN_USE`/409 e não é tratado como conflito de versão. A correção de e-mail pendente e a troca de e-mail vinculado seguem as mesmas validações de unicidade, autorização e proteção dos administradores; permissões inválidas são recusadas. A chave de idempotência evita repetir a alteração/histórico numa repetição de rede; salvar sem mudança não cria novo histórico nem avança a revisão dos acessos.

`crmAccessHistory` contém autoria confirmada, data e snapshots de antes/depois. É histórico de alterações administrativas, não uma lista de logins. Somente gestores podem consultá-lo. A escrita ocorre junto da alteração e da auditoria genérica; falha reverte a transação. A auditoria genérica continua sem nome, e-mail, argumentos completos ou snapshots pessoais. Histórico dedicado tem retenção de 90 dias, Timestamp somente no adaptador Firestore, política TTL e limpeza complementar no job.

`crmAccessMeta/head` avança em alterações efetivas, reivindicações e revinculações. O backup portátil inclui convites, histórico e essa revisão, conferindo-a antes/depois junto da revisão de negócio; assim um vínculo em andamento não produz pacote sem o convite e sem o membro. Backups antigos sem essas coleções adicionais permanecem aceitos. Não executar export/restore de dados reais sem autorização.

## Atualização da sessão e do cache

A sessão recebe permissões efetivas e capacidade de gestão calculadas pelo servidor. A autorização de cada requisição usa o vínculo atual. O perfil do frontend é reconfirmado periodicamente; a lista da equipe tem cache curto de até 30 segundos, sem armazenar a decisão de autorização nesse cache. A instância que confirma uma alteração invalida seu catálogo de equipe.

Ao perder consulta/cache, o índice local e a chave de sessão são apagados e sincronizações antigas são descartadas. Consulta sem cache usa busca remota; sem consulta não entrega resultados locais. Uma resposta antiga de gravação não sobrescreve uma política mais recente da sessão. Dados administrativos/editor são limpos ao perder gestão ou fechar o diálogo. Isso não recupera informações que a pessoa já copiou anteriormente.

## Implantação e validação

A feature usa somente as portas existentes de documentos/identidade; não requer Firebase Authentication Admin, Identity Platform ou chave administrativa adicional. Não foram cadastrados e-mails reais, alteradas permissões de pessoas ou enviados convites durante a implementação. Testes novos usam bancos e identidades sintéticas, sem nuvem.

Publicar primeiro API/schema e a retenção do histórico; depois frontend. O workflow da branch `homologacao` publica somente Hosting. A compilação necessária à publicação permanece separada de testes/navegador, conforme preferência do usuário. Registrar os resultados efetivamente executados em `README.md`; não afirmar testes ou validação de login real sem execução autorizada.

## Permissões de módulos — 07/12/2026

O editor inclui acesso independente a cada módulo da home, além das permissões de ação. A navegação e a API verificam esses acessos; listas personalizadas antigas precisam selecionar explicitamente os módulos desejados. Ver [ACESSO-MODULOS.md](ACESSO-MODULOS.md) para rotas filhas, perfis, consultas compartilhadas e invalidação de caches.
