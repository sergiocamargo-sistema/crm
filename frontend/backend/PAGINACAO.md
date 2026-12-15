# Listagens, busca e caches — 07/12/2026

Solicitações e munícipes usam páginas de 40 registros; a busca compartilhada do cabeçalho e dos seletores usa 20. `PageLoaderComponent` acrescenta páginas ao aproximar o rodapé da área visível, inclusive dentro da busca, e mantém um botão para teclado e ausência de `IntersectionObserver`. Não há limite visual de seis resultados. Erro na continuação preserva os itens já carregados e oferece repetição, sem repetir chamadas automaticamente em um laço de falha.

## Contratos

As consultas autenticadas novas são `loadCitizenListPage(query,page,selectedIdBatches)`, `loadRequestListPage(query,page)`, `searchCitizenPage(query,page,excludedIds)` e `loadCitizenListIds(query,page)`. Exigem `records.read`. A API pública conserva Google, vínculo ativo, App Check, cotas e auditoria. Os contratos anteriores continuam para compatibilidade administrativa; o frontend usa os contratos paginados.

`page` contém `cursor:null` para início e `limit` de 1 a 200. A resposta contém `items`, `matchedTotal`, `nextCursor`, `epoch` e `revision`. As listagens conservam também `total` do cadastro geral; munícipes mantêm catálogos independentes dos filtros e `matchingSelectedIds`. O cabeçalho mostra o total geral e o contador da lista mostra carregados/total correspondente aos critérios.

O cursor contém apenas época, revisão, hash de consulta/ator/permissões/dia e ID do último item. Não contém fichas, observações ou o estado do workspace. A ordenação usa ID como desempate. Continuação de outra consulta, época ou revisão retorna `PAGE_EXPIRED` (409): o frontend invalida as páginas e começa novamente. Logout, troca de usuário, permissões, filtros, ordenação e virada do dia descartam respostas antigas. Requisições de continuação não se sobrepõem.

Filtros, totais, ordenação e buscas são calculados pelo backend. Excluir IDs no seletor ocorre antes da paginação, permitindo continuar mesmo que muitos registros estejam vinculados. A busca global permanece por nome, bairro e telefones; a busca da listagem mantém seus campos próprios. A de solicitações também considera comentários. Nenhum desses fluxos depende de baixar o cadastro completo no navegador.

## Solicitações

A listagem e a busca por texto usam a mesma paginação por cursor de 40 itens. Cada linha traz os IDs das etiquetas vinculadas. A lista, a ficha e o editor usam a consulta separada `listTaskLabels` pelo serviço compartilhado, com cache por ator, permissões e revisão. As descrições, os comentários e os nomes das etiquetas continuam disponíveis para a busca por texto. O catálogo para selecionar departamentos é carregado ao abrir os filtros. O servidor aplica os filtros antes de recortar a página. Ao fechar os filtros após alterá-los, a tela retorna ao início dos resultados e retoma o carregamento automático pelo rodapé.

Na listagem sem filtros, o Firestore usa os índices compostos de `requestCreatedAtMs` e da chave da solicitação para entregar a página na ordem pedida. Uma leitura adicional identifica quando há próxima página. O total vem de uma contagem agregada; revisão, contagem e dados da página usam a mesma visão consistente do banco. Quando o índice ainda não cobre todos os registros, a API mantém a leitura anterior, que ordena a projeção de IDs e datas. As consultas com filtros ou texto continuam avaliando os critérios antes de recortar a página.

O adaptador deriva `requestCreatedAtMs` da data de abertura ao gravar uma solicitação. O campo é interno ao Firestore. A ativação inclui publicar os dois índices, aguardar o estado `READY` e preencher o campo nos registros anteriores. A atualização retroativa usa a versão de cada documento como precondição e preserva o conteúdo e a revisão do CRM. Datas ou IDs legados que não garantam a mesma ordenação mantêm a leitura de compatibilidade. A confirmação periódica da sessão também informa a versão do workspace.

Para retomar o preenchimento, execute `node backend/scripts/backfill-request-page-index.mjs --project PROJETO --apply` a partir de `frontend/`, com ADC de administração do projeto. Use `--dry-run` para obter as contagens sem gravação. O comando pode ser repetido e só atualiza metadados de ordenação que estiverem ausentes ou divergentes.

