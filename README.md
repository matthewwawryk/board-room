# SKUTOPIA board room

The web version of the SKUTOPIA board report. Board members open it from a personal link; nobody else can read it, including anyone with access to the finance-apps repo or the SKUTOPIA Supabase organisation.

This repo holds code only. It never holds a board pack, a key or a link.

## How it keeps the pack private

- **Encrypted before it leaves the Mac.** The admin encrypts each pack (AES-256-GCM) on Matt's Mac. Supabase (project `board-room`) only ever stores the encrypted file.
- **The key is in the link, after the `#`.** Browsers never send that part to a server, so GitHub and Supabase never see it.
- **Each person has their own link.** The link also carries a personal token. Supabase stores only its hash, checks it before handing over the encrypted file, and records the visit. Turn someone off, or give them a new link, from the admin.
- **Secrets live only on the Mac**, in `~/.board-room/config.json` (mode 600): the admin secret, every pack key and every personal token. Back this file up somewhere private – lose it and you'd need to republish packs and resend links.

## Email codes and team links

- **Email codes.** When the `room` function has a `RESEND_API_KEY` secret (and `MAIL_FROM`, e.g. `SKUTOPIA Board <board@your-domain>`), every link asks for a 6-digit code emailed to the reader, once per device. The code lasts 10 minutes and allows five tries, and at most five codes can be sent an hour. A device that passes stays signed in for 30 days. Turning someone off, or giving them a new link, signs out their devices.
- **Team links.** Each person is in a team (Board or Internal). **Shared links** in the admin makes one link per team; it opens for any active person in that team after they enter their email and the code. Reading is still recorded per person. Team links only work while email codes are on.
- With no mail key, codes are off: personal links open as before and team links don't open.

## Monthly use

1. In the board pack (`/board` in finance-fy27forecast), go to **Export slides** → **Build the board room file**. A `.json` file downloads.
2. On the Mac: `npm run admin`, then open http://localhost:4317.
3. Drop the file on **Publish a pack**.
4. Under **People**, add anyone new, then use **Email** (opens your mail app with the link) or **Copy link** for each person.
5. **Packs and reading** shows who has opened it and for how long.

Republishing the same meeting replaces it and keeps the links you sent. Tick **New key** to cut off every link for that meeting.

Delete the downloaded `.json` once it's published – it's the unencrypted pack.

## Parts

- `docs/` – the viewer board members open, served by GitHub Pages at https://matthewwawryk.github.io/board-room/
- `admin/` – the admin, which runs only on the Mac (bound to 127.0.0.1)
- `supabase/functions/room/` – the one server function. All tables have row level security on with no policies, so this function is the only way in.
