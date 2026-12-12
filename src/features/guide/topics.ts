import type { ComponentType } from 'react';
import { CircleHelp, Coins, FilePlus2, Folder, Hourglass, Map, MonitorCheck, TrendingUp, Upload, Wrench, type LucideIcon } from 'lucide-react';
import { AbandonTopic } from './topics/AbandonTopic';
import { BoardTopic } from './topics/BoardTopic';
import { FaqTopic } from './topics/FaqTopic';
import { FolderTopic } from './topics/FolderTopic';
import { MonitorTopic } from './topics/MonitorTopic';
import { NewChaptersTopic } from './topics/NewChaptersTopic';
import { OverviewTopic } from './topics/OverviewTopic';
import { SplitVipTopic } from './topics/SplitVipTopic';
import { ToolsTopic } from './topics/ToolsTopic';
import { UploadTopic } from './topics/UploadTopic';

export interface GuideTopic {
  /** Last part of the address: /huong-dan/<id>. */
  id: string;
  title: string;
  summary: string;
  icon: LucideIcon;
  Content: ComponentType;
}

export const TOPICS: GuideTopic[] = [
  { id: 'tong-quan', title: 'NovelKit làm gì?', summary: 'Nhìn một lượt để biết app giúp được gì và nên bắt đầu từ đâu.', icon: Map, Content: OverviewTopic },
  { id: 'folder', title: 'Chuẩn bị folder chương', summary: 'Sắp file thế nào để app đọc đúng và đủ chương.', icon: Folder, Content: FolderTopic },
  { id: 'dang-chuong', title: 'Đăng chương lên TTC', summary: 'Từ lúc đăng nhập tới lúc chương lên trang, và cách chọn đúng chế độ đăng.', icon: Upload, Content: UploadTopic },
  { id: 'chia-vip', title: 'Chia chương và giá VIP', summary: 'Cắt chương dài cho dễ đọc và đặt giá tự động.', icon: Coins, Content: SplitVipTopic },
  { id: 'noi-bang', title: 'Nổi bảng qua server', summary: 'Để server đăng đều mỗi ngày thay bạn, kể cả khi tắt máy.', icon: TrendingUp, Content: BoardTopic },
  { id: 'theo-doi', title: 'Theo dõi và xử lý lỗi', summary: 'Biết server đang làm gì, và làm gì khi thấy chữ đỏ.', icon: MonitorCheck, Content: MonitorTopic },
  { id: 'chuong-moi', title: 'Khi có chương mới', summary: 'Thêm chương cho một truyện hoặc cả loạt truyện.', icon: FilePlus2, Content: NewChaptersTopic },
  { id: 'vo-ho', title: 'Giữ truyện khỏi vô hố', summary: 'Làm mới ngày cập nhật trước khi người khác nhận mất truyện.', icon: Hourglass, Content: AbandonTopic },
  { id: 'cong-cu-khac', title: 'Các công cụ khác', summary: 'Đăng truyện mới bằng AI, format, tải chương về, xem doanh thu.', icon: Wrench, Content: ToolsTopic },
  { id: 'hoi-dap', title: 'Hỏi đáp và từ hay gặp', summary: 'Trả lời nhanh những điều hay bị hỏi.', icon: CircleHelp, Content: FaqTopic },
];
