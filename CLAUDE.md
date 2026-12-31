# CLAUDE.md

## Project

A marketing website for **CJ**, a former MMA fighter with 20 years of fight experience who offers **1-to-1 training**. CJ is **moving to Marbella in March 2027**.

- **From January 2027:** visitors book sessions at CJ's *current* location through our own **Django booking backend** (instant confirmation, no online payment yet). The gym's name and address come from the session type's **description** in the admin and show throughout the booking flow, emails and calendar file; the rest of the site just says London. If the backend isn't ready by Christmas, Calendly is the fallback.
- **Now until March:** visitors interested in Marbella **join a waitlist**.

**Main goal:** get visitors to click **Book a Session**. Every page and section should lead toward that button. The Marbella waitlist is the **secondary** action: smaller and lower down, never competing with the main button. Judge design decisions by whether they help or hurt booking.

**Success measures:**
1. Confirmed bookings from January.
2. Marbella waitlist sign-ups.
3. Book a Session taps, tracked in analytics.

## Audience

- Most visitors arrive from **Instagram, on mobile**, often inside Instagram's in-app browser on a mobile connection.
- Design and test **mobile first** (about 375px wide). Desktop is secondary.
- Visitors have a short attention span: the value proposition and the Book a Session button must be visible in the first screen, without scrolling.
- Visitors are in the EU (Spain), so GDPR applies to anything that collects personal data.

## Current offer (decided 2026-12-31, overrides the scope below)

- CJ only offers **private 1-to-1 training** for now. Fight camps, online coaching, fight prep/cornering, team sessions and the whole Partners section are **off the site**, parked in `docs/hidden-sections.html` in case they return.
- Still on the site: online courses (coming soon), commentary, story ring.
- Hero headline: "20 years / fight experience." Always "20 years", never "nearly 20" or "~20". Marbella line: "Coming to Marbella 2027".
- Form interests: Private training, Online courses, Commentary. No 1-to-1 vs group choice.

## Version 1 scope (live by Christmas 2026)

1. **Hero:** a big two-line display headline in the style of the reference ("20 years. / Real fights.", wording to be confirmed), the **Book a Session** button, a secondary "Training in Marbella from March 2027? Join the waitlist" link, and the solid "CJ." mark. The letters slam in on load (CSS), then a liquid swipe opens them to show a photo of CJ: once by itself, then on hover or touch (WebGL, lazy-loaded).
2. **Sticky nav:** wordmark plus a compact Book a Session button.
3. **About CJ:** real bio, a stats grid and real photos.
4. **Offers ("Pick your corner"):** private 1-to-1 training (villa, hotel or gym), fight camps (spring 2027), online coaching, and "In your corner" (fight prep and cornering). Each card has a clear next step: Book a Session where it can be booked now, otherwise the waitlist with the interest pre-selected.
   - **Bookable instantly** (session types in the admin, each with a place): private at the gym, private at the client's villa or hotel (longer travel buffer), a single online session.
   - **Enquiry only:** fight camps, online coaching programmes, fight prep and cornering, team sessions, partnerships, collaborations, commentary.
5. **Partners / work with CJ:** hotel and villa partnerships, team sessions for offsites and retreats, and brand or creator collaborations. Each one leads to the waitlist form with the interest pre-selected.
6. **Commentary & streams:** CJ calls fights live and streams breakdowns, and is available for events.
7. **Short story timeline:** 3–4 stops, lighter than the reference (no tripled images, no 6+ screens of scroll-jacking), placed below the offers. Every stop is `TODO:` until CJ supplies real years, places and moments.
8. **Waitlist / enquiry form:**
   - Fields: name, email, phone or Instagram handle, interest (dropdown, pre-filled by section buttons), goals, experience level, preferred times, 1-to-1 vs group, and a referral code (pre-filled from `?ref=CODE` links for hotel partners, kept for the visit only: nothing is stored on the device, so no cookie banner is needed).
   - A consent checkbox linked to the privacy page.
   - Stored in **Netlify Forms**, with an email alert for each sign-up.
