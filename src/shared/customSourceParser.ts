import type {
  CustomOpdsFeed,
  CustomRuleContentSpec,
  CustomRuleDetailSpec,
  CustomRuleReplacePattern,
  CustomRuleSearchSpec,
  CustomRuleSource,
  CustomRuleTocSpec,
  CustomSourceImportResult,
  RuleExtractFormat,
} from './types';
import { isAllowedExternalUrl } from '../main/net/httpClient';

export const MAX_CUSTOM_IMPORT_BYTES = 2 * 1024 * 1024;
export const MAX_CUSTOM_IMPORT_COUNT = 100;

const SCRIPT_ERROR = '暂不支持含脚本执行的规则，仅支持纯声明式选择器';
const FORBIDDEN_HEADERS = new Set([
  'host', 'cookie', 'content-length', 'transfer-encoding', 'connection',
  'upgrade', 'proxy-authorization', 'referer', 'origin',
]);
const CONTROL_CHARS = /[\r\n\0-\x1f\x7f]/;
const PLACEHOLDER_RE = /\{\{?(query|key|page)\}?\}/gi;
const SCRIPT_AT_RE = /@js\s*:/i;
const SCRIPT_TAG_RE = /<\s*js\b/i;

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

export function fnv1aHex(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function trimStr(value: unknown): string {
  return asString(value).trim();
}

// URL 解析器可能只转义路径中的大括号。只解码表达式内部，保留原始参数的编码。
const OPDS_EXPRESSION = /(?:\{|%7B)([?&]|%3F|%26)?([\w.:-]+(?:\?|%3F)?(?:(?:,|%2C)[\w.:-]+(?:\?|%3F)?)*)(?:\}|%7D)/gi;
const BRACE = /[{}]|%7[bd]/i;

function searchVariable(names: string, operator?: string): string | undefined {
  const variables = decodeURIComponent(names).replaceAll('?', '').split(',');
  if (!operator && variables.length > 1) return;
  return variables.find(name => /^(query|searchTerms)$/i.test(name));
}

export function hasOpdsTemplate(url: string): boolean {
  for (const [, operator, names] of url.matchAll(OPDS_EXPRESSION)) {
    if (searchVariable(names, operator)) return true;
  }
  return false;
}

function expandOpdsParameters(template: string, withQuery: boolean): string {
  let hasExtra = false;
  const expanded = template.replace(OPDS_EXPRESSION, (token, op: string, names: string) => {
    const name = searchVariable(names, op);
    if (name) {
      if (!op) return '{query}';
      return withQuery ? decodeURIComponent(op) + name + '={query}' : '';
    }
    if (!op && /^(startPage|startIndex)(?:\?|%3F)?$/i.test(names)) return '1';
    if (!op && /^count(?:\?|%3F)?$/i.test(names)) return '20';
    hasExtra = true;
    return token;
  });
  // 仅实际搜索模板允许省略额外的查询参数，未知的路径占位符仍然无效。
  if (!hasExtra || !hasOpdsTemplate(template)) return expanded;
  const omitExtra = (token: string) => token === '{query}' ? token : '';
  const hash = expanded.indexOf('#');
  const fragment = hash < 0 ? '' : expanded.slice(hash).replace(OPDS_EXPRESSION, omitExtra);
  const address = hash < 0 ? expanded : expanded.slice(0, hash);
  const start = address.indexOf('?');
  if (start < 0) return address + fragment;
  const params = address.slice(start + 1).split('&').map(param => {
    const value = param.replace(OPDS_EXPRESSION, omitExtra);
    return value !== param && value.endsWith('=') ? '' : value;
  }).filter(Boolean);
  return address.slice(0, start) + (params.length ? '?' + params.join('&') : '') + fragment;
}

export function fillOpdsTemplate(template: string, query: string): string {
  const authority = /^https?:\/\/([^/?#\\]+)/i.exec(template)?.[1];
  if (!authority || BRACE.test(authority)) throw new Error('无效网址');
  // 最后才插入搜索词，避免把用户输入的大括号当成模板再次展开。
  const expanded = expandOpdsParameters(template, !!query);
  if (BRACE.test(expanded.replaceAll('{query}', ''))) throw new Error('无效网址');
  const target = expanded.replaceAll('{query}', encodeURIComponent(query));
  if (!isPublicSourceUrl(target)) throw new Error('无效网址');
  return target;
}

/** URL 会先把十进制、十六进制等非标准 IP 写法转成标准地址。 */
export function isPublicSourceUrl(url: string): boolean {
  if (!isAllowedExternalUrl(url)) return false;
  const host = new URL(url).hostname.toLowerCase().replace(/\.+$/, '');
  if (!host || BRACE.test(host) || /(^|\.)(localhost|local|internal)$/.test(host)) return false;
  if (host.startsWith('[')) {
    // 仅允许全球单播 IPv6，排除回环、内网、链路本地和 IPv4 映射地址。
    return /^\[[23][0-9a-f]{3}:/.test(host);
  }
  if (!host.includes('.')) return false;
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(host)) return true;
  return !/^(?:0|10|127|169\.254|172\.(?:1[6-9]|2\d|3[01])|192\.168|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(host);
}

/** 只允许在路径、查询参数和片段中使用模板。 */
export function isAllowedSourceTemplate(raw: string): boolean {
  if (typeof raw !== 'string') return false;
  try {
    fillOpdsTemplate(raw, 'test');
    return true;
  } catch {
    return false;
  }
}

/** 相对链接先在不替换变量的情况下解析，防止模板改变协议或主机。 */
export function resolveSourceTemplate(template: string, baseUrl: string): string | undefined {
  if (/[\x00-\x20\\]/.test(template) || !isPublicSourceUrl(baseUrl)) return;
  const scheme = /^([^/?#]*):/.exec(template)?.[1];
  if (scheme && BRACE.test(scheme)) return;
  try {
    const resolved = new URL(template, baseUrl).href;
    return isPublicSourceUrl(resolved) ? resolved : undefined;
  } catch {
    return undefined;
  }
}

function sanitizeGroup(value: unknown, fallback?: string): string | undefined {
  const raw = typeof value === 'string' ? value : fallback;
  if (typeof raw !== 'string') return undefined;
  const group = raw.trim();
  if (!group || group.length > 64 || group.includes('\0')) return undefined;
  return group;
}

export function sanitizeHeaders(headers: unknown): Record<string, string> | undefined {
  let source: unknown = headers;
  if (typeof headers === 'string') {
    const trimmed = headers.trim();
    if (!trimmed) return undefined;
    try {
      source = JSON.parse(trimmed);
    } catch {
      return undefined;
    }
  }
  if (!isPlainObject(source)) return undefined;
  const out: Record<string, string> = {};
  for (const [rawKey, rawValue] of Object.entries(source)) {
    if (Object.keys(out).length >= 20) break;
    if (typeof rawKey !== 'string' || typeof rawValue !== 'string') continue;
    const key = rawKey.trim();
    const value = rawValue;
    if (!key || key.length > 64 || value.length > 1024) continue;
    if (CONTROL_CHARS.test(key) || CONTROL_CHARS.test(value)) continue;
    if (FORBIDDEN_HEADERS.has(key.toLowerCase())) continue;
    out[key] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

export function isSafeRegexPattern(pattern: string): boolean {
  if (typeof pattern !== 'string' || pattern.length < 1 || pattern.length > 200) return false;
  try {
    new RegExp(pattern);
  } catch {
    return false;
  }
  // Nested quantifiers such as (a+)+ / (a*)* / (a+)* are classic ReDoS shapes.
  if (/\([^)]*[+*][^)]*\)[+*{]/.test(pattern)) return false;
  if (/\([^)]*\{\d+,?\d*\}[^)]*\)[+*{]/.test(pattern)) return false;
  if (/(\+|\*|\{\d+,?\d*\})\s*(\+|\*|\{)/.test(pattern)) return false;
  return true;
}

export function containsScriptDirective(value: unknown, seen = new WeakSet<object>()): boolean {
  if (typeof value === 'string') return SCRIPT_AT_RE.test(value) || SCRIPT_TAG_RE.test(value);
  if (!value || typeof value !== 'object') return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) return value.some((item) => containsScriptDirective(item, seen));
  return Object.values(value as Record<string, unknown>).some((item) => containsScriptDirective(item, seen));
}

function parseFormat(value: unknown): RuleExtractFormat | undefined {
  return value === 'html' || value === 'json' || value === 'auto' ? value : undefined;
}

function parseReplacePatterns(raw: unknown): CustomRuleReplacePattern[] | { error: string } {
  if (raw == null || raw === '') return [];
  const items: CustomRuleReplacePattern[] = [];
  const push = (pattern: string, replacement?: string) => {
    items.push({ pattern, replacement: replacement ?? '' });
  };
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (text.startsWith('##')) {
      const parts = text.split('##').slice(1);
      for (let i = 0; i < parts.length; i += 2) {
        if (!parts[i]) continue;
        push(parts[i], parts[i + 1] ?? '');
      }
    } else if (text) {
      push(text, '');
    }
  } else if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') {
        if (item.startsWith('##')) {
          const parts = item.split('##').slice(1);
          if (parts[0]) push(parts[0], parts[1] ?? '');
        } else if (item) {
          push(item, '');
        }
      } else if (isPlainObject(item) && typeof item.pattern === 'string') {
        push(item.pattern, typeof item.replacement === 'string' ? item.replacement : '');
      }
    }
  } else {
    return { error: '替换规则格式无效' };
  }
  if (items.length > 10) return { error: '替换规则最多 10 条' };
  for (const item of items) {
    if (!isSafeRegexPattern(item.pattern)) return { error: '替换正则不安全或无效' };
  }
  return items;
}

function parseRemoveSelectors(raw: unknown): string[] | { error: string } {
  if (raw == null || raw === '') return [];
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[\n,]/).map((item) => item.trim()).filter(Boolean)
      : null;
  if (!list) return { error: 'removeSelectors 格式无效' };
  if (list.length > 20) return { error: 'removeSelectors 最多 20 条' };
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string') return { error: 'removeSelectors 必须是字符串' };
    const selector = item.trim();
    if (!selector) continue;
    if (selector.length > 200) return { error: 'removeSelectors 单项超过 200 字符' };
    out.push(selector);
  }
  return out;
}

