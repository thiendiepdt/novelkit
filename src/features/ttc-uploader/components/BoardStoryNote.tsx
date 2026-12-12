import type { StoryView } from '../board/types';
import { StoryProgressBar } from './StoryProgressBar';

/** How far the update-board server is with a story, on its card in the "Nổi bảng" tab. */
export function BoardStoryNote({ story }: { story: StoryView | undefined }) {
  if (!story) return null;
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center gap-2">
        <StoryProgressBar posted={story.originalsOnTtc} total={story.originalsTotal} className="flex-1 max-w-xs" />
        <span className="text-text-secondary whitespace-nowrap tabular-nums">
          {story.originalsOnTtc}/{story.originalsTotal} chương gốc đã lên TTC
        </span>
      </div>
      {story.lastError && <span className="text-crimson/90 break-words">{story.lastError}</span>}
    </div>
  );
}
