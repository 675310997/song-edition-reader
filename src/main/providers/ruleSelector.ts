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
  const parts: string[] = [];
  for (const child of node.children) {
    if (child.type === 'text') parts.push(child.text);
    else if (child.type === 'element' && child.tag === 'br') parts.push('\n');
  }
  return parts.join('');
}

const BLOCK_TAGS = new Set(['p', 'div', 'section', 'article', 'blockquote', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'tr']);

function nodeFormattedText(node: HtmlNode | null | undefined): string {
  if (!node) return '';
  if (node.type === 'text') return node.text;
  if (node.type === 'comment') return '';
  if (node.type === 'element' && node.tag === 'br') return '\n';
  const inner = node.children.map(nodeFormattedText).join('');
  if (node.type === 'element' && BLOCK_TAGS.has(node.tag)) {
    return '\n\n' + inner.trim() + '\n\n';
  }
  return inner;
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
    for (const node of selectHtmlNodes(root, selector)) {
      if (!node.parent) continue;
      node.parent.children = node.parent.children.filter((child) => child !== node);
      node.parent = null;
    }
  }
}

interface RegexSpec {
  pattern: string;
  replacement: string;
  firstOnly: boolean;
}

function splitRegexSuffix(raw: string): { body: string; regex?: RegexSpec } {
  const hash = raw.indexOf('##');
  if (hash < 0) return { body: raw.trim() };
  const body = raw.slice(0, hash).trim();
  let rest = raw.slice(hash + 2);
  let firstOnly = false;
  if (rest.endsWith('###')) {
    firstOnly = true;
    rest = rest.slice(0, -3);
  }
  const sep = rest.indexOf('##');
  const pattern = sep >= 0 ? rest.slice(0, sep) : rest;
  const replacement = sep >= 0 ? rest.slice(sep + 2) : '';
  return {
    body,
    regex: pattern ? { pattern, replacement, firstOnly } : undefined,
  };
}

function applyRegexSpec(value: string, regex?: RegexSpec): string {
  if (!regex || !regex.pattern) return value;
  if (!isSafeRegexPattern(regex.pattern)) return value;
  try {
    return value.replace(new RegExp(regex.pattern, regex.firstOnly ? '' : 'g'), regex.replacement);
  } catch {
    return value;
  }
}

function splitTopLevel(input: string, delimiter: string): string[] {
  const out: string[] = [];
  let start = 0;
  let quote: string | null = null;
  let bracket = 0;
  let paren = 0;
  let brace = 0;
  const len = input.length;
  const dlen = delimiter.length;
  for (let i = 0; i < len; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '[') { bracket += 1; continue; }
    if (ch === ']') { bracket = Math.max(0, bracket - 1); continue; }
    if (ch === '(') { paren += 1; continue; }
    if (ch === ')') { paren = Math.max(0, paren - 1); continue; }
    if (ch === '{') { brace += 1; continue; }
    if (ch === '}') { brace = Math.max(0, brace - 1); continue; }
    if (!bracket && !paren && !brace && input.startsWith(delimiter, i)) {
      out.push(input.slice(start, i));
      i += dlen - 1;
      start = i + 1;
    }
  }
  out.push(input.slice(start));
  return out;
}

function stripLegadoPut(expr: string): string {
  return expr.replace(/@put:\s*\{[^}]*\}/gi, '').trim();
}

function dedupeNodes(nodes: HtmlNode[]): HtmlNode[] {
  const seen = new Set<HtmlNode>();
  const out: HtmlNode[] = [];
  for (const n of nodes) {
    if (!seen.has(n)) {
      seen.add(n);
      out.push(n);
    }
  }
  return out;
}

