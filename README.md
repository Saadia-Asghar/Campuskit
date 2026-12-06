# CampusKit booking site

Game-night kit bookings for GIKI hostel groups. Customers sign up, see which kits are free, and book a slot. Admins manage orders, pickups, returns, inventory, metrics and anonymised logs.

It is a plain HTML/JavaScript site (no build step) with a [Supabase](https://supabase.com) database for accounts and orders. With no Supabase keys it runs in **demo mode**, saving everything in the browser, which is handy for practice.

## What it does

**Customers**
- Create an account (name, group, hostel, WhatsApp number), sign in and sign out
- See every kit and its price, and a live availability board for each night (2 pm to 4 am)
- Book a kit and get a CK booking code to copy into WhatsApp
- See and cancel their own upcoming bookings

**Admins** (the Admin tab only appears for admin accounts)
- Overview: new orders in the last 24 hours, tonight's handovers, kits out, overdue returns, revenue
- Orders: mark picked up, check in returns item by item, record condition and deposit kept, cancel
- Inventory: add and edit kits, prices and deposits; take a kit off the shelf for repair
- Logs and metrics: confirmation rate, distinct groups, repeat groups, double bookings blocked, on-time and complete returns, revenue, contribution per rental, lead time; anonymised CSV download
- Test cases: 11 verification tests of the booking and return rules

**Rules** (enforced in the database, not just the page)
- No double bookings, and 30 minutes between bookings of the same kit. A database constraint stops two people taking the same slot even if they press Book at the same moment.
- Kits run 2 pm to 4 am, for 1 to 6 hours. No bookings in the past or on kits being repaired.
- Customers can only see their own bookings. They can't make themselves admins or write orders directly.

## Go live (about 15 minutes)

### 1. Create the database
1. Sign up at [supabase.com](https://supabase.com) (free) and create a new project. Pick the Singapore or Mumbai region.
2. Open **SQL Editor > New query**, paste all of [`supabase/schema.sql`](supabase/schema.sql) and press **Run**.
3. Optional: run [`supabase/tests.sql`](supabase/tests.sql) the same way. It runs 12 database tests and rolls everything back. Every row should say PASS.
4. Open **Authentication > Sign In / Providers > Email**. For a quick start, turn off **Confirm email** so customers can book straight after signing up. If you leave it on, they get a confirmation email first.

### 2. Connect the site
1. In Supabase open **Project Settings > API** and copy the **Project URL** and the **anon public** key.
2. Paste them into [`config.js`](config.js). The anon key is meant to be public: the database rules protect the data.

### 3. Put it online (GitHub Pages)
1. On GitHub open this repository's **Settings > General > Danger zone > Change visibility** and make it public. (Free GitHub accounts can only publish public repositories. With GitHub Pro or the Student Pack, you can keep it private.)
2. Open **Settings > Pages**, choose **Deploy from a branch**, branch **main**, folder **/ (root)**, and save.
3. After a minute the site is live at `https://<your-github-username>.github.io/campuskit/`.
4. Back in Supabase, open **Authentication > URL Configuration** and set **Site URL** to that address.

### 4. Make yourself admin
1. Open the live site and create your account.
2. In the Supabase SQL Editor run:
   ```sql
   update public.profiles set is_admin = true where email = 'your-email@example.com';
   ```
3. Sign out and in again. The **Admin** tab appears.

Then set your real kit prices and deposits in **Admin > Inventory**. The starter kits and prices are samples.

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
