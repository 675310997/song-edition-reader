import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  extractHtmlValue,
  extractJsonValue,
  parseHtmlTree,
  selectHtmlNodes,
} from '../src/main/providers/ruleSelector';
import {
  fetchCustomRuleChapters,
  fetchCustomRuleDetailAndToc,
  searchCustomRuleSource,
  testCustomRuleSource,
} from '../src/main/providers/customRuleProvider';
import { decodeResponseBytes, fetchTextWithMeta, prepareRequestHeaders, setHttpTransport } from '../src/main/net/httpClient';
import { resetCustomSourceHealth, runFederatedSearch } from '../src/main/providers/registry';
import { validateCustomRuleSource } from '../src/shared/customSourceParser';
import type { CustomRuleSource, SearchStreamEvent } from '../src/shared/types';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setHttpTransport(null);
  resetCustomSourceHealth();
});

describe('Declarative Rule Engine (Legado-compatible)', () => {
  const sampleHtml = `
    <div id="list" class="librarylist">
      <ul>
        <li class="item col-6"><p class="info"><span><a href="/book/1" title="斗破苍穹">斗破苍穹</a></span><span>作者：天蚕土豆</span></p><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" data-original="/img/1.jpg" /></li>
        <li class="item col-6"><p class="info"><span><a href="/book/2" title="武动乾坤">武动乾坤</a></span><span>作者：天蚕土豆</span></p><img data-src="/img/2.jpg" /></li>
        <li class="item col-6"><p class="info"><span><a href="/book/3" title="大主宰">大主宰</a></span><span>作者：天蚕土豆</span></p><img src="/img/3.jpg" /></li>
      </ul>
      <div class="alt-box"><a href="/alt/1">备用书名</a></div>
    </div>
  `;

  it('supports chained @ selectors, Legado class/id/tag/children/text, and numeric indices', () => {
    const tree = parseHtmlTree(sampleHtml);
    const items = selectHtmlNodes(tree, 'class.librarylist@tag.li');
    expect(items).toHaveLength(3);
    expect(extractHtmlValue(items[0], 'class.info@tag.span.0@tag.a@text')).toBe('斗破苍穹');
    expect(extractHtmlValue(items[0], 'class.info@tag.span.0@tag.a@href')).toBe('/book/1');
    expect(extractHtmlValue(items[0], 'class.info@tag.span.-1@text##^作者：')).toBe('天蚕土豆');
    expect(extractHtmlValue(items[0], 'a.0@title')).toBe('斗破苍穹');
    // Real CSS class .col-6 must NOT be treated as a numeric index
    expect(selectHtmlNodes(tree, '.col-6')).toHaveLength(3);
    // Exclusion !0 and bracket slices [0:2], [-1], [!0]
    expect(selectHtmlNodes(tree, 'class.librarylist@tag.li!0')).toHaveLength(2);
    expect(selectHtmlNodes(tree, 'class.librarylist@tag.li!0:1')).toHaveLength(1);
    expect(selectHtmlNodes(tree, 'class.librarylist@tag.li[0:2]')).toHaveLength(2);
    expect(selectHtmlNodes(tree, 'class.librarylist@tag.li[-1]').map(n => extractHtmlValue(n, 'a.0@text'))).toEqual(['大主宰']);
    expect(selectHtmlNodes(tree, 'class.librarylist@tag.li[!0]')).toHaveLength(2);
    // children & text.xxx
    expect(selectHtmlNodes(tree, 'id.list@ul@children')).toHaveLength(3);
    expect(selectHtmlNodes(tree, 'text.武动乾坤').some(n => n.tag === 'a')).toBe(true);
  });

  it('supports || fallback, && combine, and %% interleave combinators', () => {
    const tree = parseHtmlTree(sampleHtml);
    expect(selectHtmlNodes(tree, '.missing||.alt-box@a')).toHaveLength(1);
    expect(extractHtmlValue(tree, '.missing@text||.alt-box@a@text')).toBe('备用书名');
    expect(extractHtmlValue(tree, 'class.librarylist@tag.li.0@a.0@text&&.alt-box@a@text')).toBe('斗破苍穹 备用书名');
    const interleaved = selectHtmlNodes(tree, 'class.librarylist@tag.li[0:2]%%.alt-box@a');
    expect(interleaved.map(n => extractHtmlValue(n, 'a.0@text||text'))).toEqual(['斗破苍穹', '备用书名', '武动乾坤']);
  });

  it('supports @css: and declarative @XPath: / leading // / relative / rules', () => {
    const tree = parseHtmlTree(sampleHtml);
    expect(selectHtmlNodes(tree, '@css:#list ul > li.col-6')).toHaveLength(3);
    const xpNodes = selectHtmlNodes(tree, "@XPath://div[@id='list']//li[position()>1]");
    expect(xpNodes).toHaveLength(2);
    expect(extractHtmlValue(xpNodes[0], '/p/span[1]/a/@href')).toBe('/book/2');
    expect(extractHtmlValue(xpNodes[0], '/p/span[1]/a/text()')).toBe('武动乾坤');
    expect(extractHtmlValue(tree, "//li[contains(@class,'col-6') and last()]//a/@title")).toBe('大主宰');
    expect(extractHtmlValue(tree, "//a[contains(text(),'武动')]/@href")).toBe('/book/2');
  });

  it('supports regex replace all, replace first (###), remove, and safe handling of invalid regex', () => {
    const tree = parseHtmlTree('<div><p>aa-bb-aa</p></div>');
    expect(extractHtmlValue(tree, 'p@text##aa##XX')).toBe('XX-bb-XX');
    expect(extractHtmlValue(tree, 'p@text##aa##XX###')).toBe('XX-bb-aa');
    expect(extractHtmlValue(tree, 'p@text##-bb')).toBe('aa-aa');
    expect(extractHtmlValue(tree, 'p@text##[unclosed')).toBe('aa-bb-aa');
  });

  it('supports cover data-original/data-src fallback when src is missing or a data-URI placeholder', () => {
    const tree = parseHtmlTree(sampleHtml);
    const items = selectHtmlNodes(tree, 'class.librarylist@tag.li');
    expect(extractHtmlValue(items[0], 'img@src')).toBe('/img/1.jpg');
    expect(extractHtmlValue(items[1], 'img@src')).toBe('/img/2.jpg');
    expect(extractHtmlValue(items[2], 'img@src')).toBe('/img/3.jpg');
  });

  it('supports JSONPath with @json: prefix and {$.field} / {{$.field}} template interpolation', () => {
    const data = { id: 42, bookId: 'b99', title: '三体（精校版）', tags: [{ name: '科幻' }, { name: '经典' }] };
    expect(extractJsonValue(data, '@json:$.title##（.*')).toBe('三体');
    expect(extractJsonValue(data, 'http://api.example.com/topic?id={$.id}')).toBe('http://api.example.com/topic?id=42');
    expect(extractJsonValue(data, 'https://api.example.com/book?bid={{$.bookId}}&v=2')).toBe('https://api.example.com/book?bid=b99&v=2');
    expect(extractJsonValue(data, '$.tags[0].name&&$.tags[1].name')).toBe('科幻 经典');
  });
});

