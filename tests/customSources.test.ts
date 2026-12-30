import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DEFAULT_ENABLED_SOURCES, getSourcesForCategory } from '../src/shared/constants';
import {
  isSafeRegexPattern,
  MAX_CUSTOM_IMPORT_BYTES,
  mergeCustomSources,
  parseCustomSourceImport,
  sanitizeHeaders,
  validateCustomRuleSource,
} from '../src/shared/customSourceParser';
import type { CustomOpdsFeed, CustomRuleSource } from '../src/shared/types';
import { fetchText, setHttpTransport } from '../src/main/net/httpClient';
import { searchOpdsFeed, testOpdsFeed } from '../src/main/providers/opdsProvider';
import {
  extractHtmlValue,
  extractJsonValue,
  parseHtmlTree,
  queryJsonPath,
  querySelectorAll,
} from '../src/main/providers/ruleSelector';
import {
  fetchCustomRuleChapters,
  fetchCustomSourceFromUrl,
  fillRuleUrl,
  searchCustomRuleSource,
} from '../src/main/providers/customRuleProvider';
import { checkSourceHealth } from '../src/main/providers/healthCheck';
import { loadBookContent } from '../src/main/content/bookLoader';
import { createLibraryStore } from '../src/main/store/libraryStore';

afterEach(() => {
  setHttpTransport(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function htmlResponse(body: string, status = 200) {
  return new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

const cleanRule = {
  name: 'Example Catalog',
  baseUrl: 'https://example.org',
  search: {
    url: 'https://example.org/search?q={{query}}',
    list: '.item',
    title: '.title@text',
    bookUrl: 'a@href',
    author: '.author@text',
  },
  detail: {
    title: 'h1@text',
    tocUrl: 'a.toc@href',
  },
  toc: {
    list: '.chap',
    title: '.name@text',
    url: 'a@href',
    reverse: true,
  },
  content: {
    body: '.content',
    removeSelectors: ['.ad'],
    replacePatterns: [{ pattern: '广告词', replacement: '' }],
  },
};

function validatedRule(over: Record<string, unknown> = {}): CustomRuleSource {
  const result = validateCustomRuleSource({ ...cleanRule, ...over });
  if (!result.ok) throw new Error(result.error);
  return result.rule;
}

describe('custom source defaults and import parser', () => {
  it('DEFAULT_ENABLED_SOURCES is empty and custom_opds includes custom_rule', () => {
    expect(DEFAULT_ENABLED_SOURCES).toEqual([]);
    expect(getSourcesForCategory('custom_opds')).toEqual(['opds', 'custom_rule']);
  });

  it('imports a plain OPDS URL, OPDS 1.2 XML, and OPDS 2.0 JSON from a sourceUrl', () => {
    const urlOnly = parseCustomSourceImport('https://example.org/opds', '公开目录');
    expect(urlOnly.errors).toEqual([]);
    expect(urlOnly.opdsFeeds).toHaveLength(1);
    expect(urlOnly.opdsFeeds[0].url).toBe('https://example.org/opds');
    expect(urlOnly.opdsFeeds[0].group).toBe('公开目录');

    const xml = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Example Feed</title></feed>`;
    const fromXml = parseCustomSourceImport(xml, '公开目录', 'https://example.org/opds.xml');
    expect(fromXml.opdsFeeds[0]).toMatchObject({ name: 'Example Feed', url: 'https://example.org/opds.xml', group: '公开目录' });

    const json = JSON.stringify({ metadata: { title: 'JSON Feed' }, publications: [] });
    const fromJson = parseCustomSourceImport(json, '公开目录', 'https://example.org/opds.json');
    expect(fromJson.opdsFeeds[0]).toMatchObject({ name: 'JSON Feed', url: 'https://example.org/opds.json' });
  });

  it('imports clean declarative JSON and Legado-style aliases including POST searchUrl', () => {
    const clean = parseCustomSourceImport(JSON.stringify(cleanRule));
    expect(clean.errors).toEqual([]);
    expect(clean.ruleSources).toHaveLength(1);
    expect(clean.ruleSources[0].search.list).toBe('.item');

    const legado = parseCustomSourceImport(JSON.stringify({
      bookSourceName: 'Legado Demo',
      bookSourceUrl: 'https://example.org',
      bookSourceGroup: '导入组',
      searchUrl: 'https://example.org/s,{"method":"POST","body":"q={{key}}","headers":{"X-Test":"1"}}',
      ruleSearch: { bookList: '.item', name: '.title', author: '.author', bookUrl: 'a@href' },
      ruleBookInfo: { name: 'h1', author: '.author', tocUrl: 'a.toc@href' },
      ruleToc: { chapterList: '.chap', chapterName: '.name', chapterUrl: 'a@href', reverse: true },
      ruleContent: { content: '.content', replaceRegex: '##广告词##' },
      header: '{"X-Source":"demo"}',
    }));
    expect(legado.errors).toEqual([]);
    expect(legado.ruleSources[0]).toMatchObject({
      name: 'Legado Demo',
      baseUrl: 'https://example.org',
      group: '导入组',
      search: { method: 'POST', body: 'q={{key}}' },
    });
    expect(legado.ruleSources[0].headers).toEqual({ 'X-Source': 'demo' });
    expect(legado.ruleSources[0].content.replacePatterns?.[0].pattern).toBe('广告词');
  });

  it('rejects script directives, unsafe URLs, oversized payloads, ReDoS regex, and forbidden headers', () => {
    const script = validateCustomRuleSource({ ...cleanRule, search: { ...cleanRule.search, title: '@js:alert(1)' } });
    expect(script).toEqual({ ok: false, error: '暂不支持含脚本执行的规则，仅支持纯声明式选择器' });
    const jsTag = parseCustomSourceImport(JSON.stringify({ ...cleanRule, comment: '<js>evil()</js>' }));
    expect(jsTag.ruleSources).toEqual([]);
    expect(jsTag.errors[0]).toContain('暂不支持含脚本执行的规则');

    expect(validateCustomRuleSource({ ...cleanRule, baseUrl: 'https://user:pass@example.org' }).ok).toBe(false);
    expect(validateCustomRuleSource({ ...cleanRule, baseUrl: 'file:///tmp/x' }).ok).toBe(false);
    expect(validateCustomRuleSource({ ...cleanRule, baseUrl: 'javascript:alert(1)' }).ok).toBe(false);
    expect(parseCustomSourceImport('').errors).toEqual(['导入内容为空']);
    expect(parseCustomSourceImport('x'.repeat(MAX_CUSTOM_IMPORT_BYTES + 1)).errors).toEqual(['导入内容超过 2 MB 上限']);
    expect(parseCustomSourceImport('{not json').errors[0]).toMatch(/无法解析/);
    expect(isSafeRegexPattern('(a+)+')).toBe(false);
    expect(validateCustomRuleSource({
      ...cleanRule,
      content: { ...cleanRule.content, replacePatterns: [{ pattern: '(a+)+', replacement: '' }] },
    }).ok).toBe(false);
    expect(sanitizeHeaders({
      Host: 'evil',
      Cookie: 'a=1',
      'X-Ok': 'yes',
      'Bad\nKey': 'x',
    })).toEqual({ 'X-Ok': 'yes' });
  });

  it('mergeCustomSources applies defaultGroup and overwrite vs skip semantics', () => {
    const existingOpds: CustomOpdsFeed[] = [{ id: 'opds-1', name: 'Feed A', url: 'https://example.org/a', enabled: false }];
    const existingRules = [validatedRule({ id: 'rule-1', name: 'Rule A' })];
    const incomingOpds: CustomOpdsFeed[] = [{ id: 'opds-2', name: 'feed a', url: 'https://example.org/b', enabled: true }];
    const incomingRules = [validatedRule({ id: 'rule-2', name: 'rule a', baseUrl: 'https://example.org/mirror' })];

    const skipped = mergeCustomSources(existingOpds, existingRules, incomingOpds, incomingRules, {
      overwriteSameName: false,
      defaultGroup: '默认组',
    });
    expect(skipped.skipped).toBe(2);
    expect(skipped.opdsFeeds).toHaveLength(1);
    expect(skipped.ruleSources[0].enabled).toBe(true);

    const overwritten = mergeCustomSources(existingOpds, existingRules, incomingOpds, incomingRules, {
      overwriteSameName: true,
      defaultGroup: '默认组',
    });
    expect(overwritten.updated).toBe(2);
    expect(overwritten.opdsFeeds[0].id).toBe('opds-1');
    expect(overwritten.opdsFeeds[0].url).toBe('https://example.org/b');
    expect(overwritten.opdsFeeds[0].group).toBe('默认组');
    expect(overwritten.ruleSources[0].id).toBe('rule-1');
    expect(overwritten.ruleSources[0].baseUrl).toBe('https://example.org/mirror');
  });
});

describe('OPDS transport and remote import', () => {
  it('routes OPDS fetches through httpClient transport for Capacitor CORS safety', async () => {
    const calls: string[] = [];
    setHttpTransport({
      async fetchText(url) {
        calls.push(url);
        return `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Transport Feed</title>
          <entry><id>urn:1</id><title>Walden</title><author><name>Thoreau</name></author>
          <link rel="http://opds-spec.org/acquisition" type="application/epub+zip" href="/walden.epub"/></entry></feed>`;
      },
      async fetchBytes() { return new Uint8Array(); },
    });
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const tested = await testOpdsFeed('https://example.org/opds.xml');
    expect(tested.ok).toBe(true);
    expect(tested.title).toBe('Transport Feed');
    const books = await searchOpdsFeed(
      { id: 'feed-1', name: 'Transport Feed', url: 'https://example.org/opds.xml', enabled: true },
      { query: 'walden' },
    );
    expect(books[0].title).toBe('Walden');
    expect(calls.length).toBeGreaterThan(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('fetchCustomSourceFromUrl imports remote JSON lists and OPDS feeds', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.endsWith('/rules.json')) return htmlResponse(JSON.stringify([cleanRule]));
      if (url.endsWith('/opds.xml')) {
        return htmlResponse(`<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Remote XML</title></feed>`);
      }
      if (url.endsWith('/opds.json')) {
        return htmlResponse(JSON.stringify({ metadata: { title: 'Remote JSON' }, publications: [] }));
      }
      return htmlResponse('missing', 404);
    }));
    const rules = await fetchCustomSourceFromUrl('https://example.org/rules.json', '远程');
    expect(rules.ruleSources[0].group).toBe('远程');
    const xml = await fetchCustomSourceFromUrl('https://example.org/opds.xml');
    expect(xml.opdsFeeds[0].name).toBe('Remote XML');
    const json = await fetchCustomSourceFromUrl('https://example.org/opds.json');
    expect(json.opdsFeeds[0].name).toBe('Remote JSON');
    const bad = await fetchCustomSourceFromUrl('file:///tmp/x');
    expect(bad.errors[0]).toMatch(/无效网址/);
  });
});

describe('rule selector and custom rule pipeline', () => {
  it('supports CSS selectors, Legado shorthand, JSONPath, and fillRuleUrl', () => {
    const tree = parseHtmlTree(`<div id="main"><p class="foo">Alpha</p><p class="foo">Beta</p><a href="/x">Link</a></div>`);
    expect(querySelectorAll(tree, '#main .foo').map((n) => extractHtmlValue(n, '@text'))).toEqual(['Alpha', 'Beta']);
    expect(extractHtmlValue(tree, 'class.foo.1')).toBe('Beta');
    expect(extractHtmlValue(tree, 'tag.a.0@href')).toBe('/x');
    expect(extractHtmlValue(tree, 'id.main@text')).toContain('Alpha');
    expect(queryJsonPath({ books: [{ title: 'A' }, { title: 'B' }] }, '$.books[*].title')).toEqual(['A', 'B']);
    expect(extractJsonValue({ books: [{ title: 'A' }] }, '$.books[0].title || $.missing')).toBe('A');
    expect(fillRuleUrl('/search?q={{query}}&p={page}', 'https://example.org', 'walden trees', 2))
      .toBe('https://example.org/search?q=walden%20trees&p=2');
  });

  it('runs search -> detail/toc reverse -> sequential chapters even when one fetch fails, then hits TTL cache', async () => {
    const pages: Record<string, { status?: number; body: string }> = {
      'https://example.org/search?q=walden': {
        body: `<div class="item"><a href="/books/walden"><span class="title">Walden</span></a><span class="author">Thoreau</span></div>`,
      },
      'https://example.org/books/walden': {
        body: `<h1>Walden</h1><a class="toc" href="/books/walden/toc">目录</a>`,
      },
      'https://example.org/books/walden/toc': {
        body: `<div class="chap"><a href="/books/walden/c1"><span class="name">第一章</span></a></div>
               <div class="chap"><a href="/books/walden/c2"><span class="name">第二章</span></a></div>
               <div class="chap"><a href="/books/walden/c3"><span class="name">第三章</span></a></div>`,
      },
      'https://example.org/books/walden/c1': { body: `<div class="content"><p>正文一</p><div class="ad">广告</div></div>` },
      'https://example.org/books/walden/c2': { status: 500, body: 'fail' },
      'https://example.org/books/walden/c3': { body: `<div class="content"><p>正文三 广告词</p></div>` },
    };
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = String(input);
      const hit = pages[url];
      if (!hit) return htmlResponse('missing', 404);
      return htmlResponse(hit.body, hit.status ?? 200);
    });
    vi.stubGlobal('fetch', fetchMock);

    const rule = validatedRule();
    const books = await searchCustomRuleSource(rule, 'walden');
    expect(books).toHaveLength(1);
    expect(books[0].source).toBe('custom_rule');
    expect(books[0].customBookUrl).toBe('https://example.org/books/walden');
    expect(books[0].copyright.label).toBe('自定义规则');

    const chapters = await fetchCustomRuleChapters(books[0], rule);
    expect(chapters.map((c) => c.index)).toEqual([0, 1, 2]);
    expect(chapters.map((c) => c.title)).toEqual(['第三章', '第二章', '第一章']);
    expect(chapters[0].plainText).toContain('正文三');
    expect(chapters[0].plainText).not.toContain('广告词');
    expect(chapters[1].plainText).toBe('');
    expect(chapters[2].html).not.toContain('ad');
    expect(chapters[2].plainText).toContain('正文一');

    const tmp = mkdtempSync(path.join(tmpdir(), 'folio-custom-rule-'));
    try {
      const first = await loadBookContent(books[0], tmp, undefined, { customRuleSources: [rule] });
      expect(first.fromCache).toBe(false);
      expect(first.chapters).toHaveLength(3);
      const callsAfterFirst = fetchMock.mock.calls.length;
      const second = await loadBookContent(books[0], tmp, undefined, { customRuleSources: [rule] });
      expect(second.fromCache).toBe(true);
      expect(fetchMock.mock.calls.length).toBe(callsAfterFirst);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('health check and isomorphic boundaries', () => {
  it('probes custom OPDS and custom rules with unique sourceKey values', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes('/search?q=test')) {
        return htmlResponse(`<div class="item"><a href="/books/walden"><span class="title">Walden</span></a></div>`);
      }
      return htmlResponse('<feed></feed>');
    }));
    const rule = validatedRule({ id: 'rule-health', testQuery: 'test' });
    const results = await checkSourceHealth({
      sources: [],
      customOpdsFeeds: [{ id: 'feed-health', name: 'Feed', url: 'https://example.org/opds.xml', enabled: true }],
      customRuleSources: [rule],
    });
    expect(results.map((item) => item.sourceKey).sort()).toEqual(['custom_rule:rule-health', 'opds:feed-health']);
    expect(results.every((item) => item.state === 'ok' || item.state === 'slow')).toBe(true);
  });

  it('keeps the six isomorphic modules free of node:* imports', () => {
    const files = [
      'src/shared/customSourceParser.ts',
      'src/main/providers/ruleSelector.ts',
      'src/main/providers/customRuleProvider.ts',
      'src/main/providers/opdsProvider.ts',
      'src/main/net/httpClient.ts',
      'src/mobile/capacitorHttp.ts',
    ];
    for (const file of files) {
      const text = readFileSync(path.join(process.cwd(), file), 'utf8');
      expect(text).not.toMatch(/from ['"]node:/);
      expect(text).not.toMatch(/require\(['"]node:/);
    }
  });

  it('preserves HTTP status on fetchText failures and skips GET cache for POST', async () => {
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      if (init?.method === 'POST') return htmlResponse('posted');
      return htmlResponse('nope', 403);
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchText('https://example.org/limited', { cache: false })).rejects.toMatchObject({
      message: 'HTTP 403',
      status: 403,
    });
    await expect(fetchText('https://example.org/post', { method: 'POST', body: 'q=1', cache: true })).resolves.toBe('posted');
    await expect(fetchText('https://example.org/post', { method: 'POST', body: 'q=1', cache: true })).resolves.toBe('posted');
    expect(fetchMock.mock.calls.filter((call) => (call[1] as RequestInit | undefined)?.method === 'POST')).toHaveLength(2);
  });
});
