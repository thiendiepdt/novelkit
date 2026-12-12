import { CloudUpload, Folder, MonitorSmartphone, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Actor, Arrow, Figure, Flow, Legend, Section, Table, Ui } from '../components/blocks';

const GOALS: { want: string; topic: string }[] = [
  { want: 'Đăng chương từ máy lên TTC', topic: 'dang-chuong' },
  { want: 'Để truyện tự nổi bảng, kể cả khi tắt máy', topic: 'noi-bang' },
  { want: 'Cập nhật chương mới cho nhiều truyện', topic: 'chuong-moi' },
  { want: 'Chia chương dài và đặt giá VIP', topic: 'chia-vip' },
  { want: 'Giữ truyện không bị vô hố', topic: 'vo-ho' },
  { want: 'Xem truyện đang báo lỗi gì', topic: 'theo-doi' },
];

export function OverviewTopic() {
  return (
    <>
      <Section title="NovelKit đứng giữa máy bạn và TTC">
        <p>
          Bạn để chương truyện trong một folder trên máy. NovelKit đọc folder đó, chia chương, đặt giá rồi đăng lên TTC giúp bạn. Có hai cách
          đăng.
        </p>
        <Figure caption="Cùng một folder, bạn chọn một trong hai đường cho mỗi truyện.">
          <div className="flex flex-col gap-5">
            <div>
              <p className="mb-2 text-sm font-semibold text-text-primary">
                Cách 1: <Ui>Đăng ngay</Ui>
              </p>
              <Flow>
                <Actor tone="gold" icon={<Folder size={24} />} title="Folder trên máy">
                  các file chương .txt
                </Actor>
                <Arrow>đọc chương</Arrow>
                <Actor tone="gold" icon={<MonitorSmartphone size={24} />} title="NovelKit">
                  máy phải mở tới khi xong
                </Actor>
                <Arrow>đăng một lượt</Arrow>
                <Actor tone="jade" icon={<Users size={24} />} title="TTC">
                  độc giả đọc được
                </Actor>
              </Flow>
            </div>
            <div className="border-t border-border-main pt-4">
              <p className="mb-2 text-sm font-semibold text-text-primary">
                Cách 2: <Ui>Nổi bảng qua server</Ui>
              </p>
              <Flow>
                <Actor tone="gold" icon={<Folder size={24} />} title="Máy của bạn">
                  folder và NovelKit
                </Actor>
                <Arrow>gửi chương một lần</Arrow>
                <Actor tone="purple" icon={<CloudUpload size={24} />} title="Server nổi bảng">
                  giữ chương, chạy cả ngày đêm
                </Actor>
                <Arrow>12 giờ một lượt</Arrow>
                <Actor tone="jade" icon={<Users size={24} />} title="TTC">
                  truyện lên bảng đều đặn
                </Actor>
              </Flow>
            </div>
            <Legend
              items={[
                { tone: 'gold', text: 'Trên máy của bạn' },
                { tone: 'purple', text: 'Trên server nổi bảng' },
                { tone: 'jade', text: 'Trên TTC' },
              ]}
            />
          </div>
        </Figure>
      </Section>

      <Section title="Nên chọn cách nào?">
        <Table
          head={['', 'Đăng ngay', 'Nổi bảng qua server']}
          rows={[
            ['Chương lên TTC', 'Hết một lượt', 'Từng chút một, 12 giờ một lượt'],
            ['Có phải mở máy?', 'Có, tới khi đăng xong', 'Không, gửi lên xong là tắt máy được'],
            ['Cần API key?', 'Không', 'Có, xin người quản lý server'],
            ['Hợp khi', 'Cần chương lên đủ ngay', 'Muốn truyện hay xuất hiện ở bảng chương mới'],
          ]}
        />
      </Section>

      <Section title="Bạn muốn làm gì?">
        <ul className="grid gap-2 sm:grid-cols-2">
          {GOALS.map((goal) => (
            <li key={goal.topic}>
              <Link
                to={`/huong-dan/${goal.topic}`}
                className="block h-full rounded-lg border border-border-main bg-bg-card px-4 py-3 text-sm font-medium text-text-primary hover:border-gold/50 hover:text-gold"
              >
                {goal.want}
              </Link>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}
