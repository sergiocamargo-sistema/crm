# Rascunhos automáticos de cadastro — 15/12/2026

Pedido do usuário: preservar automaticamente o preenchimento de novos munícipes e solicitações sem chamadas por tecla. Escolha confirmada: rascunho automático e conclusão explícita. Edições de registros existentes mantêm seu salvamento explícito.

## Fluxo e custo

`RegistrationDraftService` → `REGISTRATION_DRAFT_REPOSITORY` → API; estado em `AutosaveStore`. Os dois formulários reutilizam o serviço e `AutosaveStatusComponent`. O status não bloqueia digitação durante gravações normais.

- Uma leitura do rascunho ao abrir o cadastro. A tela aguarda a recuperação antes de aceitar alterações; falha de leitura não é tratada como ausência de rascunho.
- Envio após 1,5 segundo sem mudança, com pelo menos 10 segundos entre os inícios dos envios automáticos. Conteúdo igual ao último confirmado não é reenviado. Não há polling.
- Apenas uma gravação por formulário em andamento. Edições posteriores aguardam o próximo envio. Sair pela navegação interna ou concluir drena as alterações pendentes, podendo antecipar o intervalo normal; falha impede a saída e oferece tentativa explícita. Não há repetição infinita em erro.
- Fechar/recarregar a aba com mudanças ainda pendentes solicita a proteção nativa `beforeunload`, quando o navegador a suporta. Não há garantia de envio após fechamento forçado, encerramento do navegador/sistema ou perda de rede. Não são gravados dados pessoais em localStorage/IndexedDB.
- Fotos usam o upload existente e referências duráveis. A mesma foto não é reenviada a cada alteração textual; o serviço reaproveita o upload confirmado. Não há blobs/base64 no documento do rascunho.

## Persistência e isolamento

Operações `loadRegistrationDraft`, `saveRegistrationDraft` e `removeRegistrationDraft` usam `crmRegistrationDrafts`, fora do workspace de negócio. Chaves derivadas de hash de UID, tipo e slot. Um rascunho de munícipe novo por usuário; solicitações separam o cadastro geral e o iniciado pela ficha de cada munícipe. O rascunho é recuperado ao abrir novamente o mesmo contexto, inclusive em outro dispositivo autenticado do mesmo usuário.

Toda operação exige conta ativa, escrita de registros e acesso ao módulo específico, rechecados na transação. Schema tipado, limite de 200 KiB e chave limitada. Campos incompletos podem ser armazenados; validação de domínio permanece obrigatória na conclusão. Revisão por rascunho impede sobrescrever silenciosamente outra aba/dispositivo. Repetição imediata do mesmo requestId/fingerprint devolve a versão já confirmada. Uma aba com conflito deve reabrir o cadastro; não há mesclagem automática.

Rascunhos não avançam a revisão global nem invalidam quadro, listagens ou catálogos. Não criam munícipes, solicitações, histórico de negócio, notificações ou automações. Gravação/remoção registram somente auditoria operacional sem conteúdo do formulário.

A disponibilidade expira após sete dias sem salvamento. `crmMaintenance` remove documentos expirados, rechecando a expiração dentro da transação para preservar um rascunho renovado. Não há TTL novo nem índice composto novo. Fotos ainda não vinculadas recebem `draftExpiresAt`; a limpeza de uploads respeita essa retenção antes de removê-las. Ao concluir, o vínculo definitivo usa a proteção de arquivos existente. Arquivos abandonados continuam temporários.

## Conclusão e descarte

O botão **Concluir cadastro** preserva validação, revisão explícita de duplicidade e criação/automações existentes. A confirmação opcional do rascunho entra no comando de cadastro. Depois de verificar recibo, versão e autorização, o commit verifica a versão do rascunho e o remove na mesma transação do registro definitivo. Resposta de revisão de duplicidade mantém o rascunho; replay de recibo não exige um rascunho já consumido.

O descarte exige confirmação no `ManagementDialogComponent`, compartilhado pelos dois consumidores. Remove somente o rascunho privado; não exclui registros definitivos nem executa automações.

Rascunhos são temporários e não integram a exportação/backup de registros definitivos. Não alteram privilégios, regras públicas ou persistência dos dados existentes. Validação funcional e temporal pertence ao usuário; executadas somente compilações necessárias à publicação.
