import { isSafeRegexPattern } from '../../shared/customSourceParser';
import type { RuleExtractFormat } from '../../shared/types';

export interface HtmlNode {
  type: 'document' | 'element' | 'text' | 'comment';
  tag: string;
  attrs: Record<string, string>;
  children: HtmlNode[];
  parent: HtmlNode | null;
  text: string;
}

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
]);
const RAW_TAGS = new Set(['script', 'style', 'textarea', 'title']);
const IMPLIED_CLOSE: Record<string, Set<string>> = {
  p: new Set(['p']),
  li: new Set(['li']),
  tr: new Set(['tr', 'td', 'th']),
  td: new Set(['td', 'th']),
  th: new Set(['td', 'th']),
  dt: new Set(['dt', 'dd']),
  dd: new Set(['dt', 'dd']),
  option: new Set(['option']),
};
const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  mdash: '—', ndash: '–', hellip: '…', copy: '©',
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z][\da-z]+);/gi, (full, key: string) => {
    if (key[0] !== '#') return NAMED_ENTITIES[key.toLowerCase()] ?? full;
    const n = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
  });
}

function createNode(type: HtmlNode['type'], tag = '', text = ''): HtmlNode {
  return { type, tag, attrs: {}, children: [], parent: null, text };
}

function appendChild(parent: HtmlNode, child: HtmlNode): void {
  child.parent = parent;
  parent.children.push(child);
}

function currentElement(stack: HtmlNode[]): HtmlNode {
  return stack[stack.length - 1];
}

function closeUntil(stack: HtmlNode[], tag: string): void {
  for (let i = stack.length - 1; i > 0; i -= 1) {
    const node = stack[i];
    stack.pop();
    if (node.tag === tag) return;
  }
}

function implyClose(stack: HtmlNode[], incoming: string): void {
  const top = currentElement(stack);
  if (top.type !== 'element') return;
  const closers = IMPLIED_CLOSE[incoming];
  if (closers?.has(top.tag)) stack.pop();
  if (incoming === 'tr' || incoming === 'td' || incoming === 'th') {
    while (stack.length > 1 && (currentElement(stack).tag === 'td' || currentElement(stack).tag === 'th')) stack.pop();
    if (incoming === 'tr' && currentElement(stack).tag === 'tr') stack.pop();
  }
}

function parseAttributes(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    const name = match[1].toLowerCase();
    if (!name || name === '/') continue;
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[name] = decodeEntities(value);
  }
  return attrs;
}

export function parseHtmlTree(html: string): HtmlNode {
  const root = createNode('document', '#document');
  const stack: HtmlNode[] = [root];
  const input = typeof html === 'string' ? html : '';
  let i = 0;
  const len = input.length;

  const pushText = (text: string) => {
    if (!text) return;
    appendChild(currentElement(stack), createNode('text', '', decodeEntities(text)));
  };

  while (i < len) {
    const lt = input.indexOf('<', i);
    if (lt < 0) {
      pushText(input.slice(i));
      break;
    }
    if (lt > i) pushText(input.slice(i, lt));
    if (input.startsWith('<!--', lt)) {
      const end = input.indexOf('-->', lt + 4);
      const comment = createNode('comment', '', end < 0 ? input.slice(lt + 4) : input.slice(lt + 4, end));
      appendChild(currentElement(stack), comment);
      i = end < 0 ? len : end + 3;
      continue;
    }
    if (input.startsWith('<!', lt) || input.startsWith('<?', lt)) {
      const end = input.indexOf('>', lt + 2);
      i = end < 0 ? len : end + 1;
      continue;
    }
    const close = input[lt + 1] === '/';
    const nameStart = lt + (close ? 2 : 1);
    const nameMatch = /^[a-zA-Z][\w:-]*/.exec(input.slice(nameStart));
    if (!nameMatch) {
      pushText('<');
      i = lt + 1;
      continue;
    }
    const tag = nameMatch[0].toLowerCase();
    const tagEnd = input.indexOf('>', nameStart + tag.length);
    if (tagEnd < 0) {
      pushText(input.slice(lt));
      break;
    }
    const rawInside = input.slice(nameStart + tag.length, tagEnd);
    i = tagEnd + 1;
    if (close) {
      closeUntil(stack, tag);
      continue;
    }
    implyClose(stack, tag);
    const selfClosing = /\/\s*$/.test(rawInside) || VOID_TAGS.has(tag);
    const el = createNode('element', tag);
    el.attrs = parseAttributes(rawInside.replace(/\/\s*$/, ''));
    appendChild(currentElement(stack), el);
    if (selfClosing) continue;
    stack.push(el);
    if (RAW_TAGS.has(tag)) {
      const closer = new RegExp('</' + tag + '\\s*>', 'i');
      const rest = input.slice(i);
      const found = closer.exec(rest);
      const raw = found ? rest.slice(0, found.index) : rest;
      if (raw) appendChild(el, createNode('text', '', raw));
      i += found ? found.index + found[0].length : rest.length;
      stack.pop();
    }
  }
  return root;
}

