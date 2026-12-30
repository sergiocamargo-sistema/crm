# Controle de implementação do WhatsApp pelo navegador

Atualizado em 30/12/2026. Execução autorizada pelo usuário. A extensão no computador executa comandos do CRM no Firebase. A equipe pode controlar pelo celular. Compilação e publicação fazem parte da entrega. A validação funcional é realizada pelo usuário.

| Tarefa | Estado | Entrega |
|---|---|---|
| 01 · Preservar contrato substituível do conector | Concluído no código | MessagingProvider e adaptadores independentes |
| 02 · Vincular e revogar computador com credencial restrita | Concluído no código | Identidade por instalação e consulta autenticada de comandos |
| 03 · Empacotar extensão Chrome/Edge com dependência fixada | Concluído no código | WA-JS 4.8.6 local, sem carregamento de código remoto |
| 04 · Sincronizar contatos e reaproveitar a base de Munícipes | Concluído no código | Prévia, sem nome, vínculo e cadastro retomável |
| 05 · Excluir munícipes dos comunicados | Concluído no código | Campo na ficha, filtro de Munícipes e pedidos de saída recebidos |
| 06 · Preparar mensagem personalizada e selecionar destinatários | Concluído no código | Prévia, seleção individual ou todos os munícipes elegíveis e preparação antes do início |
| 07 · Controlar fila pelo celular | Concluído no código | Iniciar, pausar, cancelar, acompanhar destinatários |
| 08 · Aplicar teto diário e ritmo compartilhados no servidor | Concluído no código | Cota transacional por número e dia de São Paulo |
| 09 · Evitar repetição após interrupção | Concluído no código | Reserva, início confirmado e estado incerto sem repetição automática |
| 10 · Sincronizar conversas e responder pelo CRM | Concluído no código | Texto recebido/enviado, pergunta de nome durante atendimento |
| 11 · Concluir recuperação, auditoria, backup e operação | Concluído no código | Reconciliação, progresso e instruções da extensão |
| 12 · Compilar e publicar API, jobs, índices e Hosting | Concluído | API, manutenção, índices, ZIP e site de homologação publicados |
| 13 · Instalar extensão no computador do gabinete | Depende de ação local do usuário | ZIP disponível na configuração após a publicação |
| 14 · Validar conexão, importação e atendimento com a conta do gabinete | Depende do usuário | Sem conexão ou envio real durante o desenvolvimento |

Os cartões 13 e 14 exigem o navegador e a conta do gabinete. A implementação não dispõe dessa sessão. Os demais itens são executados nesta tarefa até a publicação. O plano original continua como referência para a evolução de mídias, atribuição de atendimento, formulários públicos e substituição do provedor, além da entrega atual pelo navegador.

## Publicação

Concluída em 29/12/2026. Commit de implementação 3cfac53 na branch homologacao. Firebase CLI confirmou crmApi, crmMessagingMaintenance, índices e Hosting. O GitHub Actions também concluiu a execução 52493483685 com sucesso, compilando e publicando a extensão junto do frontend. A compilação apresentou somente o aviso CommonJS existente de pako/pdf-lib.

Ponto de entrada do gabinete: https://sergio-6ceff-homologacao.web.app/configuracoes/whatsapp. O ZIP e a orientação de instalação estão nessa página. Conversas e Comunicados ficam disponíveis pelo mesmo ambiente. Esta entrega fica restrita aos administradores autorizados e cobre texto. Mídias e os demais fluxos adicionais indicados no plano continuam como evolução registrada. As tarefas 13 e 14 aguardam o computador e a conta real do gabinete.

## Alteração do modelo em 30/12/2026

Pedido do usuário para incluir todos os munícipes na seleção por padrão e usar somente o campo “Não deseja receber comunicados no WhatsApp”. Campo disponível na ficha e no cadastro/edição, filtro na listagem e verificação antes de cada envio. Removidos painel/modal de autorização, formulário de evidência e suas operações públicas, estados e serviços. O limite diário, ritmo, pausa, cancelamento, conferência de incertos e notas internas permanecem no fluxo de envio.

Recusas anteriores e pedidos de saída recebidos continuam válidos e são apresentados no campo correspondente. A coleção técnica antiga é usada apenas para destinos excluídos e compatibilidade. Históricos existentes permanecem nos backups. Campo ausente equivale a desmarcado, ressalvadas recusas já registradas. Sem migração em lote de cadastros nem envio real na implementação.

Publicação concluída em 30/12/2026. Implementação no commit 45d085d da branch homologacao. Firebase CLI confirmou API e manutenção; a correção final de concorrência foi republicada em crmApi. Hosting e ZIP também foram publicados, com confirmação adicional do workflow [52744292574](https://github.com/sergiocamargo-sistema/crm/actions/runs/52744292574), concluído com sucesso. Somente compilações necessárias à publicação, sem testes, navegador, conexão, importação ou envio real. As tarefas 13 e 14 continuam com o usuário.

## Modelos de comunicados e Envios — 30/12/2026

Novo pedido do usuário separa o conteúdo reutilizável dos lotes de envio. Campos de solicitação foram expressamente adiados; a personalização usa somente dados do munícipe. O usuário confirmou que editar pausa a fila e modifica somente destinatários sem tentativa iniciada. Se alguma parte de uma pessoa começou, todas as partes daquela pessoa preservam o conteúdo anterior.

| Tarefa | Estado | Entrega |
|---|---|---|
| 15 · Gerenciar modelos de comunicados | Concluído no código | Cards, busca, adicionar/editar/excluir, versão e cópia nos envios |
| 16 · Preparar conteúdo e prévia | Concluído no código | Partes ordenadas, formatação WhatsApp, campos do cadastro e anexos privados |
| 17 · Definir grupo de destinatários | Concluído no código | Toda a base, seleção de munícipes ou filtros compartilhados, com nome do grupo |
| 18 · Gerenciar Envios | Concluído no código | Cards, busca/situação, iniciar/pausar/retomar/cancelar, editar e excluir da lista |
| 19 · Preservar tentativas em edições | Concluído no código | Gerações, limpeza em páginas e cópia preservada por destinatário iniciado |
| 20 · Transmitir partes com mídias | Concluído no código | Extensão 1.1.0, arquivo conferido, ordem por pessoa, quota por parte |
| 21 · Publicar API, manutenção, índices, Hosting e ZIP | Concluído | Firebase CLI e workflow de homologação concluídos |
| 22 · Atualizar extensão e validar conta real | Depende do usuário | Sem conexão, envio ou importação real durante o desenvolvimento |

Conteúdo disponível: texto/links, fotos, vídeo, áudio, documento, figurinha WebP, localização e contato. Até dez partes e arquivos de até 20 MB, conforme processamento central de arquivos do CRM. Áudio/figurinha usam texto separado em vez de legenda. Mensagem de voz exige arquivo OGG/Opus. Enquetes não fazem parte deste envio individual: a documentação do método na versão fixada do conector restringe o envio a grupos. Recursos interativos comerciais e mídias temporárias não são apresentados como suportados.

Publicação concluída em 30/12/2026. Commit 8a4df26 na branch homologacao. API, crmMessagingMaintenance, índices e Hosting confirmados pelo Firebase CLI; a API final inclui a proteção de idempotência das gravações. Workflow [52757699741](https://github.com/sergiocamargo-sistema/crm/actions/runs/52757699741) concluído com sucesso, publicando frontend e ZIP 1.1.0. Somente compilações necessárias à publicação. Sem testes, navegador, instalação em conta real, importação ou envio de mensagens. Instalação/atualização da extensão e validação permanecem com o usuário.
