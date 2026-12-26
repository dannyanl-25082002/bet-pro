import { useEffect, useState } from "react";
import { Link } from "wouter";
import { customFetch } from "@workspace/api-client-react";
import Layout from "@/components/layout";
import { Button } from "@/components/ui/button";

type State = "loading" | "ok" | "error";

export default function VerifyEmailPage() {
  const [state, setState] = useState<State>("loading");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("token");
    if (!token) {
      setState("error");
      setMessage("El enlace no incluye el código de verificación.");
      return;
    }
    customFetch<{ message: string }>("/api/auth/verify-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    })
      .then((result) => { setState("ok"); setMessage(result.message); })
      .catch((err: any) => { setState("error"); setMessage(err?.data?.error ?? "No se pudo verificar el correo."); });
  }, []);

  return (
    <Layout>
      <div className="max-w-md mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="text-2xl font-black">Verificación de correo</h1>
        {state === "loading" && <p className="text-sm text-muted-foreground">Verificando...</p>}
        {state === "ok" && <p className="text-sm text-green-500" role="status">{message}</p>}
        {state === "error" && <p className="text-sm text-destructive" role="alert">{message}</p>}
        {state !== "loading" && (
          <Link href="/"><Button variant="outline">Ir al inicio</Button></Link>
        )}
      </div>
    </Layout>
  );
}