9. **Footer:** Instagram link, privacy page, contact.
10. **Deploy:** Netlify, a custom domain, and privacy-friendly analytics (Cloudflare Web Analytics) that track Book a Session taps.

If Christmas gets tight, ship sections 1–4, 8, 9 and 10 first. Partners, commentary and the timeline can follow in early January.

## Booking backend (building now, aiming for Christmas 2026)

- **Django + Postgres** in `backend/` (same repo). The front end stays a static Vite build on Netlify and calls the Django API.
- **Hosting:** Django on **Railway** (EU), Postgres on **Neon** free tier (EU). Transactional email via a free-tier provider (e.g. Resend). Locally: Postgres.app.
- **Instant booking:** a visitor picks a free slot and it is confirmed straight away; client and CJ both get an email. CJ manages bookings, availability and time off in the Django admin.
- **No double bookings:** enforced in Postgres with an exclusion constraint, not only in Python.
- **No online payment yet.** Keep the data model ready for Stripe (e.g. a nullable price), but don't add payment code.
- Build order: core (models, admin, slots, booking API, tests) → booking UI on the site → deploy → confirmation and reminder emails → cancel/reschedule links.
- **Fallback:** if it isn't ready by Christmas, ship v1 with Calendly through `src/booking.js`.

## Later phases (NOT NOW)

- **Early January 2027:** gallery, video and FAQ. Import the waitlist from the Netlify Forms CSV export into Django.
- **Then:** team and group sessions, **Stripe** payments, then a **digital product shop** (e.g. training programs) on the same Django backend.
- **Stripe (prepared, not built):** a **deposit on every bookable session** via Stripe Checkout, behind an admin on/off switch ("Take deposits", off by default); slots held **15 minutes** while paying; refunds follow the booking policy. Build plan, open decisions (deposit amounts, VAT, invoices) and go-live texts are in `docs/stripe-plan.md`. Policy pages say "no online payment" until go-live.
- **After the move:** possibly a Spanish version.

Don't add payment or shop code until that phase starts.

## Stack and constraints

- **Vite** with **vanilla JavaScript** and **three.js**. No front-end framework.
- Plain HTML and CSS for content and layout. three.js only for the 3D elements.
- Use `npm run dev` for development and `npm run build` for the production build.
- **Back end:** Django + Postgres in `backend/` (see Booking backend).
- **Hosting:** Netlify for the static site (with Netlify Forms for the waitlist); Railway + Neon for the backend. Each push to `main` costs Netlify deploy credits, so batch pushes.
- **Budget:** small, a few euros a month (domain, Railway ~$5/month).
- **Builder:** comfortable with code. Keep explanations short.

## Style

- **Premium gym brand** feel, in the spirit of Equinox or Barry's: luxury, moody photography, minimal text, lots of black space.
- **Reference site:** https://claude.ai/artifact/NboyGNLCboHVKuKZjJMRnG. Take its structure and copy style: huge Anton headlines with an outlined second line, "/" list markers, eyebrow labels, stats grid, offer cards, marquee strip. Its orange accent is now ours. Do **not** take its film-grain overlay, Google Fonts loading, waitlist-only buttons, or its invented timeline facts.
- **Dark, bold, premium.** Near-black backgrounds, high contrast, strong condensed or heavy display type (Anton), and **one accent colour: signal orange `#ff5a36`** (6.4:1 on the background). This replaced ice blue, which had replaced the earlier brass.
- Photography carries the premium look. The 3D is subtle atmosphere, not the main feature.
- No logo yet: use an Anton wordmark until one exists.
- Confident and direct tone, not gimmicky. Avoid cliché "fight" visuals such as blood splatter or grunge textures.
- Use 3D to add atmosphere and impact. It must never slow the page down or get in the way of the button.
- Keep all colours, fonts and spacing as CSS custom properties in `src/styles/tokens.css`, so the brand can be adjusted later.

## Performance rules (important)

Mobile visitors from Instagram leave if the page is slow. Treat these as requirements:

