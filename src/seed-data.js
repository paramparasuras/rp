"use strict";

const DEFAULT_CFG = {
  brand: {
    name: "SURAS PARAMPARA",
    sub: "Pure Farm Heritage",
    legal: "Suras Parampara Organic Store",
    email: "support@surasparampara.local",
    announcement: "SURAS PARAMPARA FESTIVE OFFER! 12% off all attas with code KHAPLI12 · Free shipping above ₹999 · Members code MEMBER18"
  },
  theme: {
    primary: "#E53927",
    accent: "#FFF001",
    terra: "#B92618",
    ink: "#231815",
    cream: "#FFFDF7"
  },
  shop: {
    freeShippingAbove: 999,
    shippingFee: 79,
    taxRate: 5
  },
  hero: {
    kicker: "Suras Parampara · Harvest Fresh",
    title: "Ancient Grains,",
    em: "Stone-Ground Fresh!",
    sub: "Heritage Khapli wheat, sprouted millets, A2 bilona ghee, and wood-pressed oils crafted in small batches directly from partner farms."
  }
};

const CATEGORIES = [
  { slug: "ghee", name: "Ghee", icon: "ghee" },
  { slug: "oil", name: "Oil", icon: "oil" },
  { slug: "atta", name: "Atta", icon: "atta" },
  { slug: "sweetener", name: "Natural Sweetener", icon: "sweetener" },
  { slug: "immunity", name: "Immunity Support", icon: "immunity" },
  { slug: "rice", name: "Rice", icon: "rice" },
  { slug: "breakfast", name: "Breakfast & Snacks", icon: "breakfast" },
  { slug: "grains", name: "Grains & Pulses", icon: "grains" },
  { slug: "spices", name: "Spices & Preserves", icon: "spices" }
];

const CONCERNS = [
  { slug: "low-gi", name: "Low GI" },
  { slug: "digestive", name: "Digestive Support" },
  { slug: "immunity", name: "Immunity Support" },
  { slug: "wellness", name: "Overall Wellness" }
];

const COUPONS = [
  { code: "KHAPLI12", type: "pct", value: 12, minSubtotal: 0, label: "12% off" },
  { code: "FIRST200", type: "flat", value: 200, minSubtotal: 1499, label: "₹200 off ₹1,499+" },
  { code: "HARVEST10", type: "pct", value: 10, minSubtotal: 2000, label: "10% off ₹2,000+" },
  { code: "MEMBER18", type: "pct", value: 18, minSubtotal: 3500, label: "18% off ₹3,500+" }
];

