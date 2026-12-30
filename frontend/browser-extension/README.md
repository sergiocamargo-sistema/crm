# Extensão WhatsApp do Gabinete CRM

A extensão roda no Chrome ou Edge do computador do gabinete. O CRM e os comandos ficam no Firebase. O celular abre o mesmo site e controla a fila enquanto o computador estiver ligado, conectado e com o WhatsApp Web aberto.

## Instalação pela equipe

1. No computador que executará as operações, abrir Configurações → WhatsApp no CRM de homologação.
2. Baixar o ZIP disponibilizado na própria tela e extrair seu conteúdo em uma pasta permanente.
3. Abrir Gerenciar extensões no Chrome ou Edge e habilitar o modo do desenvolvedor.
4. Escolher Carregar sem compactação e selecionar a pasta que contém manifest.json.
5. Atualizar a configuração do CRM, informar o nome do computador e usar Vincular este computador.
6. Na aba do WhatsApp Web, conectar o número do gabinete. A confirmação aparece na configuração do CRM.

A instalação é local. Publicação em uma loja de extensões seria uma entrega adicional. Para atualizar esta versão, substituir os arquivos da pasta pelo ZIP novo e usar Recarregar na extensão. A chave pública do manifest mantém o mesmo ID entre versões locais. A versão empacotada contém WA-JS 4.8.6, seu aviso e a licença Apache 2.0.

## Uso

A sincronização de contatos reúne os contatos e chats individuais disponíveis na aba. A equipe revisa nomes e possíveis correspondências e confirma o cadastro dos novos na base de Munícipes. Uma aba recarregada pode invalidar a fotografia temporária da agenda; usar Reiniciar leitura de contatos para obtê-la novamente.

Em Comunicados, preparar uma mensagem com nome/primeiroNome, selecionar fichas ou todos os munícipes e aguardar a preparação dos destinatários. A opção “Não deseja receber comunicados no WhatsApp”, na ficha ou no cadastro/edição, exclui a pessoa. A listagem de Munícipes permite filtrar essas exclusões. O lote fica pausado para conferência e só transmite após Iniciar / retomar envios. Configurar previamente teto diário e ritmo em Configurações → WhatsApp. A exclusão do munícipe é conferida imediatamente antes de cada transmissão. A extensão drena as mensagens recebidas antes de retirar o próximo envio da fila, priorizando a aplicação de pedidos de interrupção.

A extensão mantém uma fila local de mensagens de texto observadas e as envia à API. Ao iniciar, procura até 20 mensagens recentes em cada uma de até 50 conversas individuais disponíveis, com janela de 24 horas. O recebimento de novas mensagens permanece ativo enquanto a aba estiver funcionando. Histórico mais antigo e arquivos podem ser consultados no WhatsApp Web. A sincronização está limitada ao material disponibilizado pela sessão e à capacidade do computador.

Conversas usa os componentes existentes da caixa. Respostas entram na fila do computador. Notas internas são salvas somente no CRM. A pergunta de nome abre um rascunho durante atendimento elegível. Depois da resposta, confirmar a identificação na importação. Se ocorrer erro após o início da transmissão, conferir a conversa e registrar o resultado na lista de destinatários. Uma tentativa incerta não é repetida automaticamente.

## Operação e acesso

Vínculo de instalação, comandos e credenciais ficam restritos ao gabinete. A credencial fica no armazenamento local da extensão e o servidor guarda seu hash. Ela tem validade de 90 dias e pode ser revogada em Configurações → WhatsApp. O backend verifica acesso e permissões atuais do responsável por cada operação. A vinculação exige administrador com acesso a Munícipes, Conversas e gravação. Os limites são compartilhados entre os lotes do número.

A aba de WhatsApp mantém a sessão da conta. O primeiro número confirmado fica associado ao CRM. Para mudar o número do gabinete, planejar explicitamente a troca e a revisão das filas e exclusões. Trocar de computador permite usar a mesma conta após revogar o vínculo anterior.

Pausar, cancelar e marcar “Não deseja receber comunicados no WhatsApp” interrompem as próximas transmissões ainda não iniciadas. Fechar o navegador, suspender o computador ou perder internet interrompe o processamento externo. O site continua permitindo administrar as informações já sincronizadas. A suspensão de timers em segundo plano pode aumentar o intervalo efetivo entre operações. Manter o computador disponível durante o período planejado.

As atualizações do WhatsApp Web podem exigir uma nova versão do conector. As compilações da entrega verificam os tipos e o empacotamento. A instalação, a conexão e a validação funcional da conta são realizadas pelo usuário.

## Compilação

O build do Hosting executa npm ci --ignore-scripts nesta pasta, copia a versão fixada da dependência e gera public/downloads/gabinete-whatsapp-extensao.zip. Nenhum código é baixado para execução durante o uso da extensão. O arquivo identity.json contém somente a chave pública e o ID da extensão.