function interleaveNodes(lists: HtmlNode[][]): HtmlNode[] {
  const max = lists.reduce((m, l) => Math.max(m, l.length), 0);
  const out: HtmlNode[] = [];
  const seen = new Set<HtmlNode>();
  for (let i = 0; i < max; i++) {
    for (const list of lists) {
      const item = list[i];
      if (item && !seen.has(item)) {
        seen.add(item);
        out.push(item);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Declarative XPath Subset Evaluator
// ---------------------------------------------------------------------------

interface XPathStep {
  axis: 'descendant' | 'child' | 'self' | 'parent';
  test: string;
  predicates: string[];
}

function isXPathExpr(expr: string): boolean {
  const t = expr.trim();
  if (/^@xpath:/i.test(t)) return true;
  if (t.startsWith('//') || t.startsWith('./')) return true;
  if (t.startsWith('/') && /^\/(?:[a-zA-Z_*@]|text\(\)|\.\.)/.test(t)) return true;
  return false;
}

function parseXPathSteps(raw: string): XPathStep[] {
  let s = raw.trim().replace(/^@xpath:/i, '').trim();
  const steps: XPathStep[] = [];
  let i = 0;
  const len = s.length;

  while (i < len) {
    let axis: XPathStep['axis'] = 'child';
    if (s.startsWith('//', i)) {
      axis = 'descendant';
      i += 2;
    } else if (s.startsWith('./', i)) {
      axis = 'child';
      i += 2;
    } else if (s[i] === '/') {
      axis = 'child';
      i += 1;
    }
    if (i >= len) break;

    let testStart = i;
    let quote: string | null = null;
    let paren = 0;
    while (i < len) {
      const ch = s[i];
      if (quote) {
        if (ch === '\\') { i += 1; } else if (ch === quote) quote = null;
        i += 1;
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; i += 1; continue; }
      if (ch === '(') { paren += 1; i += 1; continue; }
      if (ch === ')') { paren = Math.max(0, paren - 1); i += 1; continue; }
      if (!paren && (ch === '/' || ch === '[')) break;
      i += 1;
    }
    const test = s.slice(testStart, i).trim();
    const predicates: string[] = [];
    while (i < len && s[i] === '[') {
      i += 1;
      const pStart = i;
      let depth = 1;
      let pQuote: string | null = null;
      while (i < len && depth > 0) {
        const ch = s[i];
        if (pQuote) {
          if (ch === '\\') { i += 1; } else if (ch === pQuote) pQuote = null;
        } else if (ch === '"' || ch === "'") {
          pQuote = ch;
        } else if (ch === '[') {
          depth += 1;
        } else if (ch === ']') {
          depth -= 1;
        }
        i += 1;
      }
      predicates.push(s.slice(pStart, i - 1).trim());
    }
    if (test === '.') {
      steps.push({ axis: 'self', test: '.', predicates });
    } else if (test === '..') {
      steps.push({ axis: 'parent', test: '..', predicates });
    } else if (test) {
      steps.push({ axis, test, predicates });
    }
  }
  return steps;
}

function unquoteXPath(raw: string): string {
  const t = raw.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  return t;
}

function splitXPathLogic(expr: string, op: 'and' | 'or'): string[] {
  const out: string[] = [];
  let start = 0;
  let quote: string | null = null;
  let paren = 0;
  const re = new RegExp('^\\s+' + op + '\\s+', 'i');
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (quote) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '(') { paren += 1; continue; }
    if (ch === ')') { paren = Math.max(0, paren - 1); continue; }
    if (!paren) {
      const m = re.exec(expr.slice(i));
      if (m) {
        out.push(expr.slice(start, i).trim());
        i += m[0].length - 1;
        start = i + 1;
      }
    }
  }
  out.push(expr.slice(start).trim());
  return out;
}

function evalXPathPredicate(pred: string, node: HtmlNode, index: number, total: number): boolean {
  const trimmed = pred.trim();
  if (!trimmed) return true;
  const orParts = splitXPathLogic(trimmed, 'or');
  if (orParts.length > 1) return orParts.some((p) => evalXPathPredicate(p, node, index, total));
  const andParts = splitXPathLogic(trimmed, 'and');
  if (andParts.length > 1) return andParts.every((p) => evalXPathPredicate(p, node, index, total));

  if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
    return evalXPathPredicate(trimmed.slice(1, -1), node, index, total);
  }
  const notMatch = /^not\s*\((.*)\)$/i.exec(trimmed);
  if (notMatch) {
    return !evalXPathPredicate(notMatch[1], node, index, total);
  }

  // 1-based numeric index: [1]
  if (/^\d+$/.test(trimmed)) {
    return index + 1 === Number(trimmed);
  }
  // [last()] or [last()-k]
  const lastMatch = /^last\(\)(?:\s*-\s*(\d+))?$/i.exec(trimmed);
  if (lastMatch) {
    const offset = lastMatch[1] ? Number(lastMatch[1]) : 0;
    return index + 1 === total - offset;
  }
  // [position() > 1], [position() >= 2], etc.
  const posMatch = /^position\(\)\s*(>=|<=|!=|>|<|=)\s*(\d+)$/i.exec(trimmed);
  if (posMatch) {
    const pos = index + 1;
    const rhs = Number(posMatch[2]);
    switch (posMatch[1]) {
      case '>': return pos > rhs;
      case '>=': return pos >= rhs;
      case '<': return pos < rhs;
      case '<=': return pos <= rhs;
      case '=': return pos === rhs;
      case '!=': return pos !== rhs;
    }
  }
  // contains(@attr, 'val') or contains(text(), 'val') or contains(., 'val')
  const containsMatch = /^contains\s*\(\s*([^,]+)\s*,\s*(.+)\s*\)$/i.exec(trimmed);
  if (containsMatch) {
    const lhs = containsMatch[1].trim();
    const rhs = unquoteXPath(containsMatch[2]);
    if (lhs.startsWith('@')) {
      return (node.attrs[lhs.slice(1).toLowerCase()] ?? '').includes(rhs);
    }
    if (lhs === 'text()' || lhs === '.') {
      return nodeTextContent(node).includes(rhs);
    }
    return false;
  }
  // starts-with(@attr, 'val')
  const startsMatch = /^starts-with\s*\(\s*([^,]+)\s*,\s*(.+)\s*\)$/i.exec(trimmed);
  if (startsMatch) {
    const lhs = startsMatch[1].trim();
    const rhs = unquoteXPath(startsMatch[2]);
    if (lhs.startsWith('@')) {
      return (node.attrs[lhs.slice(1).toLowerCase()] ?? '').startsWith(rhs);
    }
    if (lhs === 'text()' || lhs === '.') {
      return nodeTextContent(node).trim().startsWith(rhs);
    }
    return false;
  }
  // @attr = 'val' or @attr != 'val'
  const attrCmp = /^@([a-zA-Z0-9_:-]+)\s*(!=|=)\s*(.+)$/.exec(trimmed);
  if (attrCmp) {
    const val = node.attrs[attrCmp[1].toLowerCase()] ?? '';
    const rhs = unquoteXPath(attrCmp[3]);
    return attrCmp[2] === '=' ? val === rhs : val !== rhs;
  }
  // text() = 'val' or text() != 'val'
  const textCmp = /^(?:text\(\)|\.)\s*(!=|=)\s*(.+)$/.exec(trimmed);
  if (textCmp) {
    const val = nodeTextContent(node).trim();
    const rhs = unquoteXPath(textCmp[2]);
    return textCmp[1] === '=' ? val === rhs : val !== rhs;
  }
  // @attr (existence)
  const attrExists = /^@([a-zA-Z0-9_:-]+)$/.exec(trimmed);
  if (attrExists) {
    return attrExists[1].toLowerCase() in node.attrs;
  }
  // child tag existence: [a]
  if (/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(trimmed)) {
    const tag = trimmed.toLowerCase();
    return elementChildren(node).some((c) => c.tag === tag);
  }
  return false;
}

function evalXPath(root: HtmlNode, rawExpr: string): { nodes: HtmlNode[]; values: string[] } {
  const steps = parseXPathSteps(rawExpr);
  if (!steps.length) return { nodes: [], values: [] };
  let current: HtmlNode[] = [root];

  for (let sIdx = 0; sIdx < steps.length; sIdx++) {
    const step = steps[sIdx];
    const isLast = sIdx === steps.length - 1;

    if (step.test.startsWith('@')) {
      const attrName = step.test.slice(1).toLowerCase();
      const values: string[] = [];
      for (const node of current) {
        if (step.axis === 'descendant') {
          const visit = (el: HtmlNode) => {
            const v = (el.attrs[attrName] ?? '').trim();
            if (v) values.push(v);
          };
          if (node.type === 'element') visit(node);
          walkElements(node, visit);
        } else {
          const v = (node.attrs[attrName] ?? '').trim();
          if (v) values.push(v);
        }
      }
      return { nodes: current, values };
    }

    if (step.test === 'text()') {
      const values: string[] = [];
      for (const node of current) {
        const text = (step.axis === 'descendant' ? nodeTextContent(node) : (nodeOwnText(node) || nodeTextContent(node)))
          .replace(/\s+/g, ' ').trim();
        if (text) values.push(text);
      }
      return { nodes: current, values };
    }

    const tag = step.test.toLowerCase();
    const nextAll: HtmlNode[] = [];
    for (const node of current) {
      let candidates: HtmlNode[] = [];
      if (step.axis === 'self') {
        candidates = [node];
      } else if (step.axis === 'parent') {
        if (node.parent) candidates = [node.parent];
      } else if (step.axis === 'descendant') {
        const matches: HtmlNode[] = [];
        const visit = (el: HtmlNode) => {
          if (tag === '*' || el.tag === tag) matches.push(el);
        };
        if (node.type === 'element') visit(node);
        walkElements(node, visit);
        candidates = matches;
      } else {
        candidates = elementChildren(node).filter((c) => tag === '*' || c.tag === tag);
      }

      for (const pred of step.predicates) {
        const total = candidates.length;
        candidates = candidates.filter((cand, idx) => evalXPathPredicate(pred, cand, idx, total));
      }
      nextAll.push(...candidates);
    }
    current = dedupeNodes(nextAll);
    if (!current.length) return { nodes: [], values: [] };
    if (isLast) return { nodes: current, values: [] };
  }
  return { nodes: current, values: [] };
}

// ---------------------------------------------------------------------------
// Legado Chained HTML Rule Engine
// ---------------------------------------------------------------------------

interface IndexFilter {
  exclude: boolean;
  indices: number[];
  slice?: { start?: number; end?: number; step?: number };
}

function parseIndexListSpec(spec: string, exclude: boolean): IndexFilter | null {
  const cleaned = spec.trim();
  if (!cleaned) return null;
  if (/^-?\d*\s*:\s*-?\d*(?:\s*:\s*-?\d*)?$/.test(cleaned)) {
    const parts = cleaned.split(':').map((p) => p.trim());
    const start = parts[0] !== '' ? Number(parts[0]) : undefined;
    const end = parts[1] !== '' ? Number(parts[1]) : undefined;
    const step = parts[2] && parts[2] !== '' ? Number(parts[2]) : undefined;
    if ((start !== undefined && Number.isNaN(start)) || (end !== undefined && Number.isNaN(end))) return null;
    // Legado !0:1 excludes indices 0 and 1 (or range); [0:5] slices 0..4
    if (exclude && start !== undefined && end !== undefined && step === undefined) {
      const indices: number[] = [];
      const lo = Math.min(start, end);
      const hi = Math.max(start, end);
      if (lo >= 0 && hi >= 0 && hi - lo <= 100) {
        for (let k = lo; k <= hi; k++) indices.push(k);
        return { exclude: true, indices };
      }
      return { exclude: true, indices: [start, end] };
    }
    return { exclude, indices: [], slice: { start, end, step } };
  }
  if (/^-?\d+(?:\s*[,:]\s*-?\d+)*$/.test(cleaned)) {
    const indices = cleaned.split(/[,:]/).map((n) => Number(n.trim())).filter((n) => !Number.isNaN(n));
    return { exclude, indices };
  }
  return null;
}

function applyIndexFilter(nodes: HtmlNode[], filter?: IndexFilter): HtmlNode[] {
  if (!filter || !nodes.length) return nodes;
  const len = nodes.length;
  const resolveIdx = (idx: number) => (idx < 0 ? len + idx : idx);

  if (filter.slice) {
    const start = filter.slice.start !== undefined ? resolveIdx(filter.slice.start) : 0;
    const end = filter.slice.end !== undefined ? resolveIdx(filter.slice.end) : len;
    const step = filter.slice.step && filter.slice.step > 0 ? filter.slice.step : 1;
    const selected = new Set<number>();
    for (let i = Math.max(0, start); i < Math.min(len, end); i += step) {
      selected.add(i);
    }
    return filter.exclude
      ? nodes.filter((_, idx) => !selected.has(idx))
      : nodes.filter((_, idx) => selected.has(idx));
  }

  if (filter.exclude) {
    const excluded = new Set(filter.indices.map(resolveIdx));
    return nodes.filter((_, idx) => !excluded.has(idx));
  }

  const out: HtmlNode[] = [];
  for (const rawIdx of filter.indices) {
    const resolved = resolveIdx(rawIdx);
    if (resolved >= 0 && resolved < len) out.push(nodes[resolved]);
  }
  return out;
}

function stripTrailingIndexFilter(step: string): { base: string; filter?: IndexFilter } {
  let text = step.trim();

  // 1. Trailing bracket index/slice: [0], [-1], [0:5], [!0], [!0:2]
  // Only match numeric/slice brackets so CSS attribute selectors like [style*='margin'] stay untouched.
  const bracketMatch = /^(.*?)\[(!?\s*-?\d*(?:\s*[:,]\s*-?\d*)*)\]$/.exec(text);
  if (bracketMatch && /\d/.test(bracketMatch[2])) {
    const inner = bracketMatch[2].trim();
    const exclude = inner.startsWith('!');
    const parsed = parseIndexListSpec(exclude ? inner.slice(1) : inner, exclude);
    if (parsed) {
      return { base: bracketMatch[1].trim(), filter: parsed };
    }
  }

  // 2. Trailing exclusion: !0, !0:1, !-1, !0,2
  const exclMatch = /^(.*?)!(-?\d+(?:\s*[:,]\s*-?\d+)*)$/.exec(text);
  if (exclMatch) {
    const parsed = parseIndexListSpec(exclMatch[2], true);
    if (parsed) {
      return { base: exclMatch[1].trim(), filter: parsed };
    }
  }

  // 3. Trailing numeric dot index: a.0, tag.span.0, class.foo.-1, .odd.1, div.item.0
  // Distinguish pure numeric index (.0, .-1) from CSS classes like .col-6 or .list_1.
  const dotMatch = /^(.*)\.(-?\d+)$/.exec(text);
  if (dotMatch && dotMatch[1]) {
    const idx = Number(dotMatch[2]);
    if (!Number.isNaN(idx)) {
      return { base: dotMatch[1].trim(), filter: { exclude: false, indices: [idx] } };
    }
  }

  return { base: text };
}

function selectSingleStep(node: HtmlNode, rawStep: string): HtmlNode[] {
  const { base, filter } = stripTrailingIndexFilter(rawStep);
  if (!base || base === '.') return applyIndexFilter([node], filter);

  let matched: HtmlNode[] = [];
  if (base === 'children') {
    matched = elementChildren(node);
  } else if (base.startsWith('text.')) {
    const needle = base.slice(5);
    const out: HtmlNode[] = [];
    const visit = (el: HtmlNode) => {
      if (nodeTextContent(el).includes(needle)) out.push(el);
    };
    if (node.type === 'element') visit(node);
    walkElements(node, visit);
    matched = out;
  } else if (base.startsWith('class.')) {
    const classPart = base.slice(6).trim();
    const css = classPart.split(/\s+/).filter(Boolean).map((c) => '.' + c).join('');
    matched = css ? querySelectorAll(node, css) : [];
  } else if (base.startsWith('id.')) {
    const idPart = base.slice(3).trim();
    matched = idPart ? querySelectorAll(node, '#' + idPart) : [];
  } else if (base.startsWith('tag.')) {
    const tagPart = base.slice(4).trim();
    matched = tagPart ? querySelectorAll(node, tagPart) : [];
  } else {
    matched = querySelectorAll(node, base);
    if (!matched.length && node.type === 'element') {
      const fake = createNode('document');
      appendChild(fake, node);
      const savedParent = node.parent;
      // Restore parent immediately after matching self in fragment context.
      try {
        matched = querySelectorAll(fake, base).filter((item) => item === node || nodeTextContent(node).includes(nodeTextContent(item)));
        if (!matched.includes(node) && matchSelf(node, base)) {
          matched = [node, ...matched.filter((item) => item !== node)];
        }
      } finally {
        node.parent = savedParent;
        fake.children = [];
      }
    }
  }
  return applyIndexFilter(matched, filter);
}

const KNOWN_EXTRACTION_MODES = new Set([
  'text', 'textnodes', 'owntext', 'html', 'all', 'outerhtml',
  'href', 'src', 'title', 'alt', 'content', 'value',
  'data-src', 'data-original', 'data-lazy-src', 'data-actualsrc', 'data-echo', 'data-url',
]);

function isExtractionModeToken(token: string): boolean {
  const lower = token.trim().toLowerCase();
  if (!lower) return false;
  if (KNOWN_EXTRACTION_MODES.has(lower)) return true;
  if (lower.startsWith('data-')) return true;
  return false;
}

function selectChainNodes(root: HtmlNode, chainExpr: string): HtmlNode[] {
  let text = stripLegadoPut(chainExpr.trim()).replace(/^[+-]/, '').trim();
  if (!text) return [];
  if (isXPathExpr(text)) {
    return evalXPath(root, text).nodes;
  }
  if (/^@css:/i.test(text)) {
    const css = text.slice(5).trim();
    return css ? querySelectorAll(root, css) : [];
  }
  const steps = splitTopLevel(text, '@').map((s) => s.trim()).filter(Boolean);
  if (!steps.length) return [];
  let current: HtmlNode[] = [root];
  for (const step of steps) {
    const next: HtmlNode[] = [];
    for (const node of current) {
      next.push(...selectSingleStep(node, step));
    }
    current = dedupeNodes(next);
    if (!current.length) return [];
  }
  return current;
}

export function selectHtmlNodes(root: HtmlNode, expr: string): HtmlNode[] {
  try {
    if (!root || typeof expr !== 'string' || !expr.trim()) return [];
    const { body } = splitRegexSuffix(expr);
    if (!body) return [];

    // 1. Fallback combinator ||
    const orParts = splitTopLevel(body, '||').map((p) => p.trim()).filter(Boolean);
    if (orParts.length > 1) {
      for (const part of orParts) {
        const matched = selectHtmlNodes(root, part);
        if (matched.length) return matched;
      }
      return [];
    }

    // 2. Interleave combinator %%
    const pctParts = splitTopLevel(body, '%%').map((p) => p.trim()).filter(Boolean);
    if (pctParts.length > 1) {
      return interleaveNodes(pctParts.map((part) => selectHtmlNodes(root, part)));
    }

    // 3. Combine combinator &&
    const andParts = splitTopLevel(body, '&&').map((p) => p.trim()).filter(Boolean);
    if (andParts.length > 1) {
      return dedupeNodes(andParts.flatMap((part) => selectHtmlNodes(root, part)));
    }

    return selectChainNodes(root, body);
  } catch {
    return [];
  }
}

const COVER_FALLBACK_ATTRS = ['data-src', 'data-original', 'data-lazy-src', 'data-actualsrc', 'data-echo'];

function isPlaceholderImageUrl(url: string): boolean {
  const lower = url.trim().toLowerCase();
  return !lower || lower.startsWith('data:image/') || lower === 'about:blank';
}

function normalizeProseText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n\n');
}

