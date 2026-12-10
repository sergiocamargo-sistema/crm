# Etiquetas das solicitações — 07/12/2026

Pedido do usuário: adicionar às solicitações etiquetas como as dos cards.

`CitizenRequest.labelIds` usa os IDs do catálogo já existente de etiquetas das tarefas. Os vínculos são próprios de cada solicitação; não propagam etiquetas para suas tarefas. O campo é opcional para registros/clientes anteriores; ausência significa nenhuma etiqueta na leitura e preserva os vínculos ao editar com um cliente antigo. `[]` remove explicitamente. Criação/edição valida os IDs e elimina repetições; o mesmo conjunto em outra ordem não gera nova alteração.

O editor reutiliza `TaskLabelPickerComponent` com Signal Forms, seleção múltipla, busca e remoção dos pills. O rótulo acessível do seletor é configurável por contexto. Detalhes e listagem reutilizam `TaskLabelsComponent` e `TaskLabelChipComponent`, com nome, cor e contraste já definidos pelo design system. As mudanças de vínculo passam pelo histórico de edições com snapshots dos nomes, autoria/data/hora e reversão. Não criam atividade ou comentário na linha do tempo.

A busca textual de solicitações considera os nomes das etiquetas. O seletor de filtros usa `FilterSelectionComponent`: qualquer etiqueta selecionada corresponde, combinando por E com os outros grupos. Busca/filtro são executados no backend antes da paginação. O catálogo dos seletores/lista/detalhe é mantido pelo mesmo `TaskLabelCatalogService`. A consulta completa e a revisão continuam nas chaves de cache/cursores; renomear/recolorir etiquetas também atualiza as apresentações pelo fluxo de revisão.

`/solicitacoes/etiquetas` reutiliza a mesma tela de gestão do Kanban, com rota de retorno fornecida por input da rota. Exige `requests.access`, consulta e `catalogs.manage`; o Kanban mantém seu próprio acesso e a mesma gestão. A listagem consulta o catálogo e a configuração de cor padrão. Ao abrir Editar ou Excluir, `loadTaskLabelRequestCount` conta as solicitações vinculadas à etiqueta usando um índice sobre `value.record.labelIds`. O servidor impede a exclusão enquanto houver vínculos com tarefas, solicitações ou automações. As leituras dos catálogos e das entidades são revalidadas na transação para impedir corrida entre exclusão e atribuição.

As etiquetas de impressão de munícipes permanecem em seu fluxo próprio. Não são criadas etiquetas reais de exemplo nem executadas edições reais para demonstrar. Publicar API/schema antes do frontend; somente compilação necessária ao deploy, sem testes ou navegador por iniciativa própria.

## Atribuição administrativa em migrações autorizadas

O executor local `trello-card-worker` oferece `request-labels` com `{requestId, targetRequestId, labelIds}`. A operação acrescenta etiquetas ao conjunto atual, sem substituir vínculos existentes ou usar um rascunho antigo da solicitação. Reutiliza `CrmEngine.saveRequest`, os escopos, o commit transacional, a revisão, os recibos e o histórico de edições. Revalida administrador e permissões na transação; não cria exceções na API pública. A criação de uma etiqueta por esse executor usa a operação existente `saveTaskLabel` pelo Dispatcher, mantendo `catalogs.manage`.

Exige pedido explícito do usuário para criar a etiqueta e aplicá-la ao recorte selecionado. O operador confirma cada destino a partir do manifesto do cartão e relê as etiquetas após a gravação. Uma falha incerta conserva a mesma chave e exige reconciliação, sem recriar a solicitação. Os recibos e decisões permanecem privados, fora do Git. A etiqueta não altera a situação do atendimento, suas tarefas, datas originais, comentários ou anexos.

Compatibilidade com registros anteriores: a operação administrativa valida o vínculo pelo domínio, mas grava somente `record.labelIds` sobre o registro original. Não materializa `address: null`, reaplica normalizações ou atualiza snapshots de nomes de departamentos como efeito secundário da etiqueta. A releitura da migração compara todos os demais campos antes/depois.