function elementChildren(node: HtmlNode): HtmlNode[] {
  return node.children.filter((child) => child.type === 'element');
}

export function nodeTextContent(node: HtmlNode | null | undefined): string {
  if (!node) return '';
  if (node.type === 'text') return node.text;
  if (node.type === 'comment') return '';
  return node.children.map(nodeTextContent).join('');
}

export function nodeOwnText(node: HtmlNode | null | undefined): string {
  if (!node) return '';
  if (node.type === 'text') return node.text;
  return node.children.filter((child) => child.type === 'text').map((child) => child.text).join('');
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function serialize(node: HtmlNode, outer: boolean): string {
  if (node.type === 'text') return node.text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  if (node.type === 'comment') return '<!--' + node.text + '-->';
  const inner = node.children.map((child) => serialize(child, true)).join('');
  if (node.type === 'document' || !outer) return inner;
  const attrs = Object.entries(node.attrs).map(([k, v]) => ` ${k}="${escapeAttr(v)}"`).join('');
  if (VOID_TAGS.has(node.tag)) return `<${node.tag}${attrs}>`;
  return `<${node.tag}${attrs}>${inner}</${node.tag}>`;
}

export function nodeInnerHtml(node: HtmlNode | null | undefined): string {
  return node ? serialize(node, false) : '';
}

export function nodeOuterHtml(node: HtmlNode | null | undefined): string {
  return node ? serialize(node, true) : '';
}

type AttrOp = 'exists' | 'eq' | 'prefix' | 'suffix' | 'contains' | 'includes' | 'dash';

interface AttrSel {
  name: string;
  op: AttrOp;
  value: string;
}

interface CompoundSel {
  tag?: string;
  id?: string;
  classes: string[];
  attrs: AttrSel[];
  pseudos: Array<{ name: string; arg?: string }>;
}

interface SelectorPart {
  combinator: ' ' | '>' | '+' | '~' | null;
  compound: CompoundSel;
}

function parseCompound(input: string, start: number): { compound: CompoundSel; next: number } | null {
  const compound: CompoundSel = { classes: [], attrs: [], pseudos: [] };
  let i = start;
  const len = input.length;
  if (input[i] === '*') {
    compound.tag = '*';
    i += 1;
  } else if (/[a-zA-Z]/.test(input[i] ?? '')) {
    const m = /^[a-zA-Z][\w:-]*/.exec(input.slice(i));
    if (m) {
      compound.tag = m[0].toLowerCase();
      i += m[0].length;
    }
  }
  while (i < len) {
    const ch = input[i];
    if (ch === '#') {
      const m = /^#([^\s>+~\[\]:#.]+)/.exec(input.slice(i));
      if (!m) return null;
      compound.id = m[1];
      i += m[0].length;
      continue;
    }
    if (ch === '.') {
      const m = /^\.([^\s>+~\[\]:#.]+)/.exec(input.slice(i));
      if (!m) return null;
      compound.classes.push(m[1]);
      i += m[0].length;
      continue;
    }
    if (ch === '[') {
      const end = input.indexOf(']', i + 1);
      if (end < 0) return null;
      const body = input.slice(i + 1, end).trim();
      const m = /^([^\s~|^$*!=]+)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]]*)))?$/.exec(body);
      if (!m) return null;
      const opMap: Record<string, AttrOp> = { '=': 'eq', '^=': 'prefix', '$=': 'suffix', '*=': 'contains', '~=': 'includes', '|=': 'dash' };
      compound.attrs.push({
        name: m[1].toLowerCase(),
        op: m[2] ? opMap[m[2]] ?? 'eq' : 'exists',
        value: (m[3] ?? m[4] ?? m[5] ?? '').trim(),
      });
      i = end + 1;
      continue;
    }
    if (ch === ':') {
      const m = /^:([a-zA-Z-]+)(?:\(([^)]*)\))?/.exec(input.slice(i));
      if (!m) return null;
      compound.pseudos.push({ name: m[1].toLowerCase(), arg: m[2] });
      i += m[0].length;
      continue;
    }
    break;
  }
  if (!compound.tag && !compound.id && !compound.classes.length && !compound.attrs.length && !compound.pseudos.length) {
    return null;
  }
  return { compound, next: i };
}

