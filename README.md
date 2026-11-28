# OpenUp Chat

A small, private two-person chat for exactly two roles — `me` and `her` —
backed by Firebase Realtime Database. No accounts, no email, no phone
numbers: just a shared password and a room.

It also runs with **zero setup** in a local preview mode (open two browser
tabs) so you can try the UI and the disappearing-message behavior before you
ever touch Firebase.

## Files

| File                  | Purpose                                                              |
| ---------------------- | --------------------------------------------------------------------- |
| `index.html`           | Page structure: lock screen + chat view.                             |
| `styles.css`           | Dark, WhatsApp-style theme, responsive down to mobile.                |
| `app.js`               | All app logic: password gate, Firebase/local-preview store, rendering.|
| `database.rules.json`  | Firebase Realtime Database security rules for the chat room.         |
| `README.md`            | This file.                                                            |
| `CLAUDE_PROMPT.md`     | The original build prompt, kept for reference.                        |

Everything lives in one folder, `openup-chat/`, and there is no build step —
just open `index.html` in Chrome, or host the folder as static files.

## How it behaves

- **Lock screen.** One password field, no sign-up. The password is never
  sent anywhere — it's hashed with `crypto.subtle.digest("SHA-256", …)` in
  the browser and compared to a hash stored in `app.js`. The unlocked state
  is never written to `localStorage`, so refreshing or closing the tab
  always starts back at the lock screen.
- **Two roles.** Pick `me` or `her` from the header dropdown, or load the
  page with `?role=me` / `?role=her` in the URL so each person's bookmark
  opens straight into their own role.
- **Unread → Read → gone.** A message you send sits as **Unread** until the
  other person actually has the app open and visible. The moment they do,
  it flips to **Read**, and a two-minute countdown to deletion starts.
- **Deletion needs both of you present.** The countdown only ticks down to
  an actual delete while *both* `me` and `her` are online at the same time.
  If one of you closes the tab or locks the app mid-countdown, the badge
  switches to **Paused** and the message simply waits — nothing is deleted
  early, and no time is lost once you're both back.
- **Nothing lingers on disk.** Message text is written with `textContent`,
  never `innerHTML`. Presence, listeners, and timers are torn down on lock,
  on `pagehide`, and on `beforeunload`, and the password/message inputs are
  cleared at the same time.

## Demo password

The shipped demo password is:

```
openup123
```

Change it before you actually use this with someone. Generate a new hash in
any browser console (Chrome's DevTools console works fine):

```js
async function hashPassword(password) {
  const data = new TextEncoder().encode(password);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
hashPassword("your-new-password").then(console.log);
```

Copy the printed hex string into `APP_CONFIG.passwordSha256` in `app.js`.

You can do the same from a terminal with Node.js:

```bash
node -e "crypto.subtle.digest('SHA-256', new TextEncoder().encode('your-new-password')).then(b => console.log(Buffer.from(b).toString('hex')))"
```

## Running it without Firebase (local preview)

If you haven't filled in `firebaseConfig` yet, `app.js` detects the
placeholder values (`YOUR_FIREBASE_API_KEY` / `YOUR_PROJECT_ID`) and
automatically switches to **local preview mode**: messages and presence are
kept in memory and synced between tabs *of the same browser* using
`BroadcastChannel`. The header shows an amber **Local preview** pill so it's
obvious you're not yet talking to a real backend.

To try the full flow:

1. Open `index.html` in Chrome.
2. Open it again in a second tab with `?role=her` appended to the URL.
3. Unlock both tabs with `openup123`, set one to `me` and the other to
   `her`, and send messages back and forth.

Local preview state is intentionally not persisted — closing every tab for
that room clears it, which is the point of a disappearing-message app.

## Setting up Firebase Realtime Database

1. Create a Firebase project at [console.firebase.google.com](https://console.firebase.google.com).
2. Add a **Web app** to the project and copy the config object it gives you.
3. Enable **Realtime Database** (not Firestore) for the project, in a region
   close to the two of you.
4. Paste your config into `APP_CONFIG.firebaseConfig` in `app.js`:

   ```js
   firebaseConfig: {
     apiKey: "AIza...",
     authDomain: "your-project.firebaseapp.com",
     databaseURL: "https://your-project-default-rtdb.firebaseio.com",
     projectId: "your-project",
     storageBucket: "your-project.appspot.com",
     messagingSenderId: "...",
     appId: "...",
   }
   ```

5. Deploy `database.rules.json` as your database's rules (Realtime Database
   → Rules tab in the console, or via the Firebase CLI:
   `firebase deploy --only database`).
6. Optionally change `APP_CONFIG.roomPath` to something private and
   unguessable instead of `openup-rooms/private-room-change-me` — see the
   security note below.

Once `firebaseConfig` no longer matches the placeholder values, the app
switches itself from local preview to live Firebase sync automatically; no
other code changes are needed.

## Hosting

This is a static site — any of these work with no server-side code:

- **Firebase Hosting** (pairs naturally with Realtime Database):
  ```bash
  npm install -g firebase-tools
  firebase login
  firebase init hosting   # point the public directory at openup-chat/
  firebase deploy
  ```
- **GitHub Pages**: push the `openup-chat/` folder to a repo and enable
  Pages on that branch/folder in the repo settings.
- **Netlify**: drag-and-drop the `openup-chat/` folder into Netlify's
  deploy UI, or connect the repo and set the publish directory to
  `openup-chat`.

## Sharing links with each role

Once hosted, send each person their own link:

```
https://your-domain.example/?role=me
https://your-domain.example/?role=her
```

Each link pre-selects that role in the dropdown. The role can still be
changed from the header afterward, so a mistyped or shared link isn't a
dead end.

## Security notes — read before real use

- **The password gate is client-side only.** It stops casual snooping on
  the device, but it does **not** protect the data in Firebase itself. The
  shipped `database.rules.json` intentionally allows open read/write on the
  `openup-rooms/$roomId` path with no authentication, which is the simplest
  way to get two people writing to the same room without building a login
  system. Anyone who learns your exact `roomPath` and database URL could
  read or write to it directly, bypassing the password screen entirely.
- **Reduce that risk by:**
  - picking a long, random, unguessable `roomPath` (not the default
    `private-room-change-me`) instead of relying on the password alone;
  - not committing your real `firebaseConfig` or `roomPath` to a public
    repository;
  - restricting the Realtime Database rules further if you're comfortable
    editing them (for example, requiring Firebase Anonymous Auth and
    checking `auth != null`), which is a worthwhile next step beyond what
    ships here.
- **This is not end-to-end encrypted.** Message text is stored in plain
  text in Firebase. Treat it like any other shared chat log, not like a
  hardened secure-messaging app.
- **Workplace use.** If you intend to use this on a work-owned device or
  network, keep in mind that employers can often see network traffic,
  installed browser extensions, or device activity regardless of what an
  app itself does — this app has no special protection against that.
