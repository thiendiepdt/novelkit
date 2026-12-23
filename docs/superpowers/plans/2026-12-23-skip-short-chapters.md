# Skip Short Chapters Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A per-book switch "Bỏ chương dưới 500 chữ" that leaves whole chapters under 500 words out of what goes to TTC, renumbers the rest, and shows the left-out chapters, identically in NovelKit and on the update-board server.

**Architecture:** The rule lives in the one parse step of each side: `parseLocalFolder` (NovelKit, the source; `parseLocalChapters` wraps it) and `planSplit` (server; `planParts` wraps it). Both return the posted chapters plus the left-out ones. The server's turn logic learns that an original can have no part. The UI reads the left-out list for a count, a notice and dimmed rows.

**Tech Stack:** NovelKit: React 19 + TypeScript + Vitest, Tauri 2 (Rust) for server calls. ttc-uploader: Cloudflare Worker + D1, React web, Vitest (unit, web, workers configs).

**Spec:** `docs/superpowers/specs/2026-12-23-skip-short-chapters-design.md` (NovelKit repo). Read it first.

Repos and branches (both already created, both clean):
- NovelKit: `D:\Work\projects\novelkit`, branch `bo-chuong-ngan`.
- Server: `D:\Work\projects\ttc-uploader`, branch `bo-chuong-ngan`.

Paths below are relative to the repo named in the task title.

## Global Constraints

- Field name `skipShortChapters: boolean`, default `false`, in NovelKit `TtcUploaderSettings` and server `StorySettings`.
- Threshold constant `SHORT_CHAPTER_WORDS = 500`: server `shared/constants.ts`, NovelKit `src/features/ttc-uploader/constants.ts`. Left out means `word_count < 500` (500 is kept).
- Word count = the existing one (title + text; characters for Chinese). No new counter.
- Only whole chapters (one part) are left out. With the switch on and splitting on, the last-part merge threshold is `Math.max(minWords, 500)`.
- Titles are assigned exactly as today; only the TTC numbers (`index`) of the chapters after a left-out one change.
- Switch off: every output identical to today's.
- Mèo Truyện never leaves chapters out.
- `GET /api/stories/:id/parts` response unchanged.
- UI copy, verbatim: checkbox "Bỏ chương dưới 500 chữ"; tooltip "TTC không nhận chương dưới 500 chữ. Chương dưới 500 chữ (thường là lời tác giả) không được đăng, các chương sau lùi số. Phần cuối của chương bị chia mà dưới 500 chữ thì gộp vào phần trước."; count "(240 chương, bỏ 3 chương ngắn)"; summary "bỏ chương < 500 chữ"; notice "Đã bỏ 3 chương dưới 500 chữ, không đăng lên TTC."; buttons "Hiện chương đã bỏ" / "Ẩn chương đã bỏ"; verdict "Bỏ · dưới 500 chữ"; web line " · bỏ 3 chương dưới 500 chữ".
- Tests of ttc-uploader run from PowerShell with the capital-D path (`Set-Location D:\Work\projects\ttc-uploader`), not Git Bash. Run heavy suites one at a time (C: is tight on space).
- Commit messages: Vietnamese, the repos' style (`feat(server): …`, `feat(ttc): …`, `test: …`), ending with the line `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. Commit by path.

## Review Focus

- Every chapter of a folder is under 500 words with the switch on → toolbar reads "(0 chương, bỏ N chương ngắn)", not the "không thấy tiêu đề" hint; the comparison tab still shows the notice and, when asked, the rows. Tests in Task 8 and Task 9.
- NovelKit against a server that has neither the field nor `/skipped` → no "unsaved settings" on every server story, and the server tab shows no notice instead of an error. Tests in Task 7 and Task 9.
- Showing left-out rows in a 100+ chapter folder → the page counter counts shown rows and the jump to the first changed chapter lands on the right page. Test in Task 9.
- A story whose first original is left out, nothing posted yet → the web settings form saves without the "already on TTC" question. Test in Task 6.
- Last original left out → progress reads Y/Y and the cron stops seeing "more to post". Test in Task 4.

---

### Task 1 (ttc-uploader): setting and `planSplit`

**Files:**
- Modify: `shared/constants.ts`, `shared/types.ts`, `shared/settings.ts`, `shared/split/parts.ts`
- Test: `shared/split/parts.test.ts`, `shared/settings.test.ts`

**Interfaces:**
- Produces (in `shared/types.ts`):
  ```ts
  // StorySettings gains, after skipChapters:
  /** Bỏ chương nguyên dưới SHORT_CHAPTER_WORDS chữ: không đăng, không chiếm số chương. */
  skipShortChapters: boolean          // DEFAULT_STORY_SETTINGS: false
  /** Một chương gốc bị bỏ vì dưới 500 chữ (GET /api/stories/:id/skipped). */
  export interface StorySkipped { originalNo: number; title: string; wordCount: number; /** số chương TTC của phần đăng ngay trước nó (skipChapters nếu chưa có) */ after: number }
  ```
- Produces (in `shared/split/parts.ts`):
  ```ts
  export function planSplit(originals: OriginalMetrics[], s: StorySettings): { parts: PartPlan[]; skipped: StorySkipped[] }
  export function planParts(originals: OriginalMetrics[], s: StorySettings): PartPlan[] // = planSplit(originals, s).parts
  ```
- Produces: `SHORT_CHAPTER_WORDS = 500` in `shared/constants.ts`.