const CATEGORY_COPY = {
  ghee: {
    description: "Churned the traditional bilona way from cultured curd — grainy, aromatic, and packed in small batches.",
    notes: ["Churned from whole-milk cultured curd", "Free-grazing indigenous cows", "Zero added color, essence, or preservatives"],
    ingredients: "100% A2 cow milk fat.",
    usage: "Ideal for tadka, hot rotis, dal, or warm golden milk.",
    storage: "Keep in a cool, dry place with a dry spoon only."
  },
  oil: {
    description: "Cold-extracted in a wooden ghani at low temperature to preserve aroma, flavor, and natural nutrients.",
    notes: ["Wood-pressed, unrefined", "No hexane, bleaching, or deodorizing", "Batch coded single-press extraction"],
    ingredients: "100% cold-pressed oil.",
    usage: "Everyday sautéing, tempering, frying, and dressings.",
    storage: "Store away from direct sunlight; tighten cap after use."
  },
  atta: {
    description: "Stone-ground in cool chakkis with the bran intact — naturally flavorful, fiber-rich, and free of refined fillers.",
    notes: ["Slow stone-milled in small lots", "Bran retained, zero maida blended in", "Rest dough 15–20 minutes for soft rotis"],
    ingredients: "Whole ancient grain (see pack label for blend).",
    usage: "Knead slightly softer than regular wheat flour and rest before rolling.",
    storage: "Store airtight; refrigerate during humid monsoon months."
  },
  sweetener: {
    description: "Open-pan jaggery and raw unheated honey crafted without sulfur, chemical clarifiers, or sugar syrups.",
    notes: ["Unbleached and sulfur-free", "Raw and unfiltered where applicable", "Rich natural minerals and aroma"],
    ingredients: "Single natural ingredient.",
    usage: "Swap 1:1 in chai, desserts, breakfast bowls, or baking.",
    storage: "Seal tightly to avoid clumping from humidity."
  },
  immunity: {
    description: "Traditional small-batch wellness blends sweetened with jaggery and raw honey instead of refined sugar.",
    notes: ["Hand-prepared in small batches", "Named whole herbs and spices", "No synthetic preservatives"],
    ingredients: "See batch card for full botanical list.",
    usage: "One teaspoon daily with warm water or milk.",
    storage: "Cool, dry shelf with a dry spoon."
  },
  rice: {
    description: "Heirloom native aromatic rice gently milled to keep wholesome bran layers intact.",
    notes: ["Single-origin native cultivar", "Unpolished and gently hulled", "Naturally aromatic with low GI options"],
    ingredients: "100% whole native rice.",
    usage: "Soak 20 minutes before cooking with a 1:2.2 water ratio.",
    storage: "Store in an airtight jar away from moisture."
  },
  breakfast: {
    description: "Clean-label everyday spreads, condiments, and snacks made without palm oil or refined sugar.",
    notes: ["Short, honest ingredient lists", "No palm oil or artificial flavorings", "Small-batch farm kitchen craft"],
    ingredients: "Whole nuts, native grains, jaggery, and rock salt.",
    usage: "Enjoy on toast, with fruit, or straight from the spoon.",
    storage: "Keep capped at room temperature; stir natural oil separation."
  },
  grains: {
    description: "Unpolished pulses and ancient grains cleaned in small lots with zero oil or talc polishing.",
    notes: ["Direct from partner dryland farms", "Unpolished to keep protein & fiber", "Even cooking and nutty aroma"],
    ingredients: "100% whole grain or pulse.",
    usage: "Rinse well and soak 30 minutes for quicker cooking.",
    storage: "Keep airtight in a cool pantry."
  },
  spices: {
    description: "Single-origin spices and sun-cured preserves prepared in small lots with no fillers or synthetic dyes.",
    notes: ["Named growing clusters", "Slow sun-cured or cool-ground", "Rich natural essential oils"],
    ingredients: "Whole spices, native produce, and natural salt/oil.",
    usage: "Use sparingly — bloom in warm ghee or oil for full aroma.",
    storage: "Airtight container away from direct sunlight."
  }
};

