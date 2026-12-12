import { createContext, useContext } from 'react';
import type { BoardEngine, BoardSnapshot } from './boardEngine';

export interface BoardContextValue {
  /** Null on the web (no provider). */
  engine: BoardEngine | null;
  snapshot: BoardSnapshot | null;
}

export const BoardContext = createContext<BoardContextValue>({ engine: null, snapshot: null });

export const useBoard = () => useContext(BoardContext);