function readNodeValue(node: HtmlNode, mode: string, preserveNewlines = false): string {
  const lower = mode.toLowerCase();
  switch (lower) {
    case 'html': return nodeInnerHtml(node);
    case 'all':
    case 'outerhtml': return nodeOuterHtml(node);
    case 'owntext':
    case 'textnodes': {
      if (preserveNewlines) {
        const own = normalizeProseText(nodeOwnText(node));
        if (own) return own;
        return normalizeProseText(nodeFormattedText(node));
      }
      return nodeOwnText(node).replace(/\s+/g, ' ').trim();
    }
    case 'text': {
      if (preserveNewlines) {
        return normalizeProseText(nodeFormattedText(node));
      }
      return nodeTextContent(node).replace(/\s+/g, ' ').trim();
    }
    case 'src': {
      const direct = (node.attrs.src ?? '').trim();
      if (!isPlaceholderImageUrl(direct)) return direct;
      for (const attr of COVER_FALLBACK_ATTRS) {
        const fallback = (node.attrs[attr] ?? '').trim();
        if (!isPlaceholderImageUrl(fallback)) return fallback;
      }
      return direct;
    }
    default: return (node.attrs[mode] ?? node.attrs[lower] ?? '').trim();
  }
}

function joinTargetValues(targets: HtmlNode[], mode: string, joinAll: boolean): string {
  const lower = mode.toLowerCase();
  const isHtmlMode = lower === 'html' || lower === 'all' || lower === 'outerhtml';
  if (isHtmlMode) {
    return targets.map((item) => readNodeValue(item, mode, false)).filter(Boolean).join('\n');
  }
  if (joinAll) {
    return targets.map((item) => readNodeValue(item, mode, true)).filter(Boolean).join('\n\n');
  }
  return targets.map((item) => readNodeValue(item, mode, false)).find(Boolean) ?? '';
}