- [ ] **Step 1: Write the failing tests** in `shared/split/parts.test.ts`, new `describe('planSplit — bỏ chương dưới 500 chữ')`, with `const K: StorySettings = { ...DEFAULT_STORY_SETTINGS, enableSplit: false, skipShortChapters: true, splitFromChapter: 0 }` and `const o = (no: number, title: string, paras: ParaMetric[]): OriginalMetrics => ({ no, splitOrdinal: no, title, paras })`:
  - `'chương nguyên dưới 500 chữ bị bỏ, các chương sau lùi số'`: originals `o(1,'Chương 1',[w(600)])`, `o(2,'Lời tác giả',[w(100)])`, `o(3,'Chương 3',[w(700)])` → `parts.map(p => [p.index, p.originalNo])` equals `[[1, 1], [2, 3]]`; `skipped` equals `[{ originalNo: 2, title: 'Lời tác giả', wordCount: 103, after: 1 }]`.
  - `'đúng 500 chữ thì giữ, 499 thì bỏ'`: `o(1,'Chương 1',[w(498)])` (500) and `o(2,'Chương 2',[w(497)])` (499) → parts originalNos `[1]`, skipped originalNos `[2]`.
  - `'skipChapters: chương bị bỏ đầu tiên có after = skipChapters'`: `{ ...K, skipChapters: 10 }`, originals `o(1,'Lời tác giả',[w(50)])`, `o(2,'Chương 2',[w(600)])` → parts indices `[11]`, `skipped[0].after === 10`.
  - `'chương chỉ có tiêu đề bị bỏ'`: `o(1,'Chương 1',[])` → parts `[]`, skipped `[{ originalNo: 1, title: 'Chương 1', wordCount: 2, after: 0 }]`.
  - `'tắt công tắc: không bỏ gì'`: the first test's originals with `{ ...K, skipShortChapters: false }` → 3 parts, `skipped` `[]`; and `planParts` equals `planSplit(...).parts` for both settings.
  - `'phần cuối dưới 500 chữ gộp vào phần trước dù minWords nhỏ hơn'`: `{ ...K, enableSplit: true, maxWords: 1000, minWords: 300, roundUp: false }`, `o(1,'Chương 1',[w(900), w(900), w(300)])` → off: ranges `[[0,1],[1,2],[2,3]]`; on: ranges `[[0,1],[1,3]]`, titles `'Chương 1 (1/2)'`, `'Chương 1 (2/2)'`, skipped `[]`.
  - `'phần giữa của chương bị chia không bao giờ bị bỏ'`: same settings, `o(1,'Chương 1',[w(200), w(900), w(900)])` → 3 parts, skipped `[]`.
  - `'giá VIP theo số chương sau khi lùi'`: `{ ...K, chapterPrice: 90, vipFromChapter: 2, vipMinWords: 0 }` with the first test's originals → `parts.map(p => p.price)` equals `[0, 90]`.
  In `shared/settings.test.ts`: `validateSettings({})` has `skipShortChapters: false`; `validateSettings({ skipShortChapters: 'có' })` throws `SettingsError` with `field === 'skipShortChapters'`.

- [ ] **Step 2: Run to verify they fail**
  Run: `Set-Location D:\Work\projects\ttc-uploader; npx vitest run --config vitest.config.ts shared/split/parts.test.ts shared/settings.test.ts`
  Expected: FAIL (`planSplit` is not exported; `skipShortChapters` undefined).

- [ ] **Step 3: Implement.** Add the constant, the type fields and default. In `validateSettings` the boolean loop covers `['enableSplit', 'roundUp', 'skipShortChapters']`. In `splitRanges` the merge uses `const min = s.skipShortChapters ? Math.max(s.minWords, SHORT_CHAPTER_WORDS) : s.minWords` in place of `s.minWords`. `planSplit` is today's `planParts` loop, except: an original whose `ranges.length === 1` and whose `partWordCount < SHORT_CHAPTER_WORDS`, with the switch on, goes to `skipped` with `after: index - 1` and does not advance `index`. Update the doc comments of `planParts`, `PartPlan.index` and `firstPartIndex` (which says every original gives at least one part: no longer true with the switch on).

- [ ] **Step 4: Run to verify they pass**
  Run: same command, then `npx vitest run --config vitest.config.ts shared` (whole shared suite, existing tests must stay green; the equivalence test still uses its own copy and stays green), then `npx tsc -b`.
  Expected: PASS, no type errors. If `src/pages/SettingsForm.tsx` now errors because `NumField` is `Exclude<keyof StorySettings, …>`, add `'skipShortChapters'` to that exclusion (type only; the checkbox is Task 6) and commit the file too.

- [ ] **Step 5: Commit**
  `git add -- shared/constants.ts shared/types.ts shared/settings.ts shared/split/parts.ts shared/split/parts.test.ts shared/settings.test.ts` then `git commit -m "feat(server): planSplit bỏ chương nguyên dưới 500 chữ khi bật skipShortChapters" -- <same paths>`.

---

### Task 2 (NovelKit): `parseLocalFolder`, the setting, Mèo Truyện unaffected

