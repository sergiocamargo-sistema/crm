# Indicadores de chamadas ao backend

Varredura e implementação solicitadas em 14/12/2026.

Todas as operações dos repositórios HTTP passam por `ApiClient.call`; uploads passam por `ApiClient.upload`. Ambos usam `BackendActivityService` → `BackendActivityStore` → componente raiz. A confirmação de sessão em `FirebaseAuthRepository`, que acessa `/v1/session` diretamente, participa do mesmo contador. Login e saída também mantêm o indicador pelo estado de `AuthStore`.

O spinner compartilhado aparece em um popover manual, sem foco automático nem bloqueio de interação, inclusive sobre diálogos. Chamadas paralelas só encerram o indicador depois da última resposta. A espera inclui tokens, repetição de rede e leitura do JSON; erros e timeouts liberam o contador por `finally`. Atualizações periódicas de sessão/notificações também são contabilizadas. Não há atraso artificial nem gravação de dados nesse estado.

## Telas e fluxos cobertos

| Tela ou fluxo                                              | Situação encontrada e implementação                                                                                                                                                                          |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Login, confirmação de acesso e saída                       | Texto de espera; indicador comum acompanha sessão e ação de autenticação. HTML do login preservado.                                                                                                          |
| Home                                                       | Consulta da mensagem sem spinner; indicador comum cobre a chamada.                                                                                                                                           |
| Listagem de munícipes, busca global e seletores            | Spinners existentes preservados; seleção de todos agora também usa o componente compartilhado.                                                                                                               |
| Ficha do munícipe                                          | Consulta inicial sem spinner; adicionado indicador local e estado próprio da consulta da linha do tempo.                                                                                                     |
| Cadastro e edição de munícipe                              | Texto de preparação substituído por spinner; gravação e fotos cobertas pelo indicador comum.                                                                                                                 |
| Categorias do munícipe                                     | Textos de consulta e inclusão substituídos por spinner; remoção coberta pelo indicador comum.                                                                                                                |
| Regularização de endereços                                 | Paginação e ViaCEP já tinham spinner; gravação coberta pelo indicador comum e pelo diálogo compartilhado.                                                                                                    |
| Listagem e editor de solicitações                          | Spinners existentes preservados; catálogos e gravações também cobertos pelo indicador comum.                                                                                                                 |
| Detalhe de solicitação                                     | Consulta inicial sem spinner; adicionado indicador local. Comentários, anexos, tarefas, ciência, vínculos e automações cobertos pelo indicador comum.                                                        |
| Interações, conversas e agendamentos existentes            | Consulta do registro sem spinner; adicionado indicador local no componente único de detalhes.                                                                                                                |
| Tarefas                                                    | Quadro sem estado visual de consulta; serviço expõe os estados das consultas e a tela mostra spinner antes de contagens/resultados vazios.                                                                   |
| Detalhe de cartão                                          | Comentários, anexos e histórico tinham consultas independentes sem spinner; cada seção agora expõe a espera e evita mensagens de vazio prematuras. Edições, movimentos e uploads também têm indicador comum. |
| Etiquetas de tarefas/solicitações e padrões de solicitação | Texto de busca substituído por spinner; resultados vazios aguardam a consulta.                                                                                                                               |
| Secretarias e departamentos                                | Consulta sem indicador; serviço expõe os estados das duas consultas e a tela mostra spinner.                                                                                                                 |
| Automações, conjuntos, modelos e execuções                 | Texto de carregamento substituído por spinner; ações e editores cobertos pelo indicador comum.                                                                                                               |
| +20                                                        | Texto de carregamento substituído por spinner.                                                                                                                                                               |
| Relatório de horas                                         | Exibia vazio durante consulta; serviço expõe carregamento/erro e a tela aguarda a resposta antes de anunciar contagens ou ausência de dados.                                                                 |
| Impressão de etiquetas/envelopes                           | Spinner de destinatários preservado; configuração carregada antes da navegação e gravações cobertas pelo indicador comum.                                                                                    |
| Usuários e permissões                                      | Texto de consulta substituído por spinner; diálogo de gestão e indicador comum cobrem gravações, revisão e ações em lote.                                                                                    |
| Backups locais                                             | Texto inicial substituído por spinner; progresso completo da cópia também mantém spinner, inclusive entre chamadas da API e gravações em disco.                                                              |
| Notificações e histórico de edições                        | Spinners locais existentes preservados; marcação e reversão também cobertas pelo indicador comum.                                                                                                            |
| Diálogos de gestão compartilhados                          | `busy` agora apresenta spinner e `aria-busy` no próprio modal, reutilizado pelos consumidores.                                                                                                               |

ViaCEP já possui indicadores locais próprios. Downloads diretos, players nativos e recursos estáticos não passam pela API de ações. A caixa de entrada arquivada e módulos sem implementação não foram ativados.

## Publicação e validação

Somente a compilação necessária à publicação está autorizada. Testes, navegador, smoke checks e alterações de registros reais não fazem parte desta entrega. A validação funcional permanece com o usuário.
