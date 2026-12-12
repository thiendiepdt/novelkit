// ─── Download All Types (shared with DownloadQueueContext) ──

export interface DownloadAllOptions {
  /** Username of the TTC account that queued the job; the job always runs on it. */
  account?: string;
  book_id: number;
  book_title: string;
  save_dir: string;
  mode: 'single' | 'chunked' | 'split';
  chunk_size?: number;
  delay_ms?: number;
  threads?: number;
}

export interface DownloadAllProgressEvent {
  current: number;
  total: number;
  current_title: string;
  success: number;
  failed: number;
  status: 'idle' | 'fetching_list' | 'downloading' | 'done' | 'error';
  /** Set while it waits for TTC. */
  message?: string;
}

/** A chapter that is not in the saved files. */
export interface MissingChapter {
  chapterNumber: number;
  title: string;
  reason: string;
}

/** What a download ended with (Rust `ttc::download`). */
export interface DownloadReport {
  total: number;
  success: number;
  missing: MissingChapter[];
  /** How often TTC pushed back, by reason, also where a later try worked. */
  setbacks: Record<string, number>;
  /** Why it ended before the last chapter was tried. */
  stopped: string | null;
  /** Numbers that TTC's own list skips. */
  absent: number[];
}