function parseSearchUrlField(raw: string): {
  url: string;
  method?: 'GET' | 'POST';
  body?: string;
  headers?: Record<string, string>;
  error?: string;
} {
  const text = raw.trim();
  const comma = text.search(/,\s*\{/);
  if (comma < 0) return { url: text };
  const url = text.slice(0, comma).trim();
  const jsonText = text.slice(comma + 1).trim();
  try {
    const parsed = JSON.parse(jsonText) as unknown;
    if (containsScriptDirective(parsed) || containsScriptDirective(jsonText)) {
      return { url, error: SCRIPT_ERROR };
    }
    if (!isPlainObject(parsed)) return { url, error: '搜索地址附加 JSON 无效' };
    const methodRaw = typeof parsed.method === 'string' ? parsed.method.toUpperCase() : undefined;
    const method = methodRaw === 'POST' || methodRaw === 'GET' ? methodRaw : undefined;
    if (methodRaw && !method) return { url, error: '搜索请求方法仅支持 GET 或 POST' };
    return {
      url,
      method,
      body: typeof parsed.body === 'string' ? parsed.body : undefined,
      headers: sanitizeHeaders(parsed.headers),
    };
  } catch {
    return { url, error: '搜索地址附加 JSON 无法解析' };
  }
}

function pickString(obj: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function nested(obj: Record<string, unknown>, key: string): Record<string, unknown> {
  return isPlainObject(obj[key]) ? obj[key] : {};
}

function normalizeDeclarative(raw: Record<string, unknown>): Record<string, unknown> {
  const searchAlias = nested(raw, 'ruleSearch');
  const detailAlias = nested(raw, 'ruleBookInfo');
  const tocAlias = nested(raw, 'ruleToc');
  const contentAlias = nested(raw, 'ruleContent');
  const searchObj = nested(raw, 'search');
  const detailObj = nested(raw, 'detail');
  const tocObj = nested(raw, 'toc');
  const contentObj = nested(raw, 'content');

  const name = pickString(raw, ['name', 'bookSourceName']);
  const baseUrl = pickString(raw, ['baseUrl', 'bookSourceUrl']) ||
    ((raw.search || raw.ruleSearch || raw.searchUrl) ? pickString(raw, ['url']) : '');
  const group = pickString(raw, ['group', 'bookSourceGroup']);
  const comment = pickString(raw, ['comment', 'bookSourceComment']);

  let searchUrl = pickString(searchObj, ['url']) || pickString(raw, ['searchUrl']);
  let method = searchObj.method;
  let body = searchObj.body;
  let searchHeaders = searchObj.headers;
  if (searchUrl) {
    const parsed = parseSearchUrlField(searchUrl);
    if (parsed.error) return { __error: parsed.error };
    searchUrl = parsed.url;
    method = method ?? parsed.method;
    body = typeof body === 'string' ? body : parsed.body;
    searchHeaders = searchHeaders ?? parsed.headers;
  }

  const search: Record<string, unknown> = {
    url: searchUrl,
    method,
    body,
    headers: searchHeaders,
    format: searchObj.format ?? searchAlias.format,
    list: pickString(searchObj, ['list']) || pickString(searchAlias, ['bookList', 'items', 'list']),
    title: pickString(searchObj, ['title']) || pickString(searchAlias, ['name', 'title']),
    bookUrl: pickString(searchObj, ['bookUrl']) || pickString(searchAlias, ['bookUrl']),
    author: pickString(searchObj, ['author']) || pickString(searchAlias, ['author']) || undefined,
    cover: pickString(searchObj, ['cover']) || pickString(searchAlias, ['coverUrl', 'cover']) || undefined,
    intro: pickString(searchObj, ['intro']) || pickString(searchAlias, ['intro']) || undefined,
    kind: pickString(searchObj, ['kind']) || pickString(searchAlias, ['kind']) || undefined,
    language: pickString(searchObj, ['language']) || pickString(searchAlias, ['language']) || undefined,
  };

  const detail: Record<string, unknown> = {
    format: detailObj.format ?? detailAlias.format,
    headers: detailObj.headers ?? detailAlias.headers,
    title: pickString(detailObj, ['title']) || pickString(detailAlias, ['name', 'title']) || undefined,
    author: pickString(detailObj, ['author']) || pickString(detailAlias, ['author']) || undefined,
    cover: pickString(detailObj, ['cover']) || pickString(detailAlias, ['coverUrl', 'cover']) || undefined,
    intro: pickString(detailObj, ['intro']) || pickString(detailAlias, ['intro']) || undefined,
    tocUrl: pickString(detailObj, ['tocUrl']) || pickString(detailAlias, ['tocUrl']) || undefined,
  };

  const toc: Record<string, unknown> = {
    format: tocObj.format ?? tocAlias.format,
    headers: tocObj.headers ?? tocAlias.headers,
    list: pickString(tocObj, ['list']) || pickString(tocAlias, ['chapterList', 'list']),
    title: pickString(tocObj, ['title']) || pickString(tocAlias, ['chapterName', 'title']),
    url: pickString(tocObj, ['url']) || pickString(tocAlias, ['chapterUrl', 'url']),
    reverse: tocObj.reverse ?? tocAlias.reverse,
  };

  const content: Record<string, unknown> = {
    format: contentObj.format ?? contentAlias.format,
    headers: contentObj.headers ?? contentAlias.headers,
    body: pickString(contentObj, ['body']) || pickString(contentAlias, ['content', 'body', 'selector']),
    removeSelectors: contentObj.removeSelectors ?? contentAlias.removeSelectors,
    replacePatterns: contentObj.replacePatterns ?? contentAlias.replacePatterns ??
      contentObj.replaceRegex ?? contentAlias.replaceRegex,
  };

  return {
    id: raw.id,
    name,
    baseUrl,
    group,
    enabled: raw.enabled,
    version: raw.version,
    comment,
    headers: raw.headers ?? raw.header,
    testQuery: raw.testQuery,
    search,
    detail,
    toc,
    content,
  };
}

function requiredSelector(value: unknown, label: string): string | { error: string } {
  if (typeof value !== 'string' || !value.trim()) return { error: `缺少 ${label}` };
  const text = value.trim();
  if (text.includes('\0') || text.length > 400) return { error: `${label} 无效` };
  return text;
}

function optionalSelector(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (!text || text.includes('\0') || text.length > 400) return undefined;
  return text;
}

export function validateCustomRuleSource(raw: unknown): { ok: true; rule: CustomRuleSource } | { ok: false; error: string } {
  if (containsScriptDirective(raw)) return { ok: false, error: SCRIPT_ERROR };
  if (!isPlainObject(raw)) return { ok: false, error: '规则必须是 JSON 对象' };
  const normalized = normalizeDeclarative(raw);
  if (typeof normalized.__error === 'string') return { ok: false, error: normalized.__error };

  const name = trimStr(normalized.name);
  if (!name || name.length > 80 || name.includes('\0')) return { ok: false, error: '规则名称无效' };

  const baseUrl = trimStr(normalized.baseUrl);
  if (!isPublicSourceUrl(baseUrl)) return { ok: false, error: '规则 baseUrl 必须是不含凭据的公网 http(s) 地址' };

  let group: string | undefined;
  if (normalized.group != null && normalized.group !== '') {
    if (typeof normalized.group !== 'string') return { ok: false, error: '分组名称无效' };
    const trimmed = normalized.group.trim();
    if (trimmed.includes('\0') || trimmed.length > 64) return { ok: false, error: '分组名称无效' };
    group = trimmed || undefined;
  }

  const enabled = normalized.enabled === undefined ? true : normalized.enabled;
  if (typeof enabled !== 'boolean') return { ok: false, error: 'enabled 必须是布尔值' };

  const searchRaw = isPlainObject(normalized.search) ? normalized.search : {};
  const searchUrl = trimStr(searchRaw.url);
  if (!searchUrl) return { ok: false, error: '缺少 search.url' };
  const template = resolveSourceTemplate(searchUrl, baseUrl);
  if (!template || !resolveSourceTemplate(searchUrl.replace(PLACEHOLDER_RE, 'test'), baseUrl)) {
    return { ok: false, error: 'search.url 必须使用固定的公网 http(s) 主机且不含凭据' };
  }

  let method: 'GET' | 'POST' | undefined;
  if (searchRaw.method != null && searchRaw.method !== '') {
    const upper = String(searchRaw.method).toUpperCase();
    if (upper !== 'GET' && upper !== 'POST') return { ok: false, error: 'search.method 仅支持 GET 或 POST' };
    method = upper;
  }

  const list = requiredSelector(searchRaw.list, 'search.list');
  if (typeof list !== 'string') return { ok: false, error: list.error };
  const title = requiredSelector(searchRaw.title, 'search.title');
  if (typeof title !== 'string') return { ok: false, error: title.error };
  const bookUrl = requiredSelector(searchRaw.bookUrl, 'search.bookUrl');
  if (typeof bookUrl !== 'string') return { ok: false, error: bookUrl.error };

  const tocRaw = isPlainObject(normalized.toc) ? normalized.toc : {};
  const tocList = requiredSelector(tocRaw.list, 'toc.list');
  if (typeof tocList !== 'string') return { ok: false, error: tocList.error };
  const tocTitle = requiredSelector(tocRaw.title, 'toc.title');
  if (typeof tocTitle !== 'string') return { ok: false, error: tocTitle.error };
  const tocUrlSel = requiredSelector(tocRaw.url, 'toc.url');
  if (typeof tocUrlSel !== 'string') return { ok: false, error: tocUrlSel.error };

  const contentRaw = isPlainObject(normalized.content) ? normalized.content : {};
  const body = requiredSelector(contentRaw.body, 'content.body');
  if (typeof body !== 'string') return { ok: false, error: body.error };

  const removeSelectors = parseRemoveSelectors(contentRaw.removeSelectors);
  if (!Array.isArray(removeSelectors)) return { ok: false, error: removeSelectors.error };
  const replacePatterns = parseReplacePatterns(contentRaw.replacePatterns);
  if (!Array.isArray(replacePatterns)) return { ok: false, error: replacePatterns.error };

  const search: CustomRuleSearchSpec = {
    url: searchUrl,
    method,
    body: typeof searchRaw.body === 'string' ? searchRaw.body : undefined,
    headers: sanitizeHeaders(searchRaw.headers),
    format: parseFormat(searchRaw.format),
    list,
    title,
    bookUrl,
    author: optionalSelector(searchRaw.author),
    cover: optionalSelector(searchRaw.cover),
    intro: optionalSelector(searchRaw.intro),
    kind: optionalSelector(searchRaw.kind),
    language: optionalSelector(searchRaw.language),
  };

  let detail: CustomRuleDetailSpec | undefined;
  if (isPlainObject(normalized.detail)) {
    const d = normalized.detail;
    const hasDetail = ['title', 'author', 'cover', 'intro', 'tocUrl', 'format', 'headers'].some((key) => d[key] != null && d[key] !== '');
    if (hasDetail) {
      detail = {
        format: parseFormat(d.format),
        headers: sanitizeHeaders(d.headers),
        title: optionalSelector(d.title),
        author: optionalSelector(d.author),
        cover: optionalSelector(d.cover),
        intro: optionalSelector(d.intro),
        tocUrl: optionalSelector(d.tocUrl),
      };
    }
  }

  const toc: CustomRuleTocSpec = {
    format: parseFormat(tocRaw.format),
    headers: sanitizeHeaders(tocRaw.headers),
    list: tocList,
    title: tocTitle,
    url: tocUrlSel,
    reverse: tocRaw.reverse === true,
  };

  const content: CustomRuleContentSpec = {
    format: parseFormat(contentRaw.format),
    headers: sanitizeHeaders(contentRaw.headers),
    body,
    removeSelectors: removeSelectors.length ? removeSelectors : undefined,
    replacePatterns: replacePatterns.length ? replacePatterns : undefined,
  };

  const headers = sanitizeHeaders(normalized.headers);
  const comment = typeof normalized.comment === 'string' ? normalized.comment.trim().slice(0, 400) : undefined;
  const testQuery = typeof normalized.testQuery === 'string' ? normalized.testQuery.trim().slice(0, 80) : undefined;
  const version = typeof normalized.version === 'number' && Number.isFinite(normalized.version) ? normalized.version : undefined;
  const idRaw = typeof normalized.id === 'string' ? normalized.id.trim() : '';
  const id = idRaw && !idRaw.includes('\0') && idRaw.length <= 80
    ? idRaw
    : 'rule-' + fnv1aHex([name, baseUrl, searchUrl].join('|'));

  const rule: CustomRuleSource = {
    id,
    name,
    baseUrl,
    group,
    enabled,
    version,
    comment: comment || undefined,
    headers,
    testQuery: testQuery || undefined,
    search,
    detail,
    toc,
    content,
  };
  if (containsScriptDirective(rule)) return { ok: false, error: SCRIPT_ERROR };
  return { ok: true, rule };
}

export function sanitizeCustomRuleSources(raw: unknown): CustomRuleSource[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomRuleSource[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const result = validateCustomRuleSource(item);
    if (!result.ok) continue;
    if (seen.has(result.rule.id)) continue;
    seen.add(result.rule.id);
    out.push(result.rule);
  }
  return out;
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname || url;
  } catch {
    return url;
  }
}

function makeOpdsFeed(url: string, name: string, defaultGroup?: string, extra?: Partial<CustomOpdsFeed>): CustomOpdsFeed | { error: string } {
  const trimmed = url.trim();
  if (!isAllowedSourceTemplate(trimmed)) {
    return { error: 'OPDS 地址必须是不含凭据的 http(s) 地址' };
  }
  const feedName = (name || hostnameOf(trimmed)).trim().slice(0, 80);
  if (!feedName || feedName.includes('\0')) return { error: 'OPDS 名称无效' };
  const group = sanitizeGroup(extra?.group, defaultGroup);
  const id = extra?.id && extra.id.trim() && !extra.id.includes('\0')
    ? extra.id.trim().slice(0, 80)
    : 'opds-' + fnv1aHex(trimmed);
  return {
    id,
    name: feedName,
    url: trimmed,
    group,
    enabled: extra?.enabled === false ? false : true,
  };
}

function looksLikeOpdsJson(data: unknown): boolean {
  if (!isPlainObject(data)) return false;
  return Array.isArray(data.publications) || Array.isArray(data.groups) || Array.isArray(data.navigation);
}

function looksLikeRuleObject(data: Record<string, unknown>): boolean {
  return Boolean(
    data.search || data.ruleSearch || data.toc || data.ruleToc || data.content || data.ruleContent ||
    data.searchUrl || data.bookSourceUrl || data.bookSourceName,
  );
}

function parseOpdsEntry(raw: unknown, defaultGroup?: string): CustomOpdsFeed | { error: string } {
  if (typeof raw === 'string') return makeOpdsFeed(raw, hostnameOf(raw), defaultGroup);
  if (!isPlainObject(raw)) return { error: 'OPDS 条目格式无效' };
  const url = pickString(raw, ['url', 'href']);
  const name = pickString(raw, ['name', 'title']) || hostnameOf(url);
  return makeOpdsFeed(url, name, defaultGroup, {
    id: typeof raw.id === 'string' ? raw.id : undefined,
    group: typeof raw.group === 'string' ? raw.group : undefined,
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
  });
}

function emptyResult(): CustomSourceImportResult {
  return { opdsFeeds: [], ruleSources: [], errors: [] };
}

function pushOpds(result: CustomSourceImportResult, feed: CustomOpdsFeed | { error: string }, label?: string) {
  if ('error' in feed) {
    result.errors.push(label ? `${label}：${feed.error}` : feed.error);
    return;
  }
  if (result.opdsFeeds.some((item) => item.id === feed.id || item.url === feed.url)) return;
  result.opdsFeeds.push(feed);
}

function pushRule(result: CustomSourceImportResult, raw: unknown, label?: string) {
  const validated = validateCustomRuleSource(raw);
  if (!validated.ok) {
    result.errors.push(label ? `${label}：${validated.error}` : validated.error);
    return;
  }
  if (result.ruleSources.some((item) => item.id === validated.rule.id)) return;
  result.ruleSources.push(validated.rule);
}

function ingestUnknown(result: CustomSourceImportResult, raw: unknown, defaultGroup?: string, index?: number) {
  const label = index == null ? undefined : `第 ${index + 1} 项`;
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (/^https?:\/\//i.test(text) && !/\s/.test(text)) {
      pushOpds(result, makeOpdsFeed(text, hostnameOf(text), defaultGroup), label);
      return;
    }
    result.errors.push(label ? `${label}：无法识别的书源` : '无法识别的书源');
    return;
  }
  if (!isPlainObject(raw)) {
    result.errors.push(label ? `${label}：书源必须是对象` : '书源必须是对象');
    return;
  }
  if (raw.type === 'opds' || (typeof raw.url === 'string' && !looksLikeRuleObject(raw))) {
    pushOpds(result, parseOpdsEntry(raw, defaultGroup), label);
    return;
  }
  const withGroup = defaultGroup && raw.group == null && raw.bookSourceGroup == null
    ? { ...raw, group: defaultGroup }
    : raw;
  pushRule(result, withGroup, label);
}