function extractSingleBranch(node: HtmlNode, branch: string, defaultMode: string, joinAll = false): string {
  const cleaned = stripLegadoPut(branch);
  const { body, regex } = splitRegexSuffix(cleaned);
  if (!body) return '';

  // XPath branch
  if (isXPathExpr(body)) {
    const res = evalXPath(node, body);
    const val = res.values.length
      ? res.values.join(joinAll ? '\n\n' : (defaultMode === 'html' ? '\n' : ' ')).trim()
      : joinTargetValues(res.nodes, defaultMode, joinAll);
    return val ? applyRegexSpec(val, regex) : '';
  }

  // @css: explicit CSS branch (may have trailing @mode)
  if (/^@css:/i.test(body)) {
    const rest = body.slice(5).trim();
    const parts = splitTopLevel(rest, '@').map((p) => p.trim());
    let selector = rest;
    let mode = defaultMode;
    if (parts.length > 1 && isExtractionModeToken(parts[parts.length - 1])) {
      mode = parts.pop()!;
      selector = parts.join('@').trim();
    }
    const targets = selector ? querySelectorAll(node, selector) : [node];
    const value = joinTargetValues(targets, mode, joinAll);
    return value ? applyRegexSpec(value, regex) : '';
  }

  // Bare mode token without @ (e.g., "text", "href", "ownText", "textNodes", "src")
  if (!body.includes('@') && isExtractionModeToken(body)) {
    const val = readNodeValue(node, body, joinAll);
    return val ? applyRegexSpec(val, regex) : '';
  }

  // Chained @ expression
  const parts = splitTopLevel(body, '@').map((p) => p.trim());
  let mode = defaultMode;
  let selectorParts = parts;

  if (parts.length >= 2) {
    const last = parts[parts.length - 1];
    // Treat final segment as extraction mode if it is a known mode or a bare attribute name (no CSS/Legado selector syntax).
    if (isExtractionModeToken(last) || (/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(last) && !['div', 'span', 'p', 'a', 'li', 'ul', 'ol', 'dl', 'dd', 'dt', 'tr', 'td', 'th', 'tbody', 'table', 'img', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'section', 'article', 'header', 'footer', 'em', 'strong', 'i', 'b', 'children'].includes(last.toLowerCase()))) {
      mode = last;
      selectorParts = parts.slice(0, -1).filter(Boolean);
    }
  } else if (parts.length === 1 && parts[0].startsWith('@')) {
    mode = parts[0].slice(1).trim() || defaultMode;
    selectorParts = [];
  }

  let targets: HtmlNode[] = [node];
  if (selectorParts.length) {
    for (const step of selectorParts) {
      const next: HtmlNode[] = [];
      for (const cur of targets) {
        next.push(...selectSingleStep(cur, step));
      }
      targets = dedupeNodes(next);
      if (!targets.length) break;
    }
  }

  if (!targets.length) return '';
  const value = joinTargetValues(targets, mode, joinAll);
  return value ? applyRegexSpec(value, regex) : '';
}

