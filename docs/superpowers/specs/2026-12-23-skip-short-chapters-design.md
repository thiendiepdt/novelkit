# Skip chapters under 500 words when posting to TTC

Date: 2026-12-23. Asked by the owner in chat: some stories have very short chapters (author's
notes), and TTC refuses any chapter under 500 words. They want an option where the story is
posted: after the folder is split, chapters under 500 words are left out. Even when left out,
the user must be told somewhere, and must be able to show or hide the chapters that were left out.

Spans two repos: NovelKit (this one) and the update-board server `ttc-uploader`
(`D:\Work\projects\ttc-uploader`), which splits the original chapters itself and must number
every chapter exactly as NovelKit does (its README, "Giữ khớp với NovelKit").

## Goal

A per-book switch "Bỏ chương dưới 500 chữ". While it is on, a chapter that would go to TTC whole
and has fewer than 500 words is not posted and takes no TTC chapter number; the chapters after it
move up one number. NovelKit (upload now, compare, new-chapter scan, folder check, abandon check)
and the server (initial batch, turns, resync, reading site) leave out the same chapters and give
every other chapter the same number. Mèo Truyện is not affected: the rule is TTC's, so it keeps
getting every chapter, numbered as today (owner's choice).

The user sees how many chapters were left out, and can list them in place in the comparison
tables, dimmed and without a TTC number.

## Non-goals

- No threshold setting: 500 is TTC's rule, a constant (`SHORT_CHAPTER_WORDS = 500`) on each side.
- No hint when the switch is off and the folder has chapters under 500 words.
- No joining a short whole chapter onto its neighbour: it is left out, its text is not posted.
- Nothing on TTC is deleted or renamed by turning the switch on.
- A part in the middle of a split chapter that is under 500 words is posted as it is (see Rules).

## Anti-goals

- Story text dropped without the user asking: a part of a real chapter is never left out.
- NovelKit and the server numbering chapters differently: the server would overwrite chapters on
  TTC (the whole reason for `shared/split/equivalence.test.ts`).
- Older NovelKit versions in use by other uploaders breaking against the new server: no existing
  response changes shape.

## Approaches considered

1. Leave the chapters out only when uploading (`handleUpload`). Dropped: the comparison tab, the
   new-chapter scan, the folder check and the server would number chapters differently from what
   is posted.
2. Keep left-out chapters in the parsed list with a flag and no number. Dropped: about eight
   callers of `parseLocalChapters` (upload, scans, Mèo Truyện, folder check, abandon check…) would
   each have to remember to filter; one that forgets posts the chapter or misnumbers the rest.
3. **Chosen**: leave them out inside the one parse step on each side (`parseLocalChapters` in
   NovelKit, `planParts` on the server), and return the left-out chapters beside the posted ones
   for display. Every caller keeps getting only the chapters that go to TTC.

Numbering: TTC chapter numbers run without gaps, so the chapters after a left-out one move up
(no gaps kept). Short last part of a split chapter: the owner chose to join it to the part before
rather than leave it out.

## Rules (identical on both sides)

With `skipShortChapters` on:

1. **Merge before skipping.** When a chapter is split, the last part is joined to the part before
   when it has fewer than `max(minWords, 500)` words (today: fewer than `minWords`, and only when
   `minWords > 0`). Splitting off (`enableSplit` false), or a chapter before `splitFromChapter`,
   or a chapter not over `maxWords`: no split, nothing to merge, as today.
2. **Then skip.** After splitting and after the `name` sort (which orders whole chapters), a
   chapter that came out as a single part (`partCount === 1`) with a word count under 500 is left
   out. The word count is the one NovelKit already shows and sends (`getWordCount` of title plus
   text, characters for Chinese text); the server's `partWordCount` equals it. The owner sees
   this counter agree with TTC's. Not proven: TTC may only store the count it is sent, and check
   500 on the text alone; if TTC ever refuses a chapter just over 500, the fix is to compare the
   text without its title, in one place on each side.
3. **Numbering.** Chapters left in are numbered `skipChapters + 1, + 2, …` in order, as if the
   left-out ones were not in the folder. VIP prices (`applyChapterPrices` / `priceOf`) use these
   numbers, as today.
4. **Not skipped.** Parts of a split chapter are never left out. A middle part can still be under
   500 words (Round Up off and a very long paragraph after it, or Max under 500); it is posted as
   today and TTC may refuse it. A title-only chapter (no text) counts its title words and is left
   out like any other short chapter.

With the switch off nothing changes, byte for byte.

## Decided: NovelKit

- **Setting**: `AppSettings.ttcUploader.skipShortChapters: boolean`, default `false`, per book
  like `skipChapters` (`PerBookSettings`). In Settings → TTC Uploader it is offered for a book, never
  in the global settings: on for every book, it would renumber the ones whose short chapters are
  already on TTC. It is in `LocalParseOptions` and `parseOptionsFromSettings`.
- **Parse**: new `parseLocalFolder(files, opts): { chapters: ParsedChapter[]; skipped: SkippedChapter[] }`
  in `utils/localChapters.ts`; `parseLocalChapters` returns its `chapters`, so every caller is
  unchanged. `SkippedChapter = { title, word_count, file_name, after }`, where `after` is the TTC
  number of the posted chapter just before it (`skipChapters` when none comes before). The minimum
  passed to the splitter is `max(minWords, 500)` when the switch is on and splitting is on.
- **Mèo Truyện**: its three readers of the folder (`meotruyen/importJob.ts` `readFolderChapters`,
  `useMeoTruyenUpload`, `useMeoResync`) parse with `skipShortChapters: false`, whatever the book's
  setting, so nothing about Mèo Truyện changes.
- **Toolbar** (`UploadToolbar`): a checkbox "Bỏ chương dưới 500 chữ" after the split block, shown
  whether or not "Tự động chia" is on. Tooltip: "TTC không nhận chương dưới 500 chữ. Chương dưới
  500 chữ (thường là lời tác giả) không được đăng, các chương sau lùi số. Phần cuối của chương bị
  chia mà dưới 500 chữ thì gộp vào phần trước." The chapter count next to the folder reads
  "(240 chương, bỏ 3 chương ngắn)" when some are left out. The collapsed summary adds
  "bỏ chương < 500 chữ" while the switch is on.
- **"So sánh & Upload" tab** (`ResyncComparisonTable` → `ChapterComparisonTable`): when chapters
  are left out, a line in the header: "Đã bỏ 3 chương dưới 500 chữ, không đăng lên TTC." and a
  button "Hiện chương đã bỏ" / "Ẩn chương đã bỏ". Shown, each left-out chapter is a row right
  after the row numbered `after` (first, when `after` is `skipChapters`), dimmed: "–" in the
  Chương column, "-" in the TTC columns, its title and word count in the source columns, and the
  verdict "Bỏ · dưới 500 chữ". These rows change no count, recommendation or verdict; the pages
  and the jump to the first changed chapter count the rows as shown. Hidden by default; the choice
  is remembered for all books (`usePersistentState`).
- **"So sánh server & TTC" tab** (`ServerComparisonTable`): the same line, button and rows, from
  the server's list of left-out chapters (below). When the server is older and has no such list,
  the tab shows no line.
- **Server settings**: `skipShortChapters` is in `SHARED_FIELDS` and `SPLIT_FIELDS`
  (`board/boardState.ts`), `sharedFromApp`, and `board/types.ts` (copy of the server's
  `StorySettings`). Being a split field, changing it on a story already on the server asks first,
  like the other split settings, and is part of the folder-check digest.
- **Guide**: one paragraph in the split topic (`guide/topics/SplitVipTopic.tsx`): what the switch
  does, that later chapters move up a number, that a short last part is merged instead.

## Decided: server (`ttc-uploader`)

- **Setting**: `StorySettings.skipShortChapters: boolean` in `shared/types.ts`, default `false` in
  `DEFAULT_STORY_SETTINGS`; `validateSettings` checks it is a boolean. It is in `SPLIT_FIELDS` of
  `worker/api/stories.ts` (parts recomputed when it changes) and of the web `SettingsForm.tsx`
  (asks first when chapters are already on TTC). The web settings form has a checkbox
  "Bỏ chương dưới 500 chữ" next to "Tự động chia chương". "Already on TTC", for that question,
  means a part of the story is on TTC (`ttcLastChapter >= skipChapters + 1`), not
  `originalsOnTtc > 0`: a left-out first chapter counts in `originalsOnTtc` before anything is
  posted. (NovelKit's `BoardBookControls` asks on every split change and needs no such check.)
- **Plan**: `shared/split/parts.ts` gets `planSplit(originals, s): { parts: PartPlan[]; skipped: SkippedOriginal[] }`
  applying the rules; `planParts` returns its `parts`. `SkippedOriginal = { originalNo, title, wordCount, after }`.
  `shared/split/oracle.ts` (copy of NovelKit's `parseLocalChapters`) follows NovelKit's new code.
- **Posting turns** (`shared/sync/turn.ts`): an original that is left out has no part. Rules:
  - Progress (`originalsOnTtc`, shown as "X/Y chương gốc", used by the cron's "more to post" and
    by "first batch"): a left-out original counts as on TTC once every part of every original
    before it is on TTC. A story posted to the end reads Y/Y.
  - Initial batch: posts up to the `initialBatch`-th original counting left-out ones (they are
    chapters of the folder), i.e. up to the last part of originals numbered ≤ `initialBatch`.
  - A turn posts `perTurn` originals that have parts, starting from the first pending one;
    left-out originals between them come along free. A turn never posts nothing while something
    is pending.
  - Resync and the comparison work on TTC numbers and need no change.
- **Left-out list**: `stories.parts_skipped` (count, one migration) is written with `parts_total`
  by `savePlan` and shown in `StoryView` as `partsSkipped`. While the parts are stale it keeps the
  last saved value (the story page already says "đang tính lại"); no extra reads in the lists. New `GET /api/stories/<id>/skipped` returns
  `[{ originalNo, title, wordCount, after }]` for the current settings. `GET …/parts` is unchanged.
- **Web**: the story page adds " · bỏ N chương dưới 500 chữ" to the "Đã đăng…" line when
  `partsSkipped > 0`. The reading site lists only posted parts, so left-out chapters are not in it.
- **README**: the new field and endpoint in the API table; the "Giữ khớp với NovelKit" table
  needs no new row (same files).
- **Deploy order**: server first. An older server ignores the unknown field and would post the
  short chapters while NovelKit numbers without them.

## Existing stories

The switch is per book and off by default; it is meant for books whose short chapters are not on
TTC. Turning it on renumbers everything after the first short chapter. Usually nothing past it is
on TTC (TTC refused the short chapter), or the user had removed such files by hand, in which case
the numbers already match. A book whose short chapters are already on TTC (posted before the rule)
should keep it off: turned on, "So sánh & Upload" shows the changed chapters as for any other
split change, and a story on the server asks before saving (saving would overwrite from there on).

Stories already on the server have no value for the field; `validateSettings` fills in the
default `false`, and NovelKit shows the server's value for them as for the other shared fields.

## Tests

- NovelKit `localChapters`: left out and renumbered, in headings mode, files mode
  (`fileFirstLineTitle`), and `name` sort; `skipChapters` offset; `after` values; short last part
  merged at 500 with `minWords` 0 and 300; never a split part left out; VIP from-chapter after
  renumbering; switch off unchanged; Mèo Truyện readers unaffected with the switch on.
- Server: `equivalence.test.ts` with folders that have short chapters, switch on and off, both
  source modes and sort modes; `parts.test.ts` for `planSplit`; `turn.test.ts` for a left-out
  original as first, middle, last, as the `initialBatch`-th, and where `perTurn` would land;
  progress Y/Y at the end; settings validation; the endpoint; web settings form and story page.
- NovelKit UI: toolbar checkbox and count, collapsed summary, comparison rows shown and hidden,
  pages with inserted rows, server tab with and without the list.

## Left to the builder

Names of helpers and components, test fixtures, where the constant lives on each side, the exact
classes of the dimmed rows and the new verdict badge, how `decideTurn`/`progressOf` receive the
left-out originals.
