# Presently by Santa

*Delivered when you're ready.* A kid-facing, parent-operated web app that lets families pick the day and time Santa delivers presents (for families who won't be home on Christmas Day), complete with a fake address check and an Elf-themed order tracker.

**Branding:** official title is "Presently by Santa". The date/time picker is a real `<form>` titled **"Sleigh When?"** (the confirm button in the sticky bar submits it via `form="pick-form"`). Suggested repo name: `presently` (or `presently-by-santa`).

Pure HTML/CSS/JS. No build step, no backend. Deploy by pushing these files to GitHub Pages.

## Files

| File | Purpose |
|---|---|
| `index.html` | Shell: canvases (snow, confetti), light garland, header/logo, `#app` mount, `#modal-root` |
| `styles.css` | All styling (mobile-first; respects `prefers-reduced-motion`) |
| `app.js` | All logic, one IIFE. Top of file has `CONFIG`, `SLOTS`, `STAGES` |

## User flow

1. **Setup** (first run only): parent enters kids' names and the delivery window (days before / after Dec 25). Not reachable by kids afterward.
2. **Welcome**: address field ("Where should Santa deliver?").
3. **Verify**: fake 5-step "North Pole Postal Registry" check, then personalized "Ho, ho, ho, Merry Christmas, {name}! 🎄" per child.
4. **Pick**: calendar of allowed days, then Morning / Afternoon / Evening slot, then Confirm.
5. **Saving theater**: modal with rotating elf-logistics messages and a progress bar (~3.8s).
6. **Confirmed**: stamp, ticket (day, window, order #), confetti.
7. **Tracker**: countdown, hero status, sleigh-on-a-sky-strip, 8 segment bar, vertical stage list. Live-updates every second.
8. **Reschedule**: "Change delivery day" on the tracker re-enters Pick with the current choice marked 📍. Allowed until the final stage.

## Hidden parent settings

- **Open:** press and hold the 🎅 logo ~1.5s (or Alt+Shift+S on desktop), then answer a random multiplication question ("14 × 3").
- **Contains:** kids' names, days before/after Christmas, plus an "Advanced & testing" section: time travel, jump-to-stage buttons, clear the delivery choice, erase all data.

## Persistence

Cookies (per the spec), mirrored to `localStorage` so it also works from `file://` (Chrome ignores cookies there). Cookie path is the app's directory, so it won't collide with other GitHub Pages projects on the same domain. Expiry: 60 days (`CONFIG.cookieDays`).

| Key (prefix `santa_`) | Value |
|---|---|
| `cfg` | `{configured, kids[], daysBefore, daysAfter}` |
| `order` | `{id, date: "YYYY-MM-DD", slot, confirmedAt, changes}` |
| `clock` | `{offset}`, time-travel offset in ms (testing only) |

**The typed address is never stored.** It lives in a JS variable for the current session so it can appear on the confirmation ticket.

## Tracker logic

`STAGES` in `app.js`. Each stage has `startsAt(w)` where `w = {S, E, M}` is the slot start, end and midpoint. The current stage is the last one whose start time has passed.

Order received (always) → wrapping (S−72h) → Head Elf inspection (S−36h) → sleigh loaded (S−12h) → reindeer harnessed (S−4h) → in flight (S−1h) → landed on roof (S) → **Delivered (midpoint of the slot)**.

Slot windows are in `SLOTS` (Morning 6–12, Afternoon 12–5, Evening 5–9). A slot is bookable only if it starts at least `CONFIG.leadHours` (2h) from now.

## Testing the time-based parts

Settings → Advanced & testing → **Time travel**. Set a simulated date/time or use "Jump to stage" buttons (jumps relative to the current order). A blue banner shows on the tracker while it's active, so don't forget to switch back to real time before the kids see it.

The Christmas year rolls forward automatically once the current window is over.

## Deploy

Push `index.html`, `styles.css`, `app.js` to a repo, then Settings → Pages → deploy from branch (root). Google Fonts (Mountains of Christmas, Nunito) load from the CDN with sensible fallbacks. Self-host them if you want zero third-party requests.

## Known gaps / ideas for the next pass

- **Lore question:** if the family is home during the slot, how does Santa deliver unseen? Consider copy like "Santa will leave presents while you're out/asleep," or a "Away from home?" toggle.
- Native `confirm()` is used for "Clear delivery" and "Erase all"; replace with the styled modal.
- No sound. A short jingle on confirm/delivered (with a mute toggle) would add a lot.
- Parent gate is a light deterrent (kid-proofing, not security). Fine for the purpose.
- No PWA manifest / service worker. Adding one would let families "install" it and get offline snow.
- Tracker could show per-kid names on the delivered screen, or unlock a "Santa's note" message when delivered.
- Add real Open Graph / favicon (a 🎅 emoji favicon via SVG data URI is the cheap win).
- Accessibility pass: calendar is button-based with aria-labels and `aria-pressed`; do a screen-reader sweep and add arrow-key grid navigation.
- Cookies are per-browser. Switching devices means re-doing setup (inherent to the no-backend design).