function parseSelectorList(selector: string): SelectorPart[][] | null {
  const groups: SelectorPart[][] = [];
  const parts = selector.split(',');
  for (const raw of parts) {
    const text = raw.trim();
    if (!text) continue;
    const chain: SelectorPart[] = [];
    let i = 0;
    let combinator: SelectorPart['combinator'] = null;
    while (i < text.length) {
      while (text[i] === ' ') i += 1;
      if (i >= text.length) break;
      if (text[i] === '>' || text[i] === '+' || text[i] === '~') {
        combinator = text[i] as '>' | '+' | '~';
        i += 1;
        continue;
      }
      const parsed = parseCompound(text, i);
      if (!parsed) return null;
      chain.push({ combinator: chain.length ? (combinator ?? ' ') : null, compound: parsed.compound });
      combinator = null;
      i = parsed.next;
      if (text[i] === ' ') combinator = ' ';
    }
    if (!chain.length) return null;
    groups.push(chain);
  }
  return groups.length ? groups : null;
}

function classList(node: HtmlNode): string[] {
  return (node.attrs.class ?? '').split(/\s+/).filter(Boolean);
}

function matchAttr(node: HtmlNode, attr: AttrSel): boolean {
  const value = node.attrs[attr.name];
  if (attr.op === 'exists') return value != null;
  if (value == null) return false;
  switch (attr.op) {
    case 'eq': return value === attr.value;
    case 'prefix': return value.startsWith(attr.value);
    case 'suffix': return value.endsWith(attr.value);
    case 'contains': return value.includes(attr.value);
    case 'includes': return value.split(/\s+/).includes(attr.value);
    case 'dash': return value === attr.value || value.startsWith(attr.value + '-');
    default: return false;
  }
}

function parseNth(expr: string): { a: number; b: number } | null {
  const text = expr.trim().toLowerCase();
  if (text === 'odd') return { a: 2, b: 1 };
  if (text === 'even') return { a: 2, b: 0 };
  if (/^[+-]?\d+$/.test(text)) return { a: 0, b: Number(text) };
  const m = /^([+-]?\d*)n(?:\s*([+-]\s*\d+))?$/.exec(text.replace(/\s+/g, ''));
  if (!m) return null;
  const a = m[1] === '' || m[1] === '+' ? 1 : m[1] === '-' ? -1 : Number(m[1]);
  const b = m[2] ? Number(m[2].replace(/\s+/g, '')) : 0;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return { a, b };
}

function nthMatch(index: number, expr: string): boolean {
  const nth = parseNth(expr);
  if (!nth) return false;
  const n = index + 1;
  if (nth.a === 0) return n === nth.b;
  const delta = n - nth.b;
  return delta % nth.a === 0 && delta / nth.a >= 0;
}

