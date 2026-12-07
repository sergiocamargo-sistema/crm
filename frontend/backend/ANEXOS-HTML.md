# HTML original como anexo — 07/12/2026

O transporte Trello inclui documentos HTML originais. `.html` e `.htm` usam a categoria `document` e MIME canônico `application/octet-stream`, com o mesmo limite de 20 MB. A validação compartilhada exige texto UTF-8 ou Windows-1252 sem NUL e assinatura de documento HTML. Não executa scripts, não interpreta o documento e não altera seus bytes.

O armazenamento e os links assinados existentes usam `Content-Disposition: attachment` para esse MIME. A aplicação apresenta o arquivo na lista de documentos e não usa iframe, `srcdoc`, `innerHTML` ou prévia HTML. O download não é uma afirmação de análise antimalware. O conteúdo original pode ter scripts, que não são executados pelo CRM.

O formato exige extensão explícita ou nome de arquivo comprovado na origem. Não foi acrescentado à detecção genérica por assinatura. TXT/CSV continuam recusando HTML disfarçado, e os demais formatos, autenticação, permissões, App Check, autoria e armazenamento privado conservam suas regras.
