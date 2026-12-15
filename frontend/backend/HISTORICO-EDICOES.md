# Histórico de edições — 07/12/2026

O usuário esclareceu o escopo: a linha do tempo é de atendimentos, comentários e outras ações; o histórico é das alterações feitas ao editar os dados de um munícipe ou de uma solicitação. **Não registrar ações da linha do tempo neste histórico e não gerar comentários ou resumos técnicos na linha do tempo ao editar dados.**

## Escopo e interface

As fichas exibem o mesmo `RecordHistoryComponent`, em seção própria “Histórico de edições”. Cada gravação com mudança efetiva mostra autor verificado, data/hora com segundos e os valores anteriores/posteriores. Isso inclui inclusões e remoções de campos/itens feitas dentro de uma edição, como telefone, foto ou endereço. Edições rápidas dos dados cadastrais (observações, avaliação, categorias, departamento e padrão) também são dados do cadastro, não atividades de atendimento. O cadastro inicial de pessoa/solicitação não é uma edição.

Comentários, atendimentos, conversas, ciências, anexos do atendimento, criação/movimentação/conclusão de tarefas e disparos de automação continuam no fluxo existente da linha do tempo. Não fazem parte dos eventos deste histórico. Uma edição da solicitação pertence ao histórico dessa solicitação; não é espelhada como edição do cadastro do solicitante. Resumos automáticos gerados por novas edições de dados deixam de ser acrescentados a `RequestExtras.changes`; os registros antigos permanecem preservados.

Operações de edição enumeradas em `record-history-capture.ts`: `updateCitizen`, `saveObservations`, `saveCabinetRating`, `addCategory`, `removeCategory`, `saveRequest` apenas com solicitação existente, `assignRequestDepartment`, `createAndAssignDepartment` e `assignRequestPattern`. Reversões válidas geram novo evento da mesma categoria. Somente alterações dos registros próprios (`crm.citizens`, `crm.profileEdits`, `crm.requests`, `crm.requestExtras`) são reversíveis por este fluxo. Cadastros auxiliares compartilhados eventualmente criados durante uma edição são preservados.

## Persistência e leitura

`WorkspaceRepository.commit` grava os eventos na mesma transação dos dados, revisão, journal, recibo e auditoria. Falha na gravação do histórico reverte a operação inteira. Salvar sem alteração visível não cria evento; edições derivadas de `profileEdits` são comparadas pelo cadastro efetivo para não mostrar duas versões contraditórias do mesmo campo. Nomes, datas, identificadores de ator e valores vêm exclusivamente do servidor e de estados já persistidos, não de autoria/data fornecidas pelo cliente para o histórico.

Coleções privadas: `crmRecordHistoryEvents` (evento), `crmRecordHistoryPatches` (antes/depois fragmentados), `crmRecordHistory` (índice por registro) e `crmRecordHistoryHeads` (revisão/contagem). Não possuem TTL nem operação de exclusão na API. O pacote de backup inclui as quatro coleções; pacotes antigos continuam aceitos. Não há migração ou fabricação de edições anteriores: os registros antigos não guardavam todas as versões necessárias para reversão.

`loadRecordHistory` e `loadRecordHistoryChanges` são consultas paginadas. O índice usa prefixo SHA-256 do tipo/ID e ordenação pelo ID do documento, sem novos índices compostos. O cursor é vinculado a ator, permissões, registro, época e revisão; alteração de base exige reinício pelo fluxo `PAGE_EXPIRED`. Cliente reutiliza `PagedReadStore`, spinner e `PageLoaderComponent`, com stores independentes por instância e descarte ao trocar registro ou permissões. Valores são exibidos como texto, sem executar HTML ou abrir URLs de arquivos armazenadas nos snapshots.

## Reversão

`revertRecordHistory` exige `records.revert`, `records.write`, acesso ao módulo e as permissões da edição original. Administrador herda a nova permissão; Membro e listas personalizadas precisam de concessão explícita. Nenhum acesso real foi alterado para demonstrar o recurso. O modal compartilhado mostra antes/depois e pede confirmação; falha mantém a seleção e apresenta a causa. Sucesso fecha pelo `closeAfterSuccess` e usa o toast existente.