export function extractHtmlValue(node: HtmlNode, expr: string, defaultMode = 'text', joinAll = false): string {
  if (!node || typeof expr !== 'string' || !expr.trim()) return '';
  try {
    // 1. Fallback ||
    const orParts = splitTopLevel(expr, '||').map((p) => p.trim()).filter(Boolean);
    for (const orPart of orParts) {
      // 2. Combine &&
      const andParts = splitTopLevel(orPart, '&&').map((p) => p.trim()).filter(Boolean);
      if (andParts.length > 1) {
        const values = andParts.map((p) => extractHtmlValue(node, p, defaultMode, joinAll)).filter(Boolean);
        if (values.length) {
          return values.join(joinAll ? '\n\n' : (defaultMode === 'html' ? '\n' : ' '));
        }
        continue;
      }
      // 3. Interleave %%
      const pctParts = splitTopLevel(orPart, '%%').map((p) => p.trim()).filter(Boolean);
      if (pctParts.length > 1) {
        const values = pctParts.map((p) => extractHtmlValue(node, p, defaultMode, joinAll)).filter(Boolean);
        if (values.length) {
          return values.join(joinAll ? '\n\n' : ' ');
        }
        continue;
      }
      const val = extractSingleBranch(node, orPart, defaultMode, joinAll);
      if (val) return val;
    }
    return '';
  } catch {
    return '';
  }
}

