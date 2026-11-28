# CLAUDE.md

## Project

A marketing website for **CJ**, a former MMA fighter with nearly 20 years of fight experience who offers **1-to-1 training**. CJ is **moving to Marbella in March 2027**.

- **From January 2027:** visitors book sessions at CJ's *current* location through Calendly. Keep that location vague on the site; Calendly shows where.
- **Now until March:** visitors interested in Marbella **join a waitlist**.
- **By March 2027:** a real backend (Django + database) is in place.

**Main goal:** get visitors to click **Book a Session**. Every page and section should lead toward that button. The Marbella waitlist is the **secondary** action: smaller and lower down, never competing with the main button. Judge design decisions by whether they help or hurt booking.

**Success measures:**
1. Calendly bookings from January.
2. Marbella waitlist sign-ups.
3. Book a Session taps, tracked in analytics.

## Audience

- Most visitors arrive from **Instagram, on mobile**, often inside Instagram's in-app browser on a mobile connection.
- Design and test **mobile first** (about 375px wide). Desktop is secondary.
- Visitors have a short attention span: the value proposition and the Book a Session button must be visible in the first screen, without scrolling.
- Visitors are in the EU (Spain), so GDPR applies to anything that collects personal data.

## Version 1 scope (live by Christmas 2026)

1. **Hero:** value proposition, **Book a Session** button (Calendly), a secondary "Training in Marbella from March 2027? Join the waitlist" link, and a light 3D atmosphere.
2. **About CJ + sessions:** CJ's real bio and what a 1-to-1 session involves, with real photos.
3. **Marbella waitlist form:**
   - Fields: name, email, phone or Instagram handle, goals, experience level, preferred times, and 1-to-1 vs group.
   - A consent checkbox linked to the privacy page.
   - Stored in **Netlify Forms**, with an email alert for each sign-up.
4. **Footer:** Instagram link, privacy page, contact.
5. **Deploy:** Netlify, a custom domain, and privacy-friendly analytics (Cloudflare Web Analytics) that track Book a Session taps.

## Later phases (NOT NOW)

- **Early January 2027:** gallery, video and FAQ.
- **January–March 2027:** **Django** backend with a real database. Import the waitlist from the Netlify Forms CSV export, then build custom booking (including team and group sessions) to replace Calendly.
- **After that:** **Stripe** payments, then a **digital product shop** (e.g. training programs) on the same Django backend.
- **After the move:** possibly a Spanish version.

The front end stays a static Vite build, and future features will call a Django API. Don't add backend or payment code until that phase starts.

## Stack and constraints

- **Vite** with **vanilla JavaScript** and **three.js**. No front-end framework.
- Plain HTML and CSS for content and layout. three.js only for the 3D elements.
- Use `npm run dev` for development and `npm run build` for the production build.
- **Hosting:** Netlify (static site, with Netlify Forms for the waitlist).
- **Budget:** small, a few euros a month (domain, possibly a paid Calendly tier).
- **Builder:** comfortable with code. Keep explanations short.

## Style

- **Premium gym brand** feel, in the spirit of Equinox or Barry's: luxury, moody photography, minimal text, lots of black space.
- **Dark, bold, premium.** Near-black backgrounds, high contrast, strong condensed or heavy display type (Anton), and **one electric, cool accent colour** (e.g. ice blue or acid green). This replaces the earlier brass accent.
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

- **Now:** Book a Session opens **Calendly** (popup or link). The Calendly URL lives in one value in `src/config.js`, not scattered through the HTML. The builder is setting up the Calendly account.
- **Later:** the Django booking backend. Every booking button goes through `src/booking.js`, so moving off Calendly means changing one place.
- Keep the waitlist form's submit logic in one module too, so it can be pointed at the Django API later.

## Content status

- **Have:** photos and video of CJ, bio and story text. These still need to be added to the project.
- **Missing:** logo, Calendly link, prices, a domain, and privacy page text.
- Don't invent facts about CJ, such as fight records, titles, gyms, prices or testimonials. Use clearly marked placeholders (`TODO:`) until real content is supplied.
- Copy is in English. Keep in mind that Spanish could be added later, after the Marbella move.

## Working rules

- Build one section or feature at a time. Test it at 375px before moving on.
- Commit after each working step.
- Explain technical terms briefly, in plain language.

## three.js skills

This folder includes three.js skills in `.claude/skills/`. Use the matching one before writing 3D code: `threejs-fundamentals` for scene setup, `threejs-performance` and `threejs-asset-pipeline` for anything affecting load time or frame rate, plus `threejs-materials`, `threejs-lighting`, `threejs-shaders`, `threejs-postprocessing`, `threejs-animation`, `threejs-interaction`, `threejs-loaders`, `threejs-textures` and `threejs-geometry` as needed. (`threejs-react-three-fiber` doesn't apply, because this project doesn't use React.)
