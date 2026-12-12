import type { DownloadReport } from '@/shared/types/download';

/** Every chapter that TTC lists is in the files. */
export const isComplete = (report: DownloadReport) => report.missing.length === 0 && report.stopped === null;
