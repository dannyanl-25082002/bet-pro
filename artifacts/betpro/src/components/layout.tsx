import Navbar from "@/components/navbar";
import BetSlip from "@/components/betslip";
import Footer from "@/components/footer";
import VerifyBanner from "@/components/verify-banner";
import { useAuth } from "@/lib/auth";

export default function Layout({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  // emailVerified llega del servidor; solo se avisa cuando es exactamente false (cuentas sin verificar).
  const unverified = !!user && (user as { emailVerified?: boolean }).emailVerified === false;
  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      {unverified && <VerifyBanner />}
      <main>{children}</main>
      <Footer />
      <BetSlip />
    </div>
  );
}
