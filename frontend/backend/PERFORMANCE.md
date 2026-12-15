# Desempenho — implementação de 14/12/2026

Estas mudanças foram feitas na branch `homologacao`. A API usa o banco compartilhado; os recortes não alteram as regras de negócio, a revisão, os recibos ou a rechecagem transacional de acesso. A validação funcional e a medição da meta de 1 segundo pertencem ao usuário. Compilação de predeploy não comprova latência.

## Leituras e concorrência

- `operation-impact.ts` define tópicos de invalidação. Operações ainda não classificadas invalidam todos os tópicos. Revisões externas também mantêm invalidação conservadora. A revisão confirmada de uma gravação local não dispara uma segunda atualização pelo sincronizador.
- `ReadRequestContext` propaga cancelamento na entrada síncrona da consulta. `RemoteReadStore`, `PagedReadStore` e os leitores de gestão encerram a requisição abandonada. Mutações conservam idempotência e não recebem esse cancelamento de tela.
- `QueryPageCache` compartilha requisições pendentes e controla seus consumidores. Cancelar um consumidor não interrompe os outros; a chamada é abortada quando não restam consumidores. Limites: 24 entradas, cerca de 2 MiB, TTL normal de 30 segundos; TTL zero compartilha apenas a pendência. Sessão e permissões delimitam o cache.
- `WorkspaceRecords` registra cobertura de campos. Um documento projetado não satisfaz uma leitura completa; projeções complementares são mescladas.
- Arquivos repetidos compartilham a assinatura pendente e usam concorrência máxima de 12. Expiração e referências duráveis permanecem no fluxo existente.

## Quadro, busca e relatórios

`performance-projections.ts` mantém campos auxiliares fora de `value`, no adaptador Firestore: versão/chaves de candidatos da busca e presença de tarefas na metadata de solicitação. O codec retira os campos auxiliares ao devolver documentos ao domínio. Registros grandes ou que ultrapassam o limite de chaves entram no grupo de overflow; continuam candidatos à busca.

Os leitores conferem cobertura antes de usar os índices. Se a cobertura estiver incompleta ou o índice composto ainda estiver em construção, usam o caminho compatível. O quadro consulta apenas solicitações marcadas com tarefas. O contrato legado mantém sua leitura completa de metadata.

Em 14/12/2026 foi executado o backfill aditivo: **3.691 documentos examinados e atualizados; zero falhas, conflitos ou formatos não suportados**, em uma passagem. A ferramenta usa precondição pela versão do documento, limite de gravações e retomada. Ela não altera `value`, a época ou a revisão de negócio. A autenticação opcional com Firebase CLI reutiliza a conta local pelo processo; não imprime nem persiste seus tokens. Não repetir backfills reais como verificação automática.

O quadro obtém contagens por agregação e a primeira foto por uma consulta limitada. Não baixa corpos de comentários ou todos os anexos para badges. Coleções inline legadas e índices ainda indisponíveis conservam fallback. A colaboração completa é lida ao abrir a tarefa.

`loadWorkHoursData(query)` busca as transições do dia civil em São Paulo e o último evento anterior de cada tarefa existente, preservando desempate por posição. O domínio continua calculando os intervalos, responsáveis e sobreposições. A leitura de entrada custa até uma consulta por tarefa; não é um resumo temporal persistente. Consumidores sem `query` e índices ainda indisponíveis conservam a leitura histórica anterior.

A listagem de munícipes usa máscaras dos campos necessários aos filtros e às linhas. Ainda examina todos os candidatos; isso reduz bytes e materialização, sem transformar a primeira página em uma consulta sublinear. Ramos da árvore consultam ancestrais, filhos e o nível seguinte para contagem; a raiz ainda faz uma descoberta geral leve para reconhecer vínculos legados ausentes.

A lista de solicitações também pagina diretamente no índice quando usa situação e até uma etiqueta, isoladas ou combinadas, sem texto/endereço/departamentos. Os demais filtros conservam a consulta compatível, incluindo a busca em comentários.

O perfil inicial agora usa `loadCitizenProfile`, que omite solicitações, interações e agendamentos tanto na leitura quanto na resposta. `loadCitizenActivityCounts` fornece os contadores em uma consulta separada ao alcançar os atalhos; contatos modernos são projetados sem descrição/mensagens. `loadCitizenActivityPage` entrega páginas de 20 itens da seção aberta, por revisão/consulta, com cancelamento e o mesmo carregador compartilhado. A fonte da página ainda enumera os vínculos daquele munícipe; coleções inline legadas exigem ler seu array no servidor, mas não são enviadas no perfil.

`searchTaskRequestChoices` reutiliza a consulta paginada de solicitações, devolvendo somente a projeção do seletor. A abertura sem termo usa o índice de criação. Busca textual ainda segue o caminho compatível de solicitações. O editor mantém a escolha atual entre buscas/páginas; editar uma tarefa existente usa o vínculo já carregado no cartão e não consulta a lista. O usuário carrega mais opções explicitamente abaixo do select nativo.

`loadRequestOverview` entrega o cabeçalho da solicitação, resumo do solicitante e contadores a partir de projeções de IDs/estado. Não transporta comentários, tarefas, anexos ou histórico completos. `loadRequestSection` lê tarefas, anexos, comentários, interações, timeline ou ciências conforme solicitado; a timeline completa começa ao expandir, e ciências ao alcançar a seção. Os links de tarefa/anexo aguardam o carregamento da seção antes do foco. Projeções de ciência e execuções reutilizam os mesmos métodos do workspace legado. O contrato legado permanece disponível. Arrays inline antigos ainda precisam ser lidos no servidor para contar seus itens. As seções não são paginadas nesta etapa.

