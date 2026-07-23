// ============================================================
// Fish catalog + species artwork (CP-34)
// The "suggested fish" catalog for the species collection grid ("Fish Dex").
// Curate it yourself: drop an image into assets/fish/ and add an entry to
// FISH_CATALOG below. Owners pick a suggested fish (art = its image, keyed by
// species.catalog_key) or upload their own image (art = public URL from
// species.image_path). A species with neither falls back to the generic
// silhouette.
//
// Loaded after supabase.js (needs `sb` for getPublicUrl) and before game.js
// on game.html, game-settings.html and player.html.
// ============================================================

// ---- Suggested fish catalog -------------------------------------------
// To add a suggested fish:
//   1. Put its image in  assets/fish/<key>.png  (square-ish, a transparent
//      background works best; PNG / JPG / SVG / WebP are all fine).
//   2. Add an entry:  { key:'<key>', name:'<Display Name>', img:'assets/fish/<key>.png' }
// `key` is stored in species.catalog_key, so keep keys unique and stable.
const FISH_CATALOG = [
  // Example — replace with your own fish + images. This image isn't shipped,
  // so it shows the generic silhouette until you add the file at that path.
  { key:'largemouth-bass', name:'Largemouth Bass', img:'assets/fish/largemouth-bass.png' },
];

// ---- Generic fallback silhouette --------------------------------------
// The single default art for a species with no suggested fish and no upload,
// and whenever a referenced image fails to load. A simple parametric fish so
// the grid is never blank; faces LEFT, fills with `currentColor` so a tile
// can colour or grey it out. Swap for your own asset if you prefer.
function fishArt(o){
  const W = 120, H = 64, mid = 32;
  const nx = o.nose ?? 6, tx = o.tailX ?? 90, d = o.depth ?? 18;
  const dt = o.depthTail ?? d * 0.32, tip = 116;
  const ts = o.tailSpread ?? 15, notch = o.notchX ?? 106, cf = o.frontCtl ?? 16;

  const body =
    `M${nx},${mid} ` +
    `C${nx+cf},${mid-d} ${tx-26},${mid-d} ${tx},${mid-dt} ` +
    `L${tip},${mid-ts} L${notch},${mid} L${tip},${mid+ts} ` +
    `L${tx},${mid+dt} ` +
    `C${tx-26},${mid+d} ${nx+cf},${mid+d} ${nx},${mid} Z`;

  const parts = [`<path d="${body}"/>`];
  const by = mid - d * 0.72;
  for(const f of (o.dorsals || [])){
    parts.push(`<path d="M${f.x-f.w},${by} L${f.x-f.w*0.2},${by-f.h} ` +
      `L${f.x+f.w*0.6},${by-f.h*0.4} L${f.x+f.w},${by} Z"/>`);
  }
  const px = nx + d * 0.9, py = mid + d * 0.32;
  parts.push(`<path d="M${px},${py} L${px+14},${py+3} L${px+5},${py+12} Z"/>`);  // pectoral

  const ex = nx + d * 0.8, ey = mid - d * 0.12;
  const eye = `<circle cx="${ex}" cy="${ey}" r="2.4" fill="var(--card,#fff)"/>`;

  return `<svg class="fish-art" viewBox="0 0 ${W} ${H}" role="img" aria-hidden="true" ` +
    `preserveAspectRatio="xMidYMid meet"><g fill="currentColor">${parts.join('')}</g>${eye}</svg>`;
}

const GENERIC_FISH_SVG = fishArt({ depth:18, tailX:90, dorsals:[{x:50,w:12,h:9}] });

const _CATALOG_BY_KEY = Object.fromEntries(FISH_CATALOG.map(f => [f.key, f]));
function catalogByKey(key){ return key ? _CATALOG_BY_KEY[key] : null; }

// <option> list for the per-species art <select> in the species editor: a
// leading blank (showing `placeholder`) then the suggested fish. `selected`
// pre-selects a key.
function catalogOptionsHTML(selected, placeholder){
  const opt = f => `<option value="${f.key}"${f.key===selected?' selected':''}>${f.name}</option>`;
  return `<option value="">${placeholder || ''}</option>` + FISH_CATALOG.map(opt).join('');
}

// Public URL for an uploaded species image (image_path is a storage path).
function speciesImageUrl(path){
  if(!path) return null;
  const { data } = sb.storage.from('species-images').getPublicUrl(path);
  return data?.publicUrl || null;
}

// If a suggested/uploaded image fails to load, fall back to the generic art.
function fishImgError(img){ if(img) img.outerHTML = GENERIC_FISH_SVG; }

// Single source of truth for a species' artwork markup. Returns an <img> (a
// suggested-fish image or the owner's uploaded image) or the generic inline
// SVG. Callers wrap it in a tile and add `.locked` to grey it out.
function speciesArtHTML(species){
  const cat = catalogByKey(species && species.catalog_key);
  if(cat && cat.img) return `<img class="fish-art" src="${cat.img}" alt="" loading="lazy" onerror="fishImgError(this)"/>`;
  const url = species && species.image_path ? speciesImageUrl(species.image_path) : null;
  if(url) return `<img class="fish-art" src="${url}" alt="" loading="lazy" onerror="fishImgError(this)"/>`;
  return GENERIC_FISH_SVG;
}

// Clickable "suggested fish" tiles for the Add-a-species form.
function suggestedFishHTML(){
  if(!FISH_CATALOG.length) return '<div class="muted small">No suggested fish yet.</div>';
  return FISH_CATALOG.map(f =>
    `<button type="button" class="suggested-tile" data-key="${f.key}" title="${f.name}">` +
      `<span class="fish-cell">${speciesArtHTML(f)}</span>` +
      `<span class="fish-name">${f.name}</span>` +
    `</button>`
  ).join('');
}
