# Render Stopgap Environment Checklist (`empulz-api`)

> **Important:**
> - Never commit or paste real secret values into Git.
> - Leave `DATABASE_MIGRATION_URL` **unset** on Render (`Dockerfile.api` auto-runs `migrate-prod.ts` on boot whenever it is set).
> - `render.yaml` sets `NODE_ENV=production` and `STORAGE_DRIVER=local` as fixed values for the emergency stopgap. Local uploaded files vanish on every restart or spin-down until you switch to `STORAGE_DRIVER=s3` with Cloudflare R2.

| NAME | Required? | Where to get it |
|---|---|---|
| `NODE_ENV` | Yes (fixed `production` in `render.yaml`) | Fixed in `render.yaml`. |
| `STORAGE_DRIVER` | Optional (fixed `local` in `render.yaml`) | Fixed in `render.yaml` for tonight; switch to `s3` + re-add `S3_*` vars when R2 is ready. |
| `DATABASE_URL` | **Yes** | Copy the same-named Railway variable (Supabase runtime pooler URL for `empulz_app`). |
| `WEB_ORIGIN` | **Yes** | The Vercel frontend URL (origin only, e.g. `https://app.example.com`, no trailing slash). |
| `CORS_ORIGIN` | Optional | Copy the same-named Railway variable if used, or the Vercel URL. |
| `COOKIE_CROSS_DOMAIN` | Optional | Set `true` if the Vercel frontend and Render API are on different domains. |
| `APP_URL` | Optional | Public Render API origin (e.g. `https://empulz-api.onrender.com`, no trailing slash). |
| `TRUST_PROXY` | Optional (defaults `true` in production) | Leave unset or `true` behind Render's proxy. |
| `JWT_ACCESS_SECRET` | **Yes** | Copy the same-named Railway variable. **Reuse the old value if it can be retrieved;** if regenerated (`openssl rand -base64 48`), all active user sessions will be logged out. |
| `JWT_REFRESH_SECRET` | **Yes** | Copy the same-named Railway variable (must differ from `JWT_ACCESS_SECRET`). **Reuse the old value if it can be retrieved;** if regenerated (`openssl rand -base64 48`), all refresh tokens fail and users must re-login. |
| `APP_ENCRYPTION_KEY` | Optional (required if decrypting stored tokens) | Copy the same-named Railway variable (32-byte base64 key). **Reuse the old value if it can be retrieved;** if regenerated (`openssl rand -base64 32`), any data encrypted with the old key (such as stored OAuth / Google Calendar tokens) becomes unreadable. |
| `VAPID_PUBLIC_KEY` | **Yes** (in production) | Copy the same-named Railway variable. If regenerated, existing browser Web Push subscriptions become invalid until users re-subscribe. |
| `VAPID_PRIVATE_KEY` | **Yes** (in production) | Copy the same-named Railway variable. **Reuse the old value if it can be retrieved;** if regenerated, existing Web Push subscriptions break. |
| `VAPID_SUBJECT` | Optional | Copy the same-named Railway variable (e.g. `mailto:admin@example.com`). |
| `TURNSTILE_SECRET_KEY` | Optional | Copy the same-named Railway variable (or leave unset to disable Turnstile). |
| `GITHUB_CLIENT_ID` | Optional | Copy the same-named Railway variable (GitHub OAuth). |
| `GITHUB_CLIENT_SECRET` | Optional | Copy the same-named Railway variable (GitHub OAuth). |
| `GITHUB_REDIRECT_URI` | Optional | Update to `https://<your-render-api>.onrender.com/api/v1/integrations/github/callback`. |
| `GOOGLE_CLIENT_ID` | Optional | Copy the same-named Railway variable (Google OAuth / Calendar). |
| `GOOGLE_CLIENT_SECRET` | Optional | Copy the same-named Railway variable (Google OAuth / Calendar). |
| `GOOGLE_REDIRECT_URI` | Optional | Update to `https://<your-render-api>.onrender.com/api/v1/integrations/google/callback`. |
| `GOOGLE_DRIVE_API_KEY` | Optional | Copy the same-named Railway variable. |
| `GIPHY_API_KEY` | Optional | Copy the same-named Railway variable. |
| `TENOR_API_KEY` | Optional | Copy the same-named Railway variable. |
| `OPENAI_API_KEY` | Optional | Copy the same-named Railway variable. |
| `AI_API_KEY` | Optional | Copy the same-named Railway variable. |
| `LOG_LEVEL` | Optional (default `info`) | Copy the same-named Railway variable or leave unset. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Optional | Copy the same-named Railway variable if using OpenTelemetry. |
| `OTEL_SERVICE_NAME` | Optional | Copy the same-named Railway variable if using OpenTelemetry. |
| `SENTRY_DSN` | Optional | Copy the same-named Railway variable if using Sentry. |
