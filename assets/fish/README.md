# Suggested fish images

Drop one image per suggested ("catalog") fish in this folder, then add a
matching entry to `FISH_CATALOG` in `../../fish-catalog.js`.

- Filename: `<key>.png` (or `.jpg` / `.svg` / `.webp`) — the `key` must match
  the `key` in the catalog entry and stay stable (it's what gets stored on a
  species). Example: `largemouth-bass.png`.
- Best results: square-ish artwork with a transparent background, ~256px.
- The app greys the image automatically for uncaught species (a CSS
  grayscale + fade), so you only need the one full-colour image per fish.

Any species that points at a missing image just shows the generic silhouette,
so nothing breaks while you're still building the catalog out.
