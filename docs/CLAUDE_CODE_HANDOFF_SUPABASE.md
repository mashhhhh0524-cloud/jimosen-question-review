# 仕様書：Supabase クラウド保存の設定と検証（Claude Code 向け）

最終更新：2026-12-20
対象リポジトリ：`mashhhhh0524-cloud/jimosen-question-review`
作業ブランチ：`feat/ai-question-generation-foundation`（PR #1・Draft・未マージ）

この文書は、Claude Code（Mattさんのパソコン上）が、クラウド保存の**設定・接続・検証・データ移行**を最後までやり切るための仕様書です。アプリ側の実装はすでにこのブランチにあります。新しく大きな実装をするのではなく、設定してつなぎ、完了条件を一つずつ確かめることが目的です。

---

## 0. 最重要ルール（すべての作業に優先）

1. **スマートフォンに保存されている評価データを失わない。** localStorage を消す操作・コード変更はしない。
2. **本番環境を変更しない。** `main` へのマージ・push、Vercel の Production 環境変数の変更、本番の再デプロイはしない。作業は Preview だけで行う。
3. **秘密情報をチャット・コード・GitHub に書かない。** `service_role` / `sb_secret_` キー、DBパスワード、Supabaseのアクセストークンは扱わない。公開可能キー（`sb_publishable_...` または anon）も**リポジトリには書かない**（Vercel 環境変数にだけ入れる）。
4. **既存の Gemini 機能を壊さない。** `api/generate-questions.js` と `ai-generator.js` は変更しない。
5. 判断に迷う操作（データ削除、上書き、本番に関わる設定）は、実行前に Matt さんに確認する。

---

## 1. 前提と方針

- 利用者は当面 **Matt さん1人（管理者）**。講師向けのログイン画面・招待・講師ごとの画面は作らない。
- ただしテーブルと RLS は、将来講師が増えても作り直さずに済む形になっている（講師は自分の評価だけ、管理者は全員分を閲覧）。
- Supabase が未設定の環境（本番を含む）では、アプリはこれまでどおり localStorage だけで動く。

---

## 2. 現在の実装状況（コミット `2347ad9` 以降）

| ファイル | 内容 |
|---|---|
| `supabase/migrations/20261219000000_cloud_reviews.sql` | テーブル・RLS・`sync_reviews` 関数（再実行しても安全） |
| `api/config.js` | Vercel の `SUPABASE_URL` と `SUPABASE_PUBLISHABLE_KEY`（または `SUPABASE_ANON_KEY`）を返す。secret キーが入っていたら返さない |
| `review-merge.js` | 評価の照合（新規／同一／どちらが新しいか） |
| `cloud-sync.js` | メールの6桁コードでのログイン、未送信キュー、自動再送、取得、端末データの移行 |
| `vendor/supabase.js` | supabase-js 2.120.1（UMD、同梱） |
| `app.js` / `index.html` / `styles.css` | `updatedAt`・削除記録の追加、読み込み前の確認画面、クラウド同期の画面 |
| `service-worker.js` | Supabase と `/api` をキャッシュしない。アプリのファイルはネットワーク優先 |
| `docs/CLOUD_SYNC_PLAN.md` | 仕組みと手順の詳細 |
| `tests/` | SQL テストと E2E テスト（6章） |

### テーブル
- `profiles`：id（auth.users）、display_name、role（admin / tutor、既定 tutor）。新規ユーザー作成時にトリガーで自動作成。role はユーザー自身では変更できない。
- `question_reviews`：(user_id, question_id) で一意。judgement は `適切 / 不適切 / 修正 / 保留`（**画面表示は「修正したい」だが保存値は `修正`**）。reason、note、revised_question、reviewed_at、updated_at（同期の新旧判定に使う最終編集時刻）、deleted_at（論理削除）、question_snapshot、source、source_device_id。
- `review_imports`：JSON 読み込み・端末移行のたびに元データ（raw）と結果を保存するバックアップ。
- `questions` / `ai_question_candidates`：フェーズ2用。作成のみで、アプリからはまだ書き込まない。

