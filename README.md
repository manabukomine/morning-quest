# 朝クエスト

GitHub Pages 用ファイル一式です。

## アップロードするもの

- index.html
- manifest.json
- service-worker.js
- .nojekyll
- icons/icon-192.png
- icons/icon-512.png
- cloud-sync.js
- supabase.min.js

GitHub Pages は Settings → Pages → Deploy from a branch → main / (root) で公開します。

クラウド同期の初回設定は [CLOUD_SETUP.md](CLOUD_SETUP.md) を参照してください。`supabase-setup.sql` はSupabase側で実行する設定ファイルです。個人のポイント・JSONバックアップ・パスワードはGitHubへアップロードしません。
