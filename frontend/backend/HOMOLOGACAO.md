# Publicação da homologação

Pedido autorizado em 27/11/2026: publicar a branch `homologacao` em endereço próprio, com atualização pelo GitHub. Essa autorização substitui a restrição anterior de não reativar outro site Firebase para este ambiente. Produção permanece na `main` e no workflow existente do GitHub Pages.

## Endereços e dados

- Principal: <https://sergio-6ceff-homologacao.web.app>.
- Alternativo do mesmo site: <https://sergio-6ceff-homologacao.firebaseapp.com>.
- Projeto Firebase: `sergio-6ceff`; site já existente reaproveitado: `sergio-6ceff-homologacao`.
- API: `https://southamerica-east1-sergio-6ceff.cloudfunctions.net/crmApi`.

Esse frontend usa o backend e o banco existentes do projeto, com persistência real. Não é outro banco nem um sandbox descartável. O site antigo da main continua com sua configuração própria. Não importar dados fictícios ou reais automaticamente durante o deploy.

## Publicação automática

Workflow: `.github/workflows/deploy-homologacao.yml`, na raiz do repositório. Cada push para `homologacao` executa instalação pelo lockfile, prepara Firebase CLI 15.31.0, autentica com identidade temporária e publica **somente** `hosting:homologacao`. Não publica Functions, regras, índices ou GitHub Pages. O grupo de concorrência serializa publicações desse ambiente.

O predeploy do Hosting executa `npm run build:homologacao`: exige a branch correta, compila Angular em produção com base `/`, confere o diretório do artefato e gera `deployment.json` com branch, commit e data. Esse arquivo contém somente metadados públicos do build, sem credenciais. A publicação envia apenas `frontend/dist/gabinete-web/browser`, nunca a raiz do repositório ou documentação de trabalho.

O Hosting usa rewrite para `index.html` em rotas Angular. Os headers exigem revalidação de cache, desabilitam sniffing/embedding e pedem aos mecanismos de busca para não indexar o ambiente. O build de Pages com base `/crm/` continua no script separado já existente.

## Identidade do GitHub

- Conta de serviço: `crm-hosting-homologacao@sergio-6ceff.iam.gserviceaccount.com`.
- Pool: `projects/364283541545/locations/global/workloadIdentityPools/crm-homologacao-20261127`.
- Provedor OIDC: `github`, issuer `https://token.actions.githubusercontent.com`.
- Repositório GitHub ID `1469435054`, proprietário ID `360410584`.
- Trust restrito a `refs/heads/homologacao`, evento `push`, arquivo `.github/workflows/deploy-homologacao.yml` dessa mesma branch e environment `homologacao`.
- Subject OIDC observado: `repo:sergiocamargo-sistema@360410584/crm@1469435054:environment:homologacao`. Esse repositório usa o formato com IDs imutáveis do GitHub; não substituir pelo formato legado sem os IDs. O workflow registra apenas esses identificadores públicos para diagnóstico, nunca o token.
- A conta recebe `roles/firebasehosting.admin` e `roles/serviceusage.serviceUsageConsumer` no projeto; não recebe permissões de dados/Functions ou a identidade de execução do backend. O papel de Hosting é no projeto, não uma garantia de escopo por site; o workflow fixa o target permitido.
- A identidade federada do repositório recebe `roles/iam.workloadIdentityUser` somente sobre essa conta de serviço. Não criar chave JSON, token pessoal, secret Firebase ou alterar a conta global desta máquina.

As actions estão fixadas por commit. `actions/checkout` não persiste credenciais. `gha-creds-*.json` fica ignorado; a credencial temporária criada pela action não entra no artefato publicado. Ao trocar a branch, caminho do workflow, environment, repositório ou proprietário, revisar explicitamente as condições de confiança; não afrouxá-las para aceitar qualquer job.

## Login e API

Os dois domínios foram incluídos na lista autorizada do Firebase Authentication, nos domínios da chave reCAPTCHA Enterprise já usada pelo App Check e na lista CORS exata da API. O App ID e as verificações permanecem os mesmos. Atualizar a lista CORS exige publicar a API separadamente; não dar permissão de Functions à conta de deploy do frontend para isso.

O acesso continua por login Google de conta autorizada. MFA está adiado por decisão do usuário, e não foi ativado neste deploy. Não desabilitar App Check para resolver um problema de login. Domínios autorizados não concedem acesso a uma conta sem vínculo ativo.

## Operação e validação

Para publicar manualmente, com a conta administradora já conectada ao Firebase CLI, a partir de `frontend/` e na branch `homologacao`:

```sh
firebase deploy --only hosting:homologacao --project sergio-6ceff --account comunicacaosergiocamargo@gmail.com --non-interactive
```

O predeploy compila o frontend. Não reutilizar sem recompilar um artefato feito para Pages, que tem outra base. Alterações de API, banco e regras seguem o procedimento próprio do backend e não são publicadas por esse workflow.

