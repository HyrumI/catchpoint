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
  { key:'arctic-grayling', name:'Arctic Grayling', img:'assets/fish/arctic-grayling.png' },
  { key:'bear-river-cutthroat', name:'Bear River Cutthroat', img:'assets/fish/bear-river-cutthroat.png' },
  { key:'black-bullhead-catfish', name:'Black Bullhead Catfish', img:'assets/fish/black-bullhead-catfish.png' },
  { key:'black-crappie', name:'Black Crappie', img:'assets/fish/black-crappie.png' },
  { key:'blue-gill', name:'Blue Gill', img:'assets/fish/blue-gill.png' },
  { key:'bonneville-cisco', name:'Bonneville Cisco', img:'assets/fish/bonneville-cisco.png' },
  { key:'bonneville-cutthroat', name:'Bonneville Cutthroat', img:'assets/fish/bonneville-cutthroat.png' },
  { key:'bonneville-whitefish', name:'Bonneville Whitefish', img:'assets/fish/bonneville-whitefish.png' },
  { key:'breeding-kokanee-salmon', name:'Breeding Kokanee Salmon', img:'assets/fish/breeding-kokanee-salmon.png' },
  { key:'brook-trout', name:'Brook Trout', img:'assets/fish/brook-trout.png' },
  { key:'brown-trout', name:'Brown Trout', img:'assets/fish/brown-trout.png' },
  { key:'burbot', name:'Burbot', img:'assets/fish/burbot.png' },
  { key:'channel-catfish', name:'Channel Catfish', img:'assets/fish/channel-catfish.png' },
  { key:'colorado-river-cutthroat', name:'Colorado River Cutthroat', img:'assets/fish/colorado-river-cutthroat.png' },
  { key:'common-carp', name:'Common Carp', img:'assets/fish/common-carp.png' },
  { key:'golden-trout', name:'Golden Trout', img:'assets/fish/golden-trout.png' },
  { key:'green-sunfish', name:'Green Sunfish', img:'assets/fish/green-sunfish.png' },
  { key:'hybrid-sunfish', name:'Hybrid Sunfish', img:'assets/fish/hybrid-sunfish.png' },
  { key:'kokanee-salmon', name:'Kokanee Salmon', img:'assets/fish/kokanee-salmon.png' },
  { key:'lake-trout', name:'Lake Trout', img:'assets/fish/lake-trout.png' },
  { key:'largemouth-bass', name:'Largemouth Bass', img:'assets/fish/largemouth-bass.png' },
  { key:'mountain-whitefish', name:'Mountain Whitefish', img:'assets/fish/mountain-whitefish.png' },
  { key:'nonnative-cutthroat', name:'Nonnative Cutthroat', img:'assets/fish/nonnative-cutthroat.png' },
  { key:'northern-pike', name:'Northern Pike', img:'assets/fish/northern-pike.png' },
  { key:'rainbow-trout', name:'Rainbow Trout', img:'assets/fish/rainbow-trout.png' },
  { key:'roundtail-chub', name:'Roundtail Chub', img:'assets/fish/roundtail-chub.png' },
  { key:'sacramento-perch', name:'Sacramento Perch', img:'assets/fish/sacramento-perch.png' },
  { key:'sculpin', name:'Sculpin', img:'assets/fish/sculpin.png' },
  { key:'smallmouth-bass', name:'Smallmouth Bass', img:'assets/fish/smallmouth-bass.png' },
  { key:'splake-trout', name:'Splake Trout', img:'assets/fish/splake-trout.png' },
  { key:'striped-bass', name:'Striped Bass', img:'assets/fish/striped-bass.png' },
  { key:'sucker', name:'Sucker', img:'assets/fish/sucker.png' },
  { key:'tiger-muskie', name:'Tiger Muskie', img:'assets/fish/tiger-muskie.png' },
  { key:'tiger-trout', name:'Tiger Trout', img:'assets/fish/tiger-trout.png' },
  { key:'utah-chub', name:'Utah Chub', img:'assets/fish/utah-chub.png' },
  { key:'walleye', name:'Walleye', img:'assets/fish/walleye.png' },
  { key:'white-bass', name:'White Bass', img:'assets/fish/white-bass.png' },
  { key:'white-crappie', name:'White Crappie', img:'assets/fish/white-crappie.png' },
  { key:'wiper', name:'Wiper', img:'assets/fish/wiper.png' },
  { key:'yellow-perch', name:'Yellow Perch', img:'assets/fish/yellow-perch.png' },
  { key:'yellowstone-cutthroat', name:'Yellowstone Cutthroat', img:'assets/fish/yellowstone-cutthroat.png' },
];

