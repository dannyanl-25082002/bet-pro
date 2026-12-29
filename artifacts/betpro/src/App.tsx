import { Switch, Route, Router as WouterRouter, Redirect } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/lib/auth";
import { BetSlipProvider } from "@/lib/betslip";

import NotFound from "@/pages/not-found";
import LoginPage from "@/pages/login";
import RegisterPage from "@/pages/register";
import ForgotPasswordPage from "@/pages/forgot-password";
import ResetPasswordPage from "@/pages/reset-password";
import LoginTwoFactorPage from "@/pages/login-2fa";
import TermsPage from "@/pages/terms";
import VerifyEmailPage from "@/pages/verify-email";
import PrivacyPage from "@/pages/privacy";
import ResponsibleGamingPage from "@/pages/responsible-gaming";
import ResponsibleGamingControlsPage from "@/pages/responsible-gaming-controls";
import HomePage from "@/pages/home";
import DashboardPage from "@/pages/dashboard";
import SportPage from "@/pages/sport";
import EventPage from "@/pages/event";
import LivePage from "@/pages/live";
import BetsPage from "@/pages/bets";
import SharedBetPage from "@/pages/shared-bet";
import WalletPage from "@/pages/wallet";
import DepositPage from "@/pages/deposit";
import WithdrawPage from "@/pages/withdraw";
import ProfilePage from "@/pages/profile";
import FavoritesPage from "@/pages/favorites";
import SupportPage from "@/pages/support";
import AdminDashboard from "@/pages/admin/dashboard";
import AdminUsers from "@/pages/admin/users";
import AdminUserDetail from "@/pages/admin/user-detail";
import AdminEvents from "@/pages/admin/events";
import AdminImportEvents from "@/pages/admin/import-events";
import AdminSports from "@/pages/admin/sports";
import AdminProviderSecrets from "@/pages/admin/provider-secrets";
import AdminDeposits from "@/pages/admin/deposits";
import AdminWithdrawals from "@/pages/admin/withdrawals";
import AdminBets from "@/pages/admin/bets";
import AdminReports from "@/pages/admin/reports";
import AdminPaymentSettings from "@/pages/admin/payment-settings";
import AdminAudit from "@/pages/admin/audit";
import AdminBettingSettings from "@/pages/admin/betting-settings";
import AdminSupportPage from "@/pages/admin/support";
import AdminSecurityPage from "@/pages/admin/security";
import AdminManualResolution from "@/pages/admin/manual-resolution";
import AdminAgeVerificationPage from "@/pages/admin/age-verification";
import AdminResponsibleGamingPage from "@/pages/admin/responsible-gaming";
import AdminPromotionsPage from "@/pages/admin/promotions";
import AdminStaffPage from "@/pages/admin/staff";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30000,
    },
  },
});

function PrivateRoute({ component: Component, adminOnly = false }: { component: React.ComponentType; adminOnly?: boolean }) {
  const { isAuthenticated, isAdmin, isLoading } = useAuth();
  if (isLoading) return <div className="min-h-screen bg-background flex items-center justify-center"><div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" /></div>;
  if (!isAuthenticated) return <Redirect to="/login" />;
  if (adminOnly && !isAdmin) return <Redirect to="/" />;
  return <Component />;
}

function PublicRoute({ component: Component }: { component: React.ComponentType }) {
  const { isAuthenticated, isLoading } = useAuth();
  if (isLoading) return <div className="min-h-screen bg-background flex items-center justify-center"><div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" role="status" aria-label="Comprobando sesión" /></div>;
  if (isAuthenticated) return <Redirect to="/" />;
  return <Component />;
}