function matchCompound(node: HtmlNode, compound: CompoundSel): boolean {
  if (node.type !== 'element') return false;
  if (compound.tag && compound.tag !== '*' && node.tag !== compound.tag) return false;
  if (compound.id && node.attrs.id !== compound.id) return false;
  if (compound.classes.some((cls) => !classList(node).includes(cls))) return false;
  if (compound.attrs.some((attr) => !matchAttr(node, attr))) return false;
  const siblings = node.parent ? elementChildren(node.parent) : [node];
  const index = siblings.indexOf(node);
  const ofType = siblings.filter((sib) => sib.tag === node.tag);
  const typeIndex = ofType.indexOf(node);
  for (const pseudo of compound.pseudos) {
    switch (pseudo.name) {
      case 'first-child': if (index !== 0) return false; break;
      case 'last-child': if (index !== siblings.length - 1) return false; break;
      case 'nth-child': if (!pseudo.arg || !nthMatch(index, pseudo.arg)) return false; break;
      case 'first-of-type': if (typeIndex !== 0) return false; break;
      case 'last-of-type': if (typeIndex !== ofType.length - 1) return false; break;
      case 'not': {
        if (!pseudo.arg) return false;
        const inner = parseSelectorList(pseudo.arg);
        if (!inner) return false;
        if (inner.some((chain) => chain.length === 1 && matchCompound(node, chain[0].compound))) return false;
        break;
      }
      default:
        return false;
    }
  }
  return true;
}

function previousElement(node: HtmlNode): HtmlNode | null {
  if (!node.parent) return null;
  const siblings = elementChildren(node.parent);
  const index = siblings.indexOf(node);
  return index > 0 ? siblings[index - 1] : null;
}

function matchChain(node: HtmlNode, chain: SelectorPart[], pos: number): boolean {
  const part = chain[pos];
  if (!matchCompound(node, part.compound)) return false;
  if (pos === 0) return true;
  const combinator = part.combinator ?? ' ';
  if (combinator === '>') {
    return !!node.parent && node.parent.type === 'element' && matchChain(node.parent, chain, pos - 1);
  }
  if (combinator === ' ') {
    let parent = node.parent;
    while (parent && parent.type === 'element') {
      if (matchChain(parent, chain, pos - 1)) return true;
      parent = parent.parent;
    }
    return false;
  }
  if (combinator === '+') {
    const prev = previousElement(node);
    return !!prev && matchChain(prev, chain, pos - 1);
  }
  if (combinator === '~') {
    let prev = previousElement(node);
    while (prev) {
      if (matchChain(prev, chain, pos - 1)) return true;
      prev = previousElement(prev);
    }
    return false;
  }
  return false;
}

function walkElements(node: HtmlNode, visit: (el: HtmlNode) => void): void {
  for (const child of node.children) {
    if (child.type === 'element') {
      visit(child);
      walkElements(child, visit);
    }
  }
}

export function querySelectorAll(root: HtmlNode, selector: string): HtmlNode[] {
  try {
    if (!root || typeof selector !== 'string' || !selector.trim()) return [];
    const groups = parseSelectorList(selector);
    if (!groups) return [];
    const out: HtmlNode[] = [];
    const seen = new Set<HtmlNode>();
    const consider = (node: HtmlNode) => {
      if (seen.has(node)) return;
      if (groups.some((chain) => matchChain(node, chain, chain.length - 1))) {
        seen.add(node);
        out.push(node);
      }
    };
    if (root.type === 'element') consider(root);
    walkElements(root, consider);
    return out;
  } catch {
    return [];
  }
}

export function removeMatchingNodes(root: HtmlNode, selectors: string[]): void {
  for (const selector of selectors) {
    for (const node of querySelectorAll(root, selector)) {
      if (!node.parent) continue;
      node.parent.children = node.parent.children.filter((child) => child !== node);
      node.parent = null;
    }
  }
}

function applyReplace(value: string, pattern: string, replacement: string): string {
  if (!isSafeRegexPattern(pattern)) return value;
  try {
    return value.replace(new RegExp(pattern, 'g'), replacement);
  } catch {
    return value;
  }
}

