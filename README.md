# CampusKit booking site

Game-night kit bookings for GIKI hostel groups. Customers sign up, see which kits are free, and book a slot. Admins manage orders, pickups, returns, inventory, metrics and anonymised logs.

It is a plain HTML/JavaScript site (no build step) with a [Supabase](https://supabase.com) database for accounts and orders. With no Supabase keys it runs in **demo mode**, saving everything in the browser, which is handy for practice.

## What it does

**Customers**
- Create an account (name, group, hostel, WhatsApp number), sign in, sign out and reset a forgotten password
- See every kit and its price, and a live availability board for each night (2 pm to 4 am)
- Book a ready-made kit, or **build your own**: drag games from the shelf into the box (or tap them on a phone). The price adds up as they go, and games that are all out at that time are greyed out.
- Get a CK booking code to copy into WhatsApp
- See and cancel their own upcoming bookings

**Waitlist and feedback** (no account needed)
- `/#waitlist`: name, WhatsApp, hostel, group size, when they want to play, whether they'd book at PKR 750, how PKR 500 or 1,000 would change that, and whether CampusKit interviewed them in M2
- `/#feedback`: rating, PKR 750 fairness, the PKR 500/1,000 question, what went well, what to improve, would they book again
- Admin > Waitlist and feedback shows the counts and an anonymised CSV

**Admins** (the Admin tab only appears for admin accounts)
- Overview: new orders in the last 24 hours, tonight's handovers, kits out, overdue returns, revenue. New orders pop up live as customers book (Supabase Realtime).
- Orders: mark picked up, check in returns item by item, record condition and deposit kept, cancel
- Inventory: add and edit kits, prices and deposits; take a kit off the shelf for repair
- Logs and metrics: confirmation rate, distinct groups, repeat groups, double bookings blocked, on-time and complete returns, revenue, contribution per rental, lead time; anonymised CSV download
- Game shelf: add games for Build your own kit, set each game's price and how many copies you own, hide, show and reorder them
- Kits: a fully customisable menu. Add, edit, describe, price, hide or show, duplicate (one more box to rent), reorder, and take kits off the shelf for repair
- Customers: every account with group, contact, booking count and last booking; give or remove admin access
- Monitoring: database and real-time status, a live activity feed of every booking, pickup, return, cancellation and kit change, and the errors people hit
- Settings: booking hours, longest booking and variable cost per rental
- Test cases: 16 verification tests of the booking and return rules

**Rules** (enforced in the database, not just the page)
- No double bookings, and 30 minutes between bookings of the same kit. For Build your own kit, each game can only go out as many times at once as you have copies.
- No double bookings A database constraint stops two people taking the same slot even if they press Book at the same moment.
- Kits run 2 pm to 4 am, for 1 to 6 hours. No bookings in the past or on kits being repaired.
- Customers can only see their own bookings. They can't make themselves admins or write orders directly.

## Weak connections
Reads and waitlist or feedback submissions retry automatically if the connection drops. Each form submission carries a one-time key, so a retry never saves the same answer twice, and the visitor's answers stay on screen if it still fails. Dropped connections are not written to the admin error log.

## Go live (about 15 minutes)

### 1. Create the database
1. Sign up at [supabase.com](https://supabase.com) (free) and create a new project. Pick the Singapore or Mumbai region.
2. Open **SQL Editor > New query**, paste all of [`supabase/schema.sql`](supabase/schema.sql) and press **Run**.
3. Optional: run [`supabase/tests.sql`](supabase/tests.sql) the same way. It runs 27 database tests and rolls everything back. Every row should say PASS.
4. Open **Authentication > Sign In / Providers > Email**. For a quick start, turn off **Confirm email** so customers can book straight after signing up. If you leave it on, they get a confirmation email first.

### 2. Connect the site
1. In Supabase open **Project Settings > API** and copy the **Project URL** and the **anon public** key.
2. Paste them into [`config.js`](config.js). The anon key is meant to be public: the database rules protect the data.

### 3. Put it online (Vercel)
1. Sign in at [vercel.com](https://vercel.com) with your GitHub account.
2. Choose **Add New > Project**, import the **Campuskit** repository and press **Deploy**. There's nothing to configure: it is a static site.
3. Vercel gives you an address such as `https://campuskit.vercel.app`. Every push to the repository redeploys it automatically.
4. Back in Supabase, open **Authentication > URL Configuration** and set **Site URL** to that address.

### 4. Make yourself admin
1. Open the live site and create your account.
2. In the Supabase SQL Editor run:
   ```sql
   update public.profiles set is_admin = true where email = 'your-email@example.com';
   ```
3. Sign out and in again. The **Admin** tab appears.

The starter kit is the Hostel Game Night Kit at PKR 750 (UNO, Monopoly, Monopoly Deal, Ludo, Jenga). Add more kits or change prices in **Admin > Inventory**.

## Demo mode
Leave `config.js` empty and open `index.html`. Any email and password signs in. Use `admin@campuskit.demo` to see the admin dashboard. Data stays in that browser only.

## Files
- `index.html`: page layout and brand styling
- `app.js`: all the app logic, plus the demo-mode store
- `config.js`: your Supabase keys
- `supabase/schema.sql`: tables, security rules and booking functions
- `supabase/tests.sql`: database verification tests
- `vendor/supabase.js`: Supabase browser library v2.45.4
- `assets/`: CampusKit logo files