describe('HTTP Client POST, Redirect, Header & Charset Compatibility', () => {
  it('sets default POST Content-Type for form and JSON bodies and preserves custom User-Agent case-insensitively', () => {
    const formHeaders = prepareRequestHeaders({ 'user-agent': 'CustomUA/2.0' }, 'POST', 'searchkey=test');
    expect(formHeaders['user-agent']).toBe('CustomUA/2.0');
    expect(formHeaders['User-Agent']).toBeUndefined();
    expect(formHeaders['Content-Type']).toBe('application/x-www-form-urlencoded; charset=UTF-8');

    const jsonHeaders = prepareRequestHeaders(undefined, 'POST', '{"q":"test"}');
    expect(jsonHeaders['Content-Type']).toBe('application/json; charset=UTF-8');
    expect(jsonHeaders['User-Agent']).toBeDefined();
  });

  it('preserves POST + body across 301/302 redirects, strips sensitive headers cross-origin, and returns finalUrl', async () => {
    const calls: Array<{ url: string; method?: string; body?: unknown; headers?: Record<string, string> }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method, body: init?.body, headers: init?.headers as Record<string, string> });
      if (calls.length === 1) {
        return new Response(null, { status: 301, headers: { location: 'https://moved.example.net/search.php' } });
      }
      return new Response('<p class="line"><a href="/book/9">斗破苍穹</a></p>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    }));

    const res = await fetchTextWithMeta('https://old.example.org/search.php', {
      method: 'POST',
      body: 'searchkey=%E6%96%97%E7%A0%B4',
      headers: { Authorization: 'Bearer secret', Cookie: 'sid=1', Referer: 'https://old.example.org/' },
      preservePostOnRedirect: true,
      publicOnly: true,
      cache: false,
    });

    expect(res.finalUrl).toBe('https://moved.example.net/search.php');
    expect(calls).toHaveLength(2);
    expect(calls[1].method).toBe('POST');
    expect(calls[1].body).toBe('searchkey=%E6%96%97%E7%A0%B4');
    expect(calls[1].headers?.Authorization).toBeUndefined();
    expect(calls[1].headers?.Cookie).toBeUndefined();
    expect(calls[1].headers?.Referer).toBe('https://old.example.org/');
  });

  it('blocks redirect hops to private/loopback addresses when publicOnly is true', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, {
      status: 302,
      headers: { location: 'http://127.0.0.1/secret' },
    })));
    await expect(fetchTextWithMeta('https://public.example.org/s', { publicOnly: true, cache: false }))
      .rejects.toThrow('无效网址');
  });

  it('decodes GBK/GB18030 bytes via explicit charset, Content-Type header, and HTML meta tag', () => {
    // GBK bytes for "斗破苍穹": B6 B7 C6 C6 B2 D4 F1 B7
    const gbkBytes = new Uint8Array([0xB6, 0xB7, 0xC6, 0xC6, 0xB2, 0xD4, 0xF1, 0xB7]);
    expect(decodeResponseBytes(gbkBytes, null, 'gbk')).toBe('斗破苍穹');
    expect(decodeResponseBytes(gbkBytes, 'text/html; charset=gb2312')).toBe('斗破苍穹');

    const metaPrefix = new TextEncoder().encode('<html><head><meta charset="gbk"></head><body>');
    const metaSuffix = new TextEncoder().encode('</body></html>');
    const combined = new Uint8Array(metaPrefix.length + gbkBytes.length + metaSuffix.length);
    combined.set(metaPrefix, 0);
    combined.set(gbkBytes, metaPrefix.length);
    combined.set(metaSuffix, metaPrefix.length + gbkBytes.length);
    expect(decodeResponseBytes(combined, 'text/html')).toContain('斗破苍穹');
  });

  it('preserves charset option in customSourceParser searchUrl JSON', () => {
    const parsed = validateCustomRuleSource({
      bookSourceName: 'GBK源',
      bookSourceUrl: 'https://gbk.example.org',
      searchUrl: '/search.php,{"method":"POST","body":"key={{key}}","charset":"gbk"}',
      ruleSearch: { bookList: '.item', name: 'a@text', bookUrl: 'a@href' },
      ruleToc: { chapterList: 'li', chapterName: 'a@text', chapterUrl: 'a@href', nextTocUrl: 'a.next@href' },
      ruleContent: { content: '#content@html', nextContentUrl: 'a.next-page@href' },
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.rule.search.charset).toBe('gbk');
      expect(parsed.rule.toc.nextTocUrl).toBe('a.next@href');
      expect(parsed.rule.content.nextContentUrl).toBe('a.next-page@href');
    }
  });
});

