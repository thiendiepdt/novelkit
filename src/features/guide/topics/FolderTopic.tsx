import { FileText, Folder } from 'lucide-react';
import { Chapters, Example, Figure, Note, Section, Table, Ui } from '../components/blocks';

function FolderPicture({ name, files }: { name: string; files: string[] }) {
  return (
    <div className="rounded-lg border border-gold/40 bg-gold/10 p-3">
      <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-text-primary">
        <Folder size={18} className="text-gold" /> {name}
      </p>
      <ul className="flex flex-col gap-1 pl-6 text-sm">
        {files.map((file) => (
          <li key={file} className="flex items-center gap-2">
            <FileText size={14} className="shrink-0 text-text-dim" /> {file}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Sheet({ name, lines }: { name: string; lines: string[] }) {
  return (
    <div className="overflow-hidden rounded-lg border border-border-main">
      <p className="bg-bg-card-hover px-3 py-1.5 text-xs text-text-secondary">{name}</p>
      <div className="flex flex-col gap-1.5 bg-bg-primary px-3 py-3 text-sm">
        {lines.map((line) => (
          <p key={line} className={/^Chương \d/.test(line) ? 'font-semibold text-gold' : ''}>
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}

export function FolderTopic() {
  return (
    <>
      <Section title="Mỗi truyện một folder, bên trong là file .txt">
        <p>NovelKit đọc được cả hai kiểu dưới đây. Bạn quen kiểu nào thì dùng kiểu đó.</p>
        <Figure caption="Bên trái: mỗi chương một file. Bên phải: nhiều chương gộp trong một file. App đọc ra cùng một kết quả.">
          <div className="grid gap-4 md:grid-cols-2">
            <FolderPicture name="Kiếm Đạo" files={['1.txt', '2.txt', '3.txt']} />
            <FolderPicture name="Kiếm Đạo" files={['chuong 1-3.txt']} />
          </div>
        </Figure>
      </Section>

      <Section title="Dòng tên chương là quan trọng nhất">
        <p>
          App tìm những dòng bắt đầu bằng chữ <strong className="text-text-primary">Chương</strong> và một con số để biết chương mới bắt đầu từ
          đâu.
        </p>
        <Example title="một file có hai chương">
          <div className="grid gap-4 md:grid-cols-2">
            <Sheet
              name="chuong 1-2.txt"
              lines={[
                'Chương 1: Thiếu niên xuống núi',
                'Trời vừa sáng, sương còn chưa tan.',
                'Hắn đeo kiếm lên lưng.',
                'Chương 2: Gặp gỡ',
                'Quán trà ven đường khá đông.',
              ]}
            />
            <div className="flex flex-col justify-center gap-3">
              <p>App đọc ra:</p>
              <Chapters
                name="2 chương"
                items={[
                  { label: 'Chương 1', tone: 'gold', note: 'Thiếu niên xuống núi' },
                  { label: 'Chương 2', tone: 'gold', note: 'Gặp gỡ' },
                ]}
              />
            </div>
          </div>
        </Example>
      </Section>

      <Section title="File không có chữ “Chương 1”?">
        <p>
          Nếu mỗi file là một chương và dòng đầu chỉ ghi tên, ví dụ “Thiếu niên xuống núi”, hãy chọn Sắp xếp là Thứ tự file rồi tick{' '}
          <Ui>Dòng đầu = tên chương</Ui>. App sẽ lấy dòng đầu của mỗi file làm tên chương.
        </p>
      </Section>

      <Section title="Đọc không đủ chương thì xem gì?">
        <Table
          head={['Bạn thấy', 'Thường là do', 'Cách sửa']}
          rows={[
            ['App báo 0 chương', 'Không có dòng nào dạng “Chương 1”', <>Thêm dòng tên chương, hoặc tick <Ui>Dòng đầu = tên chương</Ui></>],
            ['Thiếu hẳn một file', 'File không lưu kiểu UTF-8 nên app bỏ qua', 'Mở bằng Notepad, chọn Save as, Encoding là UTF-8'],
            ['Không thấy file nào', 'File nằm trong folder con, hoặc không phải .txt', 'Để file .txt ngay trong folder đã chọn'],
            ['Chương bị lộn thứ tự', 'Số trong tên file hoặc tên chương bị sai', 'Sửa số, rồi bấm nút đọc lại cạnh tên folder'],
          ]}
        />
        <Note>Sửa file trên máy xong, nhớ bấm nút mũi tên xoay cạnh tên folder để app đọc lại.</Note>
      </Section>
    </>
  );
}
