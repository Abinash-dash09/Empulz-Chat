# Render Deployment & Cutover Guide (`master`)

## 1. Pre-Cutover Checklist

1. **Back up Supabase Postgres**:
   ```bash
   pg_dump "$DATABASE_MIGRATION_URL" --format=custom --no-owner --no-acl -f empulz-backup-$(date +%Y%m%d).dump
   ```
2. **Gather existing env vars** from your password manager or current Render environment so you can paste them into Render (`sync: false` secrets).
3. **Leave `DATABASE_MIGRATION_URL` unset on Render**: `Dockerfile.api` automatically runs `migrate-prod.ts` on boot whenever `DATABASE_MIGRATION_URL` is set, so omit it in Render to avoid running migrations on every cold start.

## 2. Object Storage (Stopgap vs. Cloudflare R2)

For tonight's emergency stopgap, `render.yaml` sets `STORAGE_DRIVER=local`. **Note:** Render free instances have no persistent disk, so any locally uploaded files vanish on every restart or 15-minute spin-down.

When ready for persistent uploads, switch to `STORAGE_DRIVER=s3` with a **Cloudflare R2** bucket (`S3_REGION=auto`):

Set these on `empulz-api` in Render:

- `STORAGE_DRIVER=s3`
- `S3_BUCKET=<your-r2-bucket>`
- `S3_ACCESS_KEY_ID=<your-r2-access-key-id>`
- `S3_SECRET_ACCESS_KEY=<your-r2-secret-access-key>`
- `S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`
- `S3_REGION=auto`

## 3. After Cutover Checklist

1. **Vercel (`frontend`)**: Update `VITE_API_URL` (`https://<your-render-api>.onrender.com/api/v1`) and `VITE_WS_URL` (`wss://<your-render-api>.onrender.com/ws`), then redeploy.
2. **`WEB_ORIGIN`**: Set `WEB_ORIGIN` (and `COOKIE_CROSS_DOMAIN=true` if cross-domain) on Render to match your Vercel origin.
3. **OAuth Redirect URIs**: Update `GOOGLE_REDIRECT_URI` and `GITHUB_REDIRECT_URI` on Render and in the Google Cloud Console / GitHub OAuth App settings to point to `https://<your-render-api>.onrender.com/api/v1/integrations/.../callback`.
4. **Webhooks**: Update any external incoming webhook URLs to point to the new Render API domain.
5. **Smoke Check**: Verify `GET /health/livez` returns `200`, login succeeds, WebSocket connects, messages send, and R2 file upload/download works.
