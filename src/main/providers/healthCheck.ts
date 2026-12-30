import type {
  BookSource,
  CustomOpdsFeed,
  CustomRuleSource,
  SourceHealthResult,
  SourceHealthState,
} from '../../shared/types';
import { ONLINE_SEARCH_SOURCES, SOURCE_META } from '../../shared/constants';
import { fillOpdsTemplate, isAllowedSourceTemplate } from '../../shared/customSourceParser';
import { fetchText, isAllowedExternalUrl } from '../net/httpClient';
import { SOURCE_TIMEOUT_MS } from './registry';
import { testCustomRuleSource } from './customRuleProvider';

// 100% 同构模块：使用 httpClient 探测，不引用任何 node:* 模块。
const SLOW_THRESHOLD_MS = 4500;
const HEALTH_MIN_TIMEOUT_MS = 12000; // Allow slow (>4.5s) sources to finish so they report 'slow' rather than aborting at 4s.
const HEALTH_CONCURRENCY = 6;

const PROBE_URLS: Partial<Record<BookSource, string>> = {
  gutenberg: 'https://www.gutenberg.org/ebooks/search.opds/?query=walden',
  standard_ebooks: 'https://standardebooks.org/ebooks?query=walden',
  loc: 'https://www.loc.gov/books/?q=book&fo=json&c=1',
  internet_archive: 'https://archive.org/advancedsearch.php?q=mediatype:texts&rows=1&output=json',
  open_library: 'https://openlibrary.org/search.json?q=book&limit=1',
  wikisource: 'https://zh.wikisource.org/w/api.php?action=query&list=search&srsearch=%E8%AF%97&srnamespace=0&srlimit=1&format=json&variant=zh-hans',
  ctext: 'https://ctext.org/',
  shuge: 'https://new.shuge.org/wp-json/wp/v2/portfolio?per_page=1&_fields=id',
  arxiv: 'https://export.arxiv.org/api/query?search_query=all:book&max_results=1',
  openstax: 'https://openstax.org/apps/cms/api/v2/pages/?type=books.Book&book_state=live&limit=1',
  open_textbook_library: 'https://open.umn.edu/opentextbooks/',
  doab: 'https://directory.doabooks.org/rest/search?query=book',
  oapen: 'https://library.oapen.org/rest/search?query=book',
  pressbooks: 'https://pressbooks.directory/opds',
  daizhige: 'https://raw.githubusercontent.com/daizhige-org/daizhigev20/data/README.md',
  chinese_poetry: 'https://raw.githubusercontent.com/chinese-poetry/chinese-poetry/master/%E8%92%99%E5%AD%A6/dizigui.json',
  free_programming_books: 'https://raw.githubusercontent.com/justjavac/free-programming-books-zh_CN/main/README.md',
};

interface ProbeJob {
  key: string;
  source: BookSource | string;
  label: string;
  timeoutMs: number;
  url: string;
  rule?: CustomRuleSource;
}

export interface CheckSourceHealthOptions {
  sources?: BookSource[];
  customOpdsFeeds?: CustomOpdsFeed[];
  customRuleSources?: CustomRuleSource[];
  googleBooksApiKey?: string;
}

function statusFromError(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const rawStatus = (err as { status?: unknown }).status;
  if (typeof rawStatus === 'number' && rawStatus >= 100 && rawStatus <= 599) return rawStatus;
  const msg = err instanceof Error ? err.message : String(err);
  const m = /HTTP (\d{3})\b/.exec(msg);
  return m ? Number(m[1]) : undefined;
}

function isTimeoutError(err: unknown, msg: string): boolean {
  if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) return true;
  return /timeout|timed out|aborted|超时/i.test(msg);
}

function sourceLabel(source: BookSource | string, fallback?: string): string {
  if (fallback && fallback.trim()) return fallback.trim();
  if (typeof source === 'string' && source in SOURCE_META) {
    return SOURCE_META[source as BookSource].nameZh;
  }
  return String(source);
}