**Files:**
- Modify: `src/features/settings/types.ts`, `src/features/ttc-uploader/constants.ts`, `src/features/ttc-uploader/types.ts`, `src/features/ttc-uploader/utils/localChapters.ts`, `src/features/ttc-uploader/meotruyen/useMeoResync.ts`, `src/features/ttc-uploader/meotruyen/useMeoTruyenUpload.ts`
- Modify (type only): `src/features/ttc-uploader/hooks/useTtcChapters.ts` passes `skipShortChapters: settings.ttcUploader.skipShortChapters` to `parseLocalChapters` and lists it in the effect's deps (the rest of the hook is Task 8)
- Test: `src/features/ttc-uploader/utils/localChapters.test.ts`, `src/features/ttc-uploader/meotruyen/useMeoTruyenUpload.test.tsx`, `src/features/ttc-uploader/meotruyen/useMeoResync.test.tsx`

**Interfaces:**
- Produces:
  ```ts
  // settings/types.ts — TtcUploaderSettings gains (DEFAULT_SETTINGS.ttcUploader: false):
  /** Leave whole chapters under SHORT_CHAPTER_WORDS out of what goes to TTC; the next ones move up a number. */
  skipShortChapters: boolean;
  // ttc-uploader/constants.ts
  /** TTC refuses chapters under this many words. */
  export const SHORT_CHAPTER_WORDS = 500;
  // ttc-uploader/types.ts
  /** A whole chapter left out by "Bỏ chương dưới 500 chữ": not posted, no TTC number. */
  export interface SkippedChapter { title: string; word_count: number; file_name: string; /** TTC number of the posted chapter just before it (skipChapters when none). */ after: number }
  // utils/localChapters.ts
  LocalParseOptions gains `skipShortChapters: boolean` (also returned by parseOptionsFromSettings)
  export interface LocalFolder { chapters: ParsedChapter[]; skipped: SkippedChapter[] }
  export function parseLocalFolder(files: ChapterFile[], opts: LocalParseOptions): LocalFolder
  export function parseLocalChapters(files: ChapterFile[], opts: LocalParseOptions): ParsedChapter[] // = parseLocalFolder(files, opts).chapters
  ```

- [ ] **Step 1: Write the failing tests** in `localChapters.test.ts`. Add `skipShortChapters: false` to `OPTS`. Helper `const words = (n: number) => Array(n).fill('chữ').join(' ')` and `const ON = { ...OPTS, skipShortChapters: true }`. New `describe('parseLocalFolder')`:
  - `'leaves out whole chapters under 500 words and numbers the rest on'`: files `1.txt` `Chương 1: Một\n\n${words(600)}`, `2.txt` `Chương 2: Lời tác giả\n\n${words(100)}`, `3.txt` `Chương 3: Ba\n\n${words(700)}`. With `ON`: `chapters.map(c => [c.index, c.title])` is `[[1,'Chương 1: Một'],[2,'Chương 3: Ba']]`; `skipped` is `[{ title: 'Chương 2: Lời tác giả', word_count: <that chapter's word_count under OPTS>, file_name: 'local_folder', after: 1 }]`.
  - `'keeps a chapter of exactly 500 words and leaves out 499'`: build two chapters whose `word_count` under `OPTS` are 500 and 499 (assert those first), then under `ON` only the 500 one remains.
  - `'counts after from skipChapters'`: a short first chapter with `{ ...ON, skipChapters: 10 }` → `skipped[0].after === 10`, first chapter index 11.
  - `'sorts by name before numbering'`: the first test's files in reverse order, `localSortMode: 'name'` → same result as the first test.
  - `'works one file per chapter'`: `localSortMode: 'file', fileFirstLineTitle: true`, files `Mở đầu\n\n${words(600)}`, `Lời tác giả\n\n${words(50)}`, `Kết\n\n${words(600)}` → titles `['Mở đầu','Kết']`, `skipped[0].file_name` is that file's name.
  - `'merges a short last part at 500 even when Min is lower'`: `{ ...ON, enableSplit: true, maxWords: 1000, minWords: 300 }`, one chapter with paragraphs of 900, 900, 300 words (each `words(n)` joined by `\n\n`) → 2 parts; under `{ ...OPTS, enableSplit: true, maxWords: 1000, minWords: 300 }` → 3 parts.
  - `'never leaves out a part of a split chapter'`: paragraphs 200, 900, 900 with the same split settings and `ON` → 3 parts, `skipped` `[]`.
  - `'changes nothing with the switch off'`: for the first test's files, `parseLocalFolder(files, OPTS)` gives `{ chapters: parseLocalChapters(files, OPTS), skipped: [] }` with 3 chapters.
  In `useMeoTruyenUpload.test.tsx` and `useMeoResync.test.tsx`: with the book's `skipShortChapters: true`, the options the folder is parsed with (as each file's existing tests observe the parser) have `skipShortChapters: false`.

- [ ] **Step 2: Run to verify they fail**
  Run: `Set-Location D:\Work\projects\novelkit; npx vitest run src/features/ttc-uploader/utils/localChapters.test.ts src/features/ttc-uploader/meotruyen`
  Expected: FAIL (`parseLocalFolder` not exported).