O usuário dispensou verificações do site e assumiu a validação nesta tarefa. Executar somente a compilação necessária ao deploy; não executar testes, probes HTTP de páginas/rotas/login ou navegador por iniciativa própria. O sucesso do deploy confirma publicação do artefato, não valida login real, pontuação reCAPTCHA, telas ou CRUD. Registrar resultado operacional em `README.md`.

## Publicação confirmada — 27/11/2026

[Execução 46061629599](https://github.com/sergiocamargo-sistema/crm/actions/runs/46061629599) concluída com sucesso, commit `c0f86e1`. Compilação de produção e deploy somente de Hosting concluídos pelo GitHub, com autenticação federada. A API recebeu antes a atualização dos dois origins de homologação; Auth e reCAPTCHA receberam os dois domínios. Não houve testes da aplicação, requisições HTTP a páginas/rotas/login ou navegador; a validação foi deixada com o usuário. Publicações seguintes da branch usam o mesmo workflow. O commit posterior somente de registro operacional usa `[skip ci]` para não repetir o mesmo build por mudança de documentação.

A condição OIDC usa o subject imutável observado no job, conforme a [referência do GitHub](https://docs.github.com/en/actions/reference/security/oidc). Não reintroduzir a comparação com o subject legado sem IDs.

## Correção do retorno do login no Safari — 15/12/2026

Relato: após Entrar com Google, o iPhone exibe no helper Firebase a mensagem de estado inicial ausente. O código usa `signInWithPopup`, e o helper estava em `sergio-6ceff.firebaseapp.com`, diferente dos dois hosts da homologação. Isso é uma causa compatível com particionamento/perda de armazenamento; não houve reprodução em navegador ou validação funcional nesta tarefa.

A correção preparada seleciona `authDomain` igual ao hostname **somente** para os dois hosts exatos da homologação. Pages, localhost e outros hosts conservam a configuração anterior. Projeto, App ID, Google, App Check e autorização da API permanecem os mesmos. O SDK já inicializado é usado para abrir o popup sem aguardar novamente no caminho normal do clique. Uma checagem de sessionStorage grava/remove somente uma chave efêmera própria e informa erro recuperável caso o armazenamento esteja bloqueado; não limpa a sessão Firebase.

Antes de ativar esta configuração, o cliente OAuth Google existente precisa autorizar os callbacks abaixo, preservando os atuais:

- `https://sergio-6ceff-homologacao.web.app/__/auth/handler`
- `https://sergio-6ceff-homologacao.firebaseapp.com/__/auth/handler`

Console: <https://console.cloud.google.com/auth/clients?project=sergio-6ceff>. Cliente Google habilitado confirmado por consulta administrativa, ID público `364283541545-idhin36229a0pcomaregdb495i4qtt78.apps.googleusercontent.com`. Os dois domínios já constam da lista autorizada no Firebase Auth. A API de configuração de clientes OAuth respondeu 403; os URIs não foram alterados por esta sessão. Em 15/12/2026, após localizar o cliente Web no Console, o usuário confirmou que adicionou os dois callbacks e salvou. Essa confirmação permite publicar a troca de domínio. A sessão não conseguiu reler os callbacks pela API; a fonte do cadastro é a confirmação do usuário.

Referência: <https://firebase.google.com/docs/auth/web/redirect-best-practices>. Compilação não comprova login real no Safari. O usuário realiza a validação funcional. Não houve criação de acessos ou alteração do provedor Google.

A compilação de produção da correção preparada concluiu em 15/12/2026, somente com o aviso CommonJS já existente de pako/pdf-lib. A alteração foi mantida localmente enquanto o cadastro dos callbacks estava pendente. Após a confirmação do usuário, a publicação de Hosting foi iniciada. Não foram executados testes, navegador ou login real; a validação funcional permanece com o usuário.

Hosting de homologação publicado com sucesso em 15/12/2026, após nova compilação de predeploy. Nenhuma publicação de Functions, regras ou índices foi necessária. A validação do retorno Google no iPhone/iPad continua pendente com o usuário; não foi afirmada reprodução ou sucesso de login real.

## Navegação após publicação — 15/12/2026

O usuário informou que o atalho Adicionar munícipe fecha a busca, mas permanece na tela anterior. O fechamento em NavigationStart indica que a navegação começou; sem captura do erro no navegador, a causa exata não foi confirmada. Uma aba antiga tentando importar um chunk substituído pelo deploy é hipótese compatível.

O atalho agora inicia a navegação explicitamente em clique primário e mantém href com a base correta para nova aba/modificadores. O Router continua responsável por guardas e fechamento da busca. Na própria rota de cadastro, o atalho apenas fecha a busca.

O handler de NavigationError usa NavigationRecoveryService. Erros reconhecidos de importação dinâmica podem recarregar o destino uma vez por minuto, com controle em sessionStorage e conferência da mesma origem. Sem armazenamento, offline, falha repetida ou erro diferente, apresenta o ToastComponent compartilhado. Cancelamento por guarda não provoca recarga. Nenhum dado de negócio ou permissão é alterado. Abas executando a versão anterior precisam ser atualizadas uma vez para receber essa proteção. Compilação e deploy Hosting concluídos; validação funcional pelo usuário, sem testes ou navegador.
