// Hero animation: the latest real receipts fall into an amber drop and are sealed there.
// Amber keeps what falls into it; Amber keeps every decision. The chips are built from
// the receipts read from the mirror node, never invented; before the topics load, only
// the drop shows. CSS turns the motion off for prefers-reduced-motion.

import { h } from "./dom.js";

export type SealedChip = { label: string; outcome: string; network: "testnet" | "mainnet" };

// Our own constant markup (the logo), not data from the topic, so innerHTML is safe here.
const DROP_SVG = `
<svg class="hero-drop-svg" viewBox="100 40 312 432" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
  <defs>
    <radialGradient id="ha-resin" cx="40%" cy="36%" r="78%">
      <stop offset="0" stop-color="#FFE6AE"/><stop offset=".24" stop-color="#FFBE47"/>
      <stop offset=".58" stop-color="#E4820A"/><stop offset=".86" stop-color="#A04F00"/><stop offset="1" stop-color="#6E3200"/>
    </radialGradient>
    <linearGradient id="ha-rim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#FFF6E0" stop-opacity=".95"/><stop offset="1" stop-color="#FFF6E0" stop-opacity="0"/>
    </linearGradient>
    <clipPath id="ha-clip"><path d="M256 52 C 236 92 112 214 112 318 A144 144 0 0 0 400 318 C 400 214 276 92 256 52 Z"/></clipPath>
  </defs>
  <path d="M256 52 C 236 92 112 214 112 318 A144 144 0 0 0 400 318 C 400 214 276 92 256 52 Z" fill="url(#ha-resin)"/>
  <g clip-path="url(#ha-clip)">
    <path class="ha-flow" d="M96 250 C 170 226 250 262 330 236 S 420 214 440 222" fill="none" stroke="#FFD688" stroke-width="5" opacity=".3"/>
    <path class="ha-flow ha-flow2" d="M90 410 C 170 392 240 424 330 398 S 420 380 440 386" fill="none" stroke="#5A2A00" stroke-width="8" opacity=".2"/>
    <circle class="ha-bubble b1" cx="318" cy="380" r="7" fill="none" stroke="#FFF1CF" stroke-width="2.5"/>
    <circle class="ha-bubble b2" cx="200" cy="420" r="5" fill="none" stroke="#FFF1CF" stroke-width="2"/>
    <circle class="ha-bubble b3" cx="262" cy="440" r="4" fill="none" stroke="#FFE0A0" stroke-width="2"/>
    <circle class="ha-bubble b4" cx="350" cy="430" r="3.5" fill="none" stroke="#FFE0A0" stroke-width="2"/>
  </g>
  <path d="M256 52 C 236 92 112 214 112 318 A144 144 0 0 0 400 318 C 400 214 276 92 256 52 Z" fill="none" stroke="#4A2200" stroke-opacity=".45" stroke-width="5"/>
  <path d="M188 324 L 238 372 L 332 260" fill="none" stroke="#2E1500" stroke-width="36" stroke-linecap="round" stroke-linejoin="round" opacity=".94"/>
  <path d="M188 324 L 238 372 L 332 260" fill="none" stroke="#FFCF7A" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" opacity=".32" transform="translate(-3 -7)"/>
  <path class="ha-gloss" d="M222 146 C 198 186 170 228 160 278" fill="none" stroke="url(#ha-rim)" stroke-width="22" stroke-linecap="round" opacity=".9"/>
</svg>`;

const PERIOD_S = 2.4;

export function heroArt(chips: SealedChip[]): HTMLElement {
  const drop = h("div", { class: "hero-drop" });
  const tpl = document.createElement("template");
  tpl.innerHTML = DROP_SVG.trim();
  drop.append(tpl.content);

  const shown = chips.slice(0, 6);
  const cycle = Math.max(1, shown.length) * PERIOD_S;
  const lane = h(
    "div",
    { class: "hero-chips", "aria-hidden": "true" },
    ...shown.map((c, i) =>
      h(
        "span",
        {
          class: `hero-chip tone-${c.outcome === "SIGNED" || c.outcome === "ALLOWED" ? "good" : c.outcome === "DENY" ? "bad" : c.outcome === "WAIT" ? "wait" : "neutral"}`,
          style: `animation-duration:${cycle}s;animation-delay:${(i * PERIOD_S).toFixed(1)}s`,
        },
        h("span", { class: `hero-chip-net net-${c.network}` }, c.network),
        c.label,
      ),
    ),
  );

  return h(
    "div",
    { class: "hero-art" },
    lane,
    drop,
    h(
      "p",
      { class: "hero-art-caption" },
      shown.length
        ? "Real receipts from both topics, one of each kind, read from the mirror node just now. Each one is sealed on HCS."
        : "Reading the latest receipts from the mirror node...",
    ),
  );
}