- [ ] **Step 3: Implement `parseLocalFolder`.** Keep today's two branches and title rules byte for byte. Pass the splitter `opts.enableSplit ? (opts.skipShortChapters ? Math.max(opts.minWords, SHORT_CHAPTER_WORDS) : opts.minWords) : 0`. Build `groups: ParsedChapter[][]` (one per source chapter, in final order: consecutive `sourceChapters` in file order, or the sorted groups in `name` mode). Then:
  ```ts
  const chapters: ParsedChapter[] = [];
  const skipped: SkippedChapter[] = [];
  for (const group of groups) {
    const [only] = group;
    if (opts.skipShortChapters && group.length === 1 && only.word_count < SHORT_CHAPTER_WORDS) {
      skipped.push({ title: only.title, word_count: only.word_count, file_name: only.file_name, after: skip + chapters.length });
      continue;
    }
    chapters.push(...group);
  }
  return { chapters: chapters.map((ch, i) => ({ ...ch, index: i + 1 + skip })), skipped };
  ```
  In `useMeoResync.ts` (line ~189) and `useMeoTruyenUpload.ts` (line ~33) use `{ ...parseOptionsFromSettings(…), skipShortChapters: false }` with a one-line comment: the 500-word rule is TTC's; Mèo Truyện keeps every chapter.

- [ ] **Step 4: Run to verify they pass**
  Run: same command, then `npx vitest run src/features/ttc-uploader` and `npx tsc -b`.
  Expected: PASS, no type errors (in tests, fix any `LocalParseOptions` or `TtcUploaderSettings` literal tsc flags by adding `skipShortChapters: false`).

- [ ] **Step 5: Commit**
  `git commit -m "feat(ttc): bỏ chương nguyên dưới 500 chữ khi đọc folder (parseLocalFolder)" -- <the files above>`.

---

### Task 3 (ttc-uploader): oracle copy and equivalence

**Files:**
- Modify: `shared/split/oracle.ts`, `shared/split/equivalence.test.ts`

**Interfaces:**
- Consumes: Task 1 `planSplit`, `StorySkipped`; Task 2 `parseLocalFolder` (NovelKit source to copy).
- Produces: `oracle.ts` exports `parseLocalFolder` and `SkippedChapter` copied from NovelKit.

- [ ] **Step 1: Copy** NovelKit's `LocalParseOptions`, `SkippedChapter`, `LocalFolder`, `parseLocalFolder`, `parseLocalChapters` into `oracle.ts` verbatim, changing only imports (`SHORT_CHAPTER_WORDS` from `../constants`) as the header already describes. Update the header's commit hash to Task 2's NovelKit commit.

- [ ] **Step 2: Extend the test.** In `allSettings()` add a loop `for (const skipShortChapters of [false, true])` and change the count test to `'đủ 288 tổ hợp cài đặt'` / `toHaveLength(288)`. `viaNovelKit` passes `skipShortChapters` and also returns the skipped list; `viaServer` returns `planSplit(...).skipped`; each case also asserts `serverSkipped.map(s => [s.title, s.wordCount, s.after])` equals `novelKitSkipped.map(s => [s.title, s.word_count, s.after])`. Add fixtures, with `para(n, seed)` paragraphs (n words each):
  - `(i) chương dài và lời tác giả dưới 500 chữ`, readOpts `[HEADINGS_FILE_ORDER, HEADINGS_BY_NAME]`: file `1.txt` = `chapter('Chương 1: Mở đầu', [300, 300], 71)` + `chapter('Chương 2: Lời tác giả', [120], 72)`; file `2.txt` = `chapter('Chương 3: Đủ', [497], 73)` (500 words) + `chapter('Chương 4: Thiếu', [496], 74)` (499) + `chapter('Chương 5: Kết', [800], 75)`.
  - `(j) mỗi file một chương, có lời tác giả`, readOpts `[FILES]`: `01.txt` `chapter('Mở đầu', [300, 300], 81)`, `02.txt` `chapter('Lời tác giả', [60], 82)`, `03.txt` `chapter('Đủ năm trăm', [497], 83)`, `04.txt` `chapter('Thiếu một chữ', [496], 84)`, `05.txt` `'Chỉ có tên\n\n'`.
  In `describe('fixture chạm đủ các nhánh')` add `'(i) chương nguyên dưới 500 chữ bị bỏ, đúng 500 chữ được giữ'`: with `{ ...DEFAULT_STORY_SETTINGS, enableSplit: false, skipShortChapters: true }`, viaNovelKit titles contain `'Chương 3: Đủ'` and not `'Chương 2: Lời tác giả'` or `'Chương 4: Thiếu'`.

- [ ] **Step 3: Run**
  Run: `Set-Location D:\Work\projects\ttc-uploader; npx vitest run --config vitest.config.ts shared/split/equivalence.test.ts`
  Expected: PASS. A failure is a real mismatch between Task 1 and Task 2: fix the side that breaks the spec's Rules, never the test.

- [ ] **Step 4: Commit**
  `git commit -m "test(split): server và NovelKit bỏ cùng các chương dưới 500 chữ" -- shared/split/oracle.ts shared/split/equivalence.test.ts`.

---

### Task 4 (ttc-uploader): posting turns with left-out originals

**Files:**
- Modify: `shared/sync/turn.ts`, `worker/engine/turn.ts`
- Test: `shared/sync/turn.test.ts`, `worker/engine/turn.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface DecideInput { /* existing */ originalsTotal: number }
  export function progressOf(parts: PartMeta[], remote: RemoteChapter[], originalsTotal: number): { ttcLastChapter: number; originalsOnTtc: number }
  ```
  Original numbers are `1..originalsTotal`; a number with no part was left out.

