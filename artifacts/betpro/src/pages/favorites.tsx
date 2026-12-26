import Layout from "@/components/layout";
import EventCard from "@/components/event-card";
import { useGetFavorites } from "@workspace/api-client-react";
import { Star } from "lucide-react";
import ErrorState from "@/components/error-state";

export default function FavoritesPage() {
  const { data, isLoading, isError, refetch } = useGetFavorites();
  const events = Array.isArray(data) ? data : [];

  return (
    <Layout>
      <div className="max-w-5xl mx-auto px-4 py-6 space-y-6">
        <div>
          <div className="flex items-center gap-2">
            <Star className="w-5 h-5 text-primary fill-primary" />
            <h1 className="text-2xl font-black">Mis favoritos</h1>
          </div>
          <p className="text-sm text-muted-foreground mt-1">Sigue tus eventos importantes desde un solo lugar.</p>
        </div>
        {isError && !data ? (
          <ErrorState message="No se pudieron cargar tus favoritos." onRetry={() => refetch()} />
        ) : isLoading ? (
          <div className="grid sm:grid-cols-2 gap-3">
            {Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-36 rounded-xl bg-card border border-border animate-pulse" />)}
          </div>
        ) : events.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-card p-10 text-center">
            <Star className="w-8 h-8 text-muted-foreground mx-auto mb-3" />
            <p className="font-semibold">Aún no tienes eventos favoritos</p>
            <p className="text-sm text-muted-foreground mt-1">Pulsa la estrella en cualquier evento para guardarlo.</p>
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 gap-3">
            {events.map((event: any) => <EventCard key={event.id} event={event} compact />)}
          </div>
        )}
      </div>
    </Layout>
  );
}