### 同期の規則
- 変更はまず端末に保存し、未送信キュー（`jimosen-cloud-outbox-v1`）からクラウドへ送る。失敗時は3秒〜60秒の間隔で自動再送。
- `sync_reviews` は同じ内容なら「同一」、クラウドの方が新しければ上書きしない。何度送っても重複しない。
- 端末に評価がある状態で初めてログインすると、件数を確認する画面を出してから移行する。移行前のデータは端末内（`jimosen-question-review-v1-backup-日付`）とクラウド（`review_imports`）に残る。

### 検証済み・未検証
- 検証済み：ローカル PostgreSQL でスキーマの再実行、RLS（他人の行は読めない・書けない、role の昇格不可、匿名ユーザー不可）、`sync_reviews` の冪等性。ヘッドレス Chrome で、ローカル動作と、Supabase を模したモックでの2端末同期。
- **未検証**：実際の Supabase との接続、Preview 上での Gemini 生成、実機（iPhone）での動作。これが今回の作業の中心。

---

## 3. 作業の順番と完了条件

### T0. スマホの評価データを書き出す（Matt さんが手で行う・最優先）
Claude Code からはスマホの中は見えない。**これが終わるまで T7 の移行には進まない。**

1. 評価したときと**同じ場所**で開く。
   - Safari で評価した → Safari で本番 URL `https://jimosen-question-review.vercel.app` を開く。
   - ホーム画面に追加したアプリで評価した → **そのアプリから**開く（iPhone では Safari とホーム画面アプリの保存場所が別）。
2. 「データ」→「JSONを書き出す」。
3. ファイルを Google Drive などにも保存する。
4. 書き出したファイルを開き、`reviews` の件数がスマホ画面の「評価済み」の数と同じか確認する。

完了条件：JSON ファイルが、スマホ以外の場所に保存されている。

### T1. 最初に Matt さんへ確認すること
- アプリへのログインに使う**メールアドレス**（Supabase にユーザー登録し、管理者にする）。
- Supabase プロジェクトをすでに作ったか。作っていれば、そのプロジェクト名。

### T2. Supabase プロジェクトの準備
1. Supabase CLI でログインし、プロジェクトを確認する：`supabase login`（ブラウザで Matt さんが承認）→ `supabase projects list`。
2. プロジェクトがなければ作成する。リージョンは **Northeast Asia (Tokyo)**。DB パスワードは Matt さんがパスワード管理ツールで作って保管する（Claude Code は入力しない）。
3. このリポジトリで `supabase link --project-ref <ref>` を実行する。
4. マイグレーションを反映する：`supabase db push`。
   - CLI が使えない場合は、ダッシュボードの SQL Editor に `supabase/migrations/20261219000000_cloud_reviews.sql` の全文を貼って実行してもよい。

完了条件：Table Editor に `profiles`, `question_reviews`, `review_imports`, `questions`, `ai_question_candidates` があり、すべて **RLS enabled** になっている。Database → Functions に `sync_reviews` と `is_admin` がある。

### T3. 認証の設定（ダッシュボード）
1. Authentication → Sign In / Providers：**Email を有効**にし、**「Allow new users to sign up」をオフ**にする。
2. Authentication → Emails → テンプレート「**Magic Link**」の本文に `{{ .Token }}` を入れる。例：
   ```html
   <h2>JIMOSEN ログインコード</h2>
   <p>次のコードをアプリに入力してください：<strong>{{ .Token }}</strong></p>
   ```
3. OTP の桁数は既定（6桁）のままにする（アプリは6〜10桁を受け付ける）。
4. 注意：Supabase 標準のメール送信は1時間あたりの送信数が少ない。1人で使う分には問題ないが、コードの再送を繰り返すと届かなくなることがある。

完了条件：上記3点が設定されている。

### T4. Matt さんのユーザーを作り、管理者にする
1. Authentication → Users → **Add user → Send invitation** で、T1 のメールアドレスを登録する（パスワードは不要）。
2. SQL Editor で実行：
   ```sql
   update public.profiles set role = 'admin'
   where id = (select id from auth.users where email = 'T1のメールアドレス');
   select p.role, u.email from public.profiles p join auth.users u on u.id = p.id;
   ```
