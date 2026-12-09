# Backup local e portabilidade

Implementação autorizada em 04/12/2026. O administrador cadastra uma instalação do navegador, escolhe uma pasta e inicia a cópia. O cadastro identifica o perfil do navegador, não o hardware: limpar seus dados ou trocar de perfil exige novo cadastro. A API continua exigindo Google, App Check e administrador ativo com `access.manage`; o identificador e o segredo da máquina não substituem o login.

A cópia inclui o inventário de documentos do CRM e os bytes dos arquivos vinculados: fotos, documentos, áudios e demais anexos. O snapshot mantém IDs, relações, textos, comentários, históricos, acesso autorizado e referências `crm-file://UUID`. O backup não contém contas/senhas do Google, IAM ou a configuração externa do Firebase Authentication. Uploads ainda sem vínculo podem constar como metadados; somente os arquivos vinculados são parte da cópia de conteúdo.

Interface simplificada por pedido do usuário em 05/12/2026: a senha do backup é digitada uma única vez por execução, sem campo de confirmação. O botão de olho dentro do campo permite mostrar e ocultar a senha por teclado ou clique; abrir, fechar ou enviar o formulário restaura a senha oculta. Permanecem o mínimo de 12 caracteres e a conferência local da senha da pasta existente; criptografia, formato e recuperação usam a mesma senha de antes.

## Avisos de backup

O sino oferece um lembrete por período em atraso a quem tiver a permissão **Receber avisos de backup**. O lembrete é gerado quando ainda não há cópia ou quando a última cópia ativa tem mais de uma semana. A leitura é registrada por usuário e sincronizada entre sessões. A próxima cópia concluída encerra o período anterior. O lembrete substitui o diálogo de backup no login e a gestão de máquinas continua restrita aos administradores autorizados.

## Formato portátil

Cada geração completa contém `dados.json` e `crm.sqlite`, protegidos pelo formato de criptografia local. O JSON mantém o envelope `gabinete-crm`, versão 1, e o SHA-256 do conteúdo original. O SQLite tem formato próprio `gabinete-crm-sqlite`, versão 1, registrado em `backup_meta` e `PRAGMA user_version`.

O SQLite inclui:

- `documents`: todos os documentos originais, por coleção/ID, com JSON completo e SHA-256 por documento. Esta é a fonte sem perdas para um futuro adaptador.
- `crm_records`: registros do domínio, preservando grupo, chave, ordem, marcadores de vazio e JSON completo.
- `files`: IDs, referências duráveis, nome, MIME, tamanho, hash quando disponível e metadados originais. Os bytes permanecem nos arquivos da cópia; o manifesto local relaciona cada ID ao arquivo cifrado.
- Views `municipes`, `solicitacoes`, `tarefas`, `comentarios`, `anexos` e `usuarios`: atalhos SQL para consulta. Nenhum dado desaparece por não estar representado em uma view.

Fotos, comentários e relações que ainda estejam embutidos em registros legados continuam no JSON original. As views auxiliam consultas, mas não substituem a estrutura original nem fazem inferências sobre dados legados.

## Revisões e conclusão

A revisão de negócio e a revisão de acessos identificam a posição dos dados de cada máquina. A transferência parte de um snapshot consistente do banco, com inventário de arquivos congelado. Arquivos com o mesmo ID imutável podem ser reaproveitados após conferir a cópia local; novos uploads incluem SHA-256 do conteúdo original. Arquivos legados sem hash de origem recebem hash no manifesto local quando baixados.

O recibo de conclusão só é enviado pelo cliente depois que dados, arquivos e manifesto foram gravados. A API confere a sessão, revisão, contagens e identificador do snapshot antes de avançar a máquina. Esse recibo é uma declaração do cliente; o servidor não consegue comprovar a durabilidade física de um disco remoto. Interromper a cópia mantém a última geração concluída disponível. Um dispositivo pode ter uma cópia íntegra e ainda assim estar desatualizado se o CRM mudou depois do snapshot.

Artefatos temporários no Storage são privados, têm prazo e limpeza pelo job de manutenção. O navegador recebe conteúdo pela API autenticada, sem credenciais administrativas nem links permanentes públicos. Consultas, geração do snapshot e downloads geram leituras/transferência cobradas pelo provedor. A atualização reaproveita bytes locais; o snapshot de documentos continua completo nesta versão.

A sessão expira em 24 horas; o job diário remove o estágio depois do vencimento. A expiração bloqueia a API imediatamente, enquanto a exclusão física é eventual e sujeita ao soft delete já configurado no bucket. Blocos de transferência têm até 4 MiB. São permitidas duas preparações por minuto por administrador; o JSON de documentos tem limite de 64 MiB nesta interface. Para um acervo maior, o exportador administrativo local continua disponível. O processamento do snapshot acontece dentro do limite de tempo/memória da API: falhas não confirmam a máquina nem removem uma cópia local anterior.

Uma reserva transacional global permite somente uma preparação por vez, inclusive entre administradores e instâncias diferentes. Ela é liberada ao terminar ou falhar; se o processo for encerrado, expira em 90 segundos. O reaproveitamento de uma preparação já concluída não ocupa uma nova reserva. Transferências de cópias já preparadas podem continuar em paralelo.

`totalBytes` soma os bytes originais dos arquivos vinculados e dos artefatos `dados.json`/`crm.sqlite`, antes da criptografia local. O hash do snapshot identifica exatamente o envelope exportado; o hash do manifesto identifica a geração gravada. A revisão de atualização acompanha dados de negócio e acessos, não avança por novas linhas de auditoria ou por marcar uma notificação como lida; esses dados auxiliares entram no próximo snapshot completo.

## Recuperação e migração SQL

Guardar a senha de recuperação separadamente da pasta. A perda dessa senha impede abrir a cópia cifrada. Abrir uma cópia com sucesso não substitui um exercício completo de recuperação.

Para preparar uma migração, descriptografar uma geração completa em uma pasta privada e abrir `crm.sqlite` com uma ferramenta SQLite. A consulta `SELECT collection, COUNT(*) FROM documents GROUP BY collection` lista o acervo preservado. Um adaptador SQL pode implementar `DocumentDatabase` usando `documents(collection, id, json)` e controle transacional; uma modelagem relacional específica pode partir de `crm_records` e das views sem abandonar o JSON original. A migração ainda exige implementar o adaptador, índices/consultas, restauração dos arquivos e a vinculação segura das identidades.

Não existe restauração automática sobre o banco em uso. Recuperar primeiro em um banco vazio e isolado, conferir relações/arquivos e decidir a troca mediante autorização. Esta implementação não executa exportação real pelo agente nem muda agendamentos nativos/PITR existentes.

O gerador usa o módulo nativo `node:sqlite` do Node 22.13 ou superior, carregado somente ao preparar a cópia. Referência: [SQLite no Node 22](https://nodejs.org/download/release/v22.13.0/docs/api/sqlite.html).

## Publicação — 04/12/2026

Implementação `57e8e03` publicada em `sergio-6ceff-homologacao.web.app`: Hosting, `crmApi` e `crmMaintenance` concluíram com sucesso. A compilação necessária ao deploy passou no frontend e no backend. Não foram executados testes, navegador, exportação com dados reais nem recuperação; a validação funcional fica com o usuário. Primeiro uso em Configurações → Backups locais, pelo Chrome/Edge no computador: cadastrar a máquina, escolher a pasta e salvar a primeira cópia com senha.
