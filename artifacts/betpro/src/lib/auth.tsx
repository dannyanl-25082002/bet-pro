import { createContext, useContext, useEffect, useState, ReactNode } from "react";
import { useGetMe, getGetMeQueryKey, setAuthTokenGetter, setUnauthorizedHandler, customFetch } from "@workspace/api-client-react";
import type { User } from "@workspace/api-client-react";

// El access token vive solo en memoria; el refresh token permanece en una cookie HttpOnly del servidor.
let accessTokenInMemory: string | null = null;

interface AuthContextType {
  user: User | null;
  isAdmin: boolean;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (token: string) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Una sola renovación a la vez: si varias peticiones reciben 401 a la vez, comparten la misma.
let refreshInFlight: Promise<string | null> | null = null;

function clearSession() {
  accessTokenInMemory = null;
}

/** Renueva el access token con el refresh token. Devuelve null si la sesión ya no es válida. */
function renewAccessToken(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const performRefresh = async () => {
        const res = await customFetch<{ accessToken?: string }>("/api/auth/refresh", { method: "POST" });
        if (!res.accessToken) return null;
        accessTokenInMemory = res.accessToken;
        return res.accessToken;
      };
      // El mutex en memoria coordina solicitudes de esta pestaña; Web Locks coordina
      // pestañas del mismo origen para que no roten simultáneamente la misma cookie.
      const lockManager = typeof navigator !== "undefined"
        ? (navigator as Navigator & { locks?: { request<T>(name: string, callback: () => Promise<T>): Promise<T> } }).locks
        : undefined;
      return lockManager
        ? await lockManager.request("betpro-refresh-token-rotation", performRefresh)
        : await performRefresh();
    } catch (err) {
      // Solo se cierra la sesión si el servidor la rechaza; un fallo de red/DB permite reintentar.
      const status = (err as { status?: number } | null)?.status;
      if (status === 401 || status === 403) clearSession();
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(null);
  const [isRestoringSession, setIsRestoringSession] = useState(true);

  useEffect(() => {
    setAuthTokenGetter(() => accessTokenInMemory);
    setUnauthorizedHandler(renewAccessToken);
    void renewAccessToken()
      .then(restoredToken => {
        if (restoredToken) setToken(restoredToken);
      })
      .finally(() => setIsRestoringSession(false));
    return () => {
      setAuthTokenGetter(null);
      setUnauthorizedHandler(null);
    };
  }, []);

  const { data: user, isLoading, error } = useGetMe({
    query: {
      queryKey: getGetMeQueryKey(),
      enabled: !!token,
      retry: false,
    } as any
  });

  const login = (newToken: string) => {
    accessTokenInMemory = newToken;
    setToken(newToken);
  };

  const logout = () => {
    // El servidor revoca la sesión y elimina la cookie HttpOnly.
    void customFetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    clearSession();
    setToken(null);
  };

  // Si /me falla con 401/403 ya se intentó renovar la sesión: la cuenta no es válida, se cierra.
  useEffect(() => {
    const status = (error as { status?: number } | null)?.status;
    if (status === 401 || status === 403) {
      clearSession();
      setToken(null);
    }
  }, [error]);

  return (
    <AuthContext.Provider
      value={{
        user: token ? user || null : null,
        isAdmin: !!token && user?.role === "admin",
        isAuthenticated: !!token && !!user,
        isLoading: isRestoringSession || (!!token && isLoading),
        login,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