function normalizeLegadoExpr(expr: string): { selector: string; index?: number; mode?: string; replace?: { pattern: string; replacement: string } } {
  let text = expr.trim();
  let replace: { pattern: string; replacement: string } | undefined;
  const hash = text.indexOf('##');
  if (hash >= 0) {
    const parts = text.slice(hash).split('##').slice(1);
    if (parts[0]) replace = { pattern: parts[0], replacement: parts[1] ?? '' };
    text = text.slice(0, hash);
  }
  let mode: string | undefined;
  const at = text.lastIndexOf('@');
  if (at >= 0) {
    mode = text.slice(at + 1).trim();
    text = text.slice(0, at).trim();
  }
  if (text === 'textNodes') {
    return { selector: '.', mode: mode ?? 'ownText', replace };
  }
  const classIdx = /^class\.([^.]+)(?:\.(\d+))?$/.exec(text);
  if (classIdx) return { selector: '.' + classIdx[1], index: classIdx[2] != null ? Number(classIdx[2]) : undefined, mode, replace };
  const tagIdx = /^tag\.([^.]+)(?:\.(\d+))?$/.exec(text);
  if (tagIdx) return { selector: tagIdx[1], index: tagIdx[2] != null ? Number(tagIdx[2]) : undefined, mode, replace };
  const idSel = /^id\.([^\s]+)$/.exec(text);
  if (idSel) return { selector: '#' + idSel[1], mode, replace };
  return { selector: text || '.', mode, replace };
}

function readNodeValue(node: HtmlNode, mode: string): string {
  switch (mode) {
    case 'html': return nodeInnerHtml(node);
    case 'ownText':
    case 'textNodes': return nodeOwnText(node).replace(/\s+/g, ' ').trim();
    case 'text': return nodeTextContent(node).replace(/\s+/g, ' ').trim();
    default: return (node.attrs[mode] ?? '').trim();
  }
}

export function extractHtmlValue(node: HtmlNode, expr: string, defaultMode = 'text'): string {
  if (!node || typeof expr !== 'string') return '';
  const alternatives = expr.split('||').map((part) => part.trim()).filter(Boolean);
  for (const alt of alternatives) {
    const parsed = normalizeLegadoExpr(alt);
    const mode = parsed.mode || defaultMode;
    let targets: HtmlNode[] = [];
    if (!parsed.selector || parsed.selector === '.') {
      targets = [node];
    } else {
      targets = querySelectorAll(node, parsed.selector);
      if (!targets.length && node.type === 'element') {
        // Allow matching the node itself when the selector is relative to a fragment root.
        const fake = createNode('document');
        appendChild(fake, node);
        targets = querySelectorAll(fake, parsed.selector).filter((item) => item === node || nodeTextContent(node).includes(nodeTextContent(item)));
        if (!targets.includes(node) && matchSelf(node, parsed.selector)) targets = [node, ...targets.filter((item) => item !== node)];
      }
    }
    if (parsed.index != null) targets = targets[parsed.index] ? [targets[parsed.index]] : [];
    const value = targets.map((item) => readNodeValue(item, mode)).find((item) => item);
    if (value) {
      return parsed.replace ? applyReplace(value, parsed.replace.pattern, parsed.replace.replacement) : value;
    }
  }
  return '';
}

function matchSelf(node: HtmlNode, selector: string): boolean {
  try {
    const groups = parseSelectorList(selector);
    if (!groups) return false;
    return groups.some((chain) => chain.length === 1 && matchCompound(node, chain[0].compound));
  } catch {
    return false;
  }
}

export function resolveFormat(raw: string, declared?: RuleExtractFormat): 'html' | 'json' {
  if (declared === 'html' || declared === 'json') return declared;
  const trimmed = (raw ?? '').trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return 'json';
  return 'html';
}

interface PathToken {
  type: 'root' | 'prop' | 'index' | 'wildcard' | 'descend';
  value?: string | number;
}

