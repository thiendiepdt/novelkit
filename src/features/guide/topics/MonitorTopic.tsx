import type { ReactNode } from 'react';
import { AlertTriangle, CloudUpload, TrendingUp } from 'lucide-react';
import { Badge, Callout, Figure, Note, Section, Table, TopicLink, Ui } from '../components/blocks';

/** A spot of the small screen with its number. */
function Spot({ n, children }: { n: number; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Callout n={n} />
      {children}
    </span>
  );
}

/** The book list, reduced to what it tells about the server. */
function SmallScreen() {
  return (
    <div
      role="img"
      aria-label="Màn hình TTC Uploader thu nhỏ"
      className="flex flex-col gap-3 rounded-lg border border-border-main bg-bg-primary p-3 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-bold text-gold">TTC Uploader</span>
        <Spot n={1}>
          <span className="flex items-center gap-1.5 rounded-lg border border-gold/40 px-2.5 py-1 text-xs font-medium text-gold">
            <TrendingUp size={14} /> Nổi bảng
            <span className="rounded-full bg-jade/20 px-1.5 text-[10px] font-bold text-jade">2/3</span>
          </span>
        </Spot>
      </div>
      <Spot n={2}>
        <span className="flex flex-1 items-center gap-2 rounded-lg border border-crimson/30 bg-crimson/10 px-3 py-2 text-xs text-crimson">
          <AlertTriangle size={14} className="shrink-0" /> Cần đăng nhập lại TTC
        </span>
      </Spot>
      <div className="flex flex-wrap items-center gap-4 border-b border-border-main pb-2 text-xs text-text-secondary">
        Tất cả
        <Spot n={3}>
          <span className="font-semibold text-gold">Nổi bảng 3</span>
        </Spot>
        Chờ duyệt
      </div>
      <div className="flex flex-col gap-1.5 rounded-lg border border-border-main bg-bg-card px-3 py-2">
        <span className="flex flex-wrap items-center gap-2 font-semibold text-text-primary">
          Kiếm Đạo
          <Spot n={4}>
            <span className="flex items-center gap-1 rounded-full border border-gold/40 bg-gold/10 px-2 py-0.5 text-[11px] text-gold">
              <CloudUpload size={11} /> Qua server
            </span>
          </Spot>
        </span>
        <span className="flex items-center gap-2 text-xs text-text-secondary">
          <span className="h-1.5 w-40 overflow-hidden rounded-full bg-bg-card-hover">
            <span className="block h-full w-2/5 rounded-full bg-gold" />
          </span>
          120/300 chương gốc đã lên TTC
        </span>
      </div>
    </div>
  );
}

function Explained({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="mt-0.5">
        <Callout n={n} />
      </span>
      <span>{children}</span>
    </li>
  );
}

export function MonitorTopic() {
  return (
    <>
      <Section title="Bốn chỗ để xem server đang làm gì">
        <Figure caption="Màn hình TTC Uploader thu nhỏ. Mỗi số ứng với một dòng giải thích bên dưới.">
          <SmallScreen />
        </Figure>
        <ol className="flex flex-col gap-3">
          <Explained n={1}>
            Nút Nổi bảng: 2 truyện đang chạy trên tổng 3. Bấm vào để xem giờ của lượt kế, bao lâu nữa hết chương và <Ui>Lịch sử đăng</Ui>.
          </Explained>
          <Explained n={2}>Khung đỏ: chỉ hiện khi có việc cần bạn xử lý.</Explained>
          <Explained n={3}>Tab Nổi bảng: chỉ hiện các truyện đang ở trên server, kèm tiến độ.</Explained>
          <Explained n={4}>
            Nhãn <Ui>Qua server</Ui>: truyện này do server đăng.
          </Explained>
        </ol>
      </Section>

      <Section title="Nhãn trạng thái và việc cần làm">
        <Table
          head={['Nhãn', 'Nghĩa là', 'Bạn cần làm gì']}
          rows={[
            [<Badge tone="jade">Đang chạy</Badge>, 'Server đăng đúng lịch', 'Không cần làm gì'],
            [
              <Badge tone="plain">Hết chương</Badge>,
              'Mọi chương đã lên TTC',
              <>
                Có chương mới thì <TopicLink to="chuong-moi">đẩy thêm</TopicLink>
              </>,
            ],
            [
              <Badge tone="plain">Tạm dừng</Badge>,
              'Bạn đã bấm tạm dừng',
              <>
                Bấm <Ui>Chạy lại</Ui> khi muốn đăng tiếp
              </>,
            ],
            [
              <Badge tone="crimson">Cần đăng nhập lại</Badge>,
              'Phiên đăng nhập TTC hết hạn, thường sau khoảng 30 ngày',
              <>
                Bấm <Ui>Đăng nhập lại</Ui>. NovelKit tự gửi phiên mới cho server
              </>,
            ],
            [
              <Badge tone="crimson">Lỗi</Badge>,
              'Server thử 3 lần liền không được nên dừng lại',
              <>
                Đọc dòng chữ đỏ, sửa xong bấm <Ui>Chạy lại</Ui>
              </>,
            ],
          ]}
        />
        <Note>
          Server chỉ nhận phiên đăng nhập từ NovelKit. Đăng nhập TTC bằng trình duyệt khác thì server vẫn báo cần đăng nhập lại.
        </Note>
      </Section>

      <Section title="Xem kỹ từng chương">
        <p>
          Mở truyện đang ở trên server rồi vào tab <Ui>So sánh server & TTC</Ui>. Mỗi dòng là một chương, cột cuối ghi một trong ba chữ:
        </p>
        <Table
          head={['Bảng ghi', 'Nghĩa là']}
          rows={[
            [<Ui>Khớp</Ui>, 'Chương đã lên TTC đúng như trên server'],
            [<Ui>Chưa lên TTC</Ui>, 'Chương đang chờ tới lượt'],
            [<Ui>Khác nhau</Ui>, 'Bản trên TTC khác bản trên server. Nếu truyện đang chạy thì lần tới server sẽ ghi đè'],
          ]}
        />
      </Section>
    </>
  );
}
