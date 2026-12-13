<div align="center">
  <img src="apps/web/public/favicon.png" width="120" alt="Blue Dafeiyu サイトアイコン">
  <h1>Blue Dafeiyu（藍色大肥魚）</h1>
  <p><strong>AI 娘二次創作オープンアーカイブ・投稿審査プラットフォーム（v2）</strong></p>
  <p>
    <a href="https://xn--pssy23gqgbz2d718b.com/"><img src="https://img.shields.io/website?url=https%3A%2F%2Fxn--pssy23gqgbz2d718b.com%2F&style=for-the-badge&label=site&up_message=online&down_message=offline" alt="サイトのオンライン状態"></a>
    <a href="apps/web/"><img src="https://img.shields.io/badge/frontend-Astro%205%20SSR-BC52EE?style=for-the-badge&logo=astro&logoColor=white" alt="Astro 5 SSR フロントエンド"></a>
    <a href="apps/api/"><img src="https://img.shields.io/badge/backend-Hono%20%2B%20PostgreSQL-E36002?style=for-the-badge&logo=postgresql&logoColor=white" alt="Hono + PostgreSQL バックエンド"></a>
    <a href="docs/%E6%9E%B6%E6%9E%84%E4%B8%8E%E9%87%8D%E6%9E%84%E6%96%B9%E6%A1%88.md#r2-%E5%AA%92%E4%BD%93"><img src="https://img.shields.io/badge/media-Cloudflare%20R2-F38020?style=for-the-badge&logo=cloudflare&logoColor=white" alt="Cloudflare R2 でメディアを配信"></a>
    <a href="package.json"><img src="https://img.shields.io/badge/Node.js-22.23.2-339933?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js 22.23.2 で動作確認済み"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/code%20license-MIT-2ea44f?style=for-the-badge" alt="コードは MIT ライセンス"></a>
  </p>
  <p>
    <a href="README.md">简体中文</a> ·
    <a href="README.en.md">English</a> ·
    <strong>日本語</strong>
  </p>
</div>

---

「Blue Dafeiyu（蓝色大肥鱼）」は、AI 製品の擬人化キャラクターに関するネタ画像、イラスト、漫画、立ち絵、設定資料、連載作品、Bilibili 二次創作動画を収集する非公式のオープンアーカイブです。UI は簡体字中国語、繁体字中国語、英語、日本語の 4 言語に対応し、各作品ページに出典、クレジット、利用許諾、原画ダウンロードリンクを掲載しています。

本番環境は v2 アーキテクチャへ移行済みで、`lmy414/bluedafeiyu` の `main` ブランチからデプロイしています。業務データは PostgreSQL、画像メディアは Cloudflare R2 で管理し、管理画面と OpenAPI v1 を提供しています。

## 主なリンク

| 用途 | リンク |
| --- | --- |
| 公式サイト | <https://xn--pssy23gqgbz2d718b.com/> |
| サイト内投稿（画像・ZIP） | <https://xn--pssy23gqgbz2d718b.com/submit> |
| Bilibili 動画作者の登録 | <https://xn--pssy23gqgbz2d718b.com/submit?mode=creator> |
| OpenAPI v1 インデックス | <https://xn--pssy23gqgbz2d718b.com/open-api/v1/index.json> |
| OpenAPI 仕様・サイト情報 | <https://xn--pssy23gqgbz2d718b.com/about#open-api> |
| コミュニティ（Discord・QQ グループ・WeChat） | <https://xn--pssy23gqgbz2d718b.com/community> |
| GitHub Issue からの画像投稿 | <https://github.com/lmy414/ai-girl-stickers/issues/new?template=sticker-submission.yml> |
| クレジット修正・削除依頼 | <https://github.com/lmy414/ai-girl-stickers/issues/new?template=takedown-request.yml> |
| 投稿窓口・旧画像アーカイブ | <https://github.com/lmy414/ai-girl-stickers> |