function tokenizeJsonPath(path: string): PathToken[] | null {
  const tokens: PathToken[] = [];
  let i = 0;
  const text = path.trim();
  if (!text) return null;
  if (text[0] === '$') {
    tokens.push({ type: 'root' });
    i = 1;
  }
  while (i < text.length) {
    if (text.startsWith('..', i)) {
      i += 2;
      const m = /^[A-Za-z_$][\w$]*/.exec(text.slice(i));
      if (!m) return null;
      tokens.push({ type: 'descend', value: m[0] });
      i += m[0].length;
      continue;
    }
    if (text[i] === '.') {
      i += 1;
      const m = /^[A-Za-z_$][\w$]*/.exec(text.slice(i));
      if (!m) return null;
      tokens.push({ type: 'prop', value: m[0] });
      i += m[0].length;
      continue;
    }
    if (text[i] === '[') {
      const end = text.indexOf(']', i + 1);
      if (end < 0) return null;
      const body = text.slice(i + 1, end).trim();
      if (body === '*') tokens.push({ type: 'wildcard' });
      else if (/^-?\d+$/.test(body)) tokens.push({ type: 'index', value: Number(body) });
      else if ((body.startsWith("'") && body.endsWith("'")) || (body.startsWith('"') && body.endsWith('"'))) {
        tokens.push({ type: 'prop', value: body.slice(1, -1) });
      } else return null;
      i = end + 1;
      continue;
    }
    return null;
  }
  return tokens;
}

function descend(value: unknown, prop: string, depth: number, seen: WeakSet<object>, out: unknown[]): void {
  if (depth > 32 || value == null || typeof value !== 'object') return;
  if (seen.has(value as object)) return;
  seen.add(value as object);
  if (Array.isArray(value)) {
    for (const item of value) descend(item, prop, depth + 1, seen, out);
    return;
  }
  const rec = value as Record<string, unknown>;
  if (Object.prototype.hasOwnProperty.call(rec, prop)) out.push(rec[prop]);
  for (const child of Object.values(rec)) descend(child, prop, depth + 1, seen, out);
}

export function queryJsonPath(data: unknown, path: string): unknown[] {
  try {
    const tokens = tokenizeJsonPath(path.startsWith('$') || path.startsWith('.') || path.startsWith('[') ? path : '$.' + path);
    if (!tokens) return [];
    let current: unknown[] = [data];
    for (const token of tokens) {
      if (token.type === 'root') continue;
      const next: unknown[] = [];
      for (const item of current) {
        if (token.type === 'prop' && item && typeof item === 'object' && !Array.isArray(item)) {
          const rec = item as Record<string, unknown>;
          if (typeof token.value === 'string' && token.value in rec) next.push(rec[token.value]);
        } else if (token.type === 'index' && Array.isArray(item)) {
          const idx = Number(token.value);
          const resolved = idx < 0 ? item.length + idx : idx;
          if (resolved >= 0 && resolved < item.length) next.push(item[resolved]);
        } else if (token.type === 'wildcard') {
          if (Array.isArray(item)) next.push(...item);
          else if (item && typeof item === 'object') next.push(...Object.values(item as Record<string, unknown>));
        } else if (token.type === 'descend' && typeof token.value === 'string') {
          descend(item, token.value, 0, new WeakSet(), next);
        }
      }
      current = next;
    }
    return current;
  } catch {
    return [];
  }
}

function stringifyJsonValue(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return '';
  }
}

export function extractJsonValue(data: unknown, expr: string): string {
  if (typeof expr !== 'string' || !expr.trim()) return stringifyJsonValue(data);
  const alternatives = expr.split('||').map((part) => part.trim()).filter(Boolean);
  for (const alt of alternatives) {
    let path = alt;
    let replace: { pattern: string; replacement: string } | undefined;
    const hash = path.indexOf('##');
    if (hash >= 0) {
      const parts = path.slice(hash).split('##').slice(1);
      if (parts[0]) replace = { pattern: parts[0], replacement: parts[1] ?? '' };
      path = path.slice(0, hash);
    }
    const values = queryJsonPath(data, path).map(stringifyJsonValue).filter(Boolean);
    if (values.length) {
      const joined = values.join(' ');
      return replace ? applyReplace(joined, replace.pattern, replace.replacement) : joined;
    }
  }
  return '';
}
