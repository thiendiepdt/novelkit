# "Sync Mèo Truyện": re-sync many stories at once

Date: 2026-12-03. Asked by the owner in chat: they re-translate a few stories now and then, and
re-syncing each one to Mèo Truyện by hand is slow. They want a button that lists the stories
already synced, lets them tick some, and re-syncs those automatically.

## Goal

One button on the book list opens a list of the active account's stories that were imported to
Mèo Truyện before (`nk_meotruyen_links`). The owner ticks the ones to re-sync and presses one
button; each ticked story is sent again exactly as "Mèo Truyện ✓" on its card sends it today,
one after another, with a status per row.

Non-goals: no detection of which stories changed (the owner picked the plain list over a
content fingerprint); no AI (a synced story keeps its saved genres, tags and editor's note);
no first-time imports from this list; no run in the background after the modal closes.

Anti-goals: deleting chapters on Mèo Truyện or overwriting a book other than the story's own
without the owner seeing it; one failing story stopping the others.

## Approaches considered

1. App detects re-translated stories (fingerprint of what was sent, compared with the folder)
   and preselects them. Dropped by the owner: the list must open at once.
2. **Chosen**: plain list with the last sync date; the owner ticks.

## The list

```
┌ Sync lại Mèo Truyện ─────────────────────────────────────────────── × ┐
│ 24 truyện đã sync · Tìm [__________]          [Chọn tất cả] [Bỏ chọn] │
│ ☑ Sau Khi Xuyên Thành Nữ Phụ Độc Ác...   294 chương · sync 12/11/2026 │
│ ☐ Vương Phi Ngọt Ngào Quyến Rũ...        182 chương · sync 02/11/2026 │
│ ☑ Thiếu Gia Ác Ma Đừng Hôn Ta            846 chương · sync 28/10/2026 │
│     └ Đang gửi 300/846 chương ▓▓▓▓░░░░░                                │
│ ...                                                                    │
│                                     [Sync lại 2 truyện] / [Dừng]       │
└────────────────────────────────────────────────────────────────────────┘
```

- Rows: stories of the active account's full list (`allBooks`, list order) that have a link.
  Links of stories not in this account's list are not shown (their TTC data is not loaded).
- Each row: title, chapters sent last time (`link.chapters`), date of the last sync
  (`link.at`), a link to the book on Mèo Truyện. Nothing is ticked when the list opens.
- Search by title; "Chọn tất cả" / "Bỏ chọn" act on the rows the search shows.
- No token (settings or `MEOTRUYEN_TOKEN`): the same warning as the single-story modal, with a
  button to Cài đặt → Mèo Truyện; the run button is disabled.
- Button "Sync Mèo Truyện" (Cat icon, purple like the card button) in `BookListActions`, with
  the number of synced stories of this account as a badge; hidden when there are none.

## A run

Stories go one at a time, in list order. The site's genres are fetched once per run. For each:

1. Read its folder with its own split settings (same parser as the single-story modal). No
   folder, an unreadable folder, or `buildMeoImport` problems → **bỏ qua** with the reason.
2. Cover from the TTC poster as today (a story without a poster is sent without a cover, as
   today). A poster that cannot be turned into a cover → **bỏ qua** with the reason: the single
   modal shows that error before the user sends, an unattended run must not quietly send the
   book without its cover.
3. Open the import without `overwriteBookId`, exactly as the single flow. A 409 that names the
   story's own book with `chaptersDeleted === 0` → open again with `overwriteBookId`. Its own
   book with chapters to delete, or any other duplicate → **bỏ qua**: "sẽ xoá N chương trên Mèo
   Truyện" / "trùng với truyện khác", to be done from the card. No duplicate at all (the book
   was deleted on the site) → imported as a new draft, as the single flow does, and the row
   says "tạo mới".
4. Send in batches with the same retries, finalize (an "already finalized" reply counts as
   done), save the link with the new `chapters` and `at`, genres and note unchanged.
5. Row states: chờ → đọc folder → gửi x/y chương → xong (N chương) / bỏ qua (lý do) / lỗi
   (lý do). A failed story does not stop the run. A summary line at the end.

"Dừng" stops at once: an import job that was not finalized leaves the book on Mèo Truyện as it
was (the site's own rule). While a run is going, the modal does not close (× and Escape off).

## Code

- The send part of `useMeoTruyenUpload` (open → duplicate handling → batches → finalize) moves
  to a plain async function in `meotruyen/` that reports progress through a callback and
  returns what happened (done, duplicate matches, error). The single-story modal and the bulk
  run both use it; the single one keeps asking the user on a duplicate.
- Reading a story's folder and cover for an import also becomes a plain function used by both.
- New hook `useMeoResync` (selection, run, per-row state, stop) and `MeoResyncModal`.
- `TtcUploaderPage` passes `allBooks`, the links and `saveLink`.
- Tests: the bulk hook with mocked invokes: two stories done in order, one skipped for chapters
  to delete, one folder error not stopping the next, stop mid-run; the single-story tests keep
  passing unchanged.
- Docs: AGENTS.md (Mèo Truyện paragraph, components list), `docs/ttc_uploader_tech.md`.

## Left to the builder

- Exact Vietnamese texts and the badge style.
- Whether the parser worker is reused across stories of a run or made per story.