## Operações menores

- `resolveTextReferences(hrefs)`: até 50 links internos, deduplicados e agrupados no cliente; leitura por alvo e autorização da rota no servidor. A operação antiga fica disponível. Agendamentos/interações inline legados ainda exigem descoberta projetada. Atividades modernas consultam seu contato por chave e o resumo do titular; a resposta de atividade contém somente `CitizenSummary`, conforme o contrato, sem transportar a ficha completa.
- `loadUserAccessTargets`: até 100 alvos por ID, com busca por e-mail somente quando o ID não existe. Rechecagem administrativa antes e depois. `loadUserManagement(query, false)` não transporta histórico.
- `loadUserAccessHistory`: páginas de até 100 eventos (cliente usa 20), cursor vinculado ao ator e à revisão de acessos. Só é solicitado ao alcançar a seção da página.
- Backups: lista de dispositivos só é revalidada com a gestão ativa. Chamadas simultâneas compartilham pendência. A exportação autorizada mantém seu ciclo independente da página.
- Reversão de observações: recorte permitido somente para evento `saveObservations`, um assunto munícipe e um patch de `profileEdits` que muda exclusivamente observações válidas. Conflito, permissões, recibo, auditoria e novo histórico permanecem no commit. Outros patches mantêm o fluxo completo.

## Notificações

`loadNotificationSummary` consulta somente notificações não lidas, com os campos de identificação e rota necessários à autorização. O resumo fornece o contador e os alertas genéricos do navegador; não transporta textos ou a lista de notificações lidas. O lembrete de backup mantém sua regra própria.

`loadNotificationPage` carrega a central apenas enquanto aberta, em páginas de 20 no cliente (máximo 50). O aviso de backup fica na primeira página. Menções são organizadas em não lidas e depois lidas, por criação decrescente; cursor vinculado ao ator/permissões. A etapa de lidas percorre lotes cronológicos filtrando as já lidas. Novas notificações e marcações são incorporadas ao atualizar a central; este cursor não é um snapshot persistido entre páginas. Índices ainda indisponíveis usam fallback por destinatário. Operações antigas continuam disponíveis.

## Diagnóstico e limites

A API amostra 10% das requisições em logs `crm_performance`: operação, duração, fases, consultas e documentos retornados. Não registra argumentos ou dados pessoais. Contagem de documentos retornados não equivale a leituras faturadas; agregações têm custo próprio. Fases paralelas podem se sobrepor.

O cliente registra apenas operação e duração quando `sessionStorage.setItem('crm.performance', 'on')` é habilitado explicitamente. Não há coleta externa adicional. Misses simultâneos do catálogo de equipe compartilham a leitura pendente, com geração invalidada após mudanças de acesso. Leituras leves dispensam o catálogo completo de equipe; gravações e sessão preservam a autorização original. Preflight de origens autorizadas tem Max-Age de 600 segundos.

Ainda não foram medidos p50/p95, inicialização fria, tempo de renderização ou a meta de 1 segundo. Não alterar instâncias mínimas, concorrência ou cobrança sem dados e autorização aplicável. Permanecem etapas adicionais de indexação de filtros/listas e paginação das seções de solicitação.

## Continuação Q01/Q03 — 15/12/2026

Implementada a separação entre DTO de consulta, IDs paginados e linhas de munícipes. O domínio reutiliza o filtro genérico sobre `CitizenFilterRecord`; as linhas continuam com a projeção existente. A API mantém os contratos atuais de paginação, seleção e impressão. Solicitações usam candidatos relacionados por texto/etiquetas/departamento/endereço antes da materialização. Novos campos locais de índice são atualizados atomicamente pelo adaptador, sem criar uma cópia desnormalizada de outros registros. Cobertura incompleta ou índice indisponível conserva o fallback. Detalhes e limites em `PAGINACAO.md`, seção Q01/Q03. A abertura fria ainda enumera nomes/bairros e não equivale a uma ordenação por índice de colação persistido. Duração real e meta de 1 segundo continuam sem medição.

Q01/Q03 publicados em 15/12/2026 após compilação de predeploy da API. Backfill aditivo concluído em uma passagem: 22.442 documentos atualizados, três já atuais, zero conflitos/falhas. Não houve alteração de dados de negócio ou revisão. Definições dos índices publicadas; há fallback durante eventual construção pelo Firestore. A validação funcional e os tempos reais permanecem pendentes.

## Arraste do Kanban — 15/12/2026

`positionKanbanTask` retorna um delta confirmado e a versão persistida no recibo. O frontend aplica prévia imediata, serializa movimentos e confirma somente os cartões/ordens retornados. A leitura ativa observa um tópico próprio; o cache continua invalidado para o próximo acesso. Reconciliação completa permanece para erro, leitura concorrente ou lacuna de revisão externa. A gravação usa a descoberta indexada de solicitações com tarefas, sem ler todas as solicitações do acervo. Detalhes e limites em `TAREFAS-DESEMPENHO.md`. Nenhuma medição ou validação funcional foi executada.

## Rascunhos de novos cadastros — 15/12/2026

Munícipes e solicitações compartilham salvamento de rascunho após pausa de 1,5 segundo, intervalo mínimo de 10 segundos entre envios automáticos, deduplicação e fila única. Rascunhos privados não avançam a revisão global nem provocam releituras de quadros/listas. Conclusão e saída drenam o pendente; criação definitiva consome o rascunho atomicamente e preserva os gatilhos existentes. Limites, retenção e autorização em `RASCUNHOS-CADASTRO.md`.
