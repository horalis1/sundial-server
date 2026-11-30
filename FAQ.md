# Sundial Server: FAQ

### Does it cost anything?
Not with the free plans of Render (web service) and Neon (database). The trade-offs are that Render's free service sleeps when idle, and Neon's free plan has storage and compute limits that are far more than one family needs. The same code runs on any host that supports Node.js, such as Railway, Fly.io or a home PC.

### Why does the website take so long to load sometimes?
Render's free plan puts the service to sleep after about 15 minutes with no traffic. The first visit after that wakes it up, which takes up to a minute. While a child is using a PC it syncs every minute, which keeps the server awake.

### Can I give an amount of time that isn't in the list?
Yes. In **Add time** and on the **Requests** page, choose **Custom** and enter hours and minutes, up to 12 hours at a time. The last 3 different amounts you've given are shown as quick picks next time. When approving a request, the amount the child asked for is marked *asked*.

### How do I get notifications on my phone?
On your phone, open the website, then **Settings → Notifications → Turn on for this device**. When your kids ask for more time, you get a notification with **Approve** and **Decline** buttons, which use the amount they asked for. Tap the notification itself to open Requests and choose a different amount. You also get a notification when an unlock code is used.

- **Android:** works in Chrome, Edge, Firefox and Samsung Internet.
- **iPhone and iPad (iOS 16.4 or newer):** first tap **Share → Add to Home Screen** in Safari, open Sundial from the new icon, and turn notifications on there. Approve and Decline buttons don't appear on iPhone, so tap the notification to answer.
- **Computers:** works in Chrome, Edge, Firefox and Safari while the browser is running.

Turn it on separately on each phone or computer. The list under **Settings → Notifications** shows every device that gets them.

### How do I set when screen time or an app is allowed?
Open a child's page, then **Screen time → Edit schedule**. The **Calendar** view shows the week from Monday to Sunday, from midnight to midnight:
- **Blue blocks** are allowed times. Everything else is off limits.
- **Add a block:** drag down on a day. A plain click adds a one-hour block.
- **Move it:** drag the block.
- **Change its start or end:** drag its top or bottom edge.
- **Type exact times or delete it:** click the block.

The **Editing** menu switches between **Screen time** and any app. For an app, choose **Only allow it at certain times** to give it its own blocks. For example, Minecraft only 4–6 PM on school days. Outside its blocks the app closes, even if the child still has screen time left. Giving extra time for that app overrides its hours for the day.

**Same every day** copies changes to all seven days. **List** shows the older day-by-day view with the scroll-wheel time picker. Nothing changes until you click **Save**.

App hours need Sundial 0.2.4 or newer on the child's PC.

### Is there a weekly report?
Yes, under **Reports** in the top bar. For each child it shows the week from Monday to Sunday:
- total screen time, the daily average, and the change from the week before
- a chart of each day with the daily limit marked
- how many days they reached their limit
- how often they asked for more time, and how many requests you approved
- the extra time you gave, and the unlock codes they used
- their most-used apps

Use **Previous week** to look back. On Sunday at 7 PM (in your first child's time zone), devices with notifications turned on get a short summary like *"Ava 12 hr 4 min (8% less)"*. Turn it off under **Settings → Notifications → Weekly report**.

On Render's free plan the server sleeps when nobody is using it, so the Sunday notification is sent when the server next wakes up, at the latest by Monday noon. Limits are compared with the current schedule, so changing a schedule also changes how past weeks show.

### What's an unlock code?
A one-time code you can give your child when you're not at the website, for example over the phone. On their page, click **Unlock code**, pick an amount, and read them the 8-digit code. They type it on the lock screen with **I have a code**.

- It works **once**, on any of that child's PCs, and only **until midnight**.
- It works even when their PC is offline, because each PC can check codes by itself.
- Wrong codes are limited: after 5 wrong tries, the PC waits 5 minutes, and the wait doubles each time, up to an hour.
- The list in the dialog shows which codes were used, when, and on which PC.

Unlike the parent PIN, your child never learns anything they could use again.

### Can more than one parent use the same family?
Not yet. Each account has its own children. Share one sign-in between parents for now.

### Can other families use my server?
Yes. Each parent account only sees its own children and devices. Leave `ALLOW_SIGNUP` set to `true` while they create their accounts, then set it to `false`.

### What happens to the children's PCs if the server is down?
They keep enforcing the last rules they received, count screen time offline, and sync it when the server is back. Requests for more time and the parent website don't work until then. The parent PIN still works on the PC.

### Is screen time shared between a child's PCs?
Yes. The daily allowance is for the child, not per PC. Time used on any of their paired PCs counts toward the same limit.

### Which time zone are schedules in?
The child's time zone, set on their **Settings** tab on the website. PCs use it too, so changing the time zone on the PC doesn't change when limits apply.

### How do I back up my data?
Neon keeps a short restore history that you can use to roll the database back; see Neon's documentation for how far back your plan goes. For a full copy, use `pg_dump` with your `DATABASE_URL`.

### How do I reset a forgotten parent password?
There's no email reset yet. In the Neon SQL editor you can delete the account with `delete from parents where email = 'you@example.com';`, which also deletes its children and devices, then sign up again. Alternatively, generate a new bcrypt hash and update `password_hash` for that row.

### What's stored about my children?
Their name, color and time zone; their schedule and app rules; daily screen time totals per app; the names and icons of apps they've used; requests for more time; and their paired devices. No screenshots, browsing history or keystrokes are collected.

### Can I change how the website looks?
Yes. Under **Settings → Appearance** each parent can pick light, dark or match my device, and an accent color (or any color code). The choice is saved to the account, so it follows you to other devices.

Your kids pick their own lock screen color and theme in Sundial on their PC; the website doesn't change it.

### Can I rename the site or change its code?
The website is plain HTML, CSS and JavaScript in `public/`, with no build step. Edit the files and push.