3. **要確認**：招待メールのリンクを押していない状態でも、アプリから6桁コードでログインできるか（T6 で確認）。できない場合は、招待メールのリンクを一度開いてから再度試す。それでもだめなら、Add user → Create new user（Auto Confirm User をオン）で作り直す。パスワード欄は Matt さんが入力する。

完了条件：`profiles` に Matt さんの行があり、role が `admin`。

### T5. Vercel の環境変数（Preview のみ）
1. `vercel link`（プロジェクト `jimosen-question-review`）。
2. 次の2つを **Preview 環境だけ**に追加する。値は Matt さんが CLI の入力画面に貼る。Claude Code は値を表示・記録しない。
   ```
   vercel env add SUPABASE_URL preview
   vercel env add SUPABASE_PUBLISHABLE_KEY preview
   ```
   - URL は `https://<ref>.supabase.co`。キーは Project Settings → API Keys の **Publishable key**（`sb_publishable_...`）。古い形式しかなければ anon key。
   - **secret / service_role キーは絶対に入れない**（入れても `api/config.js` は返さないが、入れないこと）。
   - ブランチを聞かれたら空欄（すべての Preview ブランチ）でよい。
3. `vercel env ls` で、`GEMINI_API_KEY` が Preview にもあることを確認する（なければ Matt さんに伝える）。
4. Preview を再デプロイする（このブランチに push するか、`vercel redeploy <最新のPreviewのURL>`）。
5. Production の環境変数は**変更しない**。

完了条件：Preview の URL で `/api/config` を開くと `{"cloud":true, ...}` が返る。本番 URL の `/api/config` は 404 のまま（本番は `main` で、このファイルがないため）。

### T6. Preview での動作確認（PC）
1. Preview の URL を確認する（`vercel ls`、または PR #1 の Vercel コメント）。
   - Vercel の Deployment Protection（Vercel Authentication）が有効だと、Vercel にログインしていない端末では Preview を開けない。スマホで確認するときは、スマホで Vercel にログインしてもらうか、Matt さんに確認したうえで「Shareable Link」を使う。**保護を外す設定変更はしない。**
2. PC の Preview で「データ」→「クラウド同期」→ メールアドレス → コード入力 → ログインできることを確認する。
3. 1問評価する → Supabase の `question_reviews` に行が増える。
4. 理由・メモ・修正案を編集する → 同じ行の reason / note / revised_question / updated_at が変わる。
5. 判定を取り消す → その行の deleted_at が入る（行は消えない）。
6. 再読み込みしても評価が残っている。
7. 「AI生成」で質問を1回生成できる（Gemini が Preview で動く）。生成された候補を承認し、その質問を評価すると、`question_snapshot` に質問の内容が入る。
8. ブラウザの開発者ツールでネットワークを確認し、`service_role` / `sb_secret_` を含むものが一切ないことを確認する。

### T7. スマホの既存データの移行（T0 の JSON を使う）
1. PC の Preview（ログイン済み）で「データ」→「バックアップを読み込む」→ T0 の JSON を選ぶ。
2. 確認画面の件数をスクリーンショットで残し、Matt さんに見せる。件数が T0 の数と合っていることを確認する。
   - 「内容が異なり、読み込む側が新しい」の上書きチェックは、Matt さんの指示がない限り入れない。
3. 確定する → 結果画面（追加・更新・重複・既存を保持・対象外）を記録する。
4. **同じ JSON をもう一度選ぶ** →「追加・更新する評価はありません」になる。`question_reviews` の行数が増えていない。
5. `review_imports` に読み込みの記録（raw に元の JSON）が残っている。
6. 本番 URL のスマホ側 localStorage には一切触れない。

### T8. スマホと PC の同期確認
1. スマホで Preview の URL を開き、同じメールアドレスでログインする。
   - スマホの Preview 側に評価がなければ、確認画面なしでクラウドの評価が表示される。
   - スマホの Preview 側にも評価があれば、移行の確認画面が出る。件数を見て Matt さんが判断する。
