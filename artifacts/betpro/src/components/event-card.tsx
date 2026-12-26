import { Link } from "wouter";
import { useBetSlip } from "@/lib/betslip";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth";
import { useGetFavorites, useAddFavorite, useRemoveFavorite, getGetFavoritesQueryKey } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Star } from "lucide-react";

interface OddsButton {
  oddsId: number;
  label: string;
  value: number;
  marketId: number;
  eventId: number;
  eventName: string;
  marketName: string;
}

interface EventCardProps {
  event: any;
  markets?: any[];
  compact?: boolean;
}

export default function EventCard({ event, markets, compact }: EventCardProps) {
  const { addSelection, selections } = useBetSlip();
  const { isAuthenticated } = useAuth();
  const { data: favorites } = useGetFavorites({ query: { enabled: isAuthenticated, queryKey: getGetFavoritesQueryKey() } as any });
  const addFavorite = useAddFavorite();
  const removeFavorite = useRemoveFavorite();
  const queryClient = useQueryClient();

  const homeTeam = event.homeTeam?.name ?? "Local";
  const awayTeam = event.awayTeam?.name ?? "Visitante";
  const eventName = `${homeTeam} vs ${awayTeam}`;
  const isLive = event.status === "live";
  const isFavorite = Array.isArray(favorites) && favorites.some((favorite: any) => favorite.id === event.id || favorite.eventId === event.id);

  const winnerMarket = markets?.find(m => m.type === "winner" || m.name?.toLowerCase().includes("resultado"));
  const winnerOdds = winnerMarket?.odds ?? [];

  const handleOddsClick = (odd: any) => {
    addSelection({
      oddsId: odd.id,
      eventId: event.id,
      marketId: winnerMarket?.id ?? 0,
      oddsValue: odd.value,
      oddsLabel: odd.label,
      marketName: winnerMarket?.name ?? "Resultado",
      eventName,
    } as any);
  };

  const isSelected = (oddId: number) => selections.some((s: any) => s.oddsId === oddId);

  const toggleFavorite = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isAuthenticated) return;
    if (isFavorite) await removeFavorite.mutateAsync({ eventId: event.id });
    else await addFavorite.mutateAsync({ data: { eventId: event.id } });
    await queryClient.invalidateQueries({ queryKey: getGetFavoritesQueryKey() });
  };

  const formatTime = (dateStr: string) => {
    try {
      return new Date(dateStr).toLocaleString("es-CU", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
    } catch {
      return dateStr;
    }
  };

  return (
    <div className={cn("bg-card border border-border rounded-lg p-3 hover:border-primary/40 transition-colors", compact && "p-2")}>
      {/* Header */}
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          {isLive && <span className="flex items-center gap-1 text-[10px] font-bold text-destructive"><span className="w-1.5 h-1.5 rounded-full bg-destructive animate-pulse" />EN VIVO</span>}
          <span className="text-[10px] text-muted-foreground">{event.league?.name ?? event.sport?.name}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-muted-foreground">{formatTime(event.startTime)}</span>
          {isAuthenticated && (
            <button type="button" onClick={toggleFavorite} aria-label={isFavorite ? "Quitar de favoritos" : "Añadir a favoritos"} className="text-muted-foreground hover:text-primary transition-colors">
              <Star className={cn("w-3.5 h-3.5", isFavorite && "fill-primary text-primary")} />
            </button>
          )}
        </div>
      </div>

      {/* Teams */}
      <Link href={`/event/${event.id}`}>
        <div className="flex items-center justify-between mb-3 cursor-pointer group">
          <div className="flex-1">
            <p className={cn("text-sm font-semibold group-hover:text-primary transition-colors", compact && "text-xs")}>{homeTeam}</p>
            <p className={cn("text-sm font-semibold group-hover:text-primary transition-colors mt-0.5", compact && "text-xs")}>{awayTeam}</p>
          </div>
          {isLive && (
            <div className="text-center">
              <p className="text-xl font-black text-primary">{event.homeScore ?? 0} - {event.awayScore ?? 0}</p>
            </div>
          )}
        </div>
      </Link>

      {/* Odds */}
      {winnerOdds.length > 0 && (
        <div className={cn("grid gap-1", winnerOdds.length === 2 ? "grid-cols-2" : "grid-cols-3")}>
          {winnerOdds.slice(0, 3).map((odd: any) => (
            <button
              key={odd.id}
              onClick={() => handleOddsClick(odd)}
              className={cn(
                "flex flex-col items-center py-1.5 px-2 rounded border text-xs transition-all",
                isSelected(odd.id)
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-muted/50 border-border hover:border-primary/60 hover:bg-muted text-foreground"
              )}
            >
              <span className="text-[10px] text-muted-foreground mb-0.5">{odd.label}</span>
              <span className="font-bold">{Number(odd.value).toFixed(2)}</span>
            </button>
          ))}
        </div>
      )}

      {!winnerOdds.length && (
        <Link href={`/event/${event.id}`}>
          <p className="text-xs text-center text-primary cursor-pointer hover:underline">Ver mercados</p>
        </Link>
      )}
    </div>
  );
}
