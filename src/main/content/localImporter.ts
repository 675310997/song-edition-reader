import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';
import type { BookRecord, ContentFormat } from '../../shared/types';
import { pickCoverAccent } from '../../shared/constants';

const SUPPORTED_EXTENSIONS = new Set(['.epub', '.pdf', '.txt', '.md']);

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  trimValues: true,
  parseTagValue: false,
});

function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function textOf(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  if (Array.isArray(value)) return textOf(value[0]);
  if (typeof value === 'object' && value !== null && '#text' in value) {
    return textOf((value as { '#text': unknown })['#text']);
  }
  return '';
}

function titleFromFilename(filePath: string): string {
  const ext = path.extname(filePath);
  const base = path.basename(filePath, ext);
  return base.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Untitled';
}

function assertInsideBooksDir(booksDir: string, targetPath: string): void {
  const parent = path.resolve(booksDir);
  const target = path.resolve(targetPath);
  const relative = path.relative(parent, target);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('Imported book path must stay inside the library books directory.');
  }
}

function formatFromExt(ext: string): ContentFormat {
  if (ext === '.epub') return 'epub';
  if (ext === '.pdf') return 'pdf';
  if (ext === '.md') return 'md';
  return 'txt';
}

interface EpubMetadata {
  title?: string;
  authors: string[];
  language?: string;
  description?: string;
}

async function readEpubMetadata(filePath: string): Promise<EpubMetadata> {
  const fallback: EpubMetadata = { authors: [] };
  try {
    const buffer = await fs.readFile(filePath);
    const zip = await JSZip.loadAsync(buffer);
    const containerXml = await zip.file('META-INF/container.xml')?.async('string');
    if (!containerXml) return fallback;

    const container = xmlParser.parse(containerXml) as {
      container?: { rootfiles?: { rootfile?: unknown } };
    };
    const rootfiles = asArray(
      container.container?.rootfiles?.rootfile as Record<string, unknown> | Record<string, unknown>[] | undefined,
    );
    const opfPath = textOf(rootfiles[0]?.['@_full-path'] ?? rootfiles[0]?.['full-path']);
    if (!opfPath) return fallback;

    const opfXml = await zip.file(opfPath)?.async('string');
    if (!opfXml) return fallback;

    const opf = xmlParser.parse(opfXml) as {
      package?: { metadata?: Record<string, unknown> };
    };
    const metadata = opf.package?.metadata ?? {};
    const title = textOf(metadata.title);
    const authors = asArray(metadata.creator as unknown).map((item) => textOf(item)).filter(Boolean);
    const language = textOf(metadata.language);
    const description = textOf(metadata.description);
    return {
      title: title || undefined,
      authors,
      language: language || undefined,
      description: description || undefined,
    };
  } catch {
    return fallback;
  }
}

export async function importLocalBookFile(filePath: string, booksDir: string): Promise<BookRecord> {
  const resolvedSource = path.resolve(filePath);
  let stat;
  try {
    stat = await fs.stat(resolvedSource);
  } catch {
    throw new Error(`Local book file does not exist: ${filePath}`);
  }
  if (!stat.isFile()) {
    throw new Error(`Local book path is not a regular file: ${filePath}`);
  }

  const ext = path.extname(resolvedSource).toLowerCase();
  if (!SUPPORTED_EXTENSIONS.has(ext)) {
    throw new Error(`Unsupported book format "${ext || '(none)'}". Use .epub, .pdf, .txt, or .md.`);
  }

  const hash = createHash('sha256')
    .update(`${resolvedSource}:${stat.size}:${stat.mtimeMs}`)
    .digest('hex')
    .slice(0, 16);
  const bookId = `local:${hash}`;
  const destDir = path.resolve(booksDir, hash);
  const destPath = path.resolve(destDir, `source${ext}`);
  assertInsideBooksDir(booksDir, destDir);
  assertInsideBooksDir(booksDir, destPath);

  await fs.mkdir(destDir, { recursive: true });
  await fs.copyFile(resolvedSource, destPath);

  const format = formatFromExt(ext);
  let title = titleFromFilename(resolvedSource);
  let authors: string[] = [];
  let language = 'und';
  let description: string | undefined;

  if (ext === '.epub') {
    const meta = await readEpubMetadata(destPath);
    if (meta.title) title = meta.title;
    authors = meta.authors;
    if (meta.language) language = meta.language;
    description = meta.description;
  }

  return {
    id: bookId,
    source: 'local',
    sourceId: hash,
    title,
    authors,
    language,
    description,
    coverAccent: pickCoverAccent(bookId),
    formats: { [format]: destPath },
    localPath: destPath,
    copyright: {
      tier: 'local_user',
      readableInApp: true,
      label: 'Local Book',
      licenseName: 'User Local File',
      attributionUrl: '',
      notice: 'Imported from your local device.',
    },
  };
}
