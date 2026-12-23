/**
 * Hán-Việt reading of a Chinese name, character by character, from the table of Quick Translator
 * (quick-translator-engine, `QT-hop-nhat/Resources/ChinesePhienAmWords.txt`, GPLv3, copied as it
 * is: to update it, overwrite the file here).
 */
export type PhienAmTable = ReadonlyMap<string, string>;

/** Lines of `字=âm`; the first reading counts when there are several (`仐=tán/kim`). */
export function parsePhienAm(text: string): PhienAmTable {
  const table = new Map<string, string>();
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const at = line.indexOf('=');
    const reading = line.slice(at + 1).split('/')[0].trim();
    if (at > 0 && reading) table.set(line.slice(0, at), reading);
  }
  return table;
}

/** "đường gia" → "Đường Gia". Other letters keep their case: "MM" stays "MM". */
const capitalize = (words: string) =>
  words.replace(/(^|\s)(\p{Ll})/gu, (_match, lead: string, letter: string) => lead + letter.toLocaleUpperCase('vi'));

const isWord = (char: string | undefined) => char !== undefined && /[\p{L}\p{N}]/u.test(char);

/**
 * Every character of the table becomes its reading, capitalized and set apart by a space from the
 * characters and letters around it. Anything else (Latin letters, digits, "·") stays as it is,
 * except that a word starts with a capital: `z小虫` → "Z Tiểu Trùng", `约瑟夫·K` → "Ước Sắt Phu·K".
 */
export function phienAm(name: string, table: PhienAmTable): string {
  const chars = [...name.trim()];
  let out = '';
  chars.forEach((char, i) => {
    const reading = table.get(char);
    const previous = chars[i - 1];
    const joinsWord = isWord(previous) && isWord(char);
    if (joinsWord && (reading !== undefined || table.has(previous))) out += ' ';
    out += reading === undefined ? char : capitalize(reading);
  });
  return capitalize(out.replace(/\s+/g, ' '));
}

let loading: Promise<PhienAmTable> | null = null;

/** The table is ~290 KB: loaded the first time a name is read, then kept. */
function loadTable(): Promise<PhienAmTable> {
  loading ??= import('./ChinesePhienAmWords.txt?raw').then(
    (module) => parsePhienAm(module.default),
    (e) => {
      loading = null;
      throw e;
    },
  );
  return loading;
}

/** The author's name as TTC shows it, from the original name. Never asks the AI. */
export async function phienAmAuthor(original: string): Promise<string> {
  return original.trim() === '' ? '' : phienAm(original, await loadTable());
}