- [ ] **Step 1: Write the failing tests** in `shared/sync/turn.test.ts`. Add `originalsTotal: 5` to `base` and pass `5` to existing `progressOf` calls. `partsOf` already yields no part for a count of 0. New `describe('chương gốc bị bỏ (không có phần)')`:
  - `progressOf(partsOf([1,0,1]), [], 3).originalsOnTtc === 0`; with `remoteOf(1,[1,0,1])` → `2`; with `remoteOf(2,[1,0,1])` → `3`.
  - leading: `progressOf(partsOf([0,1]), [], 2).originalsOnTtc === 1`.
  - trailing: `progressOf(partsOf([1,0]), remoteOf(1,[1,0]), 2).originalsOnTtc === 2`, and `decideTurn({ ...base, parts: partsOf([1,0]), remote: remoteOf(1,[1,0]), originalsTotal: 2 })` is `{ kind: 'caught_up' }`.
  - initial batch counts left-out originals: `parts = partsOf([1,0,1,1])`, `originalsTotal: 4`, `initialBatch: 2`, remote `[]` → `{ kind: 'initial', from: 1, to: 1 }`; with `remoteOf(1,[1,0,1,1])` → `{ kind: 'turn', from: 2, to: 2 }`.
  - a turn counts posted originals only: `parts = partsOf([1,1,0,1])`, `originalsTotal: 4`, `perTurn: 2`, `remoteOf(1,[1,1,0,1])` → `{ kind: 'turn', from: 2, to: 3 }`.
  In `worker/engine/turn.test.ts`, following that file's story fixtures: a running story with `skipShortChapters: true` whose second original is under 500 words; after the turns post everything, `stories.originals_on_ttc` equals `originals_total`.

- [ ] **Step 2: Run to verify they fail**
  Run: `npx vitest run --config vitest.config.ts shared/sync/turn.test.ts`
  Expected: FAIL on the new cases.

- [ ] **Step 3: Implement.** `countOriginalsOnTtc(parts, last, originalsTotal)`: an original with parts counts when all its parts are `<= last`; an original number in `1..originalsTotal` with no part counts when it is smaller than the smallest `originalNo` among parts with `index > last` (every number counts when nothing is pending). Step 3 of `decideTurn`: `target = Math.min(initialBatch, originalsTotal)`, `to = lastIndexUpToOriginal(parts, target)`. Step 5: `originalNos` stays the sorted originals that have parts; `kEnd = originalNos[Math.min(originalNos.indexOf(k0) + perTurn - 1, originalNos.length - 1)]`. With no left-out original both formulas equal today's. In `worker/engine/turn.ts`: add `s.originals_total` to `loadStory`'s SELECT and its row type, pass it to `progressOf`/`decideTurn`, add `originalsTotal: number` to `Posted` and use it in `recordSuccess`.