describe('Custom Rule Provider, Pagination & Multi-Source Scheduler', () => {
  const baseRule: CustomRuleSource = {
    id: 'rule-compat-1',
    name: '兼容测试源',
    baseUrl: 'https://novel.example.org',
    enabled: true,
    search: {
      url: '/search?q={{key}}',
      list: 'class.librarylist@tag.li',
      title: 'class.info@tag.span.0@tag.a@text',
      bookUrl: 'class.info@tag.span.0@tag.a@href##$##,{\'webView\': true}',
      author: 'class.info@tag.span.1@text##^作者：',
      cover: 'img@src',
    },
    toc: {
      list: 'id.chapters@tag.a',
      title: 'text',
      url: 'href',
      nextTocUrl: 'a.next-toc@href',
    },
    content: {
      body: '#chapter-body@html',
      nextContentUrl: 'a.next-part@href',
    },
  };

  it('resolves relative URLs against redirected finalUrl, strips webView suffix, and follows nextTocUrl/nextContentUrl', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === 'https://novel.example.org/search?q=%E6%96%97%E7%A0%B4') {
        return new Response(null, { status: 302, headers: { location: 'https://mirror.example.net/search?q=%E6%96%97%E7%A0%B4' } });
      }
      if (url === 'https://mirror.example.net/search?q=%E6%96%97%E7%A0%B4') {
        return new Response(
          '<div class="librarylist"><ul><li><p class="info"><span><a href="/b/1">斗破苍穹</a></span><span>作者：天蚕土豆</span></p><img data-src="/c/1.jpg"/></li></ul></div>',
        );
      }
      if (url === 'https://mirror.example.net/b/1') {
        return new Response('<div id="chapters"><a href="/ch/1">第一章</a></div><a class="next-toc" href="/b/1?p=2">下一页</a>');
      }
      if (url === 'https://mirror.example.net/b/1?p=2') {
        return new Response('<div id="chapters"><a href="/ch/2">第二章</a></div>');
      }
      if (url === 'https://mirror.example.net/ch/1') {
        return new Response('<div id="chapter-body"><p>第一段内容。</p></div><a class="next-part" href="/ch/1_2">下页</a>');
      }
      if (url === 'https://mirror.example.net/ch/1_2') {
        return new Response('<div id="chapter-body"><p>第二段内容。</p></div>');
      }
      if (url === 'https://mirror.example.net/ch/2') {
        return new Response('<div id="chapter-body"><p>第二章正文。</p></div>');
      }
      return new Response('Not Found', { status: 404 });
    }));

    const books = await searchCustomRuleSource(baseRule, '斗破');
    expect(books).toHaveLength(1);
    expect(books[0].customBookUrl).toBe('https://mirror.example.net/b/1');
    expect(books[0].coverUrl).toBe('https://mirror.example.net/c/1.jpg');

    const { chapters: toc } = await fetchCustomRuleDetailAndToc(books[0], baseRule);
    expect(toc.map(c => c.title)).toEqual(['第一章', '第二章']);

    const chapters = await fetchCustomRuleChapters(books[0], baseRule);
    expect(chapters).toHaveLength(2);
    expect(chapters[0].plainText).toContain('第一段内容');
    expect(chapters[0].plainText).toContain('第二段内容');
  });

  it('testCustomRuleSource distinguishes reachable 0-book mismatch from reachable with results', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html><body>空页面</body></html>')));
    const res = await testCustomRuleSource(baseRule);
    expect(res.ok).toBe(false);
    expect(res.itemCount).toBe(0);
    expect(res.error).toContain('未匹配');
  });

  it('emits per-source sourceKey so one failing custom source does not overwrite a succeeding source status', async () => {
    const okRule: CustomRuleSource = { ...baseRule, id: 'ok-1', name: '好源', baseUrl: 'https://good.example.org' };
    const badRule: CustomRuleSource = { ...baseRule, id: 'bad-1', name: '坏源', baseUrl: 'https://bad.example.org' };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('good.example.org')) {
        return new Response('<div class="librarylist"><ul><li><p class="info"><span><a href="/b/1">斗破苍穹</a></span></p></li></ul></div>');
      }
      return new Response('Forbidden', { status: 403 });
    }));
    const events: SearchStreamEvent[] = [];
    await runFederatedSearch('per-source', {
      query: '斗破',
      sources: ['custom_rule'],
      customRuleSources: [okRule, badRule],
    }, e => events.push(e));
    const keys = new Set(events.map(e => e.status.sourceKey));
    expect(keys.has('custom_rule:ok-1') || keys.has('custom_rule:bad-1')).toBe(true);
    expect(events.at(-1)?.done).toBe(true);
    expect(events.at(-1)?.merged).toHaveLength(1);
  });
});


