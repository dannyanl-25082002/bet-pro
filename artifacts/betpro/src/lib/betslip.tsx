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
  addSelection: (selection: BetSlipItem) => boolean;
  removeSelection: (oddsId: number) => void;
  /** Actualiza las cuotas del cupón con las vigentes que devolvió el servidor. */
  updateOdds: (changes: Array<{ oddsId: number; current: number }>) => void;
  clearSlip: () => void;
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  totalOdds: number;
  combinationMode: "standard" | "same_event";
  setCombinationMode: (mode: "standard" | "same_event") => void;
}

const BetSlipContext = createContext<BetSlipContextType | undefined>(undefined);

const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

function hasSameEventConflict(current: BetSlipItem[], next: BetSlipItem): boolean {
  if (current.some((item) => item.oddsId === next.oddsId)) return true;
  if (current.some((item) => item.marketId === next.marketId)) return true;

  const nextMarket = normalize(next.marketName);
  const nextLabel = normalize(next.oddsLabel);
  if (nextMarket.includes("ambos anotan") || nextMarket.includes("both teams to score")) {
    const nextYesNo = nextLabel === "si" || nextLabel === "yes" ? "yes"
      : nextLabel === "no" ? "no" : null;
    if (nextYesNo && current.some((item) => {
      const market = normalize(item.marketName);
      if (!market.includes("ambos anotan") && !market.includes("both teams to score")) return false;
      const label = normalize(item.oddsLabel);
      const yesNo = label === "si" || label === "yes" ? "yes" : label === "no" ? "no" : null;
      return yesNo !== null && yesNo !== nextYesNo;
    })) return true;
  }

  const nextLine = nextLabel.match(/(mas de|menos de|over|under)\s*(-?\d+(?:[.,]\d+)?)/);
  if (nextLine) {
    const direction = /^(mas de|over)/.test(nextLine[1]) ? "over" : "under";
    const value = Number(nextLine[2].replace(",", "."));
    if (current.some((item) => {
      if (normalize(item.marketName) !== nextMarket) return false;
      const match = normalize(item.oddsLabel).match(/(mas de|menos de|over|under)\s*(-?\d+(?:[.,]\d+)?)/);
      if (!match) return false;
      const otherDirection = /^(mas de|over)/.test(match[1]) ? "over" : "under";
      return otherDirection !== direction && Number(match[2].replace(",", ".")) === value;
    })) return true;
  }
  return false;
}

export function BetSlipProvider({ children }: { children: ReactNode }) {
  const [selections, setSelections] = useState<BetSlipItem[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [combinationMode, setCombinationModeState] = useState<"standard" | "same_event">("standard");

  const setCombinationMode = (mode: "standard" | "same_event") => {
    setCombinationModeState(mode);
    if (mode === "standard") {
      setSelections((prev) => {
        const seen = new Set<number>();
        return [...prev].reverse().filter((item) => {
          if (seen.has(item.eventId)) return false;
          seen.add(item.eventId);
          return true;
        }).reverse();
      });
    }
  };

  const addSelection = (selection: BetSlipItem) => {
    if (combinationMode === "same_event") {
      if (selections.length > 0 && selections.some((item) => item.eventId !== selection.eventId)) return false;
      if (hasSameEventConflict(selections, selection)) return false;
    }
    setSelections((prev) => {
      if (combinationMode === "same_event") {
        return prev.some((item) => item.oddsId === selection.oddsId) ? prev : [...prev, selection];
      }
      const filtered = prev.filter((item) => item.eventId !== selection.eventId);
      return [...filtered, selection];
    });
    setIsOpen(true);
    return true;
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
    setCombinationMode("standard");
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
        combinationMode,
        setCombinationMode,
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
