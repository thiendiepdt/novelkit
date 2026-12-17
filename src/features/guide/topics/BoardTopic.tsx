import { useState } from 'react';
import { CloudUpload, Power, Trophy } from 'lucide-react';
import { Actor, Arrow, Example, Figure, Flow, Note, Section, Step, Steps, Table, TopicLink, Ui } from '../components/blocks';
import { boardPace, TURN_HOURS } from '../boardPace';
import { FIRST_BATCH_EXAMPLE, SCHEDULE_EXAMPLE } from '../examples';

const HALF_DAYS = Array.from({ length: 14 }, (_, i) => i);

/** Half days of a week, and whether the story got a chapter in each. */
function Week({ name, on }: { name: string; on: (slot: number) => boolean }) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <span className="w-40 shrink-0 text-sm text-text-primary">{name}</span>
      <div
        role="img"
        aria-label={`${name}: lên bảng ${HALF_DAYS.filter(on).length} lần trong 7 ngày`}
        className="grid flex-1 grid-cols-[repeat(14,minmax(0,1fr))] gap-1"
      >
        {HALF_DAYS.map((slot) => (
          <span
            key={slot}
            className={`flex h-9 items-center justify-center rounded border ${
              on(slot) ? 'border-jade/40 bg-jade/20 text-jade' : 'border-border-main bg-bg-card-hover'
            }`}
          >
            {on(slot) && <Trophy size={14} />}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Where a time of the day, "07:10", is on a bar of 24 hours, in percent. */
const onDay = (time: string) => {
  const [hours, minutes] = time.split(':').map(Number);
  return ((hours + minutes / 60) / 24) * 100;
};
const hourText = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

/** A day as a bar, its windows in green and a cup where the story is posted. */
function Day({ name, times }: { name: string; times: string[] }) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <span className="w-40 shrink-0 text-sm text-text-primary">
        {name} <span className="text-xs text-text-secondary">{times.join(' và ')}</span>
      </span>
      <div role="img" aria-label={`${name}: đăng lúc ${times.join(' và ')}`} className="relative h-9 flex-1 rounded border border-border-main bg-bg-card-hover">
        {SCHEDULE_EXAMPLE.windows.map(({ from, to }) => (
          <span
            key={from}
            className="absolute inset-y-0 border-x border-jade/40 bg-jade/20"
            style={{ left: `${(from / 24) * 100}%`, width: `${((to - from) / 24) * 100}%` }}
          />
        ))}
        {times.map((time) => (
          <Trophy key={time} size={14} className="absolute top-1/2 -translate-y-1/2 text-jade" style={{ left: `calc(${onDay(time)}% + 2px)` }} />
        ))}
      </div>
    </div>
  );
}

function NumberField({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
  return (
    <label className="flex flex-col gap-1 text-sm text-text-secondary">
      {label}
      <input
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Math.min(max, Math.max(min, Math.round(Number(e.target.value) || min))))}
        className="w-28 rounded-lg border border-border-main bg-bg-primary px-3 py-1.5 text-text-primary focus:border-gold/50 focus:outline-none"
      />
    </label>
  );
}

function when(hours: number): string {
  if (hours === 0) return 'Ngay khi đưa lên';
  return hours < 24 ? `Sau ${hours} giờ` : `Sau ${(hours / 24).toLocaleString('vi-VN')} ngày`;
}