function classifyOutcome(
  base: Pick<SourceHealthResult, 'source' | 'label'>,
  latencyMs: number,
  outcome: { ok: true } | { ok: false; status?: number; err?: unknown },
): SourceHealthResult {
  const checkedAt = new Date().toISOString();
  if (outcome.ok) {
    const state: SourceHealthState = latencyMs <= SLOW_THRESHOLD_MS ? 'ok' : 'slow';
    return {
      ...base,
      state,
      latencyMs,
      message: state === 'ok' ? '连接正常，响应迅速' : '响应较慢（超过 4.5 秒），检索时可能需要稍候',
      checkedAt,
    };
  }

  const status = outcome.status;
  if (status === 401) {
    const isGoogle = base.source === 'google_books';
    return {
      ...base,
      state: 'limited',
      latencyMs,
      message: isGoogle
        ? '需要 API Key 授权（HTTP 401），请在设置中填写个人 Google Books API Key'
        : '接口需要身份授权（HTTP 401），暂不支持匿名直连检索',
      checkedAt,
    };
  }
  if (status === 403) {
    const msg = base.source === 'doab' || base.source === 'oapen'
      ? '当前地区或网络 IP 受官方访问限制（HTTP 403），建议保持默认关闭'
      : base.source === 'google_books'
        ? '访问受限（HTTP 403），建议配置个人 Google Books API Key 后重试'
        : '访问被官方拒绝（HTTP 403）：当前网络环境或 IP 受限';
    return { ...base, state: 'limited', latencyMs, message: msg, checkedAt };
  }
  if (status === 429) {
    const msg = base.source === 'google_books'
      ? '触发公共配额限流（HTTP 429），填写个人 API Key 可缓解'
      : '请求频率受限（HTTP 429）：触发官方限流，请稍后重试';
    return { ...base, state: 'limited', latencyMs, message: msg, checkedAt };
  }
  if (status) {
    return {
      ...base,
      state: 'error',
      latencyMs,
      message: `书源服务暂时异常（HTTP ${status}），请稍后再试`,
      checkedAt,
    };
  }

  const err = outcome.err;
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (err instanceof Error && err.name === 'TimeoutError') {
    return { ...base, state: 'error', latencyMs, message: '连接超时：书源响应缓慢或当前网络不可达', checkedAt };
  }
  if (isTimeoutError(err, msg)) {
    return { ...base, state: 'error', latencyMs, message: '连接中断或超时：书源响应缓慢或网络请求被中止', checkedAt };
  }
  return {
    ...base,
    state: 'error',
    latencyMs,
    message: '网络连接失败：请检查网络连接、代理或 DNS 设置',
    checkedAt,
  };
}

