# Open Ward

Hyderabad hospital bills and reviews, plus a free bill checker. Live at **openward.net**.

| Part | Where it runs |
|---|---|
| Page (`public/index.html`) | Vercel |
| Server (`api/`) | Vercel Functions |
| Database | Neon Postgres. Tables and the 50 starter hospitals are created automatically on first visit. |
| Bill reading | Claude API. Your key stays on the server, with daily caps. |

Every push to `main` on GitHub redeploys the site.

## Settings (Vercel → Project → Settings → Environment Variables)

| Name | What to put |
|---|---|
| `ANTHROPIC_API_KEY` | Your key from console.anthropic.com. Turns on bill reading. |
| `ADMIN_KEY` | A long phrase only you know. Open `openward.net/#admin` and enter it to moderate. |
| `HASH_SALT` | Any long random text. |
| `RECEIPT_SECRET` | Another long random text. Signs bill receipts. |
| `DATABASE_URL` | Added for you when you connect Neon. |
| `DAILY_READ_CAP` | Optional. Bill readings per day for the whole site. Default 100. |
| `READS_PER_PERSON` | Optional. Readings per person per day. Default 6. |
| `REVIEWS_PER_DAY` | Optional. Reviews per person per day. Default 10. |
| `CLAUDE_MODEL` | Optional. Default `claude-sonnet-5-5`. |

After you change a setting, open **Deployments**, find the latest one, and choose **⋯ → Redeploy** so it takes effect.

## Trust and privacy

- **Bill-backed is decided on the server.** Reading a bill returns a signed receipt. A review gets the badge only if the receipt is genuine, the hospital on the bill matches, and the total matches within 1%.
- **One review per bill.** It's checked against a hashed bill number.
- **Bills are never stored.** People black out personal details on their own device before anything is sent.
- **Typed text is cleaned** of phone numbers, ID numbers and names.
- **IP addresses are never stored.** Only salted hashes are kept, in daily counters for rate limits.

## Run locally

```bash
npm install
ANTHROPIC_API_KEY=sk-ant-... ADMIN_KEY=test node scripts/local-server.mjs   # http://localhost:3000, in-memory database
```