2. スマホで1問評価する → PC で「今すぐ同期」を押すか、タブを開き直すと表示される。
3. PC で理由を編集する → スマホで同様に反映される。
4. スマホを機内モードにして評価する → 画面上部に「未同期1件」と出る → 機内モードを解除すると自動で送られる。

### T9. 権限の確認（RLS）
- `tests/sql/rls_sync_test.sql` はローカル用。実環境では次を確認する：
  - ログアウト状態で、ブラウザのコンソールから `question_reviews` を select しても0件、またはエラーになる。
  - 2人目のテストユーザーを作れる場合（Matt さんの了承を得てから）は、tutor のままの2人目から Matt さんの行が見えないこと。確認後、テストユーザーは削除する。

---

## 4. 完了条件チェックリスト（元の引き継ぎ資料に対応）

- [ ] Supabase にログインできる（T6-2）
- [ ] 質問を評価するとクラウドに保存される（T6-3）
- [ ] アプリを閉じて再度開いても評価が残る（T6-6）
- [ ] スマートフォンと PC で同じ評価が見える（T8）
- [ ] 評価理由・メモ・修正案も同期される（T6-4, T8-3）
- [ ] JSON バックアップをインポートできる（T7）
- [ ] 同じ JSON を複数回読み込んでも重複しない（T7-4）
- [ ] 既存の質問評価機能が正常に動作する（T6、`tests/e2e/test_local.py`）
- [ ] Gemini の質問生成機能が正常に動作する（T6-7）
- [ ] 講師と管理者のデータアクセスが適切に制限される（T9）
- [ ] 本番環境に影響を与えていない（T5-5、本番 URL の `/api/config` が 404 のまま、`main` が `79bd819` のまま）

すべて確認できたら、結果（スクリーンショット、件数）を PR #1 の説明かコメントにまとめ、Matt さんに報告する。**PR を Ready にする・マージするのは Matt さんの指示があってから。**

---

## 5. 不具合が出たときの切り分け

| 症状 | 確認すること |
|---|---|
| 画面上部が「ローカル保存」のまま | Preview の `/api/config` の応答。`cloud:false` なら環境変数の名前・対象環境・再デプロイ。URL は `https://xxxx.supabase.co` の形式でないと無視される |
| 「登録されていないメールアドレスです」 | T4 のユーザー登録。sign up オフのため、未登録のアドレスではログインできない |
| コードのメールが届かない | 迷惑メールフォルダ、Supabase のメール送信の上限（時間をおく）、テンプレートに `{{ .Token }}` があるか |
| 「未同期N件」が消えない | ブラウザのコンソールのエラー。`sync_reviews` の権限（authenticated に execute があるか） |
| 古い画面が表示される | Service Worker の更新。一度ページを閉じて開き直す。キャッシュ名は `jimosen-question-review-v3` |

修正が必要な場合は、このブランチで小さく直し、`tests/` を再実行してから push する。

---

## 6. テストの実行方法

```bash
# E2E（Playwright が必要：pip install playwright && playwright install chromium）
python3 tests/e2e/test_local.py   # ローカル動作・JSON読み込み・重複防止
python3 tests/e2e/test_cloud.py   # 2端末同期（Supabase を模したモック）
# 既存の Chrome を使う場合：CHROME_PATH=/path/to/chrome python3 tests/e2e/test_local.py

# SQL（ローカルの PostgreSQL 16 に対して）
psql -f tests/sql/supabase_stub.sql
psql -f supabase/migrations/20261219000000_cloud_reviews.sql
psql -f tests/sql/rls_sync_test.sql
```
`tests/sql/` は Supabase の `auth` スキーマを模した簡易版。**本番や実際の Supabase プロジェクトには実行しない。**

---

## 7. 今回やらないこと（フェーズ2以降）
- 講師アカウント・講師向け画面
- 管理者向けの集計画面（当面は Supabase の Table Editor / SQL で見る）
- `questions` / `ai_question_candidates` へのアプリからの書き込み、評価済み事例を AI 生成のプロンプトに反映する機能
- `main` へのマージと本番への公開
