import type { ReactNode } from 'react';
import { ArrowDown, FilePlus2 } from 'lucide-react';
import { Actor, Example, Figure, Note, Section, Step, Steps, Table, TopicLink, Ui } from '../components/blocks';

function Branch({ answer, children }: { answer: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2">
      <span className="rounded-full border border-border-main bg-bg-card-hover px-3 py-0.5 text-xs font-semibold text-text-primary">{answer}</span>
      <ArrowDown size={18} className="text-text-dim" />
      {children}
    </div>
  );
}

export function NewChaptersTopic() {
  return (
    <>
      <Section title="Một truyện có chương mới">
        <p>Việc đầu tiên luôn giống nhau: để file chương mới vào đúng folder của truyện. Sau đó đi theo sơ đồ.</p>
        <Figure caption="Không nhớ truyện có ở trên server không? Nhìn nhãn “Qua server” cạnh tên truyện.">
          <div className="flex flex-col items-center gap-2">
            <div className="flex w-full max-w-xs">
              <Actor tone="gold" icon={<FilePlus2 size={24} />} title="Thêm file vào folder">
                ví dụ 301.txt
              </Actor>
            </div>
            <ArrowDown size={18} className="text-text-dim" />
            <p className="rounded-lg border border-border-main bg-bg-card-hover px-4 py-2 text-center text-sm font-semibold text-text-primary">
              Truyện này có đang ở trên server không?
            </p>
            <div className="grid w-full gap-4 sm:grid-cols-2">
              <Branch answer="Có">
                <div className="w-full rounded-lg border border-purple/40 bg-purple/10 px-4 py-3 text-center text-sm">
                  Mở truyện, bấm <Ui>Đẩy chương mới</Ui>. Chương vào hàng chờ, server đăng khi tới lượt.
                </div>
              </Branch>
              <Branch answer="Không">
                <div className="w-full rounded-lg border border-jade/40 bg-jade/10 px-4 py-3 text-center text-sm">
                  Mở truyện, chọn <Ui>Chỉ upload chương mới</Ui> rồi bấm Upload. Chương lên TTC ngay.
                </div>
              </Branch>
            </div>
          </div>
        </Figure>
      </Section>

      <Section title="Nhiều truyện cùng có chương mới">
        <Steps>
          <Step title="Quét một lượt">
            Bấm <Ui>Quét chương mới</Ui> ở đầu danh sách truyện. App so folder của từng truyện với TTC.
          </Step>
          <Step title="Xem kết quả">Truyện chỉ có chương mới được tick sẵn. Truyện có chương cũ bị khác thì không, để bạn tự quyết.</Step>
          <Step title="Bấm nút ở cuối cửa sổ">
            Truyện thường thì chương lên thẳng TTC. Truyện trên server thì chương được gửi lên server. App tự chia đúng chỗ.
          </Step>
        </Steps>
        <Example title="sáng thứ hai có 3 truyện mới dịch xong">
          <Table
            head={['Truyện', 'App thấy', 'Bấm nút xong']}
            rows={[
              ['Kiếm Đạo', '5 chương mới, truyện thường', '5 chương lên TTC ngay'],
              ['Vạn Cổ', '10 chương mới, truyện trên server', '10 chương vào hàng chờ của server'],
              ['Long Tàng', 'Chương 12 khác TTC', 'Không làm gì, trừ khi bạn tự tick'],
            ]}
          />
        </Example>
        <Note>
          Muốn xem nhanh truyện nào có folder đi trước TTC thì mở tab <Ui>Chưa đồng bộ</Ui>. Tab này không kiểm chương cũ bị sửa, việc đó để{' '}
          <Ui>Quét chương mới</Ui> làm.
        </Note>
      </Section>

      <Section title="Sửa một chương đã đăng">
        <p>Sửa file trong folder trước. Cách đăng lại tùy truyện.</p>
        <p>
          <strong className="text-text-primary">Truyện thường:</strong> đăng lại bằng <Ui>Upload theo khoảng</Ui>, xem bài <TopicLink to="dang-chuong">Đăng chương lên TTC</TopicLink>.
        </p>
        <p>
          <strong className="text-text-primary">Truyện trên server:</strong> bấm <Ui>Đẩy chương mới</Ui>. App cho biết chương nào sẽ bị ghi đè và hỏi lại trước khi làm. Server chỉ tự
          đăng lại chương nào đổi tên hoặc lệch số chữ quá 3%. Sửa nhẹ (tên không đổi và số chữ lệch không quá 3%) thì nó không tự lên TTC, nên sau khi đẩy hãy bấm <Ui>Đăng lại từ chương…</Ui> rồi
          nhập chương đầu tiên bạn đã sửa. Ở lượt kế, server ghi đè từ chương đó tới chương mới nhất đang có trên TTC, không chờ lịch. Truyện đang tạm dừng hay lỗi thì chờ tới khi bấm <Ui>Chạy lại</Ui>.
        </p>
        <Note kind="warn">
          App và server nhận ra chương bị sửa nhờ tên chương và số chữ. Nếu chỉ sửa vài lỗi chính tả hay đổi tên một nhân vật, số chữ gần như không đổi
          nên coi như giống nhau và chương trên TTC vẫn là bản cũ. Với truyện thường, hãy đăng lại đúng chương ấy bằng <Ui>Upload theo khoảng</Ui>. Với
          truyện trên server, hãy dùng <Ui>Đăng lại từ chương…</Ui>.
        </Note>
      </Section>
    </>
  );
}
