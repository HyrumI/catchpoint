// Suggested fish catalog (artwork in /public/assets/fish). `key` is stored in
// species.catalog_key, so keep keys unique and stable.
const fish = (key, name) => ({ key, name, img: `/assets/fish/${key}.png` });

export const FISH_CATALOG = [
  fish('arctic-grayling', 'Arctic Grayling'), fish('bear-river-cutthroat', 'Bear River Cutthroat'),
  fish('black-bullhead-catfish', 'Black Bullhead Catfish'), fish('black-crappie', 'Black Crappie'),
  fish('blue-gill', 'Bluegill'), fish('bonneville-cisco', 'Bonneville Cisco'),
  fish('bonneville-cutthroat', 'Bonneville Cutthroat'), fish('bonneville-whitefish', 'Bonneville Whitefish'),
  fish('breeding-kokanee-salmon', 'Breeding Kokanee Salmon'), fish('brook-trout', 'Brook Trout'),
  fish('brown-trout', 'Brown Trout'), fish('burbot', 'Burbot'), fish('channel-catfish', 'Channel Catfish'),
  fish('colorado-river-cutthroat', 'Colorado River Cutthroat'), fish('common-carp', 'Common Carp'),
  fish('golden-trout', 'Golden Trout'), fish('green-sunfish', 'Green Sunfish'), fish('hybrid-sunfish', 'Hybrid Sunfish'),
  fish('kokanee-salmon', 'Kokanee Salmon'), fish('lake-trout', 'Lake Trout'), fish('largemouth-bass', 'Largemouth Bass'),
  fish('mountain-whitefish', 'Mountain Whitefish'), fish('nonnative-cutthroat', 'Nonnative Cutthroat'),
  fish('northern-pike', 'Northern Pike'), fish('rainbow-trout', 'Rainbow Trout'), fish('roundtail-chub', 'Roundtail Chub'),
  fish('sacramento-perch', 'Sacramento Perch'), fish('sculpin', 'Sculpin'), fish('smallmouth-bass', 'Smallmouth Bass'),
  fish('splake-trout', 'Splake Trout'), fish('striped-bass', 'Striped Bass'), fish('sucker', 'Sucker'),
  fish('tiger-muskie', 'Tiger Muskie'), fish('tiger-trout', 'Tiger Trout'), fish('utah-chub', 'Utah Chub'),
  fish('walleye', 'Walleye'), fish('white-bass', 'White Bass'), fish('white-crappie', 'White Crappie'),
  fish('wiper', 'Wiper'), fish('yellow-perch', 'Yellow Perch'), fish('yellowstone-cutthroat', 'Yellowstone Cutthroat'),
];

// Default blurbs for catalog fish (keyed by catalog key). A game owner can
// override any of these per game (species.description wins when set).
export const FISH_DESCRIPTIONS = {};

export const GENERIC_FISH = '/assets/fish/default.png';
const BY_KEY = Object.fromEntries(FISH_CATALOG.map((f) => [f.key, f]));

export const catalogByKey = (key) => (key ? BY_KEY[key] : null);
export const catalogDesc = (key) => (key && FISH_DESCRIPTIONS[key]) || '';

export function matchCatalogByName(query) {
  const q = (query || '').trim().toLowerCase();
  return q ? FISH_CATALOG.filter((f) => f.name.toLowerCase().includes(q)) : [];
}
export function exactCatalogMatch(query) {
  const q = (query || '').trim().toLowerCase();
  return q ? FISH_CATALOG.find((f) => f.name.toLowerCase() === q) || null : null;
}

// Art URL for a species: catalog image, else uploaded image, else the generic fish.
export function speciesArtUrl(sp) {
  return catalogByKey(sp?.catalog_key)?.img || sp?.image_url || GENERIC_FISH;
}