import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { extractHtmlContent } from '../src/main/providers/ruleSelector';
import { fetchCustomRuleOneChapter } from '../src/main/providers/customRuleProvider';
import { downloadAllBookChapters, loadBookChapter, loadBookContent } from '../src/main/content/bookLoader';
import type { BookRecord } from '../src/shared/types';

describe('Unlimited Full TOC, On-Demand Chapter Loading & Full-Length Chapters', () => {
  const makeBook = (id: string, ruleId: string, url: string): BookRecord => ({
    id,
    source: 'custom_rule',
    sourceId: id,
    title: '长篇测试小说',
    authors: ['测试作者'],
    language: 'zh',
    coverAccent: '#8C2E26',
    formats: { html: url },
    customSourceId: ruleId,
    customBookUrl: url,
    copyright: {
      tier: 'open_access',
      readableInApp: true,
      label: '自定义规则',
      licenseName: '测试源',
      attributionUrl: url,
      notice: 'test',
    },
  });

  it('preserves 100% of a 500-chapter TOC (no 40-chapter cap), loads chapter 350 on demand, and downloads full book', async () => {
    const totalChapters = 500;
    const tocHtml = '<div id="toc">' + Array.from({ length: totalChapters }, (_, i) =>
      `<a href="/ch/${i}">第${i + 1}章</a>`,
    ).join('') + '</div>';

    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === 'https://longbook.example.org/book/1') return new Response(tocHtml);
      const m = /\/ch\/(\d+)$/.exec(url);
      if (m) {
        const idx = Number(m[1]);
        return new Response(`<div class="content"><p>这是第${idx + 1}章的正文第一段。</p><p>这是第${idx + 1}章的正文第二段。</p></div>`);
      }
      return new Response('Not Found', { status: 404 });
    }));

    const rule: CustomRuleSource = {
      id: 'rule-long-500',
      name: '长篇源',
      baseUrl: 'https://longbook.example.org',
      enabled: true,
      search: { url: '/s?q={{key}}', list: '.item', title: 'a@text', bookUrl: 'a@href' },
      toc: { list: '#toc a', title: 'text', url: 'href' },
      content: { body: '.content@p@textNodes' },
    };
    const book = makeBook('custom_rule:long:1', rule.id, 'https://longbook.example.org/book/1');
    const dir = mkdtempSync(path.join(tmpdir(), 'song-longbook-'));
    try {
      // Initial open preserves all 500 chapters in TOC while fast-loading only the initial batch
      const loaded = await loadBookContent(book, dir, undefined, { customRuleSources: [rule] });
      expect(loaded.chapters).toHaveLength(500);
      expect(loaded.chapters[0].loaded).toBe(true);
      expect(loaded.chapters[0].plainText).toContain('正文第一段');
      expect(loaded.chapters[0].plainText).toContain('正文第二段');
      expect(loaded.chapters[350].loaded).toBe(false);
      expect(loaded.chapters[350].sourceUrl).toBe('https://longbook.example.org/ch/350');

      // On-demand jump to chapter 350 loads full text and caches it to disk
      const ch350 = await loadBookChapter(book, 350, dir, undefined, { customRuleSources: [rule] });
      expect(ch350.loaded).toBe(true);
      expect(ch350.plainText).toContain('这是第351章的正文第一段');
      expect(ch350.plainText).toContain('这是第351章的正文第二段');

      // Verify chapter 350 persisted in cached content.json
      const fromCache = await loadBookContent(book, dir, undefined, { customRuleSources: [rule] });
      expect(fromCache.chapters[350].loaded).toBe(true);
      expect(fromCache.chapters[350].plainText).toContain('第351章');

      // Full-book download fetches a smaller 15-chapter book completely with progress events
      const smallRule: CustomRuleSource = { ...rule, id: 'rule-small-15' };
      const smallToc = '<div id="toc">' + Array.from({ length: 15 }, (_, i) => `<a href="/ch/${i}">第${i + 1}章</a>`).join('') + '</div>';
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (url === 'https://longbook.example.org/book/small') return new Response(smallToc);
        const m = /\/ch\/(\d+)$/.exec(url);
        if (m) return new Response(`<div class="content"><p>全本缓存第${Number(m[1]) + 1}章内容。</p></div>`);
        return new Response('Not Found', { status: 404 });
      }));
      const smallBook = makeBook('custom_rule:small:1', smallRule.id, 'https://longbook.example.org/book/small');
      const progressEvents: number[] = [];
      const full = await downloadAllBookChapters(smallBook, dir, undefined, {
        customRuleSources: [smallRule],
        onDownloadProgress: (ev) => progressEvents.push(ev.loaded),
      });
      expect(full.chapters).toHaveLength(15);
      expect(full.chapters.every((c) => c.loaded === true && c.plainText.includes('全本缓存'))).toBe(true);
      expect(progressEvents.at(-1)).toBe(15);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('extracts >15,000-char multi-paragraph @textNodes chapters without truncating to first paragraph, and follows heuristic 下一页 subpages', async () => {
    // 1. Multi-paragraph >15,000-char single page with @textNodes
    const longParagraph = '萧炎站在测验魔石碑前，感受着体内斗之气的流动，心中思绪万千。'.repeat(10); // ~300 chars
    const fiftyParagraphs = Array.from({ length: 60 }, (_, i) => `<p>第${i + 1}段：${longParagraph}</p>`).join('');
    const tree = parseHtmlTree(`<div class="content">${fiftyParagraphs}</div>`);
    const extracted = extractHtmlContent(tree, 'class.content@p@textNodes');
    expect(extracted.length).toBeGreaterThan(15000);
    expect(extracted).toContain('第1段：');
    expect(extracted).toContain('第60段：');

    // 2. Multi-page chapter via heuristic 下一页 (without nextContentUrl set) stops before next chapter URL
    const p1 = '第一页正文内容。'.repeat(200);
    const p2 = '第二页正文内容。'.repeat(200);
    const p3 = '第三页正文内容。'.repeat(200);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === 'https://pages.example.org/ch/100.html') {
        return new Response(`<div id="nr"><p>${p1}</p></div><a href="/ch/100_2.html">下一页</a>`);
      }
      if (url === 'https://pages.example.org/ch/100_2.html') {
        return new Response(`<div id="nr"><p>${p2}</p></div><a href="/ch/100_3.html">下一页</a>`);
      }
      if (url === 'https://pages.example.org/ch/100_3.html') {
        return new Response(`<div id="nr"><p>${p3}</p></div><a href="/ch/101.html">下一页</a>`);
      }
      return new Response('Should not fetch next chapter', { status: 500 });
    }));

    const rule: CustomRuleSource = {
      id: 'rule-multipage',
      name: '分页源',
      baseUrl: 'https://pages.example.org',
      enabled: true,
      search: { url: '/s?q={{key}}', list: '.item', title: 'a@text', bookUrl: 'a@href' },
      toc: { list: 'a', title: 'text', url: 'href' },
      content: { body: '#nr@p@text' },
    };
    const ch = await fetchCustomRuleOneChapter(
      'https://pages.example.org/ch/100.html',
      '第一百章',
      99,
      rule,
      { nextChapterUrl: 'https://pages.example.org/ch/101.html' },
    );
    expect(ch.plainText).toContain('第一页正文内容');
    expect(ch.plainText).toContain('第二页正文内容');
    expect(ch.plainText).toContain('第三页正文内容');
    expect(ch.plainText.length).toBeGreaterThan(4500);
  });

  it('loads and downloads a 250-chapter novel (>600,000 chars) completely past 100k words, recovering from transient HTTP 429', async () => {
    const TOTAL = 250;
    const para = '大奉京城风云再起，许七安提刀立于长街之上，目光如炬，静待黎明破晓。'.repeat(85); // ~2475 chars/chapter -> >618,000 chars total
    const tocLinks = Array.from({ length: TOTAL }, (_, i) => `<li><a href="/ch/${i + 1}.html">第${i + 1}章</a></li>`).join('');
    const seenAttempts = new Map<number, number>();

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/book/big')) {
        return new Response(`<ul class="toc">${tocLinks}</ul>`, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
      }
      const m = /\/ch\/(\d+)\.html$/.exec(url);
      if (m) {
        const n = Number(m[1]);
        const prev = seenAttempts.get(n) ?? 0;
        seenAttempts.set(n, prev + 1);
        if (n >= 40 && n <= 44 && prev === 0) {
          return new Response('Too Many Requests', { status: 429 });
        }
        return new Response(`<div id="content"><p>第${n}章正文：</p><p>${para}</p></div>`, {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }
      return new Response('Not Found', { status: 404 });
    }));

    const rule: CustomRuleSource = {
      id: 'rule-big-600k',
      name: '大书全本测试源',
      baseUrl: 'https://big.example.org',
      enabled: true,
      search: { url: '/s?q={{key}}', list: '.item', title: 'a@text', bookUrl: 'a@href' },
      toc: { list: '.toc li', title: 'a@text', url: 'a@href' },
      content: { body: '#content@p@text' },
    };

    const book = makeBook('custom_rule:rule-big-600k:big', rule.id, 'https://big.example.org/book/big');
    const tmpDir = mkdtempSync(path.join(tmpdir(), 'song-big-book-'));
    try {
      const downloaded = await downloadAllBookChapters(book, tmpDir, undefined, {
        customRuleSources: [rule],
        batchDelayMs: 0,
      });
      expect(downloaded.chapters).toHaveLength(TOTAL);
      expect(downloaded.chapters.every((c) => c.loaded !== false)).toBe(true);
      expect(downloaded.totalWords).toBeGreaterThan(600_000);
      expect(downloaded.chapters[41].plainText).toContain('第42章正文');
      expect(downloaded.chapters[TOTAL - 1].plainText).toContain(`第${TOTAL}章正文`);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