export function parseCustomSourceImport(rawText: string, defaultGroup?: string, sourceUrl?: string): CustomSourceImportResult {
  try {
    const result = emptyResult();
    if (typeof rawText !== 'string') {
      result.errors.push('导入内容为空');
      return result;
    }
    if (utf8ByteLength(rawText) > MAX_CUSTOM_IMPORT_BYTES) {
      result.errors.push('导入内容超过 2 MB 上限');
      return result;
    }
    const text = rawText.replace(/^\uFEFF/, '').trim();
    if (!text) {
      result.errors.push('导入内容为空');
      return result;
    }

    if (sourceUrl) {
      if (text.startsWith('<') && /<(?:[a-z]+:)?feed[\s>]/i.test(text)) {
        const titleMatch = text.match(/<(?:[a-z]+:)?title\b[^>]*>([\s\S]*?)<\/(?:[a-z]+:)?title>/i);
        const title = titleMatch ? titleMatch[1].replace(/<[^>]+>/g, '').trim() : '';
        pushOpds(result, makeOpdsFeed(sourceUrl, title || hostnameOf(sourceUrl), defaultGroup));
        return result;
      }
      if (text.startsWith('{') || text.startsWith('[')) {
        try {
          const parsed = JSON.parse(text) as unknown;
          if (looksLikeOpdsJson(parsed)) {
            const metaTitle = isPlainObject(parsed) && isPlainObject(parsed.metadata)
              ? trimStr(parsed.metadata.title)
              : '';
            pushOpds(result, makeOpdsFeed(sourceUrl, metaTitle || hostnameOf(sourceUrl), defaultGroup));
            return result;
          }
        } catch {
          // Fall through to generic JSON / rule parsing below.
        }
      }
    }

    if (/^https?:\/\/\S+$/i.test(text) && !text.startsWith('{') && !text.startsWith('[')) {
      pushOpds(result, makeOpdsFeed(text, hostnameOf(text), defaultGroup));
      return result;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      result.errors.push('无法解析导入内容：既不是有效 JSON，也不是可识别的 OPDS 目录');
      return result;
    }

    if (Array.isArray(parsed)) {
      const items = parsed.slice(0, MAX_CUSTOM_IMPORT_COUNT);
      if (parsed.length > MAX_CUSTOM_IMPORT_COUNT) {
        result.errors.push(`一次最多导入 ${MAX_CUSTOM_IMPORT_COUNT} 条书源`);
      }
      items.forEach((item, index) => ingestUnknown(result, item, defaultGroup, index));
      return result;
    }

    if (isPlainObject(parsed) && (Array.isArray(parsed.opds) || Array.isArray(parsed.rules) || Array.isArray(parsed.sources))) {
      const opds = Array.isArray(parsed.opds) ? parsed.opds : [];
      const rules = Array.isArray(parsed.rules) ? parsed.rules : [];
      const sources = Array.isArray(parsed.sources) ? parsed.sources : [];
      const total = opds.length + rules.length + sources.length;
      if (total > MAX_CUSTOM_IMPORT_COUNT) result.errors.push(`一次最多导入 ${MAX_CUSTOM_IMPORT_COUNT} 条书源`);
      let count = 0;
      for (const item of opds) {
        if (count >= MAX_CUSTOM_IMPORT_COUNT) break;
        pushOpds(result, parseOpdsEntry(item, defaultGroup), `OPDS 第 ${count + 1} 项`);
        count += 1;
      }
      for (const item of rules) {
        if (count >= MAX_CUSTOM_IMPORT_COUNT) break;
        const withGroup = defaultGroup && isPlainObject(item) && item.group == null
          ? { ...item, group: defaultGroup }
          : item;
        pushRule(result, withGroup, `规则第 ${count + 1} 项`);
        count += 1;
      }
      for (const item of sources) {
        if (count >= MAX_CUSTOM_IMPORT_COUNT) break;
        ingestUnknown(result, item, defaultGroup, count);
        count += 1;
      }
      return result;
    }

    ingestUnknown(result, parsed, defaultGroup);
    return result;
  } catch (err) {
    return {
      opdsFeeds: [],
      ruleSources: [],
      errors: [err instanceof Error ? err.message : '导入失败'],
    };
  }
}

