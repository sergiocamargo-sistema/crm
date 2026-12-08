# Etiquetas das solicitações — 07/12/2026

Pedido do usuário: adicionar às solicitações etiquetas como as dos cards.

`CitizenRequest.labelIds` usa os IDs do catálogo já existente de etiquetas das tarefas. Os vínculos são próprios de cada solicitação; não propagam etiquetas para suas tarefas. O campo é opcional para registros/clientes anteriores; ausência significa nenhuma etiqueta na leitura e preserva os vínculos ao editar com um cliente antigo. `[]` remove explicitamente. Criação/edição valida os IDs e elimina repetições; o mesmo conjunto em outra ordem não gera nova alteração.

O editor reutiliza `TaskLabelPickerComponent` com Signal Forms, seleção múltipla, busca e remoção dos pills. O rótulo acessível do seletor é configurável por contexto. Detalhes e listagem reutilizam `TaskLabelsComponent` e `TaskLabelChipComponent`, com nome, cor e contraste já definidos pelo design system. As mudanças de vínculo passam pelo histórico de edições com snapshots dos nomes, autoria/data/hora e reversão. Não criam atividade ou comentário na linha do tempo.

A busca textual de solicitações considera os nomes das etiquetas. O seletor de filtros usa `FilterSelectionComponent`: qualquer etiqueta selecionada corresponde, combinando por E com os outros grupos. Busca/filtro são executados no backend antes da paginação. O catálogo dos seletores/lista/detalhe é mantido pelo mesmo `TaskLabelCatalogService`. A consulta completa e a revisão continuam nas chaves de cache/cursores; renomear/recolorir etiquetas também atualiza as apresentações pelo fluxo de revisão.

`/solicitacoes/etiquetas` reutiliza a mesma tela de gestão do Kanban, com rota de retorno fornecida por input da rota. Exige `requests.access`, consulta e `catalogs.manage`; o Kanban mantém seu próprio acesso e a mesma gestão. Criar/editar/excluir etiquetas continua sendo administração do catálogo. O contador mostra tarefas e solicitações vinculadas; a exclusão é impedida no backend enquanto houver vínculo com tarefas, solicitações ou automações. As leituras dos catálogos e entidades são revalidadas na transação para impedir corrida entre exclusão e atribuição.

As etiquetas de impressão de munícipes permanecem em seu fluxo próprio. Não são criadas etiquetas reais de exemplo nem executadas edições reais para demonstrar. Publicar API/schema antes do frontend; somente compilação necessária ao deploy, sem testes ou navegador por iniciativa própria.
