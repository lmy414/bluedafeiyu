<div align="center">
  <img src="apps/web/public/favicon.png" width="120" alt="Blue Dafeiyu site icon">
  <h1>Blue Dafeiyu</h1>
  <p><strong>Open AI-girl fan archive, submission intake and editorial review platform (v2)</strong></p>
  <p>
    <a href="https://xn--pssy23gqgbz2d718b.com/"><img src="https://img.shields.io/website?url=https%3A%2F%2Fxn--pssy23gqgbz2d718b.com%2F&style=for-the-badge&label=site&up_message=online&down_message=offline" alt="Website status"></a>
    <a href="apps/web/"><img src="https://img.shields.io/badge/frontend-Astro%205%20SSR-BC52EE?style=for-the-badge&logo=astro&logoColor=white" alt="Astro 5 SSR frontend"></a>
    <a href="apps/api/"><img src="https://img.shields.io/badge/backend-Hono%20%2B%20PostgreSQL-E36002?style=for-the-badge&logo=postgresql&logoColor=white" alt="Hono and PostgreSQL backend"></a>
    <a href="docs/%E6%9E%B6%E6%9E%84%E4%B8%8E%E9%87%8D%E6%9E%84%E6%96%B9%E6%A1%88.md#r2-%E5%AA%92%E4%BD%93"><img src="https://img.shields.io/badge/media-Cloudflare%20R2-F38020?style=for-the-badge&logo=cloudflare&logoColor=white" alt="Media hosted on Cloudflare R2"></a>
    <a href="package.json"><img src="https://img.shields.io/badge/Node.js-22.23.2-339933?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Tested on Node.js 22.23.2"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/code%20license-MIT-2ea44f?style=for-the-badge" alt="Code licensed under MIT"></a>
  </p>
  <p>
    <a href="README.md">简体中文</a> ·
    <strong>English</strong> ·
    <a href="README.ja.md">日本語</a>
  </p>
</div>

---

Blue Dafeiyu (蓝色大肥鱼) is an unofficial open archive of AI-girl fan works, collecting memes, illustrations, comics, character art, design sheets, serials and Bilibili fan videos. The interface supports Simplified Chinese, Traditional Chinese, English and Japanese. Every work page keeps source records, attribution, license notes and original download links.

Production runs on the v2 architecture deployed from the `main` branch of `lmy414/bluedafeiyu`. PostgreSQL stores application state, Cloudflare R2 hosts all live media, and the site serves both an admin console and OpenAPI v1.

## Quick Links

| Purpose | Link |
| --- | --- |
| Live site | <https://xn--pssy23gqgbz2d718b.com/> |
| Web submissions (images & ZIP) | <https://xn--pssy23gqgbz2d718b.com/submit> |
| Bilibili creator registration | <https://xn--pssy23gqgbz2d718b.com/submit?mode=creator> |
| OpenAPI v1 index | <https://xn--pssy23gqgbz2d718b.com/open-api/v1/index.json> |
| OpenAPI docs & about | <https://xn--pssy23gqgbz2d718b.com/about#open-api> |
| Community (Discord, QQ group & WeChat) | <https://xn--pssy23gqgbz2d718b.com/community> |
| Submit via GitHub Issue | <https://github.com/lmy414/ai-girl-stickers/issues/new?template=sticker-submission.yml> |
| Attribution or takedown request | <https://github.com/lmy414/ai-girl-stickers/issues/new?template=takedown-request.yml> |
| Submission intake & legacy archive repo | <https://github.com/lmy414/ai-girl-stickers> |

