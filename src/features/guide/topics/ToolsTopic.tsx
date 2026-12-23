import { Clock, Link2, Sparkles } from 'lucide-react';
import { Actor, Arrow, Example, Figure, Flow, Note, Section, Step, Steps, Table, Ui } from '../components/blocks';

export function ToolsTopic() {
  return (
    <>
      <Section title="Đăng truyện mới, để AI điền hồ sơ">
        <p>
          Form đăng truyện của TTC có nhiều ô. Bạn chỉ cần dán link truyện gốc, AI đọc trang đó rồi điền giúp tên, thể loại, giới thiệu và ảnh
          bìa. Tên tác giả không qua AI: app phiên âm Hán-Việt từng chữ của tên gốc, như Quick Translator.
        </p>
        <Figure caption="AI chỉ điền sẵn. Bạn xem lại và sửa trước khi gửi.">
          <Flow>
            <Actor tone="plain" icon={<Link2 size={24} />} title="Link truyện gốc">
              Qidian, Fanqie, QQ, Qimao, SFACG, Faloo, JJWXC, Ciweimao
            </Actor>
            <Arrow>AI đọc trang</Arrow>
            <Actor tone="gold" icon={<Sparkles size={24} />} title="Form điền sẵn">
              bạn kiểm tra, sửa lại
            </Actor>
            <Arrow>gửi</Arrow>
            <Actor tone="jade" icon={<Clock size={24} />} title="TTC">
              chờ duyệt
            </Actor>
          </Flow>
        </Figure>
        <Steps>
          <Step title="Mở form">
            Bấm <Ui>Đăng truyện mới</Ui> ở đầu danh sách truyện.
          </Step>
          <Step title="Dán link rồi bấm AI điền">
            Lần đầu cần có API key của Gemini hoặc OpenAI. Bấm bánh răng ở góc trên, chọn mục AI để nhập.
          </Step>
          <Step title="Xem lại và gửi">
            Truyện mới nằm ở tab <Ui>Chờ duyệt</Ui> tới khi TTC duyệt.
          </Step>
        </Steps>
        <Note>
          TTC giới hạn việc tạo truyện mới theo IP. Có proxy thì bấm bánh răng ở góc trên, chọn mục <Ui>TTC Uploader</Ui>, bật
          <Ui>Dùng proxy khi tạo truyện mới</Ui> rồi dán địa chỉ proxy. Chỉ bước gửi form tạo truyện đi qua proxy.
        </Note>
      </Section>

      <Section title="Các công cụ khác">
        <Table
          head={['Công cụ', 'Dùng để', 'Nằm ở đâu']}
          rows={[
            [<Ui>Format Truyện</Ui>, 'Dán văn bản vào, app xóa khoảng trắng thừa, tách đoạn và báo chữ Trung còn sót', 'Thanh bên trái'],
            [<Ui>Chia Chương</Ui>, 'Cắt chương dài thành nhiều phần để tự copy đi nơi khác', 'Thanh bên trái'],
            [<Ui>Tải toàn bộ chương</Ui>, 'Lấy hết chương của một truyện trên TTC về máy thành file .txt', 'Trang quản lý chương, tab đầu tiên'],
            [<Ui>Doanh thu</Ui>, 'Xem truyện nào bán được nhiều, của từng tài khoản hoặc tất cả, có biểu đồ từng ngày', 'Thanh bên trái. Riêng hôm nay thì bấm ô “Hôm nay … hoa” ở góc trên'],
            [<Ui>Mèo Truyện</Ui>, 'Đưa truyện nữ lên meotruyen.com thành bản nháp', 'Nút tím cạnh truyện nữ, cần token riêng'],
          ]}
        />
        <Example title="dọn một chương vừa copy từ web">
          <p>
            Mở Format Truyện, dán chương vào rồi bấm Format. App báo nếu còn sót chữ Trung để bạn sửa. Xong thì bấm <Ui>Copy kết quả</Ui>.
          </p>
        </Example>
        <Note>TTC chỉ giữ thông báo mua chương khoảng 7 ngày. Vài ngày mở NovelKit một lần thì doanh thu không bị thiếu ngày nào.</Note>
      </Section>
    </>
  );
}
