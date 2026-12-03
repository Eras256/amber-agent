// Tiny DOM helpers. Text always goes in as text nodes (never innerHTML), so
// nothing read from the topic can inject markup.
import { outcomeTone } from "./format.js";

export type Child = Node | string | null | undefined | false;

export function h(tag: string, attrs: Record<string, string> = {}, ...children: Child[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return el;
}

export function ext(href: string, text: Child, attrs: Record<string, string> = {}): HTMLElement {
  return h("a", { href, target: "_blank", rel: "noopener noreferrer", ...attrs }, text);
}

export function badge(outcome: string): HTMLElement {
  return h("span", { class: `badge tone-${outcomeTone(outcome)}` }, outcome);
}

export function mono(text: string, title = text): HTMLElement {
  return h("code", { title }, text);
}