export function extractHtmlContent(node: HtmlNode, expr: string): string {
  return extractHtmlValue(node, expr, 'html', true);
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

// ---------------------------------------------------------------------------
// JSONPath Evaluator + {$.field} Template Interpolation
// ---------------------------------------------------------------------------

interface PathToken {
  type: 'root' | 'prop' | 'index' | 'wildcard' | 'descend';
  value?: string | number;
}

function tokenizeJsonPath(path: string): PathToken[] | null {
  const tokens: PathToken[] = [];
  let i = 0;
  const text = path.trim().replace(/^@json:/i, '').trim();
  if (!text) return null;
  if (text[0] === '$') {
    tokens.push({ type: 'root' });
    i = 1;
  }
  while (i < text.length) {
    if (text.startsWith('..', i)) {
      i += 2;
      const m = /^([a-zA-Z0-9_$-]+)/.exec(text.slice(i));
      if (!m) return null;
      tokens.push({ type: 'descend', value: m[1] });
      i += m[0].length;
      continue;
    }
    if (text[i] === '.') {
      i += 1;
      if (text[i] === '*') {
        tokens.push({ type: 'wildcard' });
        i += 1;
        continue;
      }
      const m = /^([a-zA-Z0-9_$-]+)/.exec(text.slice(i));
      if (!m) return null;
      tokens.push({ type: 'prop', value: m[1] });
      i += m[0].length;
      continue;
    }
    if (text[i] === '[') {
      const end = text.indexOf(']', i + 1);
      if (end < 0) return null;
      const inside = text.slice(i + 1, end).trim();
      if (inside === '*') {
        tokens.push({ type: 'wildcard' });
      } else if (/^-?\d+$/.test(inside)) {
        tokens.push({ type: 'index', value: Number(inside) });
      } else {
        const quoted = /^['"]([^'"]+)['"]$/.exec(inside);
        if (!quoted) return null;
        tokens.push({ type: 'prop', value: quoted[1] });
      }
      i = end + 1;
      continue;
    }
    const m = /^([a-zA-Z0-9_$-]+)/.exec(text.slice(i));
    if (!m) return null;
    tokens.push({ type: 'prop', value: m[1] });
    i += m[0].length;
  }
  return tokens;
}

function descend(value: unknown, prop: string, depth: number, seen: WeakSet<object>, out: unknown[]): void {
  if (depth > 32 || !value || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) descend(item, prop, depth + 1, seen, out);
    return;
  }
  const rec = value as Record<string, unknown>;
  if (prop in rec) out.push(rec[prop]);
  for (const child of Object.values(rec)) descend(child, prop, depth + 1, seen, out);
}

