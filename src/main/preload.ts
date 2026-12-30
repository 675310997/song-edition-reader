import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import { IPC_CHANNELS as C, type FolioApi } from '../shared/ipc';
import type { BookLoadProgressEvent, CustomSourceImportProgressEvent, SearchStreamEvent } from '../shared/types';

const api: FolioApi = {
  searchStart: q => ipcRenderer.invoke(C.SEARCH_START, q),
  searchCancel: id => ipcRenderer.invoke(C.SEARCH_CANCEL, id),
  onSearchChunk(cb) {
    const listener = (_: IpcRendererEvent, event: SearchStreamEvent) => cb(event);
    ipcRenderer.on(C.SEARCH_CHUNK, listener);
    return () => { ipcRenderer.removeListener(C.SEARCH_CHUNK, listener); };
  },
  getCuratedCatalog: () => ipcRenderer.invoke(C.CATALOG_GET),
  loadBook: book => ipcRenderer.invoke(C.BOOK_LOAD, book),
  loadBookChapter: (book, chapterIndex) => ipcRenderer.invoke(C.BOOK_LOAD_CHAPTER, book, chapterIndex),
  downloadAllChapters: book => ipcRenderer.invoke(C.BOOK_DOWNLOAD_ALL, book),
  cancelDownloadAll: bookId => ipcRenderer.invoke(C.BOOK_DOWNLOAD_ALL_CANCEL, bookId),
  onBookDownloadProgress: cb => {
    const listener = (_: unknown, event: Parameters<typeof cb>[0]) => cb(event);
    ipcRenderer.on(C.BOOK_DOWNLOAD_PROGRESS, listener);
    return () => { ipcRenderer.removeListener(C.BOOK_DOWNLOAD_PROGRESS, listener); };
  },
  onBookLoadProgress(cb) {
    const listener = (_: IpcRendererEvent, event: BookLoadProgressEvent) => cb(event);
    ipcRenderer.on(C.BOOK_LOAD_PROGRESS, listener);
    return () => { ipcRenderer.removeListener(C.BOOK_LOAD_PROGRESS, listener); };
  },
  cacheGetStats: () => ipcRenderer.invoke(C.CACHE_STATS),
  cacheClear: () => ipcRenderer.invoke(C.CACHE_CLEAR),
  cacheRunCleanup: () => ipcRenderer.invoke(C.CACHE_CLEANUP),
  opdsTestFeed: url => ipcRenderer.invoke(C.OPDS_TEST, url),
  testCustomRule: rule => ipcRenderer.invoke(C.CUSTOM_RULE_TEST, rule),
  fetchCustomSourceUrl: (url, opts) => ipcRenderer.invoke(C.CUSTOM_SOURCE_FETCH_URL, url, opts),
  cancelCustomSourceFetch: jobId => ipcRenderer.invoke(C.CUSTOM_SOURCE_FETCH_URL_CANCEL, jobId),
  onCustomSourceImportProgress(cb) {
    const listener = (_: IpcRendererEvent, event: CustomSourceImportProgressEvent) => cb(event);
    ipcRenderer.on(C.CUSTOM_SOURCE_IMPORT_PROGRESS, listener);
    return () => { ipcRenderer.removeListener(C.CUSTOM_SOURCE_IMPORT_PROGRESS, listener); };
  },
  pickCustomSourceJsonFile: () => ipcRenderer.invoke(C.CUSTOM_SOURCE_PICK_JSON),
  checkSourceHealth: sources => ipcRenderer.invoke(C.SOURCES_HEALTH_CHECK, sources),
  readPdfBytes: id => ipcRenderer.invoke(C.BOOK_READ_PDF, id),
  libraryList: () => ipcRenderer.invoke(C.LIBRARY_LIST),
  libraryAdd: (book, download) => ipcRenderer.invoke(C.LIBRARY_ADD, book, download),
  libraryRemove: id => ipcRenderer.invoke(C.LIBRARY_REMOVE, id),
  libraryUpdate: (bookId, patch) => ipcRenderer.invoke(C.LIBRARY_UPDATE, bookId, patch),
  restoreBundledBooks: () => ipcRenderer.invoke(C.LIBRARY_RESTORE_SAMPLES),
  progressSave: p => ipcRenderer.invoke(C.PROGRESS_SAVE, p),
  annotationsList: id => ipcRenderer.invoke(C.ANNOTATIONS_LIST, id),
  annotationSave: note => ipcRenderer.invoke(C.ANNOTATION_SAVE, note),
  annotationDelete: id => ipcRenderer.invoke(C.ANNOTATION_DELETE, id),
  annotationsExportMarkdown: id => ipcRenderer.invoke(C.ANNOTATIONS_EXPORT_MD, id),
  settingsGet: () => ipcRenderer.invoke(C.SETTINGS_GET),
  settingsUpdate: patch => ipcRenderer.invoke(C.SETTINGS_UPDATE, patch),
  importLocalBooks: () => ipcRenderer.invoke(C.LOCAL_IMPORT_DIALOG),
  importLocalPaths: paths => ipcRenderer.invoke(C.LOCAL_IMPORT_PATHS, paths),
  getPathForFile: file => webUtils.getPathForFile(file),
  openExternal: url => ipcRenderer.invoke(C.OPEN_EXTERNAL, url),
  windowControl: action => ipcRenderer.invoke(C.WINDOW_CONTROL, action),
  getStats: () => ipcRenderer.invoke(C.STATS_GET),
  getAppMeta: () => ipcRenderer.invoke(C.APP_META),
};
contextBridge.exposeInMainWorld('folio', api);