- [ ] **Step 4: Run to verify they pass**
  Run: `npx vitest run --config vitest.config.ts shared/sync`, then `npm run test:worker -- worker/engine/turn.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  `git commit -m "feat(server): lượt đăng và tiến độ tính đúng chương gốc bị bỏ" -- shared/sync/turn.ts shared/sync/turn.test.ts worker/engine/turn.ts worker/engine/turn.test.ts`.

---

### Task 5 (ttc-uploader): stored count, `/skipped` endpoint, recut on change

**Files:**
- Create: `migrations/0007_parts_skipped.sql`
- Modify: `worker/repo/parts.ts` (`savePlan`), `worker/engine/rebuild.ts`, `worker/repo/stories.ts`, `shared/types.ts` (`StoryView`), `worker/api/stories.ts`, `worker/repo/catalog.ts` (comment), `README.md`
- Test: `worker/api/stories.test.ts`

**Interfaces:**
- Consumes: Task 1 `planSplit`, `StorySkipped`.
- Produces: `StoryView.partsSkipped: number`; `export async function currentSkipped(env: Env, storyId: number): Promise<StorySkipped[]>` in `worker/engine/rebuild.ts`; route `GET /api/stories/:id/skipped` → `ok(StorySkipped[])`.

- [ ] **Step 1: Write the failing tests** in `worker/api/stories.test.ts`, next to the `/parts` tests and with their helpers: a story pushed with originals of 600, 100 and 700 words and `skipShortChapters: true`:
  - `GET …/skipped` returns `[{ originalNo: 2, title: <its title>, wordCount: <its count>, after: 1 }]`; with the switch off it returns `[]`.
  - `GET …/parts` returns 2 entries, same shape as before (`index`, `title`, `wordCount` only).
  - after the rebuild, `GET /api/stories/:id` has `partsSkipped: 1`.
  - `PUT …/settings { skipShortChapters: true }` on a story that had it off sets `partsStale: true`.
  - `GET …/skipped` of another user's story → 404.

- [ ] **Step 2: Run to verify they fail**
  Run: `npm run test:worker -- worker/api/stories.test.ts`
  Expected: FAIL (route missing, field missing).

- [ ] **Step 3: Implement.** Migration: `ALTER TABLE stories ADD COLUMN parts_skipped INTEGER NOT NULL DEFAULT 0;` with a one-line Vietnamese comment. `savePlan` writes `parts_skipped = originalsTotal - new Set(parts.map(p => p.originalNo)).size` in its existing UPDATE (signature unchanged). `rebuildParts` and `currentParts` keep calling `planParts`; `currentSkipped` reads `readOriginalMetrics` and returns `planSplit(...).skipped` (`[]` when the story is gone). `StoryRow`/`SELECT`/`toView` carry `partsSkipped` (kept at its saved value while stale). Add `'skipShortChapters'` to `SPLIT_FIELDS` in `worker/api/stories.ts`; register the route like `/parts`. In `worker/repo/catalog.ts` correct the comment of `firstChapterNo` that says every original gives at least one part (code unchanged). README: API table row `GET | /api/stories/<id>/skipped | người đăng | các chương gốc bị bỏ vì dưới 500 chữ theo cài đặt hiện tại: [{ originalNo, title, wordCount, after }] (after là số chương TTC của phần đăng ngay trước)`, and in "Dùng từ NovelKit" one sentence: "Bật "Bỏ chương dưới 500 chữ" thì chương nguyên dưới 500 chữ không được đăng, các chương sau lùi số."

- [ ] **Step 4: Run to verify they pass**
  Run: `npm run test:worker -- worker/api/stories.test.ts`, then `npm run test:worker` (whole suite once), then `npx tsc -b`.
  Expected: PASS; add `partsSkipped: 0` to any `StoryView` fixture tsc flags.

- [ ] **Step 5: Commit**
  `git commit -m "feat(server): đếm và trả danh sách chương bị bỏ (GET /skipped), đổi công tắc thì chia lại" -- <the files above>`.

---

### Task 6 (ttc-uploader): web settings form and story page

**Files:**
- Modify: `src/pages/SettingsForm.tsx`, `src/pages/StoryPage.tsx`
- Test: `src/pages/SettingsForm.test.tsx`, `src/pages/StoryPage.test.tsx`

**Interfaces:**
- Consumes: Task 1 `skipShortChapters`, Task 5 `partsSkipped`.

- [ ] **Step 1: Write the failing tests.**
  `SettingsForm.test.tsx`:
  - `'tick Bỏ chương dưới 500 chữ gửi skipShortChapters: true'`: tick the checkbox labelled "Bỏ chương dưới 500 chữ", save → the request body's settings has `skipShortChapters: true`.
  - `'hỏi trước khi đổi công tắc lúc đã có chương trên TTC'`: story with `ttcLastChapter: 3, settings.skipChapters: 0` → the confirmation appears.
  - `'không hỏi khi chưa có phần nào trên TTC dù chương gốc đầu bị bỏ'`: story with `originalsOnTtc: 1, ttcLastChapter: 0` → saves at once, no confirmation.
  `StoryPage.test.tsx`: `partsSkipped: 3` → the progress line contains "bỏ 3 chương dưới 500 chữ"; `partsSkipped: 0` → it does not contain "bỏ ".

- [ ] **Step 2: Run to verify they fail**
  Run: `npx vitest run --config vitest.web.config.ts src/pages/SettingsForm.test.tsx src/pages/StoryPage.test.tsx`
  Expected: FAIL.

- [ ] **Step 3: Implement.** `SettingsForm`: `'skipShortChapters'` joins `SPLIT_FIELDS`, the `NumField` exclusion and the `check` field union; `{check('skipShortChapters', 'Bỏ chương dưới 500 chữ')}` right after `check('enableSplit', …)`; the question condition becomes `splitChanged && story.ttcLastChapter > story.settings.skipChapters`. `StoryPage`: after the "Đã đăng …" text, `{s.partsSkipped > 0 && <> · bỏ {s.partsSkipped} chương dưới 500 chữ</>}`.

- [ ] **Step 4: Run to verify they pass**
  Run: same command, then `npm run test:web`.
  Expected: PASS.

- [ ] **Step 5: Commit**
  `git commit -m "feat(web): công tắc bỏ chương dưới 500 chữ và số chương bị bỏ ở trang truyện" -- <the four files>`.

---

### Task 7 (NovelKit): server types, fields, client, Rust command

**Files:**
- Modify: `src/features/ttc-uploader/board/types.ts`, `src/features/ttc-uploader/board/boardState.ts`, `src/features/ttc-uploader/board/client.ts`, `src/features/ttc-uploader/board/boardEngine.ts`, `src-tauri/src/board_server.rs`, `src-tauri/src/lib.rs`
- Test: `src/features/ttc-uploader/board/boardState.test.ts`, `src/features/ttc-uploader/board/client.test.ts`

**Interfaces:**
- Consumes: Task 2 setting; server contract of Task 5.
- Produces:
  ```ts
  // board/types.ts (copy of the server's): StorySettings.skipShortChapters: boolean; StoryView.partsSkipped: number;
  export interface StorySkipped { originalNo: number; title: string; wordCount: number; after: number }
  // board/client.ts — null when the server has no such endpoint (older server), detected like storyResync's 404
  storySkipped: (apiKey: string, storyId: number) => Promise<StorySkipped[] | null>
  // board/boardEngine.ts, beside parts(bookId)
  async skipped(bookId: number): Promise<StorySkipped[] | null>
  ```
  Rust: `#[tauri::command] pub async fn board_story_skipped(api_key: String, story_id: i64) -> Result<Value, BoardError>` reading `id_path(story_id, "/skipped")`, registered after `board_story_parts`.