- The page content and the Book a Session button must render **before and without** three.js. Load the 3D scene lazily (dynamic `import()`) once the page is idle or the scene scrolls into view.
- If WebGL is unavailable or fails, show a static fallback image. Never show a blank or broken section.
- Respect `prefers-reduced-motion`: show a static or minimal version.
- Cap `renderer.setPixelRatio(Math.min(devicePixelRatio, 2))`, and lower it on weak devices.
- Pause the render loop when the canvas is off screen or the tab is hidden.
- Compress 3D models (Draco or meshopt) and textures (KTX2, WebP or AVIF). Keep the initial 3D payload small.
- Images should be responsive (`srcset`), lazy-loaded below the first screen, and in WebP or AVIF.
- Import only the three.js modules you use, so unused code can be dropped from the bundle.
- Targets on a mid-range phone: LCP under 2.5s, CLS under 0.1, Lighthouse mobile performance 90 or higher.

## Booking

- Book a Session opens our own booking flow, backed by the Django API. Every booking button goes through `src/booking.js`, and the API URL lives in one value in `src/config.js`.
- Calendly stays possible as a fallback through the same module.
- Keep the waitlist form's submit logic in one module too, so it can be pointed at the Django API later.

## Content status

- **Have:** photos and video of CJ, bio and story text. These still need to be added to the project.
- **Confirmed real (OK to use):**
  - Offers: private 1-to-1 at villas, hotels or the gym; fight camps; online coaching; fight prep and cornering (MMA, boxing and bare-knuckle/BKFC; all levels; travels to events, terms on request; flexible prep).
  - Partners: hotel and villa partnerships, team sessions, brand and creator collaborations.
  - Live fight commentary and streams.
- **Drafted, need CJ's details and a legal check before launch:** `privacy.html` and `booking-policy.html` (late cancellations and no-shows charged in full; bookings deleted 2 years after the session). Keep them in sync with what the code does.
- **DAZN partner (confirmed):** permanent PPV affiliate link https://dazn.com/cjmeeks (Awin). Shown in a slim top banner (folds away on scroll), a block in "On the mic", the footer and the mobile menu. Always labelled as an affiliate link, `rel="sponsored"`; text only, no DAZN logo until CJ's partner brand rules allow it.
- **Socials (confirmed):** Instagram https://www.instagram.com/c_j_meeks/, YouTube https://www.youtube.com/@C_J_Meeks, TikTok https://www.tiktok.com/@c_j_meeks, Kick https://kick.com/cjmeeks ("Watch live on Kick" in On the mic; YouTube is labelled "Breakdowns on YouTube").
- **Missing:** logo, durations, travel buffers and prices per session type (villa/hotel and online types exist in the admin as inactive placeholders), CJ's weekly availability, prices, a domain, CJ's legal name/address/contact email for the legal pages, timeline facts (years, places, moments).
- Don't invent facts about CJ, such as fight records, titles, gyms, prices or testimonials. Use clearly marked placeholders (`TODO:`) until real content is supplied.
- Copy is in English. Keep in mind that Spanish could be added later, after the Marbella move.

## Working rules

- Build one section or feature at a time. Test it at 375px before moving on.
- Commit after each working step.
- Explain technical terms briefly, in plain language.
- **Python follows PEP 8:** flake8 (default rules, 79-character lines) and black must pass before every commit. In `backend/`: `.venv/bin/black . && .venv/bin/flake8` (config in `.flake8` and `pyproject.toml`; generated migrations are excluded).

## three.js skills

This folder includes three.js skills in `.claude/skills/`. Use the matching one before writing 3D code: `threejs-fundamentals` for scene setup, `threejs-performance` and `threejs-asset-pipeline` for anything affecting load time or frame rate, plus `threejs-materials`, `threejs-lighting`, `threejs-shaders`, `threejs-postprocessing`, `threejs-animation`, `threejs-interaction`, `threejs-loaders`, `threejs-textures` and `threejs-geometry` as needed. (`threejs-react-three-fiber` doesn't apply, because this project doesn't use React.)