function PaceCalculator() {
  const [total, setTotal] = useState(300);
  const [initialBatch, setInitialBatch] = useState(100);
  const [perTurn, setPerTurn] = useState(1);
  const pace = boardPace(total, initialBatch, perTurn);
  return (
    <Figure
      caption={
        pace.turns === 0
          ? `Cả ${total} chương lên TTC ngay một lượt, sau đó server chờ bạn đẩy chương mới.`
          : `Sau lần đầu còn ${pace.turns} lượt, khoảng ${Math.ceil(pace.days)} ngày mới hết chương. Suốt thời gian đó truyện lên bảng 2 lần mỗi ngày.`
      }
    >
      <div className="flex flex-wrap gap-4">
        <NumberField label="Số chương của truyện" value={total} min={1} max={5000} onChange={setTotal} />
        <NumberField label="Đợt đầu" value={initialBatch} min={0} max={5000} onChange={setInitialBatch} />
        <NumberField label="Mỗi lượt" value={perTurn} min={1} max={20} onChange={setPerTurn} />
      </div>
      <ol aria-label="Lịch đăng" className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {pace.posts.map((post) => (
          <li key={post.hours} className="rounded-lg border border-purple/40 bg-purple/10 px-3 py-2 text-sm">
            <span className="block text-xs text-text-secondary">{when(post.hours)}</span>
            <span className="font-semibold text-text-primary">chương {post.from === post.to ? post.from : `${post.from}–${post.to}`}</span>
          </li>
        ))}
      </ol>
    </Figure>
  );
}

