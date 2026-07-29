# MND proxy

Vercel proxy for static hosting on REG.RU.

Required environment variables:

- `OPENAI_API_KEY`
- `ALLOWED_ORIGINS`: `https://mnd-up.site,https://www.mnd-up.site`
- `TELEGRAM_LEADS_BOT_TOKEN`
- `TELEGRAM_LEADS_CHAT_ID`

Optional:

- `OPENAI_MODEL`: default `gpt-4o-mini`
- `OPENAI_BASE_URL`: default `https://api.openai.com/v1`
- `TELEGRAM_BRAND_BOT_TOKEN`
- `TELEGRAM_BRAND_CHAT_ID`

The static frontend reads the proxy URL from `/proxy-config.js`.