## Caches

O navegador usa `QueryPageCache`: somente memória, validade de 30 segundos, até 24 respostas e 2 MiB estimados, incluindo as chaves. A chave inclui operação, critérios, cursor e parâmetros; o escopo inclui ator autenticado, permissões e revisão de `DataConnection`. Requisições iguais em andamento são compartilhadas. Troca de escopo limpa páginas e pendências; uma resposta de geração anterior não é recolocada no cache. Erros não são cacheados. Reabrir uma lista ou busca após a validade renova a primeira página, inclusive URLs temporárias de fotos.

A cópia completa de pesquisa em IndexedDB v1/v2 deixa de ser usada. O cliente tenta limpar os bancos do usuário e a chave antiga ao entrar/sair; outra aba pode bloquear a remoção física, mas o novo fluxo não reutiliza esse índice. Não há download integral, sincronização de índice pessoal em segundo plano ou gravação offline neste fluxo. `syncCitizenSearch` permanece somente para compatibilidade de clientes anteriores.

No servidor, `PagedQueries` mantém até oito entradas/12 MiB por instância por 30 segundos, vinculadas ao ator, permissões e época/revisão. Fontes de consulta e resultados compartilham esse limite. Consultas simultâneas iguais compartilham o carregamento. A versão do banco é lida antes de consultar o cache, e revisões anteriores são descartadas. Somente a página escolhida passa pela hidratação de arquivos; não são assinadas fotos de todos os resultados.

Os filtros combinados, facetas e buscas por trechos ainda exigem avaliar o conjunto correspondente no servidor, pois o modelo atual não possui índice de texto integral. Fontes consistentes são reutilizadas entre critérios na mesma revisão; a busca global usa somente a projeção mínima, lida em páginas internas de 200. Entradas acima do limite não são retidas no cache.

## Seleção e impressão

Seleção acumula entre buscas. O backend informa quais IDs já selecionados ainda correspondem à consulta, sem confundir itens ainda não carregados com pessoas fora da busca. As chaves dos campos de seleção são preparadas antes de usá-las no formulário.

Selecionar todos ou imprimir todos percorre explicitamente `loadCitizenListIds` em páginas de 200, sem baixar fichas ou limitar a ação aos 40 registros visíveis. Nenhuma seleção é aplicada ou impressão iniciada antes de completar a consulta. Mudança de filtro, sessão, dia ou revisão durante essa preparação interrompe o resultado; erro mantém o diálogo aberto. A impressão continua preparando os destinatários pelo fluxo existente em lotes de até 200. Cancelar a seleção durante a preparação descarta a resposta pendente.

## Publicação e validação

Somente compilações necessárias à publicação são autorizadas nesta tarefa. O sucesso do build/deploy não equivale a validação funcional. Testes, navegação, login e verificações de páginas continuam a cargo do usuário, conforme sua preferência registrada.

Publicação concluída em 07/12/2026: a API `crm:crmApi` foi compilada pelo predeploy e atualizada em `southamerica-east1`. O frontend do commit `fa0d0d9` foi compilado e publicado no Hosting de homologação pela [execução 47846389222](https://github.com/sergiocamargo-sistema/crm/actions/runs/47846389222), concluída com sucesso. Não houve execução de testes, navegador, consultas autenticadas de validação ou requisições de verificação a páginas. A `main` e o GitHub Pages permaneceram preservados.


## Ampliação dos filtros indexados — 14/12/2026

A paginação por índice de criação também atende situação e até uma etiqueta, isoladas ou combinadas, quando não há texto, endereço ou filtros de departamento. Os filtros são aplicados no banco antes do limite; matchedTotal corresponde aos resultados filtrados e total mantém a quantidade geral. O cursor conserva consulta, época, revisão e desempate por ID. A cobertura do índice de datas é conferida no mesmo snapshot. Índice composto ainda em construção ou cobertura incompleta usa o caminho de consulta anterior, preservando os resultados. Múltiplas etiquetas, departamentos/endereço e busca textual permanecem nesse caminho anterior.
