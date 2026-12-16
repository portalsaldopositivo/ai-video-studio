# AI Video Studio

Estúdio audiovisual independente com duas áreas separadas: **Totalmente IA** e **Híbrido**. Projetos, séries, personagens, cenários, episódios, cenas, ficheiros e progresso são guardados no Cloudflare D1/R2.

## O que está implementado

- Projetos IA e híbridos em áreas internas separadas.
- Gestão de séries, personagens, cenários, episódios e cenas, incluindo edição, eliminação recuperável, reposição e associações.
- Biblioteca privada de imagens, vídeos e áudio, com upload, substituição, reutilização e lixeira.
- Centro de produção com fila persistente, checkpoints, importação de texto e retoma de tarefas.
- Geração prioritária de vídeo e imagem pela Cloudflare AI (`env.AI.run`), com Grok Imagine Video e Grok Imagine Image como modelos predefinidos; Replicate e fal.ai continuam como alternativas para outros tipos e fornecedores.
- O pipeline automático por cenas envia prompts completos à Cloudflare AI e guarda resultados no R2 quando o armazenamento está ligado.
- Produção em lote por episódio: cria tarefas para cada cena com contexto de personagens, cenários, diálogos e orientação visual.
- Linha temporal híbrida persistente e exportação MP4 através do Shotstack.
- URLs temporários assinados para o serviço externo de renderização; os ficheiros finais podem ser copiados para o R2.

## Infraestrutura existente

- Worker: `src/index.js`
- API de produção: `src/production.js`
- Interface: `public/`
- D1 binding: `DB`
- R2 binding: `MEDIA_BUCKET`
- Static assets binding: `ASSETS`

O ficheiro `wrangler.toml` mantém o D1 `ai-video-studio-db` e o bucket `ai-video-studio-assets` já existentes. Não recriar nem substituir esses recursos.

## Secrets e Variables necessários

A Cloudflare AI usa o binding `AI` já definido em `wrangler.toml`; não é necessário criar uma chave API no código. O Worker chama `env.AI.run(model, payload, { gateway: { id } })`; por predefinição, o ID é `default`. Para os modelos xAI do catálogo, ativa o AI Gateway Unified Billing ou configura uma chave do fornecedor no Gateway. A ligação do binding, por si só, não confirma que a faturação esteja pronta. Os modelos de vídeo/imagem são faturados conforme o uso e não fazem parte automaticamente do limite gratuito de geração de texto. Se quiseres substituir os modelos predefinidos, define as Variables opcionais abaixo.\n\nAdicionar no ambiente **Production** do Worker Cloudflare, nunca no código:

| Nome | Tipo | Para quê |
|---|---|---|
| `STUDIO_ACCESS_PASSWORD` | Secret | Palavra-passe do estúdio (se já existe, manter) |
| `REPLICATE_API_TOKEN` | Secret | Acesso ao Replicate |
| `REPLICATE_VIDEO_MODEL` | Variable | Modelo de vídeo Replicate, formato `owner/model` |
| `REPLICATE_IMAGE_MODEL` | Variable | Modelo de imagem Replicate, formato `owner/model` |
| `REPLICATE_VOICE_MODEL` | Variable | Modelo de voz/áudio Replicate, formato `owner/model` |
| `REPLICATE_MUSIC_MODEL` | Variable | Modelo de música Replicate, formato `owner/model` |
| `FAL_KEY` | Secret | Acesso ao fal.ai |
| `FAL_VIDEO_MODEL` | Variable | Identificador do modelo de vídeo fal.ai |
| `FAL_IMAGE_MODEL` | Variable | Identificador do modelo de imagem fal.ai |
| `FAL_VOICE_MODEL` | Variable | Identificador do modelo de voz fal.ai |
| `FAL_MUSIC_MODEL` | Variable | Identificador do modelo de música fal.ai |
| `CLOUDFLARE_VIDEO_MODEL` | Variable opcional | Modelo de vídeo; predefinição `xai/grok-imagine-video` |
| `CLOUDFLARE_IMAGE_MODEL` | Variable opcional | Modelo de imagem; predefinição `xai/grok-imagine-image` |
| `CLOUDFLARE_AI_GATEWAY_ID` | Variable opcional | ID do AI Gateway; predefinição `default` |
| `SHOTSTACK_API_KEY` | Secret | Renderização e exportação MP4 |
| `SHOTSTACK_ENV` | Variable | `stage` para testes ou `v1` para produção |
| `MEDIA_SIGNING_SECRET` | Secret opcional | Chave dedicada para assinar URLs temporários; se omitida, usa a palavra-passe do estúdio |

Os modelos são independentes: não basta adicionar apenas a chave do fornecedor; cada tipo de geração precisa de um identificador de modelo compatível. Os parâmetros aceites variam por modelo. Configurar primeiro os modelos que se pretende utilizar e validar os respetivos formatos.

## Testes depois do deploy

1. Abrir `/api/health` e confirmar D1, R2 e Assets ligados.
2. Entrar no estúdio e criar um projeto de teste IA e outro híbrido.
3. Criar uma série, personagens, cenários, episódio e cenas; testar edição, lixeira e reposição.
4. Na produção em lote, iniciar tarefas de imagem/voz/música/vídeo para as cenas.
5. Na produção, escolher Cloudflare AI para gerar uma cena de vídeo (5 s por predefinição) ou uma imagem; verificar o resultado na Biblioteca de Mídia.\n6. No projeto híbrido, carregar media, criar uma montagem e exportar MP4 com Shotstack.
6. Atualizar os trabalhos e confirmar que os resultados ficam na Biblioteca de Mídia.

## Limites operacionais

- Sem as credenciais e modelos externos, as tarefas ficam guardadas como pendentes de fornecedor; não há geração real.
- O custo, limites, direitos de utilização e disponibilidade dependem dos fornecedores externos e dos modelos escolhidos.
- Importação automática de texto aceita TXT/Markdown e texto colado. PDF, DOCX e EPUB precisam de extração de texto antes de serem usados como argumento.
- A exportação MP4 exige Shotstack e URLs assinados acessíveis ao serviço externo.
- A conclusão do deploy e a ligação dos bindings no painel Cloudflare devem ser verificadas no ambiente Production após cada publicação.