export function BoardTopic() {
  return (
    <>
      <Section title="Nổi bảng là gì?">
        <p>
          TTC có bảng chương mới, liệt kê những truyện vừa có thêm chương. Đăng 300 chương một lúc thì truyện chỉ lên bảng một lần rồi trôi mất.
          Chia ra đăng đều thì ngày nào độc giả cũng thấy truyện.
        </p>
        <Figure caption="Mỗi ô là nửa ngày, chiếc cúp là lúc truyện lên bảng. Cùng số chương, đăng đều thì được nhìn thấy nhiều hơn hẳn.">
          <div className="flex flex-col gap-3">
            <Week name="Đăng hết một lượt" on={(slot) => slot === 0} />
            <Week name="Nổi bảng qua server" on={() => true} />
          </div>
        </Figure>
      </Section>

      <Section title="Server đăng thay bạn, kể cả khi tắt máy">
        <Figure caption="Bạn gửi chương lên một lần. Từ đó server tự đăng, máy của bạn tắt cũng không sao.">
          <Flow>
            <Actor tone="gold" icon={<Power size={24} />} title="Máy của bạn">
              gửi xong là tắt được
            </Actor>
            <Arrow>chương, cài đặt, phiên đăng nhập</Arrow>
            <Actor tone="purple" icon={<CloudUpload size={24} />} title="Server nổi bảng">
              chia chương, đặt giá, canh giờ
            </Actor>
            <Arrow>{`${TURN_HOURS} giờ một lượt`}</Arrow>
            <Actor tone="jade" icon={<Trophy size={24} />} title="TTC">
              truyện lên bảng chương mới
            </Actor>
          </Flow>
        </Figure>
        <p>
          Server cần phiên đăng nhập TTC để đăng thay bạn, nhưng không cần mật khẩu. Bạn gõ mật khẩu trên trang của TTC, NovelKit không giữ lại.
        </p>
      </Section>

      <Section title="Cách bật">
        <Steps>
          <Step title="Dán API key, chỉ làm một lần">
            Xin key từ người quản lý server. Bấm bánh răng ở góc trên, chọn <Ui>Server nổi bảng</Ui>, dán key rồi bấm <Ui>Kiểm tra key</Ui>.
          </Step>
          <Step title="Mở truyện và chọn folder">
            Làm như khi <TopicLink to="dang-chuong">đăng chương bình thường</TopicLink>. Chỉnh luôn cách chia và giá VIP cho vừa ý.
          </Step>
          <Step title="Chọn cách đăng">
            Ở mục Cách đăng, bấm <Ui>Nổi bảng qua server</Ui>.
          </Step>
          <Step title="Đặt nhịp đăng">
            <Ui>Đợt đầu</Ui> là số chương lên ngay để độc giả có cái đọc. <Ui>Mỗi lượt</Ui> là số chương thêm vào sau mỗi {TURN_HOURS} giờ.
          </Step>
          <Step title="Gửi lên">
            Bấm <Ui>Đưa lên server</Ui>. Vài phút sau, đợt đầu bắt đầu lên TTC.
          </Step>
        </Steps>
      </Section>

      <Section title="Nên đặt Đợt đầu và Mỗi lượt bao nhiêu?">
        <p>Điền số chương truyện của bạn rồi thử đổi hai số kia để xem lịch đăng:</p>
        <PaceCalculator />
        <Example title="một chương dài thành nhiều chương trên TTC">
          <p>
            Các số ở đây đếm theo chương trong folder. Nếu một chương dài được chia làm 3 phần thì mỗi lượt 1 chương sẽ thành 3 chương trên TTC.
          </p>
        </Example>
      </Section>

      <Section title="Chọn giờ đăng">
        <p>
          Không chỉnh gì thì server cứ hơn {TURN_HOURS} giờ đăng một lượt, rơi vào giờ nào cũng được. Muốn truyện lên bảng lúc đông độc giả thì đặt thêm
          khung giờ: bấm <Ui>Thêm khung giờ</Ui>, chọn giờ, rồi bấm <Ui>Lưu lên server</Ui>.
        </p>
        <Figure
          caption={`Vùng xanh là khung giờ ${SCHEDULE_EXAMPLE.windows.map((w) => `${hourText(w.from)}–${hourText(w.to)}`).join(' và ')}, chiếc cúp là lúc đăng. Hai khung lệch nhau ${TURN_HOURS} giờ thì mỗi ngày lên bảng đủ 2 lần; chỉ một khung thì mỗi ngày 1 lần.`}
        >
          <div className="flex flex-col gap-3">
            {SCHEDULE_EXAMPLE.days.map((times, i) => (
              <Day key={times[0]} name={`Ngày ${i + 1}`} times={times} />
            ))}
          </div>
        </Figure>
        <p>Giờ đăng trễ dần vài phút mỗi ngày là bình thường, vì hai lượt phải cách nhau hơn {TURN_HOURS} giờ. Khung rộng 3 tiếng trở lên là thoải mái.</p>
        <Table
          head={['Chỉnh gì', 'Để làm gì', 'Ở đâu']}
          rows={[
            [<Ui>Khung giờ</Ui>, 'Chỉ đăng trong những giờ này', 'Trang của truyện, dưới Cách đăng'],
            [<Ui>Cách nhau</Ui>, 'Hai lượt của một truyện cách nhau bao lâu', 'Trang của truyện, dưới Cách đăng'],
            ['Các truyện cách nhau … phút', 'Nhiều truyện không lên bảng cùng một lúc, đè lên nhau', 'Nút Nổi bảng ở danh sách truyện, riêng cho từng tài khoản TTC'],
          ]}
        />
        <Note kind="warn">
          Đặt <Ui>Cách nhau</Ui> dưới {TURN_HOURS} giờ thì chương ra nhanh hơn, nhưng truyện không lên bảng nhiều hơn: TTC chỉ tính một lần trong{' '}
          {TURN_HOURS} giờ.
        </Note>
        <Note>
          <Ui>Đợt đầu</Ui> luôn lên ngay, không chờ khung giờ. Truyện mới có {FIRST_BATCH_EXAMPLE.onTtc} chương trên TTC mà để Đợt đầu là{' '}
          {FIRST_BATCH_EXAMPLE.initialBatch} thì chương gửi thêm cũng lên ngay. Muốn chúng lên từng lượt thì giảm Đợt đầu xuống{' '}
          {FIRST_BATCH_EXAMPLE.onTtc} hoặc thấp hơn.
        </Note>
      </Section>

      <Section title="Cần nhớ">
        <Note kind="warn">
          Truyện đã ở trên server thì nút đăng thường bị khóa, để máy bạn và server không đăng chồng lên nhau. Muốn tự đăng lại thì bấm{' '}
          <Ui>Gỡ khỏi server</Ui>. Chương đã lên TTC vẫn còn nguyên. Chỉ cần ghi đè vài chương đã sửa thì dùng <Ui>Đăng lại từ chương…</Ui>, không phải gỡ.
        </Note>
        <Note>
          Sửa giá hay cách chia của truyện trên server thì phải bấm <Ui>Lưu lên server</Ui> mới có tác dụng.
        </Note>
      </Section>
    </>
  );
}
