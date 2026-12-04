# Backup local do Gabinete CRM — formato 1

O aplicativo salva uma cópia independente em uma pasta escolhida pelo administrador. A pasta é identificada pelo cadastro da máquina; o navegador conserva somente a identidade dessa instalação e a autorização para acessar a pasta. A senha da cópia nunca é guardada pelo aplicativo. Limpar os dados do navegador ou usar outro perfil exige cadastrar novamente a máquina e escolher uma nova pasta; a cópia anterior continua recuperável com sua senha.

## Recuperar sem o CRM

Abra `RECUPERAR.html`, incluído na raiz de cada cópia, no Chrome ou Edge de um computador. A ferramenta funciona sem internet e sua política de conteúdo bloqueia conexões de rede. Selecione a pasta do backup, uma pasta de destino diferente e informe a senha. O destino recebe uma nova pasta com `dados.json`, `crm.sqlite`, `arquivos.json`, o manifesto e os arquivos originais, organizados por ID. `STATUS.txt` identifica recuperações incompletas ou concluídas. A ferramenta não grava no CRM.

Para abrir uma geração anterior, informe o ID de sua pasta em `snapshots` no campo opcional. Sem esse valor, a ferramenta segue `current.json`, que aponta somente para a última geração concluída no disco. A confirmação dessa geração no servidor acontece depois da conclusão local; uma falha de rede nessa confirmação pode deixar o painel temporariamente desatualizado.

O banco SQLite é um artefato portátil de dados, não um novo backend automaticamente configurado. `dados.json` preserva a representação original de cada documento e suas referências `crm-file://ID`. `arquivos.json` relaciona essas referências aos bytes recuperados. Contas Google/Firebase Authentication, IAM, índices e configurações externas não são recriados por este pacote. Uma migração deve usar um destino isolado e adaptar a camada de persistência do CRM.

## Integridade, continuidade e retenção

Os artefatos de dados são copiados a cada geração. Na atualização incremental, cada arquivo já presente é descriptografado e seu SHA-256 é conferido antes do reaproveitamento. Arquivos ausentes ou danificados são transportados novamente. O modo completo sempre grava novas versões dos arquivos. Um arquivo parcial não recebe um índice de arquivo válido. Arquivos verificados antes de uma interrupção podem ser reaproveitados na próxima atualização incremental.

Os arquivos criptografados são imutáveis; índices e ponteiros são escritos após o fechamento dos respectivos arquivos. O manifesto só é publicado depois de conferir os tamanhos, as quantidades e a gravação do próprio manifesto. `current.json` é atualizado por último. As gerações anteriores e seus arquivos não são excluídos automaticamente, portanto o espaço ocupado na máquina cresce com novas cópias e versões. Não apague arquivos isolados da pasta `files`: outras gerações podem referenciá-los.

Cada transferência e leitura criptográfica usa blocos de até 4 MiB; o conjunto dos anexos não é carregado de uma vez na memória. O manifesto e os índices são metadados carregados em memória. Interromper, fechar a aba, perder permissão ou falhar a integridade impede o recibo de conclusão no servidor. A confirmação é um recibo do cliente; o servidor não consegue provar que um disco permanece conectado ou que o administrador não apagou arquivos posteriormente.

## Especificação criptográfica

- `backup.json`: formato `gabinete-crm-local`, versão 1, ID da máquina, salt aleatório de 32 bytes, KDF e verificador de senha. Não contém nomes de pessoas, senha ou segredo de acesso da máquina.
- Chave AES-256-GCM derivada por PBKDF2/SHA-256, 310.000 iterações, senha em UTF-8. O verificador usa nonce aleatório de 12 bytes e AAD `gabinete-crm-local:verifier:1`; seu texto claro é `gabinete-crm-local:passphrase:1`.
- Arquivo criptografado: prefixo ASCII `GCRMENC1\n`, seguido de quadros. Cada quadro tem um comprimento unsigned de 32 bits, big endian; depois nonce de 12 bytes e ciphertext AES-GCM com tag de 128 bits. O comprimento cobre nonce, ciphertext e tag. Cada quadro contém no máximo 4 MiB de texto claro, com nonce aleatório independente.
- AAD de cada quadro: UTF-8 `gabinete-crm-local:1:CAMINHO_RELATIVO:INDICE_DO_QUADRO`, índice começando em zero. Mover um arquivo criptografado para outro caminho quebra sua autenticação.
- O manifesto, também criptografado no mesmo formato, contém o caminho, o tamanho e o SHA-256 do texto claro integral de cada arquivo. O tamanho e o hash detectam truncamentos, inclusive a remoção de quadros inteiros autenticados.
- `current.json` é um ponteiro sem dados pessoais; contém ID de geração, caminho e hash do manifesto e horário de conclusão local. Nomes originais, MIME e conteúdo ficam nos índices/manifestos criptografados. A senha deve ser guardada separadamente: não há recuperação de senha perdida.

Criptografar a pasta protege sua cópia isolada. Não protege uma sessão aberta, extensões maliciosas, malware ou uma máquina controlada por outra pessoa. O destino descriptografado da recuperação contém dados legíveis e deve receber os mesmos cuidados dos dados originais.
