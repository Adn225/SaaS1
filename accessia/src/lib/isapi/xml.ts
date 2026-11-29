// Mini analyseur / générateur XML suffisant pour les messages ISAPI (pas d'attributs utiles, pas de contenu mixte).

export type XmlNode = string | { [tag: string]: XmlNode | XmlNode[] };

const ENTITIES: Record<string, string> = { "&lt;": "<", "&gt;": ">", "&amp;": "&", "&quot;": '"', "&apos;": "'" };

function unescape(s: string): string {
  return s.replace(/&(?:lt|gt|amp|quot|apos);/g, (e) => ENTITIES[e]).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}

export function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Analyse un document XML en objet { racine: { enfant: "texte", liste: [...] } }. Les balises répétées deviennent des tableaux. */
export function parseXml(input: string): Record<string, XmlNode> {
  const src = input.replace(/<\?[\s\S]*?\?>/g, "").replace(/<!--[\s\S]*?-->/g, "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, t) => escapeXml(t));
  let pos = 0;

  function parseChildren(closing: string | null): XmlNode {
    const obj: Record<string, XmlNode | XmlNode[]> = {};
    let text = "";
    let hasChild = false;
    while (pos < src.length) {
      const lt = src.indexOf("<", pos);
      if (lt < 0) { text += src.slice(pos); pos = src.length; break; }
      text += src.slice(pos, lt);
      if (src.startsWith("</", lt)) {
        const gt = src.indexOf(">", lt);
        pos = gt < 0 ? src.length : gt + 1;
        break;
      }
      const gt = src.indexOf(">", lt);
      if (gt < 0) { pos = src.length; break; }
      const raw = src.slice(lt + 1, gt);
      const selfClosing = raw.endsWith("/");
      const name = raw.replace(/\/$/, "").trim().split(/\s+/)[0].replace(/^.*:/, "");
      pos = gt + 1;
      const value: XmlNode = selfClosing ? "" : parseChildren(name);
      hasChild = true;
      const prev = obj[name];
      if (prev === undefined) obj[name] = value;
      else if (Array.isArray(prev)) prev.push(value);
      else obj[name] = [prev, value];
    }
    void closing;
    return hasChild ? (obj as XmlNode) : unescape(text.trim());
  }

  const root = parseChildren(null);
  return typeof root === "string" ? {} : (root as Record<string, XmlNode>);
}

/** Accès tolérant : xmlGet(doc, "DeviceInfo.model") → chaîne ou undefined. */
export function xmlGet(node: XmlNode | undefined, path: string): string | undefined {
  let cur: XmlNode | XmlNode[] | undefined = node;
  for (const key of path.split(".")) {
    if (Array.isArray(cur)) cur = cur[0];
    if (cur === undefined || typeof cur === "string") return undefined;
    cur = (cur as Record<string, XmlNode | XmlNode[]>)[key];
  }
  if (Array.isArray(cur)) cur = cur[0];
  return typeof cur === "string" ? cur : undefined;
}

type BuildValue = string | number | boolean | null | undefined | BuildValue[] | { [k: string]: BuildValue };

function build(tag: string, value: BuildValue): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map((v) => build(tag, v)).join("");
  if (typeof value === "object") {
    return `<${tag}>${Object.entries(value).map(([k, v]) => build(k, v)).join("")}</${tag}>`;
  }
  return `<${tag}>${escapeXml(String(value))}</${tag}>`;
}

export function buildXml(root: string, value: { [k: string]: BuildValue }): string {
  const inner = Object.entries(value).map(([k, v]) => build(k, v)).join("");
  return `<?xml version="1.0" encoding="UTF-8"?><${root} xmlns="http://www.isapi.org/ver20/XMLSchema" version="2.0">${inner}</${root}>`;
}
