import { createContext, useContext, useState, ReactNode } from "react";
import type { BetSelection } from "@workspace/api-client-react";
import { combineOdds } from "@/lib/odds";

interface BetSlipItem extends BetSelection {
  eventName: string;
  marketName: string;
  oddsLabel: string;
}

interface BetSlipContextType {
  selections: BetSlipItem[];
  addSelection: (selection: BetSlipItem) => void;
  removeSelection: (oddsId: number) => void;
  /** Actualiza las cuotas del cupón con las vigentes que devolvió el servidor. */
  updateOdds: (changes: Array<{ oddsId: number; current: number }>) => void;
  clearSlip: () => void;
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  totalOdds: number;
}

const BetSlipContext = createContext<BetSlipContextType | undefined>(undefined);

export function BetSlipProvider({ children }: { children: ReactNode }) {
  const [selections, setSelections] = useState<BetSlipItem[]>([]);
  const [isOpen, setIsOpen] = useState(false);

  const addSelection = (selection: BetSlipItem) => {
    setSelections((prev) => {
      // Remove any existing selection from the same event
      const filtered = prev.filter((s) => s.eventId !== selection.eventId);
      return [...filtered, selection];
    });
    setIsOpen(true);
  };

  const removeSelection = (oddsId: number) => {
    setSelections((prev) => prev.filter((s) => s.oddsId !== oddsId));
  };

  const updateOdds = (changes: Array<{ oddsId: number; current: number }>) => {
    setSelections((prev) => prev.map((s) => {
      const change = changes.find((c) => c.oddsId === s.oddsId);
      return change ? { ...s, oddsValue: change.current } : s;
    }));
  };

  const clearSlip = () => {
    setSelections([]);
  };

  const totalOdds = combineOdds(selections.map((sel) => sel.oddsValue));

  return (
    <BetSlipContext.Provider
      value={{
        selections,
        addSelection,
        removeSelection,
        updateOdds,
        clearSlip,
        isOpen,
        setIsOpen,
        totalOdds,
      }}
    >
      {children}
    </BetSlipContext.Provider>
  );
}

export function useBetSlip() {
  const context = useContext(BetSlipContext);
  if (context === undefined) {
    throw new Error("useBetSlip must be used within a BetSlipProvider");
  }
  return context;
}
