# クラウド保存（Supabase）フェーズ1

## 方針
- 利用者は当面、管理者（Matt）1名。講師向けの画面・招待機能は作らない。
- テーブルとRLSは講師が増えても作り直さずに済む形にしておく（講師は自分の評価のみ、管理者は全員分を閲覧）。
- Supabaseの設定がない環境（本番を含む）では、これまでどおりlocalStorageだけで動く。
- ブラウザが使うのは公開可能キー（publishable / anon）のみ。`service_role` / secret キーは使わない。

## 仕組み
| ファイル | 役割 |
|---|---|
| `supabase/migrations/20261219000000_cloud_reviews.sql` | テーブル・RLS・`sync_reviews` 関数 |
| `api/config.js` | Vercel環境変数からSupabase URLと公開可能キーを返す（secretキーが設定されていたら返さない） |
| `review-merge.js` | 評価の比較（新規／同一／どちらが新しいか）。JSON読み込みとクラウド照合で共通 |
| `cloud-sync.js` | ログイン、未送信キュー、再送、クラウドからの取得 |
| `vendor/supabase.js` | supabase-js 2.120.1（UMD、オフライン用に同梱） |

- 評価ごとに `updatedAt`（最終編集時刻）を記録。理由・メモ・修正案の編集でも更新される。
- 削除・取り消しは「削除済み」として記録し、他の端末にも反映する（DBは論理削除）。
- 変更はまず端末に保存し、未送信キューからクラウドへ送る。失敗したら3秒〜60秒の間隔で自動再送。
- クラウド側の `sync_reviews` は (ユーザー, 質問ID) ごとに1行。同じ内容は「同一」、古いデータは既存を上書きしない。何度送っても重複しない。
- 評価した時点の質問文を `question_snapshot` に保存（AI承認質問も別端末で復元される）。

## Supabase で行う設定（初回のみ）
1. プロジェクトを作成（リージョンは Northeast Asia (Tokyo) 推奨）。
2. SQL Editor で `supabase/migrations/20261219000000_cloud_reviews.sql` を実行（再実行しても安全）。
3. Authentication → Sign In / Providers
   - Email を有効にする。
   - 「Allow new users to sign up」をオフ（アプリからはアカウントを作らない）。
4. Authentication → Emails → 「Magic Link」テンプレートの本文に `{{ .Token }}` を入れる（6桁コードがメールに載るようにする）。
   例：`<p>ログインコード：<strong>{{ .Token }}</strong></p>`
5. Authentication → Users → 「Add user」で自分のメールアドレスを登録。
6. SQL Editor で自分を管理者にする：
   ```sql
   update public.profiles set role = 'admin'
   where id = (select id from auth.users where email = 'あなたのメールアドレス');
   ```
7. Project Settings → API Keys から次の2つを確認（チャットやGitHubには貼らない）：
   - Project URL（`https://xxxx.supabase.co`）
   - Publishable key（`sb_publishable_...`）。古い形式なら anon key。

## Vercel で行う設定
Settings → Environment Variables に、**Preview 環境だけ**を対象にして登録する（Productionにはまだ入れない）。
- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`

登録後、Preview を再デプロイする。

メールのコード方式なので、Auth の Redirect URL 設定は不要。

## スマートフォンの既存データの移行手順
1. **まず本番URL（評価したときのURL）でJSONを書き出し、別の場所にも保存する。**
   Preview と本番は別のURLなので、端末内のデータは自動では見えない。
2. Preview のURLを開き、「データ」→「クラウド同期」でメールアドレスを入力し、届いたコードでログインする。
3. 「バックアップを読み込む」でJSONを選ぶ。件数（新規・重複・どちらが新しいか）を確認して確定。
   - 元のJSONは `review_imports` にそのまま保存される。
   - 内容が異なり読み込む側が新しいものは、チェックを入れたときだけ上書き。
4. 同じJSONをもう一度選び、「追加・更新する評価はありません」になることを確認。
5. 本番URL側のlocalStorageは消さない。

端末にすでに評価がある状態でログインした場合は、「この端末の評価をクラウドへ移行」の確認画面が出る。確定前に件数を確認でき、移行前のデータは端末内（`jimosen-question-review-v1-backup-日付`）とクラウド（`review_imports`）に残る。

## テスト
- `/tmp` のローカルPostgreSQLで、スキーマの再実行・RLS（他人の行の閲覧/更新不可、権限昇格不可、匿名不可）・`sync_reviews` の冪等性を確認済み。
- ヘッドレスChromeで、ローカル動作（判定・取り消し・詳細編集・書き出し・旧形式JSON読み込み・重複防止・上書き確認・AI質問の復元）と、
  Supabaseを模したモックでの2端末同期（移行・自動保存・削除の同期・オフライン再送・他端末の編集の反映・サインアウト）を確認済み。
- 実際のSupabaseでの確認は、上の設定後に Preview で行う。

## フェーズ2以降に回したもの
- `questions` / `ai_question_candidates` テーブルは作成のみ。アプリからの書き込みは未実装。
- 管理者向けの集計画面（現状は Supabase のテーブル画面またはSQLで確認）。
