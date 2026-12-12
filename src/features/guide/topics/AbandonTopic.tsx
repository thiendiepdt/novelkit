import { Example, Figure, Legend, Note, Section, Step, Steps, TopicLink, Ui } from '../components/blocks';
import { ABANDON_DAYS, REUP_FROM_DAYS } from '../examples';

const DAYS = Array.from({ length: 14 }, (_, day) => day);

function dayClass(day: number): string {
  if (day >= ABANDON_DAYS) return 'border-crimson/40 bg-crimson/20 text-crimson';
  return day >= REUP_FROM_DAYS ? 'border-gold/40 bg-gold/20 text-gold' : 'border-jade/40 bg-jade/10 text-jade';
}

export function AbandonTopic() {
  return (
    <>
      <Section title="Vô hố là gì?">
        <p>
          Truyện đang ra mà {ABANDON_DAYS} ngày không có chương mới thì TTC coi là bị bỏ, gọi là vô hố. Khi đó người khác có thể nhận truyện của
          bạn.
        </p>
        <Figure caption={`Số ngày kể từ chương mới nhất. Từ ngày ${REUP_FROM_DAYS}, app chọn sẵn truyện để bạn làm mới.`}>
          <ol aria-label="Số ngày không có chương mới" className="grid grid-cols-7 gap-1.5 sm:grid-cols-[repeat(14,minmax(0,1fr))]">
            {DAYS.map((day) => (
              <li key={day} className={`rounded border py-2 text-center text-sm font-semibold tabular-nums ${dayClass(day)}`}>
                {day}
              </li>
            ))}
          </ol>
          <div className="mt-4">
            <Legend
              items={[
                { tone: 'jade', text: 'An toàn' },
                { tone: 'gold', text: 'Nên làm mới' },
                { tone: 'crimson', text: 'Đã vô hố' },
              ]}
            />
          </div>
        </Figure>
      </Section>

      <Section title="Cách giữ truyện">
        <Steps>
          <Step title="Mở cửa sổ kiểm tra">
            Bấm <Ui>Check vô hố</Ui> ở đầu danh sách truyện. App liệt kê truyện đang ra và số ngày còn lại.
          </Step>
          <Step title="Xem truyện được tick sẵn">Muốn nhắc sớm hay muộn hơn thì đổi số ngày ở đầu cửa sổ.</Step>
          <Step title="Bấm nút Reup chương 1 ở cuối cửa sổ">
            App đăng lại chương 1 từ folder. Độc giả vẫn đọc chương đó như cũ, còn TTC tính lại từ ngày 0.
          </Step>
        </Steps>
        <Example title="truyện đã 9 ngày chưa có chương mới">
          <p>Còn 3 ngày nữa là vô hố. Bạn reup chương 1, số ngày về 0 và có thêm {ABANDON_DAYS} ngày để dịch tiếp.</p>
        </Example>
        <Note>
          Truyện đang <TopicLink to="noi-bang">nổi bảng qua server</TopicLink> và còn chương thì không lo vô hố, vì ngày nào cũng có chương mới.
        </Note>
      </Section>
    </>
  );
}
