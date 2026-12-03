# PreCoach

## Dockerで起動する

Docker Desktopを起動した状態で、プロジェクトのルートディレクトリから実行します。

### PostgreSQLの初回設定

初回起動前にプロジェクトルートに `.env` を作成し、以下を設定してください。`.env` はGit管理対象外です。どちらのパスワードもローカル開発用に `admin` としています。共有環境や本番環境では必ず変更してください。

```dotenv
POSTGRES_PASSWORD=admin
PRECOACH_USER_PASSWORD=admin
VITE_HOST=0.0.0.0
VITE_PORT=5173
VITE_API_BASE_URL=
CORS_ORIGINS=http://localhost:5173
```

PostgreSQLだけを起動する場合:

```powershell
docker compose up -d postgres
```

初回起動時に `precoach` データベースと `precoach_user` を作成し、`docker/postgres/init/01-create-user-and-grants.sh` の権限設定を実行します。データは `postgres_data` ボリュームに保存されます。接続情報はホスト `localhost`、ポート `5432`、データベース `precoach`、ユーザー `precoach_user` です。

バックエンド起動時に `users`、`practices`、`practice_video_analyses` テーブルを自動作成します。新規登録・ログイン・練習データと動画分析の集計値はPostgreSQLに保存され、フロントエンドはログイン時に取得したトークンでAPIへアクセスします。

既存の `postgres_data` ボリュームを使っている場合、`.env` の変更だけではPostgreSQL内のパスワードは変わりません。コンテナ起動後に以下を実行して管理者パスワードを合わせてください。`precoach_user` のパスワードは既存ボリュームでは初期化時の値のままです。

```powershell
docker compose exec -it postgres psql -U postgres -d precoach
```

psqlのプロンプトで実行します。

```sql
ALTER ROLE postgres WITH PASSWORD 'admin';
ALTER ROLE precoach_user WITH PASSWORD 'admin';

GRANT CONNECT ON DATABASE precoach TO precoach_user;
GRANT USAGE ON SCHEMA public TO precoach_user;
GRANT CREATE ON SCHEMA public TO precoach_user;

GRANT SELECT, INSERT, UPDATE, DELETE
ON ALL TABLES IN SCHEMA public
TO precoach_user;

GRANT USAGE, SELECT
ON ALL SEQUENCES IN SCHEMA public
TO precoach_user;
```

PostgreSQLの状態を確認するには以下を実行します。

```powershell
docker compose exec postgres pg_isready -U precoach_user -d precoach
```

### アプリ全体の起動

```powershell
docker compose up --build
```

PostgreSQLは `localhost:5432` のみで待ち受け、Docker内の他サービスからは `postgres:5432` で接続できます。

起動後は以下のURLを開いてください。

- フロントエンド: http://localhost:5173
- APIリクエストはフロントエンド経由でバックエンドに転送されます。

バックエンドAPIへ直接アクセスする場合は http://localhost:8000 を使用できます。

`ipconfig` で確認したPCのIPv4アドレスを使って `http://<IPv4アドレス>:5173` を開くと、APIリクエストも同じホストの5173番ポートを経由します。

`VITE_API_BASE_URL` を空欄にすると、ブラウザーで開いたURL（5173番ポート）をAPI接続先として使います。別のURLを指定する場合も、ViteのAPIプロキシを利用するにはフロントエンドの5173番ポートを指定してください。`npm run dev` でDocker外から起動するときは、プロキシ先は既定で `http://localhost:8000` です。

```powershell
cd front
npm run dev
```

初回利用時はフロントエンドの「新規登録」からアカウントを作成してください。登録後にログインすると、ダッシュボードでアカウントごとの練習データを確認できます。

### 音声の文字起こし

録画終了後、「音声を文字起こし」を押すと、バックエンド内の faster-whisper が日本語音声をローカルで文字起こしします。初期モデルは軽量な `tiny` で、モデルファイルは初回リクエスト時にダウンロードされ、Dockerの `whisper_cache` ボリュームに保存されます。初回の文字起こしには時間がかかる場合があります。

### 録画動画の分析

録画終了後、動画から顔の向き・顔検出率・姿勢ランドマーク検出率を算出し、AIの改善アドバイスと練習履歴に反映します。姿勢ランドマーク検出率は姿勢の良し悪しを示すものではありません。動画ファイルは一時解析後に削除し、履歴には集計値のみを保存します。

依存関係やCompose設定を変更したあとにバックエンドを更新する場合:

```powershell
docker compose up -d --build back
```

### プレゼン評価のRAG

評価時は `back/knowledge/*.md` の評価基準をOllamaのEmbeddingモデルで検索し、関連する資料を採点プロンプトへ渡します。評価基準を追加・修正する場合はMarkdownファイルを追加してください。

AIは評価基準4項目を各25点、合計100点で採点します。スコアとフィードバックは練習履歴に保存され、ダッシュボードと成長記録に反映されます。既存の未採点練習はスコアなしとして表示されます。

初回利用前にEmbeddingモデルを取得してください。

```powershell
ollama pull nomic-embed-text
```

採点用モデル（既存）とEmbeddingモデルの両方をOllamaで起動できる状態にしてください。

### 同じネットワークの別端末からアクセスする

Dockerを起動しているPCのローカルIPアドレスを確認します。

```powershell
ipconfig
```

例えばローカルIPが `192.168.1.10` の場合、別端末のブラウザーから以下にアクセスします。

- フロントエンド: http://192.168.1.10:5173
- APIリクエストはフロントエンドの5173番ポート経由でバックエンドに転送されます。

接続できない場合は、Windows Defender ファイアウォールでTCPポート `5173` の受信を許可してください。また、接続する端末が同じWi-FiまたはLANに接続されていることを確認してください。

バックグラウンドで起動する場合は `-d` を付けます。

```powershell
docker compose up -d --build
```

コンテナの状態やログを確認するには、以下を実行します。

```powershell
docker compose ps
docker compose logs -f
```

停止する場合は以下を実行します。

```powershell
docker compose down
```

ソースコードはコンテナにマウントされているため、開発中の変更はフロントエンド・バックエンドの自動リロードに反映されます。