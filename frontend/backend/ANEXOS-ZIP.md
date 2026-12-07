# Anexos ZIP — 07/12/2026

O transporte dos cartões Trello pode incluir ZIP original. O catálogo compartilhado `attachment-files.ts` aceita `.zip` com MIME canônico `application/zip`, categoria de apresentação `document` e o limite comum de 20 MB. O download usa os mesmos arquivos privados e referências duráveis dos demais anexos.

`file-content.ts` confere a assinatura ZIP, o registro final, os limites do diretório central e o início desse diretório. O recorte aceita arquivos comuns de um único volume; ZIP64 e volumes divididos continuam recusados. Não extrai, executa, transforma ou interpreta arquivos internos. A conferência do contêiner não é análise antimalware nem validação integral dos arquivos contidos.

O helper privado de importação inclui ZIP na lista de transporte e mantém bytes, nome original e hash. A conferência de datas dos anexos resolve o ID efetivamente atribuído pelo servidor pela referência durável única e pelos metadados confirmados, preservando IDs e recibos nas retomadas. Não grava comentários técnicos na solicitação.

Vídeos MOV — 07/12/2026: o transporte também preserva vídeos QuickTime `.mov` como arquivos de download (`video/quicktime`), sem conversão ou reprodução embutida. A validação confere o átomo inicial e a marca `qt  ` de `ftyp`, ou o átomo inicial `moov` do formato legado. Mantém o limite de 20 MB, bytes originais e armazenamento privado.
