# Abertura da ficha e linha do tempo — 14/12/2026

O usuário relatou demora do indicador de carregamento ao selecionar um munícipe na busca e abrir sua ficha. A inspeção encontrou leituras repetidas e reconstrução de registros vinculados que não eram necessários para a apresentação.

## Ficha

`loadDetail` usava o mesmo auxiliar de carregamento empregado em outros fluxos. Depois de ler a pessoa e suas solicitações, consultava a metadata integral de cada solicitação individualmente. Também carregava a ficha inteira do indicador para mostrar seu nome.

A consulta agora usa `loadCitizenDetailRead`, exclusivo de leitura:

- Perfil e edições da pessoa, contatos e solicitações permanecem completos, preservando `CitizenDetail`.
- As consultas independentes de pessoa, solicitações, contatos e departamentos começam em paralelo.
- A metadata das solicitações vem em lote e projeta apenas `departmentId`, único campo utilizado pela ficha para resolver o nome do departamento.
- O indicador é lido com projeção de ID/nome, sem carregar suas fotos, contatos, solicitações ou linha do tempo.

O auxiliar integral antigo permanece nos fluxos que precisam dele. A projeção da consulta não é utilizada para gravar documentos.

## Linha do tempo

Antes, `loadCitizenTimeline` carregava novamente a ficha completa. Para cada solicitação vinculada para ciência, reconstruía um `RequestWorkspace`: ficha do solicitante, outras solicitações dele, seus contatos, ciências, filhos de solicitação e execuções de automação. O evento de ciência utiliza somente o vínculo e o título/protocolo/departamento da solicitação.

Agora o recorte exclusivo da linha do tempo:

- Lê da pessoa somente a existência e os contatos embutidos legados; os contatos atuais continuam vindo de seu grupo próprio.
- Lê integralmente os dados que compõem os eventos: abertura e histórico da solicitação, interações, comentários, tarefas, alterações e metadata de anexos.
- Usa projeções nos filhos, mantendo todos os campos consumidos por `requestTimeline`. O evento de anexo usa nome/tipo/autor/data/vínculo; URL, MIME e tamanho do arquivo ficam no fluxo de detalhes do anexo, onde são necessários.
- Obtém a metadata das solicitações próprias em lote. Valores embutidos legados são respeitados, e somente coleções que foram desmembradas geram consultas filhas.
- Reutiliza a descoberta de vínculos de ciência do próprio munícipe, sem consultar todas as ciências de cada solicitação. A ausência de links no recorte é tratada como coleção vazia no domínio.
- Para a ciência de uma solicitação de terceiro, lê apenas os campos efetivamente apresentados. Não carrega a ficha do solicitante, seus outros registros ou automações para montar esse evento.

`CrmEngine.loadCitizenTimeline` usa diretamente a solicitação e `requestWithDepartment` para o evento de ciência, preservando ID, título, autor, data, protocolo, rota, fragmento e descrição anteriores. A resposta permanece `readonly TimelineEntry[]`, com os mesmos critérios de composição e ordenação.

## Consultas do frontend

Os formulários de observação e de nova interação/contato são montados apenas ao abrir seus diálogos e desmontados ao fechar. A ficha deixa de instanciar `RequestDetailService` apenas para manter um formulário oculto, evitando consultas a padrões, etiquetas e departamentos que não são usados nessa abertura.

O contato carrega somente departamentos, quando seu formulário é aberto; interação simples não carrega esse catálogo. O seletor apresenta carregamento, erro e repetição, e recebe a seleção inicial depois da resposta sem sobrescrever uma escolha manual. Categorias consultam seu catálogo apenas ao abrir o diálogo de inclusão; remoção usa a categoria selecionada.

`TextReferencesService` passa a criar a consulta no consumidor que exibe o texto. Texto comum, menções e links externos não carregam o catálogo de referências. Um link interno reconhecido ainda consulta o catálogo para resolver seu título. A consulta encerra com o componente e preserva a navegação e a base `/crm/`.

Ficha, linha do tempo, categorias e referências reutilizam `QueryPageCache`, o cache já existente de até 24 entradas/2 MiB por 30 segundos, somente em memória. Consultas simultâneas iguais são compartilhadas; sessão, permissões e revisão invalidam os dados. Não há persistência de fichas nem gravações offline. A linha do tempo continua sendo consultada na abertura para preservar seu contador; os eventos e o histórico não foram escondidos para encurtar o spinner.

## Segurança, consistência e limites

Todas as leituras continuam nos snapshots consistentes de `WorkspaceRepository`, com as mesmas operações, permissões, App Check, cotas e auditoria. Não há mudança de índice, migração, backfill, gravação em dados reais ou acesso direto do navegador ao banco. Recortes integrais de edição e mutações são preservados.

Uma linha do tempo extensa ainda tem custo proporcional aos eventos apresentados; a ficha ainda precisa transferir os dados completos de seu contrato. Latência de rede, autenticação e partida da instância continuam influenciando o tempo observado. A inspeção estática identifica as leituras removidas, mas não estabelece um limite de latência medido.

Não foram executados testes, benchmark, navegador ou consultas autenticadas de demonstração nesta implementação. Somente as compilações necessárias à publicação estão autorizadas; a validação funcional e temporal permanece com o usuário.