function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

export function mergeCustomSources(
  existingOpds: CustomOpdsFeed[],
  existingRules: CustomRuleSource[],
  incomingOpds: CustomOpdsFeed[],
  incomingRules: CustomRuleSource[],
  opts: { overwriteSameName: boolean; defaultGroup?: string },
): { opdsFeeds: CustomOpdsFeed[]; ruleSources: CustomRuleSource[]; added: number; updated: number; skipped: number } {
  const opdsFeeds = existingOpds.map((feed) => ({ ...feed }));
  const ruleSources = existingRules.map((rule) => ({ ...rule }));
  let added = 0;
  let updated = 0;
  let skipped = 0;

  const applyGroup = <T extends { group?: string }>(item: T): T => {
    if (item.group || !opts.defaultGroup) return item;
    const group = sanitizeGroup(opts.defaultGroup);
    return group ? { ...item, group } : item;
  };

  for (const raw of incomingOpds) {
    const incoming = applyGroup(raw);
    const index = opdsFeeds.findIndex((feed) =>
      feed.id === incoming.id || feed.url === incoming.url || sameName(feed.name, incoming.name),
    );
    if (index < 0) {
      opdsFeeds.push(incoming);
      added += 1;
      continue;
    }
    if (!opts.overwriteSameName) {
      skipped += 1;
      continue;
    }
    const prev = opdsFeeds[index];
    opdsFeeds[index] = {
      ...incoming,
      id: prev.id,
      enabled: incoming.enabled ?? prev.enabled,
    };
    updated += 1;
  }

  for (const raw of incomingRules) {
    const incoming = applyGroup(raw);
    const index = ruleSources.findIndex((rule) =>
      rule.id === incoming.id || rule.baseUrl === incoming.baseUrl || sameName(rule.name, incoming.name),
    );
    if (index < 0) {
      ruleSources.push(incoming);
      added += 1;
      continue;
    }
    if (!opts.overwriteSameName) {
      skipped += 1;
      continue;
    }
    const prev = ruleSources[index];
    ruleSources[index] = {
      ...incoming,
      id: prev.id,
      enabled: incoming.enabled ?? prev.enabled,
    };
    updated += 1;
  }

  return { opdsFeeds, ruleSources, added, updated, skipped };
}
