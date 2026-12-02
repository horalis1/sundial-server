<p align="center"><img src="docs/banner.png" alt="Sundial" width="600"></p>

# Sundial Server

The Sundial server is the parent website and the API that children's PCs talk to. Parents use it to set screen time schedules and app limits, and to answer requests for more time. The Windows app that enforces the limits lives in the [sundial-client](https://github.com/horalis1/sundial-client) repository.

- **Website:** sign in, add children, set daily limits and allowed hours, limit or block apps, approve or decline requests, give extra time, pair devices, set a parent PIN.
- **Giving time:** choose any amount up to 12 hours with **Custom**. Your last 3 different amounts are offered as quick picks, on every device you sign in from.
- **Device API:** pairing, a once-a-minute sync of usage and rules, and time requests from the child's PC.
- **Storage:** PostgreSQL (for example a free [Neon](https://neon.com) database), or an embedded database for local testing.

## Contents

- [Requirements](#requirements)
- [Deploy to Render with a Neon database (free)](#deploy-to-render-with-a-neon-database-free)
- [Run it on your own computer](#run-it-on-your-own-computer)
- [Configuration](#configuration)
- [Updating](#updating)
- [How it works](#how-it-works)
- [Security notes](#security-notes)
- [FAQ](FAQ.md) · [Troubleshooting](TROUBLESHOOTING.md)

## Requirements

- Node.js 20 or newer (Render uses Node 22).
- A PostgreSQL database for real use. Without one, the server stores data in `.data/pglite`, which is fine for trying it out but is wiped on hosts with temporary disks, including Render's free plan.

## Deploy to Render with a Neon database (free)

1. **Create the database.** Sign up at [neon.com](https://neon.com), create a project, and copy its connection string. It looks like `postgresql://user:password@ep-something.neon.tech/neondb?sslmode=require`.
2. **Create the web service.** Sign up at [render.com](https://render.com) and choose **New → Blueprint**. Connect your GitHub account and pick this repository. Render reads `render.yaml` and sets everything up.
3. **Fill in the settings Render asks for:**
   - `DATABASE_URL`: paste the Neon connection string.
   - `SESSION_SECRET` is generated for you.
4. **Wait for the first deploy** (a few minutes), then open the `https://<name>.onrender.com` address Render shows.
5. **Create your parent account** on the sign-in page (choose *Create an account*).
6. **Close sign-ups:** in Render, open the service, go to **Environment**, set `ALLOW_SIGNUP` to `false` and save. Otherwise anyone who finds your address could create an account on your server. Existing accounts keep working.
7. **Add your children,** then go to **Devices → Add a device** to get a pairing code for each child's PC.

On the free plan the service sleeps after about 15 minutes without traffic. The first request after that takes up to a minute while it wakes up. Children's PCs that are in use sync every minute, which keeps it awake.

## Run it on your own computer

```powershell
npm install
npm run dev
```

Open http://localhost:3000. With no `DATABASE_URL`, data is stored in `.data/pglite` inside this folder. Delete that folder to start over.

To use Postgres locally instead:

```powershell
$env:DATABASE_URL = "postgresql://user:password@localhost:5432/sundial"
npm start
```

Run the tests with `npm test`. They use an in-memory database and don't touch your data.

To reach a server on your computer from a child's PC on the same network, use your computer's local IP address (for example `http://192.168.1.20:3000`) as the server address when pairing, and allow Node.js through Windows Firewall.

## Configuration

All settings are environment variables.

| Variable | Default | What it does |
|---|---|---|
| `DATABASE_URL` | *(none)* | PostgreSQL connection string. If it's not set, the embedded database in `.data/pglite` is used. |
| `SESSION_SECRET` | generated | Secret used to sign parent sign-in cookies. If it's not set, one is generated and saved in the database. Changing it signs everyone out. |
| `ALLOW_SIGNUP` | `true` | Set to `false` to stop new parent accounts from being created. |
| `PORT` | `3000` | Port to listen on. Render sets this automatically. |
| `DB_WRITE_INTERVAL_MS` | `600000` (10 min) | How often buffered screen time is written to the database. |
| `PGLITE_DIR` | `.data/pglite` | Folder for the embedded database. `memory://` keeps it in memory only. |
| `PUSH_SUBJECT` | the sundial-server GitHub page | Contact address sent to browser push services with each notification, as `https://…` or `mailto:…`. The keys for push notifications are generated once and saved in the database. |

## Updating

Render redeploys automatically whenever new code is pushed to this repository. Running PCs keep enforcing their saved rules during the restart and sync again once the server is back.

Database tables are created and updated automatically when the server starts.

## How it works

- **Pairing:** a parent creates a 6-digit code on the website. It works once and expires after 15 minutes. The PC exchanges it for a device token, which the server stores only as a hash.
- **Sync:** each PC sends its screen time since the last sync about once a minute and receives the current rules, extra time, request answers and the parent PIN (as a salted PBKDF2 hash). Usage is added up across all of a child's PCs, so the daily limit is shared.
- **Writes are batched:** usage and "last seen" times are kept in memory and written to the database every 10 minutes and when the server shuts down. This lets a free Neon database pause between writes. If the server crashes, up to 10 minutes of usage can be lost from the website's totals; each PC still keeps its own count for the day.
- **Rules:** the same rules engine (`shared/rules.js`) runs on the server, for the website, and on each PC, for enforcement, so both always agree.
- **Online status:** a PC counts as offline when it hasn't synced for 3 minutes.

## Security notes

- Parent passwords are stored with bcrypt. Sign-in is rate limited to 10 attempts per 15 minutes per address.
- Sign-in uses an `HttpOnly`, `SameSite=Lax` cookie (and `Secure` over HTTPS). State-changing requests must be JSON, which blocks cross-site form attacks.
- Device tokens and pairing codes are random, and tokens are stored only as SHA-256 hashes. Removing a device on the website revokes its token immediately.
- Set `ALLOW_SIGNUP=false` once your family's account exists.
- Run it over HTTPS (Render does this for you).

## License

Sundial is free software under the GNU Affero General Public License v3.0 or later. See [LICENSE](LICENSE). Copies and modified versions must keep the credit "Based on Sundial by horalis1". The details are in [NOTICE.md](NOTICE.md).
