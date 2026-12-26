import { useState } from "react";
import AdminLayout from "./layout";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { useGetAdminSupportTickets, useGetSupportTicket, useUpdateAdminSupportTicket, useAddSupportMessage, getGetAdminSupportTicketsQueryKey, getGetSupportTicketQueryKey } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Headset, Send } from "lucide-react";

const labels: Record<string, string> = { open: "Abierto", in_progress: "En revisión", waiting_user: "Esperando usuario", resolved: "Resuelto", closed: "Cerrado" };

export default function AdminSupportPage() {
  const { data: tickets, isLoading } = useGetAdminSupportTickets();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const { data: selected } = useGetSupportTicket(selectedId ?? 0, { query: { enabled: !!selectedId, queryKey: getGetSupportTicketQueryKey(selectedId ?? 0) } as any });
  const update = useUpdateAdminSupportTicket();
  const addMessage = useAddSupportMessage();
  const [message, setMessage] = useState("");
  const { toast } = useToast();
  const client = useQueryClient();

  const save = async (status: string) => {
    if (!selectedId) return;
    try { await update.mutateAsync({ id: selectedId, data: { status: status as any } }); await client.invalidateQueries({ queryKey: getGetAdminSupportTicketsQueryKey() }); await client.invalidateQueries({ queryKey: getGetSupportTicketQueryKey(selectedId) }); toast({ title: "Ticket actualizado" }); } catch (err: any) { toast({ title: "No se pudo actualizar", description: err?.data?.error, variant: "destructive" }); }
  };
  const reply = async (e: React.FormEvent) => {
    e.preventDefault(); if (!selectedId || !message.trim()) return;
    await addMessage.mutateAsync({ id: selectedId, data: { message: message.trim() } }); setMessage(""); await client.invalidateQueries({ queryKey: getGetSupportTicketQueryKey(selectedId) }); await client.invalidateQueries({ queryKey: getGetAdminSupportTicketsQueryKey() });
  };

  return <AdminLayout><div className="space-y-5"><div className="flex items-center gap-2"><Headset className="w-5 h-5 text-primary" /><div><h1 className="text-2xl font-black">Soporte</h1><p className="text-sm text-muted-foreground">Gestiona las consultas de los usuarios.</p></div></div><div className="grid lg:grid-cols-[300px_1fr] gap-4"><div className="bg-card border border-border rounded-xl overflow-hidden">{isLoading ? <p className="p-4 text-sm text-muted-foreground">Cargando...</p> : !tickets?.length ? <p className="p-4 text-sm text-muted-foreground">No hay tickets.</p> : tickets.map(ticket => <button key={ticket.id} onClick={() => setSelectedId(ticket.id)} className={`w-full text-left p-4 border-b border-border hover:bg-muted/40 ${selectedId === ticket.id ? "bg-primary/10" : ""}`}><p className="font-semibold text-sm truncate">#{ticket.id} · {ticket.subject}</p><p className="text-xs text-muted-foreground mt-1">{ticket.category} · {labels[ticket.status] || ticket.status}</p></button>)}</div><div className="bg-card border border-border rounded-xl min-h-[400px]">{!selected ? <div className="min-h-[400px] flex items-center justify-center text-sm text-muted-foreground">Selecciona un ticket.</div> : <div className="flex flex-col min-h-[400px]"><div className="p-4 border-b border-border flex flex-wrap gap-2 items-center justify-between"><div><p className="font-bold">#{selected.id} · {selected.subject}</p><p className="text-xs text-muted-foreground">{selected.category} · {labels[selected.status] || selected.status}</p></div><div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => save("in_progress")}>En revisión</Button><Button size="sm" onClick={() => save("resolved")}>Resolver</Button></div></div><div className="flex-1 p-4 space-y-3 max-h-[360px] overflow-y-auto">{selected.messages.map(item => <div key={item.id} className={`rounded-lg p-3 text-sm ${item.senderId === selected.userId ? "bg-muted/60 mr-8" : "bg-primary/10 ml-8"}`}>{item.message}<p className="text-[10px] text-muted-foreground mt-1">{new Date(item.createdAt).toLocaleString("es-CU")}</p></div>)}</div><form onSubmit={reply} className="p-3 border-t border-border flex gap-2"><Textarea className="min-h-10" placeholder="Responder al usuario..." value={message} onChange={e => setMessage(e.target.value)} /><Button type="submit" size="icon" disabled={addMessage.isPending}><Send className="w-4 h-4" /></Button></form></div>}</div></div></div></AdminLayout>;
}