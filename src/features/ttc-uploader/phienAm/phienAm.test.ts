import { describe, expect, it } from 'vitest';
import { parsePhienAm, phienAm, phienAmAuthor } from './phienAm';

describe('parsePhienAm', () => {
  it('reads the file as it is: BOM, Windows line ends, several readings, broken lines', () => {
    const table = parsePhienAm('\uFEFF一=nhất\r\n仐=tán/kim\r\n\r\nkhông có dấu bằng\r\n空=\r\n嗧=gia luân');
    expect([...table]).toEqual([['一', 'nhất'], ['仐', 'tán'], ['嗧', 'gia luân']]);
  });
});

describe('phienAm', () => {
  const table = parsePhienAm('约=ước\n瑟=sắt\n夫=phu\n翰=hàn\n小=tiểu\n虫=trùng\n嗧=gia luân');
  it.each([
    ['z小虫', 'Z Tiểu Trùng'],
    ['小虫MM', 'Tiểu Trùng MM'],
    ['小虫2号', 'Tiểu Trùng 2号'],
    ['约瑟夫·K', 'Ước Sắt Phu·K'],
    ['约瑟夫·约翰', 'Ước Sắt Phu·Ước Hàn'],
    ['  小  虫 ', 'Tiểu Trùng'],
    ['小嗧', 'Tiểu Gia Luân'],
    ['小虫（虫）', 'Tiểu Trùng（Trùng）'],
    ['小龘虫', 'Tiểu 龘 Trùng'],
    ['Priest', 'Priest'],
    ['', ''],
  ])('%s → %s', (name, expected) => {
    expect(phienAm(name, table)).toBe(expected);
  });
});

describe('phienAmAuthor', () => {
  it.each([
    ['唐家三少', 'Đường Gia Tam Thiếu'],
    ['我吃西红柿', 'Ngã Cật Tây Hồng Thị'],
    ['爱潜水的乌贼', 'Ái Tiềm Thủy Đích Ô Tặc'],
    ['卖报小郎君', 'Mại Báo Tiểu Lang Quân'],
    ['看我壹掵通关', 'Khán Ngã Nhất Mệnh Thông Quan'],
    ['即枫', 'Tức Phong'],
  ])('reads %s with the table of the app', async (name, expected) => {
    expect(await phienAmAuthor(name)).toBe(expected);
  });

  it('gives nothing for no name', async () => {
    expect(await phienAmAuthor('  ')).toBe('');
  });
});