コミュニティの交流は [Discord](https://discord.gg/pmECYDChY) と [QQ グループ「蓝色大肥鱼」](https://qm.qq.com/q/pLsmlo1J0Q) で行っています。WeChat 公式アカウントの QR コードはコミュニティページに掲載しています。

## リポジトリの役割

| リポジトリ | 役割 |
| --- | --- |
| [`lmy414/bluedafeiyu`](https://github.com/lmy414/bluedafeiyu)（本リポジトリ） | v2 フロントエンド、Hono バックエンド、React 管理画面、共有パッケージ、内蔵審査ツール、運用設定 |
| [`lmy414/ai-girl-stickers`](https://github.com/lmy414/ai-girl-stickers) | GitHub Issue による投稿・クレジット修正・削除依頼の窓口、および v1 時代の画像アーカイブ保管 |

v2 への移行に伴い、原画、サムネイル、表示用画像、キャラクター立ち絵、作者アバターはすべて Cloudflare R2 の公開バケットから配信します。`ai-girl-stickers` は現在オンライン画像のダウンロード元としては使用しておらず、既存画像をそのまま保管しつつ GitHub Issue 窓口を継続しています。

## システム構成

下図は各コンポーネントの関係とデータフローのみを示しており、本番のホスト名・ポート・認証情報は含みません。

```mermaid
flowchart LR
  subgraph Entry["アクセスと投稿窓口"]
    V[ブラウザー・API クライアント]
    Q[QQ 投稿グループ]
    GH[GitHub Issue フォーム<br/>ai-girl-stickers]
  end

  subgraph Edge["エッジとリバースプロキシ"]
    CF[Cloudflare CDN<br/>Turnstile・キャッシュパージ]
    NG[Nginx]
  end

  subgraph App["v2 アプリケーション"]
    WEB[Astro 5 SSR フロントエンド<br/>apps/web]
    API[Hono API・React 管理画面<br/>apps/api · apps/admin]
    DB[(PostgreSQL 16)]
  end

  subgraph Storage["Cloudflare R2"]
    MEDIA[公開メディアバケット<br/>原画・サムネイル・表示画像]
    STAGE[非公開ステージングバケット<br/>審査待ち原画]
    BACKUP[非公開バックアップバケット<br/>DB 退避・削除隔離]
  end

  subgraph Automation["審査と定期ジョブ"]
    HM[独立 Hermes 審査コンテナ<br/>ops/hermes]
    LLM[視覚・多言語モデル]
    JOB[同期・照合・再試行ジョブ]
    RSS[RSSHub・Bilibili]
    FS[Feishu 通知アウトボックス]
  end

  V --> CF --> NG
  NG --> WEB
  NG --> API
  WEB --> API
  API --> DB
  API --> STAGE
  API --> MEDIA
  API --> BACKUP
  V -.->|直接配信・ダウンロード| MEDIA
  Q --> API
  GH <-->|投稿取込・検証・返信クローズ| JOB
  JOB --> DB
  JOB --> RSS
  JOB --> FS
  JOB --> BACKUP
  HM <-->|専用審査ツール| API
  HM --> LLM
```

### データとメディアの境界

- **PostgreSQL 16**：作品、キャラクター、カテゴリ、特集・連載、投稿キュー、動画・作者、削除申請、非同期バッチ、監査ログを管理します。`pg_trgm` と GIN インデックスにより多言語検索を行います。
- **Cloudflare R2 の 3 バケット構成**：公開バケットに原画と派生 WebP（サムネイル最大幅 480 px、表示用最大幅 1600 px）を配置し、サイト内ダウンロードと OpenAPI で同一 URL を共用します。非公開ステージングバケットは審査待ち原画、非公開バックアップバケットは定期 DB バックアップと削除隔離メディアを保管します。
- **公開状態と削除**：非表示は公開ページと一覧から除外します。削除申請による取り下げではメディアを隔離領域へ複製したうえで公開オブジェクトを削除し、Cloudflare キャッシュをパージします。完全削除時は隔離ファイルも削除し、再投稿防止のため `sha256` トゥームストーンのみを DB に残します。

## 審査・公開フロー

コンテンツ処理はバックエンド管理の 4 つのキューで動作します。

```mermaid
flowchart TD
  IN[Web / ZIP / QQ / GitHub Issue 投稿] --> STG[検証・ハッシュ照合・ステージング保存]
  STG --> REV[独立審査コンテナが取得・原画の視覚審査]
  REV -->|通過| LOC[中国語ドラフトと英日翻訳を作成・検証]
  REV -->|要確認| MAN[管理画面の手動確認キューへ]
  REV -->|不採用| REJ[理由を記録して却下]
  LOC --> PUB[R2 公開バケットへ書込・公開・一時画像削除]
  PUB -->|成功| LIVE[公開完了・Cloudflare パージ・通知]
  PUB -->|一時障害| RETRY[永続再試行キューへ記録・指数バックオフ]
  MAN -->|運営者が手動収録| BULK[manual-include バッチで補完し公開]
```

**（1）画像投稿の審査と公開**

Web フォーム（単体画像・ZIP）、QQ グループ、GitHub Issue から届いた投稿はファイル検証と重複確認のうえ非公開 R2 バケットに一時保存されます。独立審査タスクが原画を視覚確認し、中国語メタデータおよび英語・日本語翻訳を段階的に検証します。有効な英日翻訳がない作品は自動公開されません。承認後は直ちに派生画像を生成して公開バケットへ書き込みます。公開処理で一時エラーが発生した場合は永続リトライキューへ記録され、定期ジョブが指数バックオフで再試行します。

**（2）Bilibili 動画の同期と審査**

作者が Bilibili UID を登録すると、動画同期ジョブがローカルの RSSHub から最近の公開動画を取得し、作者一致と BV 番号の重複を確認してカバー画像とプレビューフレームを保存します。プレビューフレームが欠けた待機動画は同一ジョブがバックオフ付きで自動補完します。動画審査ではカバーとプレビューフレームの両方を確認し、AI キャラクターの二次創作であること・信頼度下限・英日翻訳を満たした場合のみ公開します。動画自体は転載せず、Bilibili 元ページへのリンクを掲載します。

**（3）クレジット修正・出典訂正・削除依頼**

照合ジョブが `ai-girl-stickers` の `takedown` ラベル付き Issue を定期取得します。元投稿者または運営者による明確な依頼はルールに沿って処理し、権利確認や完全削除が必要な案件は手動確認へ回します。公開ページと OpenAPI の反映を確認後、元の Issue に結果を返信してクローズします。

**（4）運営者向け非同期バッチ**

管理画面から `ai-fill`（欠損フィールド補完）、`translate`（英日再翻訳）、`translate-topic`（特集翻訳）、`manual-include`（手動収録の補完公開）の 4 種類を作成できます。バージョンチェックにより手動編集済みの内容を保護します。

## 内蔵審査ツール

自作の審査プラグイン、スキル規定、コンテナ実行スクリプトはすべて本リポジトリの [`ops/hermes/`](ops/hermes/) に収めています。

| パス | 役割 |
| --- | --- |
| [`ops/hermes/editorial-plugin/plugin.yaml`](ops/hermes/editorial-plugin/plugin.yaml) | `dafeiyu-editorial` の 11 ツールを定義するプラグインマニフェスト |
| [`ops/hermes/editorial-plugin/__init__.py`](ops/hermes/editorial-plugin/__init__.py) | ループバック API のみを呼び出すツール実装（定期タスク制限とネイティブ視覚チェック付き） |
| [`ops/hermes/editorial-skill/SKILL.md`](ops/hermes/editorial-skill/SKILL.md) | 画像、動画、特集翻訳、削除申請の審査・多言語ガイドライン |
| [`ops/hermes/config.yaml`](ops/hermes/config.yaml) | 独立審査コンテナのモデルプロバイダーとプラグイン設定（API キーはホスト側の環境ファイルで管理） |
| [`ops/hermes/setup-review.py`](ops/hermes/setup-review.py) | 定期審査ジョブ `dafeiyu-review-cycle` の登録・更新 |
| [`ops/hermes/install-review.sh`](ops/hermes/install-review.sh)、[`run-review.sh`](ops/hermes/run-review.sh)、[`container.sh`](ops/hermes/container.sh) | プラグインとスキルの配置、ブリッジ環境生成、短寿命コンテナ実行スクリプト |

プラグインは `dafeiyu_tasks`、`dafeiyu_claim`、`dafeiyu_read`、`dafeiyu_save_draft`、`dafeiyu_save_video`、`dafeiyu_save_request`、`dafeiyu_save_locale`、`dafeiyu_save_topic_locale`、`dafeiyu_topic_finish`、`dafeiyu_finish`、`dafeiyu_release` の 11 ツールを公開します。審査エージェントはこれらのキュー API のみを経由して動作し、DB・R2・ホストコマンド・外部送信へ直接アクセスできません。

## リポジトリ構成

| パス | 役割 |
| --- | --- |
| `apps/web/` | Astro 5 SSR フロントエンド（4 言語ギャラリー、連載リーダー、動画、作者ページ、Markdown 出力） |
| `apps/api/` | Hono API、Drizzle スキーマ・マイグレーション、R2 メディア処理、審査 API、定期ジョブ |
| `apps/admin/` | React + Vite 管理画面（本番では API が `/admin/` で配信） |
| `packages/shared/` | 共通型定義、バリデーション、青白デザイン変数、アイコン素材 |
| `ops/` | デプロイスクリプト、Nginx 設定、systemd ユニット、Chromium チェック、内蔵審査ツール |
| `scripts/` | 旧データ移行、R2 移行、互換性検証、ローカル補助スクリプト |
| `docs/` | アーキテクチャおよび仕様ドキュメント |

## ローカル開発

Node.js 22.23.2 を推奨します。対応範囲は `^22.22.3 || ^24.16.0 || >=26.3.0` です。pnpm 11.22.0 と PostgreSQL 16（`pg_trgm` 拡張を有効化できる権限）が必要です。開発用の独立したデータベースと R2 設定を用意してください。

```bash
pnpm install --frozen-lockfile
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
pnpm db:migrate
```

環境変数の詳細は [本番運用 · 環境変数](ops/README.md#环境变量) を参照してください。設定後、3 つのターミナルで各サーバーを起動します（既定ポート：API `4331`、フロントエンド `4330`、管理画面 Vite `5173`）：

```bash
pnpm dev:api
pnpm dev:web
pnpm dev:admin
```

初回ログイン前に `DATABASE_URL`、`ADMIN_EMAIL`、`ADMIN_PASSWORD` を指定して管理者アカウントを初期化します。

```bash
pnpm --filter @dafeiyu/api admin:init
```

コミット前に型チェック、テスト、ビルドを実行してください。スキーマ変更時は `pnpm db:generate` でマイグレーション SQL を生成します。

```bash
pnpm typecheck
pnpm test
pnpm build
```

## ドキュメント

- [開発規約](AGENTS.md)：プロジェクト境界、Git 運用ルール、不変契約。
- [アーキテクチャ設計](docs/架构与重构方案.md)：データモデル、R2 キー設計、審査フロー、API 仕様。
- [本番運用](ops/README.md)：デプロイとロールバック、環境変数、6 つの systemd タイマー、障害対応。
- [Hermes と旧ブリッジ](ops/hermes-switch.md)：独立審査コンテナと旧 SSH ブリッジの関係。

## 著作権

本プロジェクトは非公式の同人アーカイブです。収録画像の著作権は常に原作者に帰属します。サイトへの掲載や公開によって、画像に MIT などのオープンソースライセンスが付与されることはありません。再利用の際は、各作品詳細ページに記載された出典と利用許諾に従ってください。本リポジトリのコードは MIT ライセンスで公開しています（[`LICENSE`](LICENSE) 参照）。
