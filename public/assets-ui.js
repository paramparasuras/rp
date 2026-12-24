(() => {
  "use strict";

  window.SP_SLIDES = [
    {
      kicker: "Suras Parampara · Harvest Fresh",
      pills: ["12% OFF", "Use KHAPLI12"],
      title: "Ancient Grains, <em>Stone-Ground Fresh!</em>",
      sub: "No ultra-milling, bran intact — Khapli wheat, multigrain, and sprouted millet flours milled in small lots with pure parampara.",
      cta: { label: "Shop Attas", href: "#/shop/atta" },
      bg: "#fff8c7",
      sampleSlugs: ["khapli-wheat-atta", "khapli-multigrain-atta"]
    },
    {
      kicker: "Vedic Bilona Method",
      pills: ["Best Seller", "A2 Cultured"],
      title: "Ghee churned from curd, <em>never from malai.</em>",
      sub: "Slow-simmered cultured ghee from free-grazing indigenous cows in reusable glass jars.",
      cta: { label: "Shop Ghee", href: "#/shop/ghee" },
      bg: "#ffeed9",
      sampleSlugs: ["a2-desi-cow-ghee", "cultured-turmeric-ghee"]
    },
    {
      kicker: "Pure Heritage Pantry",
      pills: ["Batch Tested", "Farm-Direct"],
      title: "Wood-pressed oils &amp; <em>single-origin staples.</em>",
      sub: "Lakadong turmeric, raw forest honey, unpolished dals, and traditional preserves delivered with verified checkout.",
      cta: { label: "Shop All", href: "#/shop" },
      bg: "#fff4b8",
      sampleSlugs: ["cold-pressed-groundnut-oil", "wild-forest-honey"]
    }
  ];

  const ICONS = {
    ghee: '<path d="M6 9h12l-1 9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2z"/><path d="M8 9c0-2 1.5-3 4-3s4 1 4 3"/>',
    oil: '<path d="M10 2h4v4l2 3v11a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2V9l2-3z"/>',
    atta: '<path d="M6 8h12l1 11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z"/><path d="M6 8c0-2 2.7-3.5 6-3.5S18 6 18 8"/>',
    sweetener: '<rect x="4" y="6" width="5" height="7" rx="1"/><rect x="10" y="6" width="5" height="7" rx="1"/><rect x="16" y="6" width="5" height="7" rx="1"/><path d="M3 15h19l-2 4H5z"/>',
    immunity: '<path d="M8 5h8v3l1.5 12a1.5 1.5 0 0 1-1.5 1.6H8A1.5 1.5 0 0 1 6.5 20L8 8z"/>',
    rice: '<path d="M6 8h12l1 11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z"/><path d="M12 11v6"/>',
    breakfast: '<path d="M4 11h16a8 8 0 0 1-16 0z"/><path d="M8 7c0-1.5 1-2.5 2.5-2.5"/>',
    grains: '<path d="M4 11h16a8 8 0 0 1-16 0z"/><circle cx="9" cy="14" r="1"/><circle cx="15" cy="14" r="1"/>',
    spices: '<path d="M5 12h9a5 5 0 0 1-9 0z"/><path d="M14 6l5 12"/>'
  };

  window.SP_CAT_ICON = (slug) => `<svg viewBox="0 0 24 24">${ICONS[slug] || ICONS.atta}</svg>`;

  window.SP_PACK_SVG = function packSvg(product, labelOverride) {
    const art = (product && product.art) || { type: "jar", bg: "#fff8d6", fill: "#e53927", lid: "#b92618", top: "SURAS", bottom: "PARAMPARA" };
    const esc = (s) => String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const top = esc(art.top);
    const bottom = esc(labelOverride || art.bottom);
    const safeColor = (c, fallback) => /^#[0-9a-fA-F]{6}$/.test(c || "") ? c : fallback;

    const bg = safeColor(art.bg, "#fff8d6");
    const fill = safeColor(art.fill, "#e53927");
    const lid = safeColor(art.lid || art.cap, "#b92618");
    const accent = safeColor(art.accent, "#b92618");

    let body = "";
    if (art.type === "jar") {
      body = `
        <ellipse cx="160" cy="254" rx="68" ry="12" fill="rgba(35,24,21,0.12)"/>
        <rect x="114" y="64" width="92" height="24" rx="7" fill="${lid}"/>
        <rect x="106" y="84" width="108" height="14" rx="4" fill="#ffe9c8"/>
        <rect x="92" y="96" width="136" height="154" rx="30" fill="${fill}"/>
        <rect x="106" y="124" width="108" height="90" rx="10" fill="#fffdf7"/>
        <rect x="106" y="124" width="108" height="8" rx="3" fill="#e53927"/>
        <text x="160" y="162" text-anchor="middle" font-family="Plus Jakarta Sans, sans-serif" font-size="12.5" font-weight="800" fill="#b92618">${top}</text>
        <text x="160" y="182" text-anchor="middle" font-family="Plus Jakarta Sans, sans-serif" font-size="9" font-weight="700" fill="#231815">${bottom}</text>
        <rect x="132" y="192" width="56" height="11" rx="5.5" fill="#fff001"/>
        <text x="160" y="200.5" text-anchor="middle" font-family="Plus Jakarta Sans, sans-serif" font-size="6.2" font-weight="800" fill="#8c1d13">SURAS</text>`;
    } else if (art.type === "bottle") {
      body = `
        <ellipse cx="160" cy="256" rx="54" ry="10" fill="rgba(35,24,21,0.12)"/>
        <rect x="142" y="42" width="36" height="22" rx="5" fill="${lid}"/>
        <path d="M138 64 H182 L192 106 V236 A18 18 0 0 1 174 254 H146 A18 18 0 0 1 128 236 V106 Z" fill="${fill}"/>
        <rect x="128" y="126" width="64" height="90" rx="8" fill="#fffdf7"/>
        <rect x="128" y="126" width="64" height="8" rx="3" fill="#e53927"/>
        <text x="160" y="164" text-anchor="middle" font-family="Plus Jakarta Sans, sans-serif" font-size="9.5" font-weight="800" fill="#b92618">${top}</text>
        <text x="160" y="180" text-anchor="middle" font-family="Plus Jakarta Sans, sans-serif" font-size="7.5" font-weight="700" fill="#231815">${bottom}</text>`;
    } else {
      body = `
        <ellipse cx="160" cy="254" rx="74" ry="11" fill="rgba(35,24,21,0.12)"/>
        <rect x="92" y="64" width="136" height="186" rx="16" fill="${fill}"/>
        <rect x="92" y="64" width="136" height="26" rx="8" fill="rgba(35,24,21,0.16)"/>
        <line x1="104" y1="77" x2="216" y2="77" stroke="rgba(255,240,1,0.7)" stroke-width="2" stroke-dasharray="6 5"/>
        <rect x="110" y="114" width="100" height="96" rx="10" fill="${accent}"/>
        <rect x="118" y="122" width="84" height="80" rx="7" fill="none" stroke="#fff001" stroke-width="1.5"/>
        <text x="160" y="158" text-anchor="middle" font-family="Plus Jakarta Sans, sans-serif" font-size="12.5" font-weight="800" fill="#fffdf7">${top}</text>
        <text x="160" y="177" text-anchor="middle" font-family="Plus Jakarta Sans, sans-serif" font-size="8.5" font-weight="700" fill="#fff001">${bottom}</text>`;
    }

    return `<svg viewBox="0 0 320 320" class="art" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(product && product.name)}">
      <rect width="320" height="320" fill="${bg}"/>
      <circle cx="255" cy="70" r="56" fill="#fff001" opacity="0.28"/>
      <circle cx="62" cy="242" r="46" fill="#e53927" opacity="0.12"/>
      ${body}
    </svg>`;
  };
})();