Public community chat is on [Discord](https://discord.gg/pmECYDChY) and the [QQ group "蓝色大肥鱼"](https://qm.qq.com/q/pLsmlo1J0Q). The WeChat Official Account QR code is available on the community page.

## Repository Roles

| Repository | Responsibility |
| --- | --- |
| [`lmy414/bluedafeiyu`](https://github.com/lmy414/bluedafeiyu) (this repo) | v2 frontend, Hono API, React admin console, shared packages, built-in review tooling and ops configs |
| [`lmy414/ai-girl-stickers`](https://github.com/lmy414/ai-girl-stickers) | GitHub Issue intake for submissions, credit corrections and takedowns, plus preserved v1 image history |

Since migrating to v2, all live originals, thumbnails, display images, character portraits and creator avatars are served directly from Cloudflare R2. `ai-girl-stickers` is no longer the live download source for site images; existing files there are preserved for archival links while GitHub Issue workflows remain active.

## Architecture

The diagram below describes component boundaries and data flow without exposing production hosts, ports or secrets.

```mermaid
flowchart LR
  subgraph Entry["Visitors & Intake"]
    V[Browser & API Clients]
    Q[QQ Submission Group]
    GH[GitHub Issue Forms<br/>ai-girl-stickers]
  end

  subgraph Edge["Edge & Proxy"]
    CF[Cloudflare CDN<br/>Turnstile & Cache Purge]
    NG[Nginx]
  end

  subgraph App["v2 Application"]
    WEB[Astro 5 SSR Frontend<br/>apps/web]
    API[Hono API & React Admin<br/>apps/api · apps/admin]
    DB[(PostgreSQL 16)]
  end

  subgraph Storage["Cloudflare R2"]
    MEDIA[Public Media Bucket<br/>Originals · Thumbs · Display]
    STAGE[Private Staging Bucket<br/>Pending Originals]
    BACKUP[Private Backup Bucket<br/>DB Archives · Quarantine]
  end

  subgraph Automation["Review & Background Jobs"]
    HM[Standalone Hermes Review Container<br/>ops/hermes]
    LLM[Vision & Multilingual Model]
    JOB[Sync, Reconcile & Retry Jobs]
    RSS[RSSHub & Bilibili]
    FS[Feishu Notification Outbox]
  end

  V --> CF --> NG
  NG --> WEB
  NG --> API
  WEB --> API
  API --> DB
  API --> STAGE
  API --> MEDIA
  API --> BACKUP
  V -.->|Direct media & downloads| MEDIA
  Q --> API
  GH <-->|Pull intake, verify & reply/close| JOB
  JOB --> DB
  JOB --> RSS
  JOB --> FS
  JOB --> BACKUP
  HM <-->|Scoped editorial tools| API
  HM --> LLM
```

### Data and Media Boundaries

- **PostgreSQL 16**: Stores works, characters, categories, topics and serials, submission queues, videos and creators, takedown requests, async bulk jobs and audit logs, with `pg_trgm` and GIN indexes for multilingual search.
- **Three Cloudflare R2 buckets**: The public media bucket serves originals and derived WebP images (480 px max thumbnail width, 1600 px max display width) shared by site downloads and OpenAPI. The private staging bucket holds unreviewed originals. The private backup bucket holds scheduled database backups and quarantined takedown media.
- **Visibility and takedown**: Hiding a work removes it from public listings and pages. Takedown copies media into private quarantine, removes public objects and purges Cloudflare cache. Permanent deletion also removes quarantined files while keeping a `sha256` tombstone to prevent duplicate re-uploads.

## Review and Publishing Pipeline

Content processing runs across four backend-managed queues:

```mermaid
flowchart TD
  IN[Web / ZIP / QQ / GitHub Issue Intake] --> STG[Validate & hash · Store in staging bucket]
  STG --> REV[Standalone review container claims item · Native vision review]
  REV -->|Approve| LOC[Draft Chinese fields & EN/JA translations · Validate completeness]
  REV -->|Needs review| MAN[Manual review queue in admin]
  REV -->|Reject| REJ[Mark rejected with reason]
  LOC --> PUB[Write to R2 public bucket · Publish work · Clean staging]
  PUB -->|Success| LIVE[Live on site · Purge Cloudflare cache · Notify]
  PUB -->|Transient error| RETRY[Persist in publication retry queue · Exponential backoff]
  MAN -->|Curator approves| BULK[manual-include bulk job completes & publishes]
```

**1. Image submission review and publishing**

Submissions from the web form (single images or ZIP), QQ group intake and GitHub Issue reconciliation are validated, deduplicated and staged in the private R2 bucket. The standalone review worker inspects the original image via native vision, drafts Chinese metadata and validates English and Japanese translations. Works missing valid EN/JA translations are never auto-published. Approved items are published immediately to the public R2 bucket; if publishing hits a transient error, the item enters a persistent retry queue with exponential backoff.

**2. Bilibili video sync and review**

After a creator registers their Bilibili UID, a scheduled sync job queries a local RSSHub instance, verifies creator ownership, deduplicates by BV ID and fetches covers and storyboard previews. Videos missing storyboard frames are retried automatically with backoff. Reviewers must inspect both the cover and storyboard frames, verify the work is AI-character fan content meeting the confidence threshold and save EN/JA translations. The site displays metadata and links directly to Bilibili for playback.

**3. Attribution, source corrections and takedown requests**

The Issue reconciler syncs `takedown`-labeled issues from `ai-girl-stickers`. Clear requests verified against the original submitter or curator are executed automatically; ownership disputes, permanent erasure requests or conflicting claims are routed to manual review. Once public pages and OpenAPI are verified, the reconciler replies to and closes the GitHub Issue.

**4. Curator bulk jobs**

Curators can queue four async batch jobs from the admin console: `ai-fill`, `translate`, `translate-topic` and `manual-include`, with optimistic version checks to protect manual edits.

## Built-in Review Tooling

The custom editorial plugin, skill rules and container runner scripts live directly inside [`ops/hermes/`](ops/hermes/) in this repository.

| Path | Responsibility |
| --- | --- |
| [`ops/hermes/editorial-plugin/plugin.yaml`](ops/hermes/editorial-plugin/plugin.yaml) | Plugin manifest declaring the 11 `dafeiyu-editorial` business tools |
| [`ops/hermes/editorial-plugin/__init__.py`](ops/hermes/editorial-plugin/__init__.py) | Tool implementation calling the loopback API, with cron-task gating and native vision checks |
| [`ops/hermes/editorial-skill/SKILL.md`](ops/hermes/editorial-skill/SKILL.md) | Editorial and multilingual guidelines for images, videos, topic translations and takedown requests |
| [`ops/hermes/config.yaml`](ops/hermes/config.yaml) | Standalone review container provider and plugin config (secrets stay in host env files) |
| [`ops/hermes/setup-review.py`](ops/hermes/setup-review.py) | Provisions and updates the `dafeiyu-review-cycle` scheduled job |
| [`ops/hermes/install-review.sh`](ops/hermes/install-review.sh), [`run-review.sh`](ops/hermes/run-review.sh), [`container.sh`](ops/hermes/container.sh) | Installs plugin/skill assets, prepares bridge credentials and runs short-lived review containers |

The plugin exposes 11 scoped tools: `dafeiyu_tasks`, `dafeiyu_claim`, `dafeiyu_read`, `dafeiyu_save_draft`, `dafeiyu_save_video`, `dafeiyu_save_request`, `dafeiyu_save_locale`, `dafeiyu_save_topic_locale`, `dafeiyu_topic_finish`, `dafeiyu_finish` and `dafeiyu_release`. The review agent operates strictly through these queue endpoints and cannot touch the database, R2 buckets, host shell or outbound messaging directly.

## Repository Layout

| Path | Responsibility |
| --- | --- |
| `apps/web/` | Astro 5 SSR frontend (4-language gallery, serial reader, videos, creator profiles and Markdown endpoints) |
| `apps/api/` | Hono API, Drizzle schema and migrations, R2 media services, review routes and scheduled jobs |
| `apps/admin/` | React + Vite admin console, served by the API at `/admin/` in production |
| `packages/shared/` | Shared types, validation schemas, blue-white design tokens and icon assets |
| `ops/` | Deployment scripts, Nginx configs, systemd units, Chromium check and built-in Hermes review tooling |
| `scripts/` | Legacy data import, R2 migration, parity verification and local helper scripts |
| `docs/` | Architecture, schema and API contracts |

## Local Development

We recommend Node.js 22.23.2. Supported versions match `^22.22.3 || ^24.16.0 || >=26.3.0`. Use pnpm 11.22.0 and PostgreSQL 16 with permission to enable `pg_trgm`. Use an isolated development database and separate R2 credentials.

```bash
pnpm install --frozen-lockfile
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
pnpm db:migrate
```

See [Production Operations · Environment Variables](ops/README.md#环境变量) for variable details. Start the API (`4331`), frontend (`4330`) and admin dev server (`5173`) in separate terminals:

```bash
pnpm dev:api
pnpm dev:web
pnpm dev:admin
```

Before signing in to `/admin/` for the first time, initialize an admin account with `DATABASE_URL`, `ADMIN_EMAIL` and `ADMIN_PASSWORD`:

```bash
pnpm --filter @dafeiyu/api admin:init
```

Run typechecks, tests and a full build before committing. Generate SQL migrations with `pnpm db:generate` when changing the Drizzle schema:

```bash
pnpm typecheck
pnpm test
pnpm build
```

## Documentation

- [Development Guidelines](AGENTS.md): Project boundaries, Git workflow and immutable contracts.
- [Architecture & Refactoring Spec](docs/架构与重构方案.md): Data model, R2 key layout, review state machines and API design.
- [Production Operations](ops/README.md): Deployment, rollback, environment variables, systemd timers and troubleshooting.
- [Hermes & Legacy Bridge](ops/hermes-switch.md): Relationship between the standalone review container and the legacy SSH bridge.

## Copyright

This is an unofficial fan archive. Image copyright always belongs to the original creator. Archiving or displaying a work on this site does not grant an MIT or any other open-source license over the artwork. Always follow the source and license notes shown on each work's detail page. The code in this repository is released under the MIT License; see [`LICENSE`](LICENSE).
