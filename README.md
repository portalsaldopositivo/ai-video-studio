# AI Video Studio

Aplicação independente para gerir projetos audiovisuais em duas modalidades, com persistência em Cloudflare D1 e R2.

## Modalidades
- **Totalmente IA:** projetos, séries, personagens, cenários, episódios, cenas, guiões, prompts e pedidos de geração.
- **Híbrido:** Biblioteca de Mídia, associação de ativos e linha temporal persistente com faixas de vídeo, áudio, voz e sobreposição.

## Infraestrutura
- Worker: `src/index.js`
- API de produção: `src/production.js`
- Interface: `public/`
- D1 binding: `DB`
- R2 binding: `MEDIA_BUCKET`
- Assets binding: `ASSETS`

## Endpoints principais
- `GET /api/health`
- `GET/POST /api/production/jobs`
- `GET /api/production/jobs/:id`
- `POST /api/production/jobs/:id/refresh|resume|cancel`
- `GET /api/production/providers`
- `GET/POST /api/production/imports`
- `GET/POST /api/production/checkpoints`
- `GET/POST /api/production/timelines` (apenas projetos híbridos)
- `POST /api/media/upload` e restantes rotas da Biblioteca de Mídia

## Configuração de fornecedores de vídeo
As credenciais devem ser guardadas nos Secrets da Cloudflare, nunca no código ou D1:
- `REPLICATE_API_TOKEN` (secret)
- `REPLICATE_VIDEO_MODEL` (variable no formato `owner/model`)
- `FAL_KEY` (secret)
- `FAL_VIDEO_MODEL` (variable com o identificador do modelo fal.ai)

O estúdio mostra quais os fornecedores configurados. Sem credenciais e modelo, os pedidos ficam guardados como pendentes de fornecedor. O suporte de parâmetros de cada modelo pode variar; confirma a documentação do modelo escolhido antes de usar em produção.

## Limites funcionais que devem ficar claros
- A API já cria e acompanha pedidos de vídeo para Replicate e fal.ai; a compatibilidade final depende do modelo configurado e dos parâmetros que esse modelo aceita.
- Os tipos imagem, voz, música e storyboard podem ser registados na fila, mas ainda não têm adaptadores de geração dedicados.
- A linha temporal híbrida guarda a ordem, faixa, início e duração dos clips. Ainda não renderiza, mistura, aplica transições nem exporta MP4.
- Importação de texto suporta TXT/Markdown e texto colado. PDF, DOCX e EPUB podem ser guardados como media, mas precisam de extração de texto antes de serem usados como argumento.
- Os checkpoints guardam o contexto e as referências para retoma; não conseguem retomar uma tarefa externa que o fornecedor não disponibilize para consulta.

## Segurança e preservação
- Rotas de API protegidas por sessão.
- Credenciais externas apenas em Secrets/Variables.
- Não executar reset destrutivo nem recriar a base de dados existente.
- Manter o D1 atual e o bucket R2 atuais.

## Deploy
O repositório está ligado ao Worker Cloudflare. Após a atualização do branch `main`, confirmar no painel que o deploy terminou e que D1 (`DB`) e R2 (`MEDIA_BUCKET`) estão ligados no ambiente **Production**. Validar `/api/health` antes de testar uploads e geração.