function Router() {
  return (
    <Switch>
      <Route path="/" component={HomePage} />
      <Route path="/sports/:slug" component={SportPage} />
      <Route path="/dashboard">{() => <PrivateRoute component={DashboardPage} />}</Route>
      <Route path="/event/:id" component={EventPage} />
      <Route path="/live" component={LivePage} />
      <Route path="/bets">{() => <PrivateRoute component={BetsPage} />}</Route>
      <Route path="/shared-bets/:code" component={SharedBetPage} />
      <Route path="/wallet">{() => <PrivateRoute component={WalletPage} />}</Route>
      <Route path="/deposit">{() => <PrivateRoute component={DepositPage} />}</Route>
      <Route path="/withdraw">{() => <PrivateRoute component={WithdrawPage} />}</Route>
      <Route path="/profile">{() => <PrivateRoute component={ProfilePage} />}</Route>
      <Route path="/favorites">{() => <PrivateRoute component={FavoritesPage} />}</Route>
      <Route path="/support">{() => <PrivateRoute component={SupportPage} />}</Route>
      <Route path="/login">{() => <PublicRoute component={LoginPage} />}</Route>
      <Route path="/login/2fa" component={LoginTwoFactorPage} />
      <Route path="/register">{() => <PublicRoute component={RegisterPage} />}</Route>
      <Route path="/verify-email" component={VerifyEmailPage} />
      <Route path="/terms" component={TermsPage} />
      <Route path="/privacy" component={PrivacyPage} />
      <Route path="/responsible-gaming" component={ResponsibleGamingPage} />
      <Route path="/responsible-gaming/manage">{() => <PrivateRoute component={ResponsibleGamingControlsPage} />}</Route>
      <Route path="/forgot-password" component={ForgotPasswordPage} />
      <Route path="/reset-password" component={ResetPasswordPage} />
      <Route path="/admin">{() => <PrivateRoute component={AdminDashboard} adminOnly />}</Route>
      <Route path="/admin/users">{() => <PrivateRoute component={AdminUsers} adminOnly />}</Route>
      <Route path="/admin/users/:id">{() => <PrivateRoute component={AdminUserDetail} adminOnly />}</Route>
      <Route path="/admin/events">{() => <PrivateRoute component={AdminEvents} adminOnly />}</Route>
      <Route path="/admin/import-events">{() => <PrivateRoute component={AdminImportEvents} adminOnly />}</Route>
      <Route path="/admin/sports">{() => <PrivateRoute component={AdminSports} adminOnly />}</Route>
      <Route path="/admin/provider-secrets">{() => <PrivateRoute component={AdminProviderSecrets} adminOnly />}</Route>
      <Route path="/admin/deposits">{() => <PrivateRoute component={AdminDeposits} adminOnly />}</Route>
      <Route path="/admin/withdrawals">{() => <PrivateRoute component={AdminWithdrawals} adminOnly />}</Route>
      <Route path="/admin/bets">{() => <PrivateRoute component={AdminBets} adminOnly />}</Route>
      <Route path="/admin/reports">{() => <PrivateRoute component={AdminReports} adminOnly />}</Route>
      <Route path="/admin/payment-settings">{() => <PrivateRoute component={AdminPaymentSettings} adminOnly />}</Route>
      <Route path="/admin/audit">{() => <PrivateRoute component={AdminAudit} adminOnly />}</Route>
      <Route path="/admin/betting-settings">{() => <PrivateRoute component={AdminBettingSettings} adminOnly />}</Route>
      <Route path="/admin/support">{() => <PrivateRoute component={AdminSupportPage} adminOnly />}</Route>
      <Route path="/admin/manual-resolution">{() => <PrivateRoute component={AdminManualResolution} adminOnly />}</Route>
      <Route path="/admin/security">{() => <PrivateRoute component={AdminSecurityPage} adminOnly />}</Route>
      <Route path="/admin/age-verification">{() => <PrivateRoute component={AdminAgeVerificationPage} adminOnly />}</Route>
      <Route path="/admin/responsible-gaming">{() => <PrivateRoute component={AdminResponsibleGamingPage} adminOnly />}</Route>
      <Route path="/admin/promotions">{() => <PrivateRoute component={AdminPromotionsPage} adminOnly />}</Route>
      <Route path="/admin/staff">{() => <PrivateRoute component={AdminStaffPage} adminOnly />}</Route>
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
          <AuthProvider>
            <BetSlipProvider>
              <Router />
              <Toaster />
            </BetSlipProvider>
          </AuthProvider>
        </WouterRouter>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