- [ ] **Step 1: Write the failing tests.**
  `boardState.test.ts`: `SHARED_FIELDS` and `SPLIT_FIELDS` contain `'skipShortChapters'`; `sharedFromApp` of settings with `ttcUploader.skipShortChapters: true` has `skipShortChapters: true`; `bookSections({ skipShortChapters: true }).ttcUploader` equals `{ skipShortChapters: true }`; `completeStory` of a story whose `settings` lack `skipShortChapters` and which lacks `partsSkipped` gives `false` and `0`, keeps the values that are there, and returns the same object when nothing is missing; `diffSettings(completeStory(<that story>).settings, sharedFromApp(DEFAULT_SETTINGS))` has no `skipShortChapters` key.
  `client.test.ts` (with the file's command mock): `storySkipped` resolves the list; a 404 `not_found` "Không tìm thấy endpoint" resolves `null`; another error rejects.

- [ ] **Step 2: Run to verify they fail**
  Run: `npx vitest run src/features/ttc-uploader/board/boardState.test.ts src/features/ttc-uploader/board/client.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement.** Add the fields and type; `'skipShortChapters'` in `SHARED_FIELDS`, `SPLIT_FIELDS`, `sharedFromApp`; `FIELD_LABELS.skipShortChapters = 'Bỏ chương ngắn'`. `completeStory` (the one place that fills in what an older app or server did not know) also fills `settings.skipShortChapters: false` and `partsSkipped: 0`; `diffSettings` is unchanged. Client and engine methods as in Interfaces; the 404 test reuses the condition `storyResync` uses (factor it into one helper). Rust command as in Interfaces.

- [ ] **Step 4: Run to verify they pass**
  Run: same vitest command, `npx vitest run src/features/ttc-uploader`, `npx tsc -b`, `cargo check --manifest-path D:\Work\projects\novelkit\src-tauri\Cargo.toml`.
  Expected: PASS; add `partsSkipped: 0` / `skipShortChapters: false` to fixtures tsc flags.

- [ ] **Step 5: Commit**
  `git commit -m "feat(board): skipShortChapters là cài đặt chia chương của server; lấy danh sách chương bị bỏ" -- <the files above>`.

---

### Task 8 (NovelKit): toolbar switch, count, hook wiring, guide

**Files:**
- Modify: `src/features/ttc-uploader/hooks/useTtcChapters.ts`, `src/features/ttc-uploader/components/UploadToolbar.tsx`, `src/features/ttc-uploader/TtcUploaderPage.tsx`, `src/features/settings/SettingsPage.tsx`, `src/features/guide/topics/SplitVipTopic.tsx`
- Create: `src/features/settings/SettingsPage.test.tsx`
- Test: `src/features/ttc-uploader/components/UploadToolbar.test.tsx`

**Interfaces:**
- Consumes: Task 2 `parseLocalFolder`, `SkippedChapter`.
- Produces: `useTtcChapters` returns `skipShortChapters`, `setSkipShortChapters(v: boolean)`, `skippedChapters: SkippedChapter[]` (cleared with the folder and in `resetState`). `UploadToolbar` props `skipShortChapters: boolean`, `onSkipShortChaptersChange: (v: boolean) => void`, `skippedCount: number`.

- [ ] **Step 1: Write the failing tests** in `UploadToolbar.test.tsx` (add the three props to `renderToolbar` defaults: `false`, `vi.fn()`, `0`):
  - `'ticks Bỏ chương dưới 500 chữ'`: clicking the checkbox labelled "Bỏ chương dưới 500 chữ" calls `onSkipShortChaptersChange(true)`; it is present with `enableSplit: false` too.
  - `'counts the chapters left out'`: `skippedCount: 3` → text "(1 chương, bỏ 3 chương ngắn)".
  - `'counts left-out chapters when none is left'`: `chapters: [], skippedCount: 2` → "(0 chương, bỏ 2 chương ngắn)" and no "không thấy tiêu đề".
  - `'shows the switch in the collapsed summary'`: following the file's existing collapsed-summary test, `skipShortChapters: true` → the summary contains "bỏ chương < 500 chữ".
  In the new `SettingsPage.test.tsx` (render with the real settings context, as other settings tests do): `'offers Bỏ chương dưới 500 chữ for a book only'`: a book's settings show the item "Bỏ chương dưới 500 chữ" and toggling it stores `ttcUploader.skipShortChapters: true` for that book; the global settings do not show it.

- [ ] **Step 2: Run to verify they fail**
  Run: `npx vitest run src/features/ttc-uploader/components/UploadToolbar.test.tsx src/features/settings/SettingsPage.test.tsx`
  Expected: FAIL.

- [ ] **Step 3: Implement.** Toolbar: after the split block (inside `folderPath && !collapsed`), a separator and the checkbox with the Global Constraints tooltip; count and summary texts as in Global Constraints (summary entry right after the split entry, only when on). Hook: parse with `parseLocalFolder`, keep `skippedChapters`, add `skipShortChapters` to the parse options and the effect's deps, setter via `updateSettings('ttcUploader', { skipShortChapters: v })`. Page: pass the three props. `SettingsPage`: right after the "Bỏ qua số chương đầu trên web" item, only in a book's settings (`!isGlobal`), an item labelled "Bỏ chương dưới 500 chữ" with `renderOverrideIndicator('ttcUploader', 'skipShortChapters')`, a `SettingsToggle`, and the tooltip text of Global Constraints as its description. Never in the global settings: turned on for every book it would renumber the ones whose short chapters are already on TTC. Guide: a new `<Section title="Chương dưới 500 chữ">` after the "Chương dài được cắt thành nhiều phần" section, one paragraph: "TTC không nhận chương dưới 500 chữ. Tick <Ui>Bỏ chương dưới 500 chữ</Ui> thì app không đăng những chương nguyên ngắn hơn thế (thường là lời tác giả), các chương sau lùi lên một số. Phần cuối của một chương bị chia mà dưới 500 chữ thì được gộp vào phần trước, không bị bỏ. Muốn xem các chương bị bỏ, mở tab <Ui>So sánh & Upload</Ui> rồi bấm <Ui>Hiện chương đã bỏ</Ui>."

- [ ] **Step 4: Run to verify they pass**
  Run: same command, `npx vitest run src/features/ttc-uploader src/features/settings src/features/guide`, `npx tsc -b`.
  Expected: PASS.

- [ ] **Step 5: Commit**
  `git commit -m "feat(ttc): công tắc Bỏ chương dưới 500 chữ trên thanh upload, đếm chương bị bỏ, hướng dẫn" -- <the files above>`.

---

### Task 9 (NovelKit): left-out chapters in both comparison tabs

**Files:**
- Modify: `src/features/ttc-uploader/components/ChapterComparisonTable.tsx`, `src/features/ttc-uploader/components/ResyncComparisonTable.tsx`, `src/features/ttc-uploader/components/ServerComparisonTable.tsx`, `src/features/ttc-uploader/hooks/useServerComparison.ts`, `src/features/ttc-uploader/TtcUploaderPage.tsx`
- Test: `src/features/ttc-uploader/components/ResyncComparisonTable.test.tsx`, `src/features/ttc-uploader/components/ServerComparisonTable.test.tsx`

**Interfaces:**
- Consumes: Task 8 `skippedChapters`; Task 7 `engine.skipped(bookId)`.
- Produces: `export type SkippedRow = Pick<SkippedChapter, 'title' | 'word_count' | 'after'>` in `ChapterComparisonTable.tsx`; prop `skipped?: SkippedRow[]` on `ChapterComparisonTable` and `ResyncComparisonTable`; `useServerComparison`'s data gains `skipped: SkippedRow[] | null`.

- [ ] **Step 1: Write the failing tests** (`beforeEach(() => localStorage.clear())`):
  `ResyncComparisonTable.test.tsx`, local chapters 1–3, remote 1–3, `skipped: [{ title: 'Lời tác giả', word_count: 120, after: 1 }]`:
  - `'tells how many chapters were left out'`: text "Đã bỏ 1 chương dưới 500 chữ, không đăng lên TTC."; no row "Lời tác giả"; the recommendation text is the same as without `skipped`.
  - `'shows the left-out rows in place, then hides them'`: click "Hiện chương đã bỏ" → rows in order `Chương 1`, `Lời tác giả`, `Chương 2`, `Chương 3`; the "Lời tác giả" row has "–" in the Chương cell and the verdict "Bỏ · dưới 500 chữ"; click "Ẩn chương đã bỏ" → the row is gone.
  - `'remembers the choice'`: after "Hiện chương đã bỏ", unmount and render again → the row is shown.
  - `'no notice without left-out chapters'`: `skipped: []` → no "Đã bỏ".
  - `'pages count the shown rows'`: local and remote 1–100, one skipped with `after: 50`, shown → "Hiện 1–100 / 101"; with chapter 100 changed (its shown row is the 101st), the table opens on page 2 and shows chapter 100; then "Ẩn chương đã bỏ" → back to one page, with rows (the page number is clamped, never an empty page).
  - `'shows left-out rows when the folder has no other chapter'`: local `[]`, two skipped with `after: 0`, shown → both rows, no empty-folder text.
  `ServerComparisonTable.test.tsx` (with the file's engine mock): `engine.skipped` resolves `[{ originalNo: 2, title: 'Lời tác giả', wordCount: 120, after: 1 }]` → the notice; resolves `null` → no notice and the comparison is shown; rejects → no notice and the comparison is shown.

- [ ] **Step 2: Run to verify they fail**
  Run: `npx vitest run src/features/ttc-uploader/components/ResyncComparisonTable.test.tsx src/features/ttc-uploader/components/ServerComparisonTable.test.tsx`
  Expected: FAIL.

- [ ] **Step 3: Implement.** `ChapterComparisonTable`: `const [showSkipped, setShowSkipped] = usePersistentState<boolean>('nk_ttc_show_skipped_short', false)`. When `skipped.length > 0`, the header shows the notice and the toggle button (after `children`). Display rows: walk `analysis.rows`; before a row, emit every not-yet-emitted skipped entry with `after < row.local.index`; emit the rest at the end; only when shown. Pages, the "Hiện a–b / n" counter, the empty state and the jump to `firstChangedIndex` use the display rows; toggling does not jump, it only clamps the page to the last one. A skipped row: `opacity-50`, key `skipped-${after}-${i}`, cells "–", "-", "-", title, word count, verdict badge with `STATUS_CLASS.match` styling. `ResyncComparisonTable` passes `skipped` through; the page passes `chapters.skippedChapters`. `useServerComparison` reads `engine.skipped(bookId).catch(() => null)` in the same `Promise.all` and maps to `{ title, word_count: wordCount, after }`; `ServerComparisonTable` passes `data?.skipped ?? []`.

- [ ] **Step 4: Run to verify they pass**
  Run: same command, then `npx vitest run` (whole NovelKit suite once), `npx tsc -b`, `npx eslint src/features/ttc-uploader`.
  Expected: PASS, no lint errors.

- [ ] **Step 5: Commit**
  `git commit -m "feat(ttc): hiện/ẩn chương bị bỏ ở hai tab so sánh" -- <the files above>`.

---

## After the tasks

- Whole suites once each, one at a time: ttc-uploader `npm test` (PowerShell, `D:\`), NovelKit `npx vitest run` and `npx tsc -b`.
- Release order (owner's call, not part of this plan): migrate and deploy the server first (`npm run db:migrate`, `npm run deploy`), then release NovelKit.
