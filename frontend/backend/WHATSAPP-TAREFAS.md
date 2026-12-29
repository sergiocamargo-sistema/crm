# Controle de implementação do WhatsApp pelo navegador

Atualizado em 29/12/2026. Execução autorizada pelo usuário. A extensão no computador executa comandos do CRM no Firebase. A equipe pode controlar pelo celular. Compilação e publicação fazem parte da entrega. A validação funcional é realizada pelo usuário.

| Tarefa | Estado | Entrega |
|---|---|---|
| 01 · Preservar contrato substituível do conector | Concluído no código | MessagingProvider e adaptadores independentes |
| 02 · Vincular e revogar computador com credencial restrita | Concluído no código | Identidade por instalação e consulta autenticada de comandos |
| 03 · Empacotar extensão Chrome/Edge com dependência fixada | Concluído no código | WA-JS 4.8.6 local, sem carregamento de código remoto |
| 04 · Sincronizar contatos e reaproveitar a base de Munícipes | Concluído no código | Prévia, sem nome, vínculo e cadastro retomável |
| 05 · Registrar e retirar autorização por finalidade/destino | Concluído no código | Evidência, descadastro recebido e bloqueio após mudança de telefone |
| 06 · Preparar mensagem personalizada e selecionar destinatários | Concluído no código | Prévia, seleção individual ou todos autorizados e preparação antes do início |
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
