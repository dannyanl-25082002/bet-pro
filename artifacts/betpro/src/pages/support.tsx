import { useState } from "react";
import Layout from "@/components/layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import {
  useGetSupportTickets,
  useGetSupportTicket,
  useCreateSupportTicket,
  useAddSupportMessage,
  getGetSupportTicketsQueryKey,
  getGetSupportTicketQueryKey,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Headset, MessageCircle, Plus, Send } from "lucide-react";

const statusLabel: Record<string, string> = {
  open: "Abierto",
  in_progress: "En revisión",
  waiting_user: "Esperando tu respuesta",
  resolved: "Resuelto",
  closed: "Cerrado",
};

export default function SupportPage() {
  const { data: tickets, isLoading } = useGetSupportTickets();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const { data: selected } = useGetSupportTicket(selectedId ?? 0, { query: { enabled: !!selectedId, queryKey: getGetSupportTicketQueryKey(selectedId ?? 0) } as any });
  const createTicket = useCreateSupportTicket();
  const addMessage = useAddSupportMessage();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ subject: "", category: "Cuenta", message: "" });
  const [message, setMessage] = useState("");

  const submitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await createTicket.mutateAsync({ data: form });
      await queryClient.invalidateQueries({ queryKey: getGetSupportTicketsQueryKey() });
      setForm({ subject: "", category: "Cuenta", message: "" });
      setShowForm(false);
      setSelectedId(created.id);
      toast({ title: "Ticket creado", description: "Te responderemos lo antes posible." });
    } catch (err: any) {
      toast({ title: "No se pudo crear el ticket", description: err?.data?.error || "Revisa los datos e inténtalo de nuevo.", variant: "destructive" });
    }
  };

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId || !message.trim()) return;
    try {
      await addMessage.mutateAsync({ id: selectedId, data: { message: message.trim() } });
      setMessage("");
      await queryClient.invalidateQueries({ queryKey: getGetSupportTicketQueryKey(selectedId) });
      await queryClient.invalidateQueries({ queryKey: getGetSupportTicketsQueryKey() });
    } catch (err: any) {
      toast({ title: "No se pudo enviar", description: err?.data?.error || "Inténtalo de nuevo.", variant: "destructive" });
    }
  };

  return (
    <Layout>
      <div className="max-w-5xl mx-auto px-4 py-6 space-y-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2"><Headset className="w-5 h-5 text-primary" /><h1 className="text-2xl font-black">Centro de soporte</h1></div>
            <p className="text-sm text-muted-foreground mt-1">Estamos aquí para ayudarte con tu cuenta y tus apuestas.</p>
          </div>
          <Button onClick={() => setShowForm(v => !v)} className="gap-2"><Plus className="w-4 h-4" />Nuevo ticket</Button>
        </div>

        {showForm && (
          <form onSubmit={submitTicket} className="rounded-xl border border-border bg-card p-5 space-y-4">
            <h2 className="font-bold">Abrir una consulta</h2>
            <div className="grid sm:grid-cols-2 gap-4">
              <div className="space-y-1.5"><Label>Asunto</Label><Input value={form.subject} onChange={e => setForm({ ...form, subject: e.target.value })} minLength={4} required /></div>
              <div className="space-y-1.5"><Label>Categoría</Label><select className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm" value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}><option>Cuenta</option><option>Apuestas</option><option>Resultados</option><option>Problema técnico</option><option>Otro</option></select></div>
            </div>
            <div className="space-y-1.5"><Label>Mensaje</Label><Textarea value={form.message} onChange={e => setForm({ ...form, message: e.target.value })} minLength={5} required /></div>
            <Button type="submit" disabled={createTicket.isPending}>{createTicket.isPending ? "Enviando..." : "Enviar consulta"}</Button>
          </form>
        )}

        <div className="grid lg:grid-cols-[280px_1fr] gap-4">
          <div className="rounded-xl border border-border bg-card overflow-hidden">
            <div className="p-4 border-b border-border font-semibold">Mis tickets</div>
            {isLoading ? <div className="p-4 text-sm text-muted-foreground">Cargando...</div> : !tickets?.length ? <div className="p-5 text-sm text-muted-foreground">No tienes tickets abiertos.</div> : tickets.map(ticket => (
              <button key={ticket.id} onClick={() => setSelectedId(ticket.id)} className={`w-full text-left p-4 border-b border-border last:border-0 hover:bg-muted/40 ${selectedId === ticket.id ? "bg-primary/10" : ""}`}>
                <p className="font-medium text-sm truncate">{ticket.subject}</p>
                <p className="text-xs text-muted-foreground mt-1">{statusLabel[ticket.status] || ticket.status}</p>
              </button>
            ))}
          </div>
          <div className="rounded-xl border border-border bg-card min-h-[330px]">
            {!selected ? <div className="h-full min-h-[330px] flex flex-col items-center justify-center text-center p-8 text-muted-foreground"><MessageCircle className="w-8 h-8 mb-3" /><p>Selecciona un ticket para ver la conversación.</p></div> : (
              <div className="flex flex-col h-full">
                <div className="p-4 border-b border-border"><p className="font-bold">{selected.subject}</p><p className="text-xs text-muted-foreground mt-1">{selected.category} · {statusLabel[selected.status] || selected.status}</p></div>
                <div className="flex-1 p-4 space-y-3 max-h-[360px] overflow-y-auto">
                  {selected.messages.map(item => <div key={item.id} className={`rounded-lg p-3 text-sm ${item.senderId === selected.userId ? "bg-muted/60 mr-8" : "bg-primary/10 ml-8"}`}>{item.message}<p className="text-[10px] text-muted-foreground mt-1">{new Date(item.createdAt).toLocaleString("es-CU")}</p></div>)}
                </div>
                {selected.status !== "closed" && <form onSubmit={sendMessage} className="p-3 border-t border-border flex gap-2"><Input placeholder="Escribe una respuesta..." value={message} onChange={e => setMessage(e.target.value)} /><Button size="icon" type="submit" disabled={addMessage.isPending}><Send className="w-4 h-4" /></Button></form>}
              </div>
            )}
          </div>
        </div>
      </div>
    </Layout>
  );
}