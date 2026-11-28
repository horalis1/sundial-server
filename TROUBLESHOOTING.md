# Sundial Server: Troubleshooting

Start with the logs. On Render, open your service and choose **Logs**. A healthy start ends with:

```
Sundial server listening on port 10000 (database: postgres)
```

`database: pglite` instead of `postgres` means `DATABASE_URL` isn't set, so data won't survive a redeploy on Render.

You can also open `https://<your-server>/healthz`. It should show `{"ok":true,"db":"postgres"}`.

## Deploying

**The build fails with `npm ci` and a lockfile error.**
`package.json` and `package-lock.json` are out of sync. Run `npm install` locally, commit both files and push again.

**The deploy fails with "connection refused", "password authentication failed" or "no pg_hba.conf entry".**
`DATABASE_URL` is wrong. Copy it again from Neon's **Connection Details** and make sure it ends with `?sslmode=require`.

**The deploy keeps restarting with a health check failure.**
Look in the logs for the error above it. The usual cause is a database connection problem. The health check path is `/healthz`.

**Everything was deleted after a redeploy.**
The server was using the embedded database because `DATABASE_URL` wasn't set. Set it in Render under **Environment**. Render's free disk is temporary, so data stored there is lost on every deploy.

## Signing in

**"Too many attempts. Try again in a few minutes."**
More than 10 sign-in attempts in 15 minutes. Wait 15 minutes.

**"Sign-ups are closed on this server."**
`ALLOW_SIGNUP` is `false`. Set it to `true` while you create the account, then back to `false`.

**I'm signed out after every deploy.**
`SESSION_SECRET` changed. Render's blueprint generates it once and keeps it. If you removed it, add it back with any long random value.

**The website shows "Please sign in" in a loop.**
Your browser is blocking cookies for the site. Allow cookies for your server's address. On a local server, use `http://localhost:3000` rather than mixing `localhost` and `127.0.0.1`.

## Devices

**"That code didn't work. Ask a parent for a new one."**
Pairing codes work once and expire after 15 minutes. Create a new one under **Devices → Add a device**.

**A PC shows as offline but the child is using it.**
A PC is shown offline after 3 minutes without a sync. Check that the PC has internet access and the right server address. The client's log is at `%APPDATA%\Sundial\sundial.log` on that PC. If the server was asleep, the PC catches up within a minute or two.

**"Clock is off", "Clock changed" or "Different time zone" next to a device.**
Someone changed the PC's clock or time zone, or it's set wrong. Sundial ignores the change and keeps using the right time, but it's worth checking the PC's date and time settings. "Clock changed" clears after 24 hours.

**I removed a device by mistake.**
The PC stops enforcing limits and asks to be paired again. Create a new pairing code for it.

## Screen time looks wrong

**Usage on the website is a few minutes behind.**
PCs sync about once a minute, so the website can be a minute or two behind.

**Usage dropped after the server restarted.**
Usage is written to the database every 10 minutes. A crash, as opposed to a normal restart, can lose up to 10 minutes of totals. The PC's own count still applies to that day's limit.

**Limits change at the wrong time of day.**
Check the child's time zone on their **Settings** tab.

## Running locally

**`npm run dev` says the port is in use.**
Another program is using port 3000. Start with a different one: `$env:PORT = "3001"; npm run dev`.

**I want to start over with empty data.**
Stop the server and delete the `.data` folder.
