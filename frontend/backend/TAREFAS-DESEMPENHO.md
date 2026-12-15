# Carregamento de Tarefas — 14/12/2026

O usuário relatou cerca de 30 segundos para abrir o quadro com uma tarefa e pediu meta de um segundo. A inspeção do código encontrou trabalho que crescia com todas as solicitações do acervo, mesmo quando elas não tinham tarefas.

## Leitura do backend

`loadKanbanWorkspace` usava `loadBoard`: lia todas as solicitações completas, todas as fichas dos respectivos munícipes, metadata e filhos de tarefas/comentários/anexos de cada solicitação, além dos comentários/anexos de tarefas independentes. O encoder já preservava `tasks: []` na metadata das solicitações sem tarefas, mas essa informação não era usada para evitar as consultas filhas.

O quadro agora usa `loadKanbanBoard`, retornando somente tarefas, etiquetas, colunas e ordem. Seu recorte exclusivo de consulta, `loadKanbanRead`, faz:

- A descoberta de solicitações com tarefas projeta apenas departamento e tarefas na metadata. `tasks: []` elimina a consulta de filhos de solicitações sem tarefas. Um campo ausente significa que o encoder desmembrou a coleção não vazia.
- Apenas solicitações com tarefas carregam os campos usados em `TaskRequestChoice`: ID, título, protocolo, departamento e identificação do solicitante.
- A metadata dessas solicitações é consultada novamente para incluir comentários/anexos embutidos antigos, sem reutilizar indevidamente a projeção inicial.
- Somente solicitações que possuem tarefas carregam seus filhos. Comentários e anexos desmembrados usam o filtro por `taskId`, com o índice existente de `value.taskId` e `group`.
- Tarefas independentes carregam somente os seus próprios grupos de comentários/anexos.
- Munícipes são lidos em lote com projeção de ID/nome, sem carregar ficha, fotos, contatos ou linha do tempo.
- Histórico e catálogo completo de solicitações não participam do carregamento inicial do quadro. Ordem, etiquetas e colunas permanecem presentes.

`listTaskRequestChoices`, usado pelo editor, lê separadamente o catálogo completo com os campos leves de solicitação, departamento e ID/nome do solicitante. Não carrega tarefas, comentários, anexos ou histórico. `loadKanbanWorkspace` conserva o formato anterior para o relatório: usa a mesma leitura seletiva de tarefas, acrescentando o catálogo e todo o histórico.

A origem das tarefas, os contadores, a primeira foto de capa e as opções de vínculo com solicitação não mudam. O domínio reaproveita a mesma projeção. Outros consumidores de `loadBoard`, os recortes de mutação e seus registros integrais permanecem separados, para que um documento parcial de consulta nunca seja persistido.

As consultas continuam dentro do snapshot consistente de `WorkspaceRepository`, mantendo revisão, permissões, App Check, cotas e auditoria existentes. As duas novas operações exigem `records.read` e acesso ao módulo Tarefas. Não há migração, backfill, índice novo, acesso direto do navegador ao Firestore ou alteração de registros reais.

## Carregamento do frontend

O serviço do quadro chama `loadKanbanBoard`; `KanbanStore` recebe somente a projeção do quadro. O conteúdo do editor é montado ao abri-lo e desmontado ao fechar ou navegar, evitando a consulta de referências de texto e os detalhes de cartões em um diálogo oculto. O catálogo completo de solicitações é carregado apenas durante a edição. O vínculo atual continua visível enquanto esse catálogo carrega ou apresenta erro.

Departamentos são carregados ao abrir os filtros; somente um filtro de departamento ativo depende dessa consulta para calcular resultados. Esperas e erros continuam visíveis no local correspondente, sem mascarar carregamento como lista vazia.

`QueryPageCache` reutiliza as leituras do quadro, catálogo de solicitações, departamentos, workspace legado e colaboração de tarefa. Consultas iguais em andamento compartilham a promessa. O cache existente permanece somente em memória, por até 30 segundos, com os mesmos limites de 24 entradas/2 MiB e invalidação por ator, permissões e revisão. Gravações não são cacheadas. Três seções de um cartão passam a compartilhar uma consulta de colaboração em vez de repetir a mesma chamada.

## Limites da meta

O carregamento deixa de fazer consultas filhas para cada solicitação sem tarefa. A descoberta ainda lê metadata leve do acervo; o catálogo do editor e o histórico do relatório ainda crescem com seus conjuntos. Latência de rede, verificação de identidade e partida da instância também influenciam o tempo total. A alteração não comprova, sozinha, um teto de um segundo em todos os acessos.

A validação funcional e temporal permanece com o usuário. Somente as compilações necessárias à publicação foram autorizadas; não executar testes, benchmark, navegador ou consultas autenticadas de demonstração por iniciativa própria.

## Arraste incremental — 15/12/2026

O movimento já usava `positionKanbanTask`, mas a invalidação global após o POST refazia `loadKanbanBoard`. Como o quadro dependia da leitura para atualizar a posição e ocultava seu conteúdo durante o carregamento, um arraste esperava uma nova leitura completa.

O serviço agora mantém prévias imediatas na store e serializa as gravações, sem bloquear novos gestos. A resposta contém somente tarefas alteradas/criadas, resumo do vínculo, as duas ordens e a versão confirmada. A confirmação substitui a prévia; uma falha remove a prévia e reconcilia o quadro. Histórico, tarefas sucessoras de automação, auditoria e idempotência continuam no mesmo fluxo de domínio e commit.

A leitura ativa do quadro acompanha o tópico `kanban`; a consulta ao cache fica fora do rastreamento de dependências do effect. O POST invalida os consumidores de tarefas/solicitações e o cache, mas a store do quadro recebe o delta sem consultar novamente o quadro. Retomar a tela usa a chave de cache invalidada. Mudança de sessão descarta prévias do ator anterior.

O frontend envia a versão do quadro. O servidor sinaliza reconciliação se houver revisão externa desde essa versão, inclusive entre snapshot e commit; nesse caso uma leitura completa é necessária para incorporar alterações de outros usuários. Falhas, compatibilidade com API antiga e uma leitura concorrente também podem exigir reconciliação. No movimento normal sobre o quadro atual, há um POST e aplicação do delta, sem recarga do quadro.

O recorte de gravação descobre apenas solicitações que têm tarefas, usando a projeção já existente. Ainda lê as tarefas para validar a ordem global; carrega o alvo integralmente para preservar dados, histórico e automações. Não é uma escrita direta de campo que dispense as regras de negócio.

Somente compilação de publicação; validação de arraste real e latência permanecem com o usuário.
