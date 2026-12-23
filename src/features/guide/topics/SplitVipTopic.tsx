import { Chapters, Example, Figure, Legend, Note, Section, Table, Ui } from '../components/blocks';
import { MAX_WORDS, MIN_WORDS, SPLIT_EXAMPLES, VIP_EXAMPLE } from '../examples';

const words = (n: number) => n.toLocaleString('vi-VN');

/** One chapter and the parts it is cut into, drawn to scale. */
function SplitBar({ total, parts }: { total: number; parts: number[] }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="rounded-md border border-border-main bg-bg-card-hover px-3 py-2 text-center text-sm text-text-primary">
        Chương gốc: {words(total)} chữ
      </div>
      <div className="flex gap-1.5">
        {parts.map((part, i) => (
          <div
            key={i}
            className="min-w-0 rounded-md border border-gold/40 bg-gold/10 px-2 py-2 text-center text-sm"
            style={{ flexGrow: part, flexBasis: 0 }}
          >
            <span className="block font-semibold text-text-primary">
              ({i + 1}/{parts.length})
            </span>
            <span className="block text-xs text-text-secondary">{words(part)} chữ</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function SplitVipTopic() {
  const [three, merged] = SPLIT_EXAMPLES;
  return (
    <>
      <Section title="Chương dài được cắt thành nhiều phần">
        <p>
          Tick <Ui>Tự động chia</Ui> rồi đặt hai số: <Ui>Max:</Ui> là số chữ tối đa của một phần, <Ui>Min:</Ui> là số chữ ít nhất. App chỉ cắt ở chỗ
          xuống dòng, không cắt giữa câu.
        </p>
        <Figure
          caption={
            <>
              Cài đặt: Max {words(MAX_WORDS)}, Min {words(MIN_WORDS)}. Trên TTC, mỗi phần là một chương, tên có thêm (1/{three.parts.length}), (2/
              {three.parts.length})…
            </>
          }
        >
          <SplitBar total={three.total} parts={three.parts} />
        </Figure>
        <Example title="phần cuối quá ngắn">
          <p>
            Chương {words(merged.total)} chữ cắt theo Max {words(MAX_WORDS)} thì dư ra 600 chữ. Số này ít hơn Min nên app gộp luôn vào phần trước,
            không để một chương cụt.
          </p>
          <SplitBar total={merged.total} parts={merged.parts} />
        </Example>
        <Note kind="warn">
          Đổi Max hoặc Min khi truyện đã đăng thì số chương và tên chương thay đổi, các chương trên TTC sẽ phải ghi đè lại. Nên chốt hai số này từ
          đầu.
        </Note>
      </Section>

      <Section title="Chương dưới 500 chữ">
        <p>
          TTC không nhận chương dưới 500 chữ. Tick <Ui>Bỏ chương dưới 500 chữ</Ui> thì app không đăng những chương nguyên ngắn hơn thế (thường
          là lời tác giả), các chương sau lùi lên một số. Phần cuối của một chương bị chia mà dưới 500 chữ thì được gộp vào phần trước, không bị
          bỏ. Muốn xem các chương bị bỏ, mở tab <Ui>So sánh & Upload</Ui> rồi bấm <Ui>Hiện chương đã bỏ</Ui>.
        </p>
      </Section>

      <Section title="Đặt giá VIP">
        <p>
          Điền giá (tính bằng hoa) vào ô <Ui>VIP:</Ui>. Để 0 là miễn phí hết. TTC không nhận VIP cho những chương đầu và chương quá ngắn, nên app có
          thêm hai ô để tự bỏ qua chúng.
        </p>
        <Figure
          caption={
            <>
              Giá {VIP_EXAMPLE.price} hoa, từ chương {VIP_EXAMPLE.from}, tối thiểu {words(VIP_EXAMPLE.minWords)} chữ. Chương 52 chỉ có 900 chữ nên vẫn
              miễn phí.
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <Chapters
              name="Chương trên TTC"
              items={VIP_EXAMPLE.chapters.map(({ index, words: count, vip }) => ({
                label: String(index),
                tone: vip ? 'gold' : 'plain',
                note: vip ? `${VIP_EXAMPLE.price} hoa` : count < VIP_EXAMPLE.minWords ? `${count} chữ` : 'miễn phí',
              }))}
            />
            <Legend
              items={[
                { tone: 'plain', text: 'Miễn phí' },
                { tone: 'gold', text: 'VIP' },
              ]}
            />
          </div>
        </Figure>
        <Table
          head={['Ô trong app', 'Ý nghĩa']}
          rows={[
            [<Ui>VIP:</Ui>, 'Giá mở khóa một chương, tính bằng hoa'],
            [<Ui>Từ chương:</Ui>, 'Chương có số nhỏ hơn thì miễn phí'],
            [<Ui>Tối thiểu:</Ui>, 'Chương ít chữ hơn thì miễn phí'],
            ['Ô có hình ổ khóa', 'Sau bao lâu thì chương VIP tự mở miễn phí. Không muốn thì chọn “Không mở khóa”'],
          ]}
        />
      </Section>
    </>
  );
}
