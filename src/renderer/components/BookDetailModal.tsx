import React, { useEffect, useState } from 'react';
import { BookOpen, Clock, FileText, Plus, Trash2, X } from 'lucide-react';
import { getBookFormatLabel } from '../lib/api';
import { useAppStore } from '../store/useAppStore';
import { BookCover } from './BookCover';

const PRESET_TAGS = ['文学经典', '历史', '哲学', '技术', '随笔', '小说', '诗词'];

export const BookDetailModal: React.FC = () => {
  const {
    selectedBook: selected,
    closeBookDetail,
    settings,
    libraryMap,
    openBook,
    toggleShelf,
    removeFromShelf,
    updateBookMeta,
    customOpdsNameMap,
    customRuleNameMap,
  } = useAppStore();
  const { locale } = settings;

  const [tagDraft, setTagDraft] = useState('');
  useEffect(() => { setTagDraft(''); }, [selected?.id]);

  useEffect(() => {
    if (!selected) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeBookDetail();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [selected, closeBookDetail]);

  if (!selected) return null;

  const zh = locale === 'zh';
  const liveBook = libraryMap.get(selected.id)?.book ?? selected;
  const entry = libraryMap.get(liveBook.id);
  const percent = entry?.progress?.percent ?? 0;
  const isFinished = Boolean(entry?.finished) || percent >= 98;
  const minutes = Math.round(entry?.minutesRead ?? 0);
  const tags = liveBook.subjects ?? [];
  const formatLabel = getBookFormatLabel(liveBook);
  const hasProgress = percent > 0 || Boolean(entry?.lastOpenedAt) || minutes > 0;
  const isCustomSource = liveBook.source === 'opds' || liveBook.source === 'custom_rule';
  const customSourceName = liveBook.source === 'opds'
    ? (liveBook.opdsFeedId ? customOpdsNameMap.get(liveBook.opdsFeedId) : undefined) || liveBook.copyright?.licenseName || 'OPDS'
    : (liveBook.customSourceId ? customRuleNameMap.get(liveBook.customSourceId) : undefined) || liveBook.copyright?.licenseName || (zh ? '规则' : 'Rule');

  const cleanDescription = (liveBook.description ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const addTag = (raw: string) => {
    const tag = raw.trim().slice(0, 24);
    if (!tag) return;
    const next = tags.includes(tag) ? tags : [...tags, tag];
    setTagDraft('');
    void updateBookMeta(liveBook.id, { subjects: next });
  };

  const removeTag = (tag: string) => {
    void updateBookMeta(liveBook.id, { subjects: tags.filter(t => t !== tag) });
  };

  return (
    <div
      data-testid="book-detail-modal"
      className="fixed inset-0 z-[60] flex items-end md:items-center justify-center p-0 md:p-6"
      style={{ backgroundColor: 'var(--folio-backdrop)', backdropFilter: 'blur(4px)' }}
      onClick={closeBookDetail}
      role="dialog"
      aria-modal="true"
      aria-label={liveBook.title}
    >
      <div
        className="relative w-full max-w-xl max-h-[88dvh] overflow-y-auto overflow-x-hidden overscroll-contain rounded-t-2xl md:rounded-xl animate-folio-modal-in bg-[var(--folio-surface)] text-[var(--folio-ink)] shadow-[var(--folio-shadow-lg)] border border-[var(--folio-border)] pb-[env(safe-area-inset-bottom)]"
        onClick={e => e.stopPropagation()}
      >
        <div aria-hidden className="md:hidden mx-auto mt-2.5 h-1 w-9 rounded-full bg-[var(--folio-border-strong)]" />
        <button
          type="button"
          data-testid="book-detail-close"
          onClick={closeBookDetail}
          aria-label={zh ? '关闭' : 'Close'}
          className="absolute top-3 right-3 z-10 size-9 rounded-full flex items-center justify-center cursor-pointer bg-[var(--folio-elevated)] text-[var(--folio-muted)] hover:text-[var(--folio-ink)]"
        >
          <X size={16} />
        </button>

        {/* Header */}
        <div className="p-4 pt-5 md:p-6 flex items-start gap-4 md:gap-5 bg-[var(--folio-bg)] border-b border-[var(--folio-border)]">
          <div className="w-[88px] md:w-[116px] shrink-0">
            <BookCover book={liveBook} />
          </div>
          <div className="flex-1 min-w-0 pr-8">
            <div className="flex flex-wrap items-center gap-1.5 mb-2 text-[11px] text-[var(--folio-muted)] min-w-0">
              {isCustomSource ? (
                <span data-testid="book-detail-source" className="max-w-full truncate px-2 py-0.5 rounded-full bg-[var(--folio-accent-soft)] text-[var(--folio-accent)] border border-[var(--folio-accent)]/20">
                  {customSourceName}
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-full bg-[var(--folio-elevated)] border border-[var(--folio-border)]">{formatLabel}</span>
              )}
              {liveBook.language && liveBook.language !== 'und' && (
                <span className="px-1.5 uppercase tracking-wider text-[10px]">{liveBook.language.slice(0, 2)}</span>
              )}
            </div>
            <h2 className="font-folio-serif font-semibold text-[18px] md:text-[24px] leading-[1.32] break-words text-[var(--folio-ink)]">
              {liveBook.title}
            </h2>
            <p className="text-[12px] md:text-[13px] text-[var(--folio-muted)] mt-1.5 break-words">
              {liveBook.authors.length > 0 ? liveBook.authors.join(' · ') : (zh ? '佚名 / 未标注作者' : 'Unknown Author')}
            </p>

            {(!isCustomSource || entry) && (
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[var(--folio-muted)] tabular-nums">
                <span>{zh ? `进度 ${isFinished ? '100%' : `${Math.round(percent)}%`}` : `Progress ${Math.round(percent)}%`}</span>
                <span className="inline-flex items-center gap-1">
                  <Clock size={12} />
                  {minutes > 0 ? (zh ? `已读 ${minutes} 分钟` : `${minutes} min read`) : (zh ? '未开始' : 'Not started')}
                </span>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="book-detail-read-btn"
                onClick={() => void openBook(liveBook)}
                className="h-10 px-5 rounded-full inline-flex items-center justify-center gap-2 text-[13px] font-medium bg-[#B5322A] text-[#FAF7F0] hover:bg-[#98271F] shadow-[var(--folio-shadow-sm)] cursor-pointer transition-colors"
              >
                <BookOpen size={15} />
                {zh ? (hasProgress ? '继续阅读' : '开始阅读') : (hasProgress ? 'Continue' : 'Start reading')}
              </button>
              {isCustomSource && (
                <button
                  type="button"
                  data-testid="book-detail-shelf-btn"
                  onClick={() => { if (entry) void removeFromShelf(liveBook.id); else void toggleShelf(liveBook); }}
                  className={`h-10 px-4 rounded-full inline-flex items-center justify-center gap-1.5 text-[13px] border cursor-pointer transition-colors ${
                    entry
                      ? 'border-[var(--folio-border-strong)] text-[var(--folio-ink-soft)] hover:text-[var(--folio-danger)] hover:border-[var(--folio-danger)]'
                      : 'border-[var(--folio-accent)]/40 bg-[var(--folio-surface)] text-[var(--folio-accent)] hover:bg-[var(--folio-accent-soft)]'
                  }`}
                >
                  {entry
                    ? <><Trash2 size={13} />{zh ? '从书架移除' : 'Remove from shelf'}</>
                    : <><Plus size={14} />{zh ? '加入书架' : 'Add to shelf'}</>}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="p-4 md:p-6 space-y-5">
          {/* Tag Editor — only for books saved on the shelf */}
          {(!isCustomSource || Boolean(entry)) && (
          <section data-testid="book-tag-editor" className="min-w-0">
            <h3 className="text-[13px] font-semibold text-[var(--folio-ink)] mb-2.5 font-folio-serif">
              {zh ? '书籍标签' : 'Tags'}
            </h3>

            <div className="flex flex-wrap gap-1.5 min-h-8">
              {tags.length === 0 && (
                <span className="text-[12px] text-[var(--folio-muted)] py-1">{zh ? '暂未添加标签' : 'No tags yet'}</span>
              )}
              {tags.map(tag => (
                <span
                  key={tag}
                  className="max-w-full inline-flex items-center gap-1 pl-2.5 pr-1 h-7 rounded-full text-[12px] bg-[var(--folio-accent-soft)] text-[var(--folio-accent)] border border-[var(--folio-accent)]/20"
                >
                  <span className="truncate max-w-[180px]">{tag}</span>
                  <button
                    type="button"
                    aria-label={`移除标签 ${tag}`}
                    title={`移除 ${tag}`}
                    onClick={() => removeTag(tag)}
                    className="size-5 rounded-full inline-flex items-center justify-center hover:bg-[var(--folio-accent)]/15 cursor-pointer shrink-0"
                  >
                    <X size={11} strokeWidth={2.2} />
                  </button>
                </span>
              ))}
            </div>

            {/* Quick preset tags */}
            <div className="mt-3 flex flex-wrap gap-1.5">
              {PRESET_TAGS.map(preset => {
                const active = tags.includes(preset);
                return (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={active}
                    onClick={() => { if (!active) addTag(preset); }}
                    className={`h-7 px-2.5 rounded-full text-[11px] cursor-pointer border transition-colors ${
                      active
                        ? 'border-[var(--folio-accent)]/45 text-[var(--folio-accent)] bg-[var(--folio-accent-soft)]'
                        : 'border-[var(--folio-border)] bg-[var(--folio-bg)] text-[var(--folio-muted)] hover:border-[var(--folio-border-strong)] hover:text-[var(--folio-ink)]'
                    }`}
                  >
                    {active ? preset : `+ ${preset}`}
                  </button>
                );
              })}
            </div>

            <form
              className="mt-3 flex items-center gap-2"
              onSubmit={e => {
                e.preventDefault();
                addTag(tagDraft);
              }}
            >
              <input
                type="text"
                data-testid="book-tag-input"
                value={tagDraft}
                maxLength={24}
                onChange={e => setTagDraft(e.target.value)}
                placeholder={zh ? '输入自定义标签…' : 'Add a custom tag…'}
                aria-label={zh ? '自定义标签' : 'Custom tag'}
                className="flex-1 min-w-0 h-9 rounded-full bg-[var(--folio-bg)] border border-[var(--folio-border-strong)] focus:border-[var(--folio-accent)] outline-none px-3.5 text-[12px] max-md:text-[16px] text-[var(--folio-ink)] placeholder:text-[var(--folio-muted)]"
              />
              <button
                type="submit"
                data-testid="book-tag-add-btn"
                disabled={!tagDraft.trim()}
                className="shrink-0 h-9 px-4 rounded-full text-[12px] font-medium border border-[var(--folio-border-strong)] text-[var(--folio-accent)] hover:bg-[var(--folio-accent-soft)] disabled:opacity-40 cursor-pointer inline-flex items-center gap-1"
              >
                <Plus size={13} />{zh ? '添加' : 'Add'}
              </button>
            </form>
          </section>
          )}

          {/* Synopsis */}
          {cleanDescription && (
            <section>
              <h3 className="text-[12px] font-semibold text-[var(--folio-muted)] mb-2 flex items-center gap-1.5">
                <FileText size={12} />{zh ? '内容提要' : 'Synopsis'}
              </h3>
              <p className="font-folio-serif text-[14px] leading-[1.8] text-[var(--folio-ink-soft)] whitespace-pre-line break-words">
                {cleanDescription}
              </p>
            </section>
          )}

          {/* Remove from shelf */}
          {entry && !isCustomSource && (
            <div className="pt-2 border-t border-[var(--folio-border)] flex justify-end">
              <button
                type="button"
                data-testid="book-remove-btn"
                onClick={() => {
                  closeBookDetail();
                  void removeFromShelf(liveBook.id);
                }}
                className="h-9 px-3 rounded-full text-[12px] text-[var(--folio-muted)] hover:text-[var(--folio-danger)] hover:bg-[var(--folio-danger-soft)] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Trash2 size={13} />{zh ? '从书架移除' : 'Remove from shelf'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
