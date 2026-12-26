import { Link } from "wouter";
import { MIN_AGE, OPERATOR_NAME } from "@/lib/legal";

export default function Footer() {
  return (
    <footer className="border-t border-border mt-12 py-6 px-4 text-center text-xs text-muted-foreground space-y-2">
      <nav className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
        <Link href="/terms"><span className="hover:text-foreground cursor-pointer">Términos y condiciones</span></Link>
        <Link href="/privacy"><span className="hover:text-foreground cursor-pointer">Privacidad</span></Link>
        <Link href="/responsible-gaming"><span className="hover:text-foreground cursor-pointer">Juego responsable</span></Link>
      </nav>
      <p>+{MIN_AGE}. Apostar puede crear adicción. Juega con responsabilidad y solo con dinero que puedas permitirte perder.</p>
      <p>© {new Date().getFullYear()} {OPERATOR_NAME}</p>
    </footer>
  );
}