A reversão é uma nova gravação idempotente, com autoria/data atuais e referência ao evento revertido. O evento original permanece íntegro; é possível reverter uma reversão. O servidor aplica apenas o inverso das folhas alteradas e conserva os demais campos. Listas sem IDs estáveis são uma unidade; se mudaram depois, a reversão é bloqueada para não trocar itens por posição. Dados posteriores nos mesmos campos, vínculos indisponíveis ou duplicidade de munícipe também bloqueiam com explicação. As regras atuais do cadastro e os vínculos são revalidados antes do commit; identidade/permissões e concorrência são novamente verificadas na transação.

A reversão não recria/remove pessoas ou solicitações, não modifica ações da linha do tempo, não reexecuta automações e não altera o histórico de horas. Arquivos antigos permanecem no armazenamento privado para que fotos removidas por uma edição possam ser restauradas; referências são conferidas de novo no commit. Respostas incertas usam o mesmo recibo, sem duplicar reversões.

## Publicação

API/schema e backup são publicados antes do frontend. A implementação não autoriza reverter edições reais para demonstrar. Validação funcional é do usuário: somente compilação necessária ao deploy, sem testes, navegador ou smoke checks por iniciativa própria.

## Correção do contrato HTTP — 15/12/2026

Usuário relatou dados editados corretamente, mas ausência do histórico; o print mostrou “Confira os dados enviados”. A inspeção identificou que `RecordHistoryOperations` fazia parte de BackendApi e das permissões/dispatcher, mas não estava na lista de interfaces lidas por `generate-contract.mjs`. Portanto, `loadRecordHistory`, `loadRecordHistoryChanges` e `revertRecordHistory` estavam ausentes de ConcreteInvocation e do schema público; o transporte rejeitava suas chamadas com INVALID_INPUT antes de executar a leitura.

O gerador inclui o contrato de histórico e importa RecordHistorySubject. O artefato gerado contém uma restrição de tipos que exige cobertura de todas as chaves de BackendApi; operação omitida passa a causar erro na compilação necessária ao deploy. Schema gerado não deve ser editado manualmente. A gravação transacional dos eventos existentes não foi substituída, migrada ou reconstruída; a correção libera a leitura desses eventos pela API.

Foram removidos os textos estáticos antigos de “dados fictícios/demonstração” da ficha e home ativas. Eles eram resíduos de apresentação, sem chave de seleção de persistência; providers continuam HTTP. Caixa de entrada arquivada e guia estático do design system não participam desse fluxo.

Diagnóstico incluiu leitura de logs existentes da API; não foram feitas edições ou reversões de demonstração. Compilações de publicação e validação funcional seguem a preferência do usuário, sem execução de testes ou navegador.

## Correção da ordenação no Firestore — 15/12/2026

Após liberar o schema HTTP, o usuário relatou histórico ainda vazio. Diagnóstico somente leitura dos metadados existentes confirmou 3.297 entradas de índice e quatro eventos no munícipe consultado, incluindo updateCitizen e saveObservations recentes. A consulta anterior com intervalo de prefixo e `__name__ DESC` retornou FAILED_PRECONDITION solicitando índice; a consulta ascendente de diagnóstico confirmou que os eventos estavam íntegros. Não houve cadastro/edição/reversão de demonstração.

A listagem passa a consultar igualdade por `subject.kind` e `subject.id`, ordenando `revision DESC` com ID como desempate. Índice composto declarado em firestore.indexes.json: subject.kind ASC, subject.id ASC, revision DESC. Os documentos existentes já têm esses campos; não há backfill, migração, recriação de eventos ou mudança no formato das chaves.

O cursor existente continua contendo o ID prefixado. A revisão numérica de dezesseis dígitos é extraída desse ID para fornecer o startAfterValue ao adaptador, preservando o avanço exclusivo por revisão/ID. Prefixo e sufixo do cursor são validados. Enquanto o índice estiver indisponível, erro 503 HISTORY_INDEX_PENDING informa preparação e permite tentar novamente, sem apresentar a ausência do índice como resultado vazio. Autorização, isolamento por registro, limite de página e filtros de visibilidade permanecem no servidor.