// ---- Suggested-fish descriptions --------------------------------------
// Default blurbs for the catalog fish, shown in the species detail popup's
// "Info" section (keyed by catalog `key`). Fill these in over time — leave a
// fish out and its popup just shows "No description yet". A game owner can
// override any of these per-game via the popup's Edit button (stored on
// species.description, which wins when set).
const FISH_DESCRIPTIONS = {
  // 'largemouth-bass': 'Largemouth bass are ...',
  // 'rainbow-trout':  'Rainbow trout ...',
};

// The default catalog blurb for a key, or '' if none is written yet.
function catalogDesc(key){ return (key && FISH_DESCRIPTIONS[key]) || ''; }

// ---- Generic fallback silhouette --------------------------------------
// The single default art for a species with no suggested fish and no upload,
// and whenever a referenced image fails to load. A gold silhouette (tinted to
// match --brand, the submit-catch button colour) so the grid is never blank.
const GENERIC_FISH_HTML = `<img class="fish-art" src="assets/fish/default.png" alt=""/>`;

const _CATALOG_BY_KEY = Object.fromEntries(FISH_CATALOG.map(f => [f.key, f]));
function catalogByKey(key){ return key ? _CATALOG_BY_KEY[key] : null; }

// <option> list for the per-species art <select> in the species editor: a
// leading blank (showing `placeholder`) then the suggested fish. `selected`
// pre-selects a key.
function catalogOptionsHTML(selected, placeholder){
  const opt = f => `<option value="${f.key}"${f.key===selected?' selected':''}>${f.name}</option>`;
  return `<option value="">${placeholder || ''}</option>` + FISH_CATALOG.map(opt).join('');
}

// Catalog fish whose name contains `query` (case-insensitive), for the
// Add-a-species name autocomplete. Empty query matches nothing (no dropdown
// until the owner starts typing).
function matchCatalogByName(query){
  const q = (query || '').trim().toLowerCase();
  if(!q) return [];
  return FISH_CATALOG.filter(f => f.name.toLowerCase().includes(q));
}

// A catalog fish whose name exactly matches `query` (case-insensitive), so
// typing a suggested fish's full name auto-applies its art.
function exactCatalogMatch(query){
  const q = (query || '').trim().toLowerCase();
  if(!q) return null;
  return FISH_CATALOG.find(f => f.name.toLowerCase() === q) || null;
}

// Public URL for an uploaded species image (image_path is a storage path).
function speciesImageUrl(path){
  if(!path) return null;
  const { data } = sb.storage.from('species-images').getPublicUrl(path);
  return data?.publicUrl || null;
}

// If a suggested/uploaded image fails to load, fall back to the generic art.
function fishImgError(img){ if(img) img.outerHTML = GENERIC_FISH_HTML; }

// Single source of truth for a species' artwork markup. Returns an <img> (a
// suggested-fish image, the owner's uploaded image, or the generic gold
// silhouette). Callers wrap it in a tile and add `.locked` to grey it out.
function speciesArtHTML(species){
  const cat = catalogByKey(species && species.catalog_key);
  if(cat && cat.img) return `<img class="fish-art" src="${cat.img}" alt="" loading="lazy" onerror="fishImgError(this)"/>`;
  const url = species && species.image_path ? speciesImageUrl(species.image_path) : null;
  if(url) return `<img class="fish-art" src="${url}" alt="" loading="lazy" onerror="fishImgError(this)"/>`;
  return GENERIC_FISH_HTML;
}