const RAW_PRODUCTS = [
  ["a2-desi-cow-ghee", "A2 Desi Cow Ghee — Bilona Method", "ghee", "Bilona-made | Glass jar", "Trending", ["wellness", "digestive"],
    [["500 ml (Glass Jar)", 1890, 2150, 60], ["1000 ml (Glass Bottle)", 3595, 4090, 60]],
    { type: "jar", bg: "#f6efe2", fill: "#eab33e", lid: "#7a3422", top: "A2 BILONA", bottom: "COW GHEE" }],
  ["cultured-turmeric-ghee", "Cultured Turmeric Ghee", "ghee", "Lakadong haldi | Cultured", "New Launch", ["immunity", "wellness"],
    [["250 g", 855, 995, 80]],
    { type: "jar", bg: "#f8f0dc", fill: "#d99d1c", lid: "#1e4631", top: "TURMERIC", bottom: "CULTURED GHEE" }],
  ["ashwagandha-ghee", "Ashwagandha Cultured Ghee", "ghee", "A2 ghee | Whole root extract", null, ["wellness"],
    [["250 g", 945, 1090, 70]],
    { type: "jar", bg: "#f3ece1", fill: "#c69c3a", lid: "#5e3622", top: "ASHWAGANDHA", bottom: "A2 GHEE" }],
  ["cold-pressed-groundnut-oil", "Wood-Pressed Groundnut Oil", "oil", "Cold-pressed | Unrefined", "Trending", ["wellness"],
    [["1 L", 545, 640, 60], ["5 L", 2450, 2890, 30]],
    { type: "bottle", bg: "#f7f0e4", fill: "#b87a24", cap: "#1e4631", top: "GROUNDNUT", bottom: "WOOD PRESSED" }],
  ["virgin-coconut-oil", "Virgin Coconut Oil", "oil", "Cold-pressed | Single origin", null, ["wellness"],
    [["500 ml", 425, 499, 85]],
    { type: "bottle", bg: "#f2f4ee", fill: "#d7d8cd", cap: "#1e4631", top: "COCONUT", bottom: "VIRGIN OIL" }],
  ["black-sesame-oil", "Cold-Pressed Black Sesame Oil", "oil", "Traditional ghani | Aromatic", "New Launch", ["wellness", "digestive"],
    [["500 ml", 395, 460, 75]],
    { type: "bottle", bg: "#f2ece5", fill: "#5a3c28", cap: "#7a3422", top: "SESAME", bottom: "COLD PRESSED" }],
  ["khapli-wheat-atta", "Khapli Wheat Atta (Emmer Wheat)", "atta", "Low GI | Stone-ground", "Trending", ["low-gi", "digestive"],
    [["5 kg", 1190, 1390, 70], ["10 kg", 2295, 2690, 80]],
    { type: "pouch", bg: "#f1ebdf", fill: "#c8b08d", accent: "#1e4631", top: "KHAPLI", bottom: "EMMER ATTA" }],
  ["khapli-multigrain-atta", "Khapli Multigrain Atta", "atta", "50% Khapli | 50% Supergrains", null, ["low-gi", "wellness"],
    [["5 kg", 995, 1150, 60], ["10 kg", 1745, 1990, 70]],
    { type: "pouch", bg: "#f4efe5", fill: "#b69c77", accent: "#7a3422", top: "MULTIGRAIN", bottom: "KHAPLI ATTA" }],
  ["high-protein-atta", "High Protein Heritage Atta", "atta", "Low gluten | High fiber", "New Launch", ["low-gi", "wellness"],
    [["5 kg", 1240, 1420, 60], ["10 kg", 2370, 2690, 50]],
    { type: "pouch", bg: "#eef2ec", fill: "#b4aa8e", accent: "#1e4631", top: "HIGH PROTEIN", bottom: "STONE GROUND" }],
  ["sprouted-ragi-flour", "Sprouted Ragi Flour", "atta", "Calcium rich | Gluten-free", null, ["low-gi"],
    [["500 g", 459, 540, 95]],
    { type: "pouch", bg: "#f4ece8", fill: "#9e705c", accent: "#1e4631", top: "RAGI", bottom: "SPROUTED FLOUR" }],
  ["sugarcane-jaggery-block", "Sugarcane Jaggery Block", "sweetener", "Open pan | No sulfur", null, ["wellness"],
    [["500 g", 195, 230, 120], ["1 kg", 369, 440, 80]],
    { type: "jar", bg: "#f7efe6", fill: "#a45e28", lid: "#1e4631", top: "JAGGERY", bottom: "OPEN PAN" }],
  ["acacia-honey", "Raw Acacia Mono-floral Honey", "sweetener", "Raw | Unfiltered", null, ["immunity", "wellness"],
    [["500 g", 633, 745, 100]],
    { type: "jar", bg: "#f8f2e0", fill: "#e0ab2b", lid: "#7a3422", top: "ACACIA", bottom: "RAW HONEY" }],
  ["wild-forest-honey", "Wild Forest Honey, Raw", "sweetener", "Wild harvest | Never heated", "Trending", ["immunity", "wellness"],
    [["500 g", 545, 640, 90]],
    { type: "jar", bg: "#f8efe0", fill: "#c87b1a", lid: "#1e4631", top: "WILD FOREST", bottom: "RAW HONEY" }],
  ["chyawanprash", "Hand-Made Herbal Chyawanprash", "immunity", "40+ herbs | Jaggery sweetened", "Trending", ["immunity", "wellness"],
    [["500 g", 745, 855, 75]],
    { type: "jar", bg: "#f3eee8", fill: "#4f2c1f", lid: "#c88a2b", top: "HERBAL", bottom: "CHYAWANPRASH" }],
  ["moringa-powder", "Moringa Leaf Powder", "immunity", "Shade-dried | Leaf only", null, ["immunity", "wellness"],
    [["200 g", 275, 330, 88]],
    { type: "pouch", bg: "#eef3ec", fill: "#6f8d58", accent: "#1e4631", top: "MORINGA", bottom: "LEAF POWDER" }],
  ["amla-pickle", "Sun-Cured Amla Preserve", "immunity", "Traditional spices | Small batch", "Sale", ["immunity", "digestive"],
    [["500 g", 1120, 1290, 65]],
    { type: "jar", bg: "#f6eee6", fill: "#8c5222", lid: "#7a3422", top: "AMLA", bottom: "SUN CURED" }],
  ["low-gi-rice", "Low GI Native Aromatic Rice", "rice", "Unpolished | Heritage variety", "New Launch", ["low-gi"],
    [["5 kg", 2145, 2450, 30], ["10 kg", 4095, 4690, 40]],
    { type: "pouch", bg: "#f5f1e8", fill: "#dcd2be", accent: "#1e4631", top: "LOW GI", bottom: "NATIVE RICE" }],
  ["indrayani-rice", "Single-Origin Indrayani Rice", "rice", "Hand-hulled | Aromatic", null, ["digestive", "wellness"],
    [["1 kg", 225, 260, 60], ["2 kg", 420, 495, 40]],
    { type: "pouch", bg: "#f3f0e7", fill: "#e3d6c2", accent: "#4b5a36", top: "INDRAYANI", bottom: "HERITAGE RICE" }],
  ["crunchy-peanut-butter", "Crunchy Peanut Butter + Jaggery", "breakfast", "Stone-ground | No palm oil", "Trending", ["wellness"],
    [["500 g", 449, 520, 140]],
    { type: "jar", bg: "#f5eee3", fill: "#9e6632", lid: "#1e4631", top: "PEANUT", bottom: "CRUNCHY" }],
  ["ragi-cookies", "Millet & Jaggery Cookies", "breakfast", "No maida | Cultured ghee", "New Launch", ["low-gi", "wellness"],
    [["200 g", 220, 260, 60], ["400 g", 399, 495, 50]],
    { type: "pouch", bg: "#f3ece4", fill: "#9c6d4d", accent: "#1e4631", top: "MILLET", bottom: "COOKIES" }],
  ["khapli-dalia", "Khapli Wheat Dalia", "grains", "Stone-cracked | High fiber", null, ["low-gi", "digestive"],
    [["1 kg", 285, 340, 110]],
    { type: "pouch", bg: "#f4ede2", fill: "#c6b08f", accent: "#7a3422", top: "KHAPLI", bottom: "WHEAT DALIA" }],
  ["unpolished-moong-dal", "Unpolished Moong Dal", "grains", "Single farm | Oil-free", null, ["digestive", "wellness"],
    [["1 kg", 215, 260, 150]],
    { type: "pouch", bg: "#f4f2e6", fill: "#c7b85e", accent: "#1e4631", top: "MOONG DAL", bottom: "UNPOLISHED" }],
  ["lakadong-turmeric", "Single Origin Lakadong Turmeric", "spices", "7%+ curcumin | Cool-ground", "Sale", ["immunity", "wellness"],
    [["150 g", 237, 279, 100], ["500 g", 699, 840, 60]],
    { type: "jar", bg: "#f8f0d8", fill: "#d99212", lid: "#7a3422", top: "LAKADONG", bottom: "TURMERIC" }],
  ["gulkand", "Sun-Cured Rose Petal Gulkand", "spices", "30-day sun cure | No essence", null, ["digestive", "wellness"],
    [["400 g", 425, 490, 85]],
    { type: "jar", bg: "#f7eaec", fill: "#8c3846", lid: "#1e4631", top: "GULKAND", bottom: "ROSE PETAL" }]
];

module.exports = {
  DEFAULT_CFG,
  CATEGORIES,
  CONCERNS,
  COUPONS,
  CATEGORY_COPY,
  RAW_PRODUCTS
};
