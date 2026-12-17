# Max Warren Architect — website

- **content.json** — projects and On the boards: text, details, press links and photo lists. Edit this to add or change a project.
- **images/** — Max's original photos (see images/README.md).
- **src/index.html** — the page design. Sections marked `<!--@...-->` are filled in from content.json.
- **build/build.mjs** — runs on every Netlify publish: resizes photos to web sizes (WebP), renames them
  (e.g. `max-warren-architect-new-build-sandhill-house-01-1400.webp`), writes alt text, and builds the page into `dist/`.
- **media/** — optional; anything here (e.g. hero.mp4) is published as-is.

Branches: `dev` = preview (free), `main` = live site. Work on `dev`, then merge to `main` when approved.
