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

Version 2 uses PostgreSQL for application data and Cloudflare R2 for media. It includes an admin console and OpenAPI v1.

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
| [`lmy414/bluedafeiyu`](https://github.com/lmy414/bluedafeiyu) (this repo) | v2 frontend, Hono API, React admin console, shared packages, review endpoints and deployment configuration |
| [`lmy414/ai-girl-stickers`](https://github.com/lmy414/ai-girl-stickers) | GitHub Issue intake for submissions, credit corrections and takedowns, plus preserved v1 image history |

Since migrating to v2, all live originals, thumbnails, display images, character portraits and creator avatars are served directly from Cloudflare R2. `ai-girl-stickers` is no longer the live download source for site images; existing files there are preserved for archival links while GitHub Issue workflows remain active.

## Architecture

The diagram shows how submissions move through review and publication.

```mermaid
flowchart LR
  subgraph Entry["Visitors & Intake"]
    V[Browser & API Clients]
    Q[QQ Submission Adapter]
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
    REVIEW[Review Worker]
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
  Q -->|Authenticated submissions| API
  GH <-->|Pull intake, verify & reply/close| JOB
  JOB --> DB
  JOB --> RSS
  JOB --> FS
  JOB --> BACKUP
  REVIEW <-->|Loopback review API| API
  REVIEW --> LLM
```

### Data and Media Boundaries

- **PostgreSQL 16**: Stores works, characters, categories, topics and serials, submission queues, videos and creators, takedown requests, async bulk jobs and audit logs, with `pg_trgm` and GIN indexes for multilingual search.
- **Three Cloudflare R2 buckets**: The public media bucket serves originals and derived WebP images (480 px max thumbnail width, 1600 px max display width) shared by site downloads and OpenAPI. The private staging bucket holds unreviewed originals. The private backup bucket holds scheduled database backups and quarantined takedown media.
- **Visibility and takedown**: Hiding a work removes it from public listings and pages. Takedown copies media into private quarantine, removes public objects and purges Cloudflare cache. Permanent deletion also removes quarantined files while keeping a `sha256` tombstone to prevent duplicate re-uploads.

## Review and Publishing Pipeline

Workers can query five kinds of pending work. These cover image submissions, videos, rights requests, admin jobs and topic translations. A worker lists available items, then claims and submits them individually. The backend validates and publishes content. Separate jobs handle video sync, Issue reconciliation, publication retries, Feishu notification retries and database backups.

The diagram follows an image submission through publication. Topic translations have a separate queue and share the admin job API.

```mermaid
flowchart TD
  IN[Web / ZIP / QQ / GitHub Issue Intake] --> STG[Validate & hash · Store in staging bucket]
  STG --> REV[Review worker claims submission and inspects original]
  REV -->|Approve| LOC[Draft Chinese fields & EN/JA translations · Validate completeness]
  REV -->|Needs review| MAN[Manual review queue in admin]
  REV -->|Reject| REJ[Mark rejected with reason]
  LOC --> PUB[Write to R2 public bucket · Publish work · Clean staging]
  PUB -->|Success| LIVE[Live on site · Purge Cloudflare cache · Notify]
  PUB -->|Transient error| RETRY[Persist in publication retry queue · Exponential backoff]
  MAN -->|Curator approves| BULK[manual-include bulk job completes & publishes]
```

**1. Image submission review and publishing**

The site validates and deduplicates files from web forms, ZIP archives, authenticated QQ submissions and GitHub Issues, then stages the originals in a private R2 bucket. QQ group moderation runs separately. Ordinary chat messages do not enter the submission queue.

The review worker inspects the original, drafts the Chinese text and submits English and Japanese translations separately. The backend validates all three languages and the review decision before generating derivatives and publishing to R2. Transient failures enter a persistent retry queue with exponential backoff. The `published` state confirms publication.

**2. Bilibili video sync and review**

After a creator registers their Bilibili UID, a scheduled sync job queries a local RSSHub instance, verifies creator ownership, deduplicates by BV ID and fetches covers and storyboard previews. Videos missing storyboard frames are retried automatically with backoff. Reviewers must inspect both the cover and storyboard frames, verify the work is AI-character fan content meeting the confidence threshold and save EN/JA translations. The site displays metadata and links directly to Bilibili for playback.

**3. Attribution, source corrections and takedown requests**

The Issue reconciler syncs `takedown`-labeled issues from `ai-girl-stickers`. Clear requests verified against the original submitter or curator are executed automatically; ownership disputes, permanent erasure requests or conflicting claims are routed to manual review. Once public pages and OpenAPI are verified, the reconciler replies to and closes the GitHub Issue.

**4. Curator bulk jobs**

Curators can queue four async batch jobs from the admin console: `ai-fill`, `translate`, `translate-topic` and `manual-include`, with optimistic version checks to protect manual edits.

## Review API and Workers

This repository defines the [review routes](apps/api/src/routes/hermes/index.ts), [task leases](apps/api/src/routes/hermes/protocol.ts) and [content validation](apps/api/src/routes/hermes/editorial.ts). Workers use the loopback API to retrieve evidence, save progress and submit decisions. The site handles database writes, R2 operations and Feishu notifications.

You can use the Hermes plugin, [editorial guidelines](ops/hermes/editorial-skill/SKILL.md) and container scripts in [`ops/hermes/`](ops/hermes/) or connect another worker that implements the same protocol. Before switching, stop the current worker from claiming new items and let any active tasks finish.

## Repository Layout

| Path | Responsibility |
| --- | --- |
| `apps/web/` | Astro 5 SSR frontend (4-language gallery, serial reader, videos, creator profiles and Markdown endpoints) |
| `apps/api/` | Hono API, Drizzle schema and migrations, R2 media services, review routes and scheduled jobs |
| `apps/admin/` | React + Vite admin console, served by the API at `/admin/` in production |
| `packages/shared/` | Shared types, validation schemas, blue-white design tokens and icon assets |
| `ops/` | Deployment scripts, Nginx configs, systemd units, Chromium check and optional Hermes review tools |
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
- [Production Operations](ops/README.md) covers deployment, configuration, scheduled jobs and health checks.
- [Review Worker Integration](ops/hermes-switch.md) covers compatibility requirements, switching workers and rollback.

## Copyright

This is an unofficial fan archive. Image copyright always belongs to the original creator. Archiving or displaying a work on this site does not grant an MIT or any other open-source license over the artwork. Always follow the source and license notes shown on each work's detail page. The code in this repository is released under the MIT License; see [`LICENSE`](LICENSE).
