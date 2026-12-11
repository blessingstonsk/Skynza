import { createContext, useContext } from 'react';
import type { Transaction } from './lib/types';

export type Page = 'dashboard' | 'transactions' | 'budget' | 'accounts' | 'recurring' | 'goals' | 'debt' | 'lend' | 'calendar' | 'reports' | 'settings';

export interface UI {
  month: string;
  setMonth: (m: string) => void;
  go: (p: Page, opts?: { filter?: Record<string, string> }) => void;
  openTxn: (t?: Partial<Transaction> | Transaction) => void;
  openQuick: () => void;
  navFilter: Record<string, string> | null;
}
export const UICtx = createContext<UI | null>(null);
export const useUI = () => {
  const ui = useContext(UICtx);
  if (!ui) throw new Error('UI context missing');
  return ui;
};
