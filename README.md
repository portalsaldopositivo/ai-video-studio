# AI Video Studio

Independent application for creating audiovisual projects in two production modes:

- **Totalmente IA:** AI-assisted creation of series, episodes, characters, scenes, dialogue, voice and music.
- **Híbrido:** combine AI with user-provided images, video, audio, narration, subtitles and editing.

This repository is independent from the existing Editor IA, Editor de Livros, TinySize and Biblioteca Digital projects.

## Current foundation

- Cloudflare Worker API entry point: `src/index.js`
- Static application: `public/`
- Cloudflare configuration: `wrangler.toml`
- Health endpoint: `GET /api/health`
- Projects endpoint: `GET /api/projects` (requires a configured D1 database)

## Important

This is the initial foundation, not a finished video-generation product. AI providers, persistent database, object storage, project editor and rendering pipeline still need to be configured and implemented. Do not store important work in this initial version.

## Cloudflare setup

1. Connect this private GitHub repository to the existing `ai-video-studio` Worker.
2. Set the build/deploy configuration to use the repository root and Wrangler configuration.
3. Create and bind a Cloudflare D1 database as `DB` before enabling project persistence.
4. Configure object storage (R2) for uploaded and generated media in a later phase.

## Data and continuity principles

Project state, series bibles, character references, episode plans, scenes, assets and production checkpoints must be persisted server-side. Interrupted jobs must resume from the last completed checkpoint without repeating completed work.
