import { Link, useLocation } from 'react-router-dom';
import { ChartColumn, CircleHelp, Home, FileText, Scissors, Upload, Download } from 'lucide-react';
import { Tooltip } from './Tooltip';
import logoUrl from '@/assets/logo.svg';

const navItems = [
  { id: 'home', icon: <Home size={20} />, path: '/', title: 'Trang chủ' },
  { id: 'text-formatter', icon: <FileText size={20} />, path: '/text-formatter', title: 'Format Truyện' },
  { id: 'chapter-splitter', icon: <Scissors size={20} />, path: '/chapter-splitter', title: 'Chia Chương' },
  { id: 'ttc-uploader', icon: <Upload size={20} />, path: '/ttc-uploader', title: 'TTC Uploader' },
  { id: 'revenue', icon: <ChartColumn size={20} />, path: '/doanh-thu', title: 'Doanh thu' },
  { id: 'downloads', icon: <Download size={20} />, path: '/downloads', title: 'Quản lý tải xuống' },
  { id: 'guide', icon: <CircleHelp size={20} />, path: '/huong-dan', title: 'Hướng dẫn sử dụng' },
];

export default function Sidebar() {
  const location = useLocation();

  return (
    <aside className="w-14 bg-bg-card border-r border-border-main flex flex-col items-center py-4 gap-2 flex-shrink-0 z-10">
      <Tooltip content="NovelKit" side="right">
        <Link to="/" className="mb-1">
          <img src={logoUrl} alt="NovelKit" className="w-9 h-9" draggable={false} />
        </Link>
      </Tooltip>
      <div className="w-7 h-px bg-border-main mb-1" />
      {navItems.map((item) => {
        // A topic of the guide has its own address below /huong-dan.
        const isActive = location.pathname === item.path || location.pathname.startsWith(`${item.path}/`);
        return (
          <Tooltip key={item.id} content={item.title} side="right">
            <Link
              to={item.path}
              className={`w-10 h-10 flex items-center justify-center rounded-xl text-xl transition-all duration-200 cursor-pointer ${
                isActive
                  ? 'bg-gold/15 text-gold border border-gold/30 shadow-[0_0_10px_rgba(212,165,116,0.1)]'
                  : 'text-text-dim border border-transparent hover:text-text-primary hover:bg-bg-hover hover:border-border-main'
              }`}
            >
              {item.icon}
            </Link>
          </Tooltip>
        );
      })}
    </aside>
  );
}
