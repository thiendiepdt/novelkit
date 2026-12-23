# Author's name read from the original name, not from the AI

Date: 2026-12-23. Asked by the owner on 2026-12-21, who approved the design in chat the same day.

## Goal

The author's name shown on TTC is the Hán-Việt reading of the original Chinese name, character by
character, from Quick Translator's table (`ChinesePhienAmWords.txt`). The AI is not asked for it:
it tends to translate the meaning (我吃西红柿 → "Ta Ăn Cà Chua" instead of "Ngã Cật Tây Hồng Thị").

## Decided

- **Table**: copied as it is into `src/features/ttc-uploader/phienAm/` (27,048 characters, one
  reading each; the first one of `仐=tán/kim`), a chunk of its own loaded on first use. To update
  it, overwrite the file. Both repos are GPLv3.
- **Reading** (`phienAm`): each character's reading is capitalized and set apart by a space;
  everything the table does not have (Latin letters, digits, "·") stays as it is.
- **Create form**: the shown name is filled in as soon as the source is read ("AI điền", or the
  cover download), also without an API key, and follows the original name typed by hand. A shown
  name the user typed is never replaced, except when the link moves to another book.
- **Edit form**: "AI điền lại" sets the shown name from the author of the source page. Editing the
  original name of a pending story by hand does not change it.
- **AI fill**: the prompt no longer mentions the author, and an `author` in a reply is ignored.

Non-goals: Mèo Truyện (it takes the story's author from TTC), names other than the author's.
