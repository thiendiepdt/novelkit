import { useState } from 'react';
import { Chapters, Example, Figure, Legend, Note, Section, Step, Steps, Table, TopicLink, Ui, type ChapterBox } from '../components/blocks';

type Mode = 'append' | 'all' | 'range';

const FOLDER = [1, 2, 3, 4, 5, 6, 7];
/** TTC has chapters 1–5; chapter 3 was edited in the folder since. */
const ON_TTC = 5;
const EDITED = 3;

const MODES: { value: Mode; label: string; from: number; text: string }[] = [
  { value: 'append', label: 'Chỉ upload chương mới', from: ON_TTC + 1, text: 'Chỉ thêm chương TTC chưa có. Chương 3 trên TTC vẫn là bản cũ.' },
  { value: 'all', label: 'Upload tất cả (ghi đè)', from: 1, text: 'Đăng lại từ chương 1. Đúng hết, nhưng lâu nhất.' },
  { value: 'range', label: 'Upload theo khoảng', from: EDITED, text: 'Chọn từ chương 3 đến chương 7: sửa được chương 3 và thêm luôn chương mới.' },
];

const sent = (from: number): ChapterBox[] =>
  FOLDER.map((n) => ({
    label: String(n),
    tone: n < from ? 'plain' : n <= ON_TTC ? 'gold' : 'jade',
    note: n < from ? 'giữ' : n <= ON_TTC ? 'ghi đè' : 'thêm',
  }));

function ModePicker() {
  const [mode, setMode] = useState<Mode>('append');
  const current = MODES.find((m) => m.value === mode)!;
  return (
    <Figure caption={current.text}>
      <div role="group" aria-label="Thử từng chế độ" className="mb-4 flex flex-wrap gap-2">
        {MODES.map((m) => (
          <button
            key={m.value}
            type="button"
            aria-pressed={m.value === mode}
            onClick={() => setMode(m.value)}
            className={`rounded-lg border px-3 py-1.5 text-sm transition-colors cursor-pointer ${
              m.value === mode ? 'border-gold bg-gold/20 font-medium text-gold' : 'border-border-main bg-bg-card-hover text-text-secondary hover:border-border-hover'
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>
      <div className="flex flex-col gap-3">
        <Chapters name="Folder trên máy" items={FOLDER.map((n) => ({ label: String(n), tone: 'gold', note: n === EDITED ? 'vừa sửa' : undefined }))} />
        <Chapters name="Khi bấm Upload" items={sent(current.from)} />
        <Legend
          items={[
            { tone: 'plain', text: 'Không đụng tới' },
            { tone: 'gold', text: 'Thay chương cũ trên TTC' },
            { tone: 'jade', text: 'Thêm chương mới' },
          ]}
        />
      </div>
    </Figure>
  );
}

export function UploadTopic() {
  return (
    <>
      <Section title="Năm bước để chương lên TTC">
        <Steps>
          <Step title="Đăng nhập TTC">
            Ở mục TTC Uploader bấm <Ui>Đăng nhập ngay</Ui>. Trang đăng nhập của TTC hiện ra, bạn đăng nhập như bình thường. Có nhiều tài khoản thì
            bấm tên tài khoản ở góc phải, chọn <Ui>Thêm tài khoản</Ui>.
          </Step>
          <Step title="Mở truyện">
            Tìm truyện trong danh sách rồi bấm <Ui>Quản lý chương</Ui>.
          </Step>
          <Step title="Chọn folder">
            Bấm <Ui>Chọn Folder</Ui> và chọn folder của truyện đó. App nhớ lại cho lần sau. Chưa có folder thì xem{' '}
            <TopicLink to="folder">cách chuẩn bị folder</TopicLink>.
          </Step>
          <Step title="So sánh trước khi đăng">
            Mở tab <Ui>So sánh & Upload</Ui> để xem chương nào mới, chương nào khác. App gợi ý cách đăng phù hợp, bấm <Ui>Chọn Mode này</Ui> là xong.
          </Step>
          <Step title="Bấm Upload">
            Để Cách đăng là <Ui>Đăng ngay</Ui> rồi bấm Upload. Đừng tắt app tới khi thanh tiến độ báo <Ui>Hoàn tất</Ui>.
          </Step>
        </Steps>
      </Section>

      <Section title="Ba chế độ đăng khác nhau chỗ nào?">
        <p>TTC đang có 5 chương. Folder có 7 chương, trong đó chương 3 bạn vừa sửa. Bấm thử từng chế độ:</p>
        <ModePicker />
      </Section>

      <Section title="Đọc bảng so sánh">
        <Table
          head={['Bảng ghi', 'Nghĩa là']}
          rows={[
            [<Ui>Khớp (Bỏ qua)</Ui>, 'Chương trên máy và trên TTC giống nhau, không cần làm gì'],
            [<Ui>Có thay đổi (Cần ghi đè)</Ui>, 'Tên chương hoặc số chữ khác nhau. Đăng lại thì bản trên TTC được thay bằng bản trên máy'],
            [<Ui>Chương mới (Thêm vào)</Ui>, 'TTC chưa có chương này'],
          ]}
        />
      </Section>

      <Section title="TTC đã có sẵn chương từ trước">
        <Example title="truyện bạn nhận tiếp từ chương 51">
          <p>
            TTC đã có 50 chương, còn folder của bạn bắt đầu từ chương 51. Điền <strong className="text-text-primary">50</strong> vào ô{' '}
            <Ui>Bỏ qua:</Ui>, app sẽ để yên 50 chương đầu.
          </p>
          <Chapters
            name="Trên TTC"
            items={[
              { label: '1–50', tone: 'plain', note: 'để yên' },
              { label: '51', tone: 'jade', note: 'file đầu tiên' },
              { label: '52', tone: 'jade' },
              { label: '53', tone: 'jade' },
            ]}
          />
        </Example>
        <Note kind="warn">
          Ghi đè là thay hẳn nội dung trên TTC, không lấy lại bản cũ được. Nếu bảng so sánh báo khác gần hết các chương, hãy xem lại ô{' '}
          <Ui>Bỏ qua:</Ui> và cách chia chương trước khi bấm Upload.
        </Note>
      </Section>
    </>
  );
}
