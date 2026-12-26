import { createContext, useContext, useEffect, useState, ReactNode } from "react";
import { useGetMe, getGetMeQueryKey, setAuthTokenGetter, setUnauthorizedHandler, refreshToken as requestRefresh } from "@workspace/api-client-react";
import type { User } from "@workspace/api-client-react";

const TOKEN_KEY = "betpro_token";
const REFRESH_KEY = "betpro_refresh_token";

interface AuthContextType {
  user: User | null;
  isAdmin: boolean;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (token: string, refreshToken?: string | null) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Una sola renovación a la vez: si varias peticiones reciben 401 a la vez, comparten la misma.
let refreshInFlight: Promise<string | null> | null = null;

function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(REFRESH_KEY);
}

/** Renueva el access token con el refresh token. Devuelve null si la sesión ya no es válida. */
function renewAccessToken(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;
  const stored = localStorage.getItem(REFRESH_KEY);
  if (!stored) return Promise.resolve(null);
  refreshInFlight = (async () => {
    try {
      const res = await requestRefresh({ refreshToken: stored });
      if (!res.accessToken) return null;
      localStorage.setItem(TOKEN_KEY, res.accessToken);
      if (res.refreshToken) localStorage.setItem(REFRESH_KEY, res.refreshToken);
      return res.accessToken;
    } catch (err) {
      // Solo se cierra la sesión si el servidor la rechaza; un fallo de red no debe expulsar al usuario.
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
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));

  useEffect(() => {
    setAuthTokenGetter(() => localStorage.getItem(TOKEN_KEY));
    setUnauthorizedHandler(renewAccessToken);
    return () => setUnauthorizedHandler(null);
  }, []);

  const { data: user, isLoading, error } = useGetMe({
    query: {
      queryKey: getGetMeQueryKey(),
      enabled: !!token,
      retry: false,
    } as any
  });

  const login = (newToken: string, newRefreshToken?: string | null) => {
    localStorage.setItem(TOKEN_KEY, newToken);
    if (newRefreshToken) localStorage.setItem(REFRESH_KEY, newRefreshToken);
    else localStorage.removeItem(REFRESH_KEY);
    setToken(newToken);
  };

  const logout = () => {
    clearSession();
    setToken(null);
  };

  // Si /me falla con 401/403 ya se intentó renovar la sesión: la cuenta no es válida, se cierra.
  useEffect(() => {
    const status = (error as { status?: number } | null)?.status;
    if (status === 401 || status === 403) logout();
  }, [error]);

  return (
    <AuthContext.Provider
      value={{
        user: user || null,
        isAdmin: user?.role === "admin",
        isAuthenticated: !!user,
        isLoading,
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
