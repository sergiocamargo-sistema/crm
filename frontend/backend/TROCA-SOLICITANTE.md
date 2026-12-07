# Troca do munícipe solicitante — 07/12/2026

Pedido do usuário: permitir alterar o munícipe solicitante também ao editar uma solicitação existente.

O editor usa o mesmo `CitizenSearchComponent` em modo picker do cadastro. A seção “Munícipe solicitante” permite Alterar munícipe, Cancelar troca e Remover vínculo. O solicitante é opcional; a troca/remoção só é persistida ao salvar o formulário. Seleção recebe foco no acionador; remoção/abertura foca a busca. Durante a gravação, os acionadores e o seletor ficam bloqueados.

O service usa os dados do solicitante já recebidos na solicitação. Para uma nova seleção, o nome vem da projeção da busca; a ficha completa é consultada somente com acesso ao módulo Munícipes. A interface não mostra dados do solicitante anterior enquanto a nova seleção carrega.

`saveRequest` valida o novo ID ou aceita `null`, atualiza apenas o vínculo da mesma solicitação e mantém o ID/protocolo, endereço próprio, comentários, anexos, tarefas e atividades existentes. A leitura delimitada inclui os dois munícipes, revalidada pelo commit concorrente. O histórico de edições registra o nome anterior/novo, autor e data/hora, e permite reverter com as permissões e proteções existentes. A revisão invalida as páginas e consultas das duas fichas/listagens pelos mecanismos de cache existentes.

Interações vinculadas por `requestId` são consultadas independentemente do solicitante atual. A consulta usa o índice já existente `value.requestId + group`. A linha do tempo da solicitação reúne os contatos vinculados e elimina repetições pelo ID; os atendimentos continuam nos registros originais, com as mesmas datas e autores. O detalhe de um atendimento continua identificando sua solicitação mesmo após a troca do solicitante. Não copiar, migrar ou criar atividades para simular essa preservação.

A autorização continua sendo `requests.access` + consulta/escrita de registros. Não há alteração automática de pessoa real. Publicar API antes do frontend, executando somente a compilação necessária ao deploy; validação funcional pelo usuário, sem testes ou navegador por iniciativa própria.
