# AI engine: API key or agy (Antigravity CLI)

Date: 2026-12-03. Asked by the owner in chat: the API they use "hay die", so they want agy as a
choice in Settings, like the engine choice of qt-ai-gui (`D:\Work\projects\quick-translator-engine\apps\qt-ai-gui`).

## Goal

Settings → AI gets an engine choice: **API key** (today's Gemini / OpenAI-compatible call) or
**agy**, the Antigravity CLI on this machine, which answers with the user's Antigravity quota and
needs no key. The choice is global, like the rest of the AI settings, and covers every AI use of
the app, because they all go through one call today:

- create story → "AI điền" (`ai/client.ts` `aiFillBook`)
- edit story → "điền lại từ nguồn" (`useSourceRefill`, same `aiFillBook`)
- Mèo Truyện → genres, tags, editor's note (`meotruyen/ai.ts` `aiPickMeo`)

Non-goals: no automatic switch between engines or "retry with agy" button (the owner picked the
plain choice); agy does not browse or read the source itself, it gets the same prompt the API gets;
no agy quota display; no agy translation workflow as in qt-ai-gui.

Anti-goals: a console window popping up on Windows; an agy process left running; touching any agy
conversation the app did not create; a long prompt failing on the Windows command-line limit.

## Approaches considered

1. Automatic fallback: API first, agy when the API call fails. Dropped by the owner.
2. A "Thử lại bằng agy" button in the error. Dropped by the owner.
3. **Chosen**: an engine choice in Settings, API key or agy, as in qt-ai-gui.

## How agy is called (checked on the owner's machine, agy 1.5.22)

qt-ai-gui runs agy as an agent that edits `story.json` (`agy -p "<short prompt>"
--dangerously-skip-permissions`). NovelKit only needs the JSON reply, so:

- Find agy: the path from Settings if set; else `agy.exe` / `agy.cmd` / `agy.bat` / `agy` on PATH;
  else `%LOCALAPPDATA%\agy\bin\`. Same order as qt-ai-core `find_agy`.
- Run it in a fresh empty temp folder (`novelkit-agy-<random>`), stdin piped, no console window
  (`CREATE_NO_WINDOW`), never `--dangerously-skip-permissions`:
  `agy --input-format stream-json --output-format stream-json --print-timeout 5m --disable-slash-commands [--model <id>]`
- The prompt goes in on **stdin**, one NDJSON line, never on the command line (the Mèo Truyện prompt
  with ~290 genres plus a synopsis can pass the 32K-character Windows limit):
  `{"event":"user","message":{"role":"user","content":"<system>\n\n<user>"}}`, then close stdin.
  agy has no system-prompt flag, so system and user are joined.
- Read stdout to the end; the answer is the last line `{"event":"result","result":{...}}` with
  `conversation_id`, `status` (`SUCCESS` / `ERROR`), `response`, `error`. `SUCCESS` → `response`
  is the model's text, parsed by the existing `extractJson` / `parseFillResponse` /
  `parsePickReply`. Anything else → an error with agy's `error` text (or the end of stderr).
- Afterwards, always: `agy conversations clean -y <conversation_id>` (best effort, only that id),
  then delete the temp folder. Each run otherwise leaves a conversation of ~0.5 MB+ that agy never
  deletes.
- A hard limit a little above the print timeout kills the process (and the process is killed if
  the app quits or the call is dropped).

Probe results: a one-line JSON prompt answered in 2–6 s; each call costs ~11.8K input tokens of
agy's own agent prompt on top of ours.

## Settings

`AiSettings` gains (defaults keep every current user on the API):

```ts
export type AiEngine = 'api' | 'agy';
export interface AgySettings {
  /** Empty = agy's own default model. */
  model: string;
  /** Empty = find agy on PATH, then in %LOCALAPPDATA%\agy\bin. */
  path: string;
}
// AiSettings: engine: AiEngine (default 'api'), agy: AgySettings (default { model: '', path: '' })
```

`SettingsContext` merges both with defaults like the other AI fields.

Settings → AI section:

```
Động cơ        [ API key ▾ | agy (Antigravity CLI) ]
── API key: unchanged (Nhà cung cấp, API key, Model, Base URL)
── agy:
   ✓ Đang dùng C:\Users\…\agy\bin\agy.exe (1.5.22)          [Kiểm tra lại]
     or: Chưa thấy agy. Cài: irm https://antigravity.google/cli/install.ps1 | iex,
         mở terminal gõ agy để đăng nhập Google, rồi bấm Kiểm tra lại.
   Model          [ Mặc định của agy ▾ | Gemini 4 Neon (High) | … ]   (from `agy models`)
   Đường dẫn agy  [ trống = tự tìm ]
```

The intro text of the section names all three uses (it still says only "đăng truyện mới").

## Code

- Rust `src-tauri/src/agy.rs` (new, registered in `lib.rs`):
  - `agy_status(path: Option<String>) -> { found, path, version, models: [{ id, label }], message }`
    (`agy --version`, `agy models`: skip the "Fetching…" line, `id<TAB>label` per line, ids
    without spaces only, as qt-ai-core `parse_models`).
  - `agy_generate_json(request: { system, user, model, path }) -> String` as described above.
  - Pure helpers unit-tested: model list parsing, stdin line building, result-line parsing
    (success, error, no result line), argument list.
- Frontend: one helper in `ai/client.ts`, e.g. `generateJson(ai, system, user)`, picks
  `agy_generate_json` or `ai_generate_json`; `aiFillBook` and `aiPickMeo` both use it instead of
  their own `invoke`. The content-filter retry (ask again without the synopsis) stays as it is for
  both engines.
- `isAiConfigured(ai)`: with agy, true (agy is checked when it runs; a missing agy comes back as a
  clear error pointing to Cài đặt → AI). The "chưa cấu hình AI" hints in CreateBookModal,
  EditBookModal and MeoTruyenModal keep working unchanged.
- Docs: AGENTS.md (tree, AI settings paragraph, Rust backend list) and `docs/ttc_uploader_tech.md`.

## Left to the builder

- `tokio::process` (add the `process` feature) or `std::process` in a blocking task.
- Exact Vietnamese error texts (agy missing, timeout, not logged in, quota).
- Whether `agy_status` is cached for the session or run each time the AI section opens.
