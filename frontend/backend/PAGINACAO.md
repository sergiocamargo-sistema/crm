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

## Q01/Q03 — índices de candidatos e leitura da página, 15/12/2026

A lista de munícipes separa seleção e apresentação. `citizenListIndex` aplica as mesmas regras de filtro e comparação em português sobre um DTO com apenas os campos de consulta. Fotos, redes e linhas completas são obtidas somente para os IDs da página. “Selecionar todos” e impressão percorrem os IDs sem preparar fotos de todo o conjunto. Na abertura alfabética sem filtros, usa-se diretamente o catálogo leve de ID/nome/bairro, separado por revisão, junto com categorias/departamentos globais. A ordenação por interação recente lê somente tipo/data dos contatos para selecionar os IDs, sem descrições ou conversas modernas.

`ListQueryCandidates` pré-seleciona munícipes por texto (incluindo observações/categorias editadas), categoria, bairro, departamento, situação de solicitação, nascimento ou avaliação. Cada opção dentro de um grupo permanece uma alternativa; grupos distintos continuam combinados pelo domínio, inclusive exclusões, idade exata e setores subordinados. As facetas globais não são obtidas do subconjunto filtrado. A lista sempre revalida época/revisão entre a seleção e a leitura da página.

Para solicitações, o caminho cronológico já existente permanece para as combinações simples. Demais buscas selecionam candidatos por texto, múltiplas etiquetas, departamentos, situação ou endereço, antes de carregar seus comentários e vínculos. A busca por texto reúne candidatos do registro, comentários filhos/inline, munícipes, departamentos (inclusive nomes de ancestrais) e etiquetas. Os termos completos e os filtros finais são avaliados pelo mesmo domínio; `total` continua sendo a quantidade geral, e `matchedTotal` a quantidade filtrada. Uma correspondência aproximada no índice não é enviada sem essa confirmação.

Os campos `listQueryVersion`, `listQueryKind`, `listQueryKeys`, `listQueryOverflow` e auxiliares de nascimento/avaliação ficam fora de `value`. Cada documento gera seu próprio índice no mesmo write do adaptador; nome de terceiro não é copiado para o índice de uma solicitação. Isso dispensa fan-out de atualizações ao renomear pessoa/departamento/etiqueta: a consulta relaciona os candidatos atuais dentro do snapshot. O codec remove os campos auxiliares antes de executar o domínio. O adaptador em memória acompanha essa semântica.

As chaves são hashes de trechos de 1–3 caracteres, com no máximo 4 mil valores por documento. Textos maiores que 20 mil unidades ou acima do orçamento de bytes usam overflow e permanecem candidatos, para não ocultar comentários/observações extensos. Essa é uma pré-seleção, não um mecanismo externo de texto integral. Não há envio de dados a outro serviço.

A seleção derivada só é usada quando a cobertura versionada de `crmRecords` está completa. Índice composto ainda em construção, importador antigo sem os campos novos ou cobertura incompleta mantêm a consulta compatível. A ferramenta `backend/scripts/backfill-performance-indexes.mjs` foi ampliada para todos os registros, com precondição `lastUpdateTime`, páginas de 200, até três passagens e limite de 80 writes/s. Ela altera somente campos auxiliares, sem regravar `value`, revisão, autoria ou histórico. Não imprimir conteúdo de registros nas saídas administrativas.

Limites: o catálogo frio de nomes/bairros ainda é uma varredura leve para preservar `localeCompare('pt-BR')` e as facetas globais; não há chave de colação persistida. Consultas amplas, exclusões isoladas, faixas abertas de idade e documentos em overflow podem avaliar muitos candidatos. Não se promete custo constante nem latência de um segundo. A contagem filtrada exata ainda exige avaliar os candidatos. Consultas de relações usam lotes de até 25 IDs; o limite de concorrência da seleção é oito. Não houve testes, navegador ou medição funcional; executar somente compilação necessária ao deploy nesta tarefa.

Publicação e preenchimento em 15/12/2026: `crmApi` compilada e publicada, e definições de índices implantadas. O backfill concluiu em uma passagem: 22.437 registros não vazios examinados, três documentos já atuais, 22.442 documentos atualizados (incluindo marcadores de grupos vazios), zero conflitos, falhas, formatos não suportados ou obsoletos. A contagem administrativa de acompanhamento tinha 22.445 documentos no total. Não houve alteração de `value`, autenticação, permissões ou revisão de negócio. O tempo de construção dos índices é gerenciado pelo Firestore; o leitor mantém fallback enquanto algum índice composto estiver indisponível. Nenhuma chamada funcional, teste, navegador ou medição de latência foi executada.

## Filtro por quantidade e período de interações — 15/12/2026

`CitizenListQuery.interactions` é opcional para preservar clientes antigos. Inclui `operator` (`greater`, `less`, `equal`), `count` (inteiro não negativo em texto), `period` (`all`, `3-months`, `1-year`, `2-years`, `3-years`, `custom`), `from` e `until` (datas ISO). Comparações maior/menor são estritas. Número vazio e período geral desativam o filtro; somente período selecionado exige pelo menos uma interação. Zero é uma quantidade válida, inclusive para encontrar quem não teve interações no intervalo.

São contados os contatos do próprio munícipe (`crm.contacts.{id}` ou array inline legado), incluindo conversas e contatos registrados por solicitações vinculadas ao cidadão. Entradas do tipo `request` não contam; mensagens, comentários, tarefas, agendamentos e meros vínculos de ciência não contam separadamente. Contatos históricos de solicitações sem titular não são transferidos para um munícipe por este filtro.

Os períodos relativos começam na data de três/doze/vinte e quatro/trinta e seis meses antes de hoje, com ajuste para o último dia válido do mês; incluem o dia inicial e hoje no fuso America/Sao_Paulo. Personalizado exige início e fim válidos, incluindo os dois dias. O domínio reaproveita `reportDayWindow` para calcular os limites uma vez por consulta, comparando os instantes sem formatar cada interação. Datas de ocorrência inválidas são ignoradas. A virada do dia integra a chave de cursor/cache existente.

A consulta filtrada projeta tipos/datas de contatos dos candidatos no snapshot. Não lê corpos modernos de mensagens/anexos nem transporta datas de interação na linha da listagem. Arrays inline legados ainda exigem leitura do array no servidor. Quando nenhum outro índice restringe candidatos, a descoberta conta contatos do acervo; não há contador materializado nem promessa de consulta sublinear. Filtro inativo mantém a seleção alfabética leve e não adiciona leitura geral de contatos.

A quantidade é filtrada no domínio antes de selecionar IDs/paginar. Selecionar todos e preparar etiquetas usam a mesma consulta. Campos inválidos suspendem o envio da listagem e têm aviso no filtro. Catálogo dos períodos vem da API; controles de data reutilizam BrazilianDateFieldComponent. O contador de filtros considera quantidade preenchida e período diferente de geral; Limpar filtros restaura ambos, preservando busca e ordenação. Não há migração, nova coleção ou índice novo. Apenas compilações de publicação; validação funcional pelo usuário.
