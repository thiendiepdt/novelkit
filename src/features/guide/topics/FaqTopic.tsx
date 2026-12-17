import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { Section, Table, TopicLink, Ui } from '../components/blocks';

const QUESTIONS: { question: string; answer: ReactNode }[] = [
  {
    question: 'Tắt máy thì có đăng tiếp không?',
    answer: (
      <>
        Truyện nổi bảng qua server thì có. Truyện đang <Ui>Đăng ngay</Ui> thì không, phải để app mở tới khi báo <Ui>Hoàn tất</Ui>.
      </>
    ),
  },
  {
    question: 'Vì sao nút Đăng ngay bị khóa?',
    answer: (
      <>
        Vì truyện đang ở trên server. Rê chuột vào nút để xem lý do. Muốn tự đăng thì bấm <Ui>Gỡ khỏi server</Ui> trước. Chỉ cần ghi đè vài chương đã sửa thì dùng <Ui>Đăng lại từ chương…</Ui>, không phải gỡ.
      </>
    ),
  },
  {
    question: 'Gỡ khỏi server có mất chương trên TTC không?',
    answer: 'Không. Chương đã lên TTC vẫn còn, server chỉ thôi đăng tiếp.',
  },
  {
    question: 'Đang đăng mà mất mạng thì sao?',
    answer: (
      <>
        Mở lại truyện, vào tab <Ui>So sánh & Upload</Ui> để xem chương nào đã lên, rồi đăng tiếp phần còn lại. Truyện trên server thì không liên
        quan tới mạng nhà bạn.
      </>
    ),
  },
  {
    question: 'Đổi máy tính thì làm gì?',
    answer: (
      <>
        Cài NovelKit, đăng nhập TTC và dán lại API key. Danh sách truyện trên server hiện ra như cũ. Folder chương thì bạn chép sang rồi chọn lại cho
        từng truyện.
      </>
    ),
  },
  {
    question: 'Nhiều người dùng chung một API key được không?',
    answer: 'Không nên. Ai có key cũng thấy và điều khiển được mọi truyện gắn với key đó. Mỗi người nên xin một key riêng.',
  },
  {
    question: 'Sửa chính tả chương cũ mà TTC vẫn là bản cũ?',
    answer: (
      <>
        Server chỉ thấy tên chương và số chữ, nên sửa nhẹ thì nó không biết chương đã đổi. Đẩy chương lên server xong, bấm <Ui>Đăng lại từ chương…</Ui>{' '}
        rồi nhập chương đầu tiên bạn đã sửa. Ở lượt kế server ghi đè từ chương đó tới chương mới nhất trên TTC. Xem bài{' '}
        <TopicLink to="chuong-moi">Khi có chương mới</TopicLink>.
      </>
    ),
  },
  {
    question: 'Lỡ đăng sai thì sửa thế nào?',
    answer: (
      <>
        Sửa file trong folder rồi đăng đè lên. Cách làm ở cuối bài <TopicLink to="chuong-moi">Khi có chương mới</TopicLink>.
      </>
    ),
  },
];

export function FaqTopic() {
  return (
    <>
      <Section title="Câu hỏi thường gặp">
        <div className="flex flex-col gap-2">
          {QUESTIONS.map(({ question, answer }) => (
            <details key={question} className="group rounded-lg border border-border-main bg-bg-card">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-medium text-text-primary hover:text-gold [&::-webkit-details-marker]:hidden">
                {question}
                <ChevronDown size={16} className="shrink-0 text-text-dim transition-transform group-open:rotate-180" />
              </summary>
              <div className="px-4 pb-4 text-sm leading-relaxed">{answer}</div>
            </details>
          ))}
        </div>
      </Section>

      <Section title="Từ hay gặp trong app">
        <Table
          head={['Từ', 'Nghĩa là']}
          rows={[
            ['Folder', 'Thư mục trên máy chứa các file chương của một truyện'],
            ['Chương gốc', 'Một chương trong folder, trước khi chia. Một chương gốc có thể thành nhiều chương trên TTC'],
            ['Upload, đăng', 'Đưa chương từ máy lên TTC'],
            ['Đẩy', 'Gửi chương từ máy lên server nổi bảng, chưa lên TTC ngay'],
            ['Ghi đè', 'Thay bản đang có trên TTC bằng bản mới'],
            ['Lượt', 'Một lần server đăng chương cho một truyện, thường cách nhau hơn 12 giờ'],
            ['Server', 'Máy tính chạy cả ngày đêm, đăng chương thay cho máy bạn'],
            ['API key', 'Mã riêng của bạn để dùng server nổi bảng. Giữ kín như mật khẩu'],
            ['Phiên đăng nhập', 'Dấu hiệu cho TTC biết bạn đã đăng nhập. Hết hạn thì phải đăng nhập lại'],
          ]}
        />
      </Section>
    </>
  );
}
