import { Link } from "wouter";
import LegalPage, { LegalSection } from "@/components/legal-page";

export default function ResponsibleGamingPage() {
  return (
    <LegalPage title="Juego responsable">
      <LegalSection title="Apostar es entretenimiento, no una fuente de ingresos">
        <p>Juega solo con dinero que puedas permitirte perder y que no necesites para gastos básicos. Nunca apuestes para recuperar lo que perdiste.</p>
      </LegalSection>
      <LegalSection title="Herramientas que tienes en tu cuenta">
        <p>En tu <Link href="/profile"><span className="text-primary hover:underline cursor-pointer">perfil</span></Link> puedes fijar límites de apuestas diarios, semanales y mensuales, y activar pausas, límites de pérdidas y depósitos, o una autoexclusión. Mientras dure una restricción no podrás apostar ni realizar depósitos. <Link href="/responsible-gaming/manage"><span className="text-primary hover:underline cursor-pointer">Gestionar mis controles</span></Link>.</p>
      </LegalSection>
      <LegalSection title="Señales de alerta">
        <ul className="list-disc pl-5 space-y-1">
          <li>Apuestas más dinero o más tiempo del que pensabas.</li>
          <li>Intentas recuperar pérdidas apostando más.</li>
          <li>Pides dinero prestado o descuidas gastos para apostar.</li>
          <li>Ocultas a tu familia o amigos cuánto apuestas.</li>
          <li>Sientes ansiedad, irritabilidad o culpa relacionadas con el juego.</li>
        </ul>
      </LegalSection>
      <LegalSection title="Si necesitas ayuda">
        <p>Habla con alguien de confianza y busca ayuda profesional o una organización de apoyo al jugador en tu país. Si quieres pausar tu cuenta o cerrarla, escríbenos desde <Link href="/support"><span className="text-primary hover:underline cursor-pointer">Soporte</span></Link>.</p>
      </LegalSection>
      <LegalSection title="Menores de edad">
        <p>Las apuestas están prohibidas para menores. Si compartes dispositivo con menores, protege tu cuenta con una contraseña segura y cierra la sesión al terminar.</p>
      </LegalSection>
    </LegalPage>
  );
}