export function queryJsonPath(data: unknown, path: string): unknown[] {
  try {
    const cleaned = path.trim().replace(/^@json:/i, '').trim();
    if (!cleaned) return [];
    const tokens = tokenizeJsonPath(cleaned.startsWith('$') || cleaned.startsWith('.') || cleaned.startsWith('[') ? cleaned : '$.' + cleaned);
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

function extractSingleJsonBranch(data: unknown, branch: string): string {
  const { body, regex } = splitRegexSuffix(branch);
  if (!body) return '';

  // Support template interpolation like http://api.doufu.me/topic/novel?topic_id={$.id} or {{$.bookId}}
  if (/\{\{?\$[.\[]/.test(body)) {
    let interpolatedAny = false;
    const replaced = body.replace(/\{\{(\$[^}]+)\}\}|\{(\$[^}]+)\}/g, (_full, doublePath?: string, singlePath?: string) => {
      const p = (doublePath ?? singlePath ?? '').trim();
      const val = queryJsonPath(data, p).map(stringifyJsonValue).find(Boolean) ?? '';
      if (val) interpolatedAny = true;
      return val;
    });
    if (!interpolatedAny) return '';
    return applyRegexSpec(replaced.trim(), regex);
  }

  const values = queryJsonPath(data, body).map(stringifyJsonValue).filter(Boolean);
  if (!values.length) return '';
  return applyRegexSpec(values.join(' '), regex);
}

export function extractJsonValue(data: unknown, expr: string): string {
  if (typeof expr !== 'string' || !expr.trim()) return stringifyJsonValue(data);
  const orParts = splitTopLevel(expr, '||').map((p) => p.trim()).filter(Boolean);
  for (const orPart of orParts) {
    const andParts = splitTopLevel(orPart, '&&').map((p) => p.trim()).filter(Boolean);
    if (andParts.length > 1) {
      const vals = andParts.map((p) => extractJsonValue(data, p)).filter(Boolean);
      if (vals.length) return vals.join(' ');
      continue;
    }
    const val = extractSingleJsonBranch(data, orPart);
    if (val) return val;
  }
  return '';
}