export async function checkSourceHealth(
  opts: CheckSourceHealthOptions = {},
  signal?: AbortSignal,
): Promise<SourceHealthResult[]> {
  const requestedSources = Array.isArray(opts.sources) ? opts.sources : [...ONLINE_SEARCH_SOURCES];
  const seen = new Set<string>();
  const jobs: ProbeJob[] = [];

  for (const source of requestedSources) {
    if (!source || seen.has(source)) continue;
    seen.add(source);
    const label = sourceLabel(source);
    if (source === 'local') {
      jobs.push({ key: 'local', source, label, timeoutMs: 0, url: '' });
      continue;
    }
    if (source === 'opds' || source === 'custom_rule') {
      // Custom feeds/rules below represent these adapters; skip fixed probe URLs.
      continue;
    }
    let url = PROBE_URLS[source];
    if (source === 'google_books') {
      url = 'https://www.googleapis.com/books/v1/volumes?q=book&filter=free-ebooks&maxResults=1';
      const key = opts.googleBooksApiKey?.trim();
      if (key) url += `&key=${encodeURIComponent(key)}`;
    }
    if (!url) continue;
    jobs.push({
      key: source,
      source,
      label,
      timeoutMs: Math.max(SOURCE_TIMEOUT_MS[source] ?? 10000, HEALTH_MIN_TIMEOUT_MS),
      url,
    });
  }

  const feeds = (opts.customOpdsFeeds ?? []).filter((feed) =>
    feed && feed.enabled && typeof feed.url === 'string' && feed.url.trim(),
  );
  const seenFeeds = new Set<string>();
  for (const feed of feeds) {
    const id = feed.id || feed.url;
    if (seenFeeds.has(id)) continue;
    seenFeeds.add(id);
    jobs.push({
      key: `opds:${id}`,
      source: 'opds',
      label: sourceLabel('opds', feed.name || '自定义 OPDS'),
      timeoutMs: Math.max(SOURCE_TIMEOUT_MS.opds ?? 10000, HEALTH_MIN_TIMEOUT_MS),
      url: feed.url.trim(),
    });
  }

  const rules = (opts.customRuleSources ?? []).filter((rule) => rule && rule.enabled);
  const seenRules = new Set<string>();
  for (const rule of rules) {
    const id = rule.id || rule.baseUrl;
    if (!id || seenRules.has(id)) continue;
    seenRules.add(id);
    jobs.push({
      key: `custom_rule:${id}`,
      source: 'custom_rule',
      label: sourceLabel('custom_rule', rule.name || '自定义规则'),
      timeoutMs: Math.max(SOURCE_TIMEOUT_MS.custom_rule ?? 10000, HEALTH_MIN_TIMEOUT_MS),
      url: rule.baseUrl,
      rule,
    });
  }

  const results: Array<SourceHealthResult | undefined> = new Array(jobs.length).fill(undefined);
  let cursor = 0;

  async function worker(): Promise<void> {
    while (true) {
      const index = cursor++;
      if (index >= jobs.length) return;
      const job = jobs[index];
      const started = Date.now();

      if (job.source === 'local') {
        results[index] = {
          source: job.source,
          sourceKey: job.key,
          label: job.label,
          state: 'ok',
          latencyMs: 0,
          message: '本地书源无需网络连接',
          checkedAt: new Date().toISOString(),
        };
        continue;
      }

      if (job.rule) {
        try {
          const probed = await testCustomRuleSource(job.rule, signal);
          const latencyMs = probed.latencyMs || (Date.now() - started);
          if (probed.ok) {
            results[index] = {
              ...classifyOutcome({ source: job.source, label: job.label }, latencyMs, { ok: true }),
              sourceKey: job.key,
            };
          } else {
            const status = statusFromError({ message: probed.error, status: undefined }) ??
              statusFromError(new Error(probed.error ?? ''));
            results[index] = {
              ...classifyOutcome(
                { source: job.source, label: job.label },
                latencyMs,
                { ok: false, status, err: new Error(probed.error ?? '规则探测失败') },
              ),
              sourceKey: job.key,
            };
          }
        } catch (err) {
          results[index] = {
            ...classifyOutcome(
              { source: job.source, label: job.label },
              Date.now() - started,
              { ok: false, status: statusFromError(err), err },
            ),
            sourceKey: job.key,
          };
        }
        continue;
      }

      if (job.source === 'opds' && !isAllowedSourceTemplate(job.url)) {
        results[index] = {
          source: job.source, sourceKey: job.key, label: job.label, state: 'error', latencyMs: 0,
          message: '无效的 OPDS 地址，请使用固定的公网 http(s) 主机且不含凭据',
          checkedAt: new Date().toISOString(),
        };
        continue;
      }

      if (!isAllowedExternalUrl(job.url)) {
        results[index] = {
          ...classifyOutcome(
            { source: job.source, label: job.label },
            Date.now() - started,
            { ok: false, err: new Error('无效网址') },
          ),
          sourceKey: job.key,
        };
        continue;
      }

      try {
        const target = job.source === 'opds' ? fillOpdsTemplate(job.url, 'test') : job.url;
        await fetchText(target, {
          signal,
          timeoutMs: job.timeoutMs,
          cache: false,
          headers: { Accept: 'application/json, application/xml, text/xml, text/html, */*' },
        });
        results[index] = {
          ...classifyOutcome(
            { source: job.source, label: job.label },
            Date.now() - started,
            { ok: true },
          ),
          sourceKey: job.key,
        };
      } catch (err) {
        results[index] = {
          ...classifyOutcome(
            { source: job.source, label: job.label },
            Date.now() - started,
            { ok: false, status: statusFromError(err), err },
          ),
          sourceKey: job.key,
        };
      }
    }
  }

  const workerCount = Math.min(HEALTH_CONCURRENCY, jobs.length);
  if (workerCount > 0) {
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  }
  return results.filter((r): r is SourceHealthResult => Boolean(r));
}
