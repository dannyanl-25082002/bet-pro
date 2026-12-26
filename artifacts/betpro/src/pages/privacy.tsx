import { Link } from "wouter";
import LegalPage, { LegalSection } from "@/components/legal-page";
import { CONTACT_EMAIL, OPERATOR_NAME } from "@/lib/legal";

export default function PrivacyPage() {
  return (
    <LegalPage title="Política de privacidad">
      <LegalSection title="1. Qué datos guardamos">
        <p>Al registrarte guardamos tu nombre, usuario, correo electrónico y teléfono, y una versión cifrada de tu contraseña (nunca la contraseña en texto). También guardamos la fecha en que aceptaste los términos.</p>
        <p>Mientras usas {OPERATOR_NAME} guardamos tu historial de apuestas, depósitos, retiros y movimientos de saldo, las imágenes de comprobantes de pago que envías, tus límites de juego y tus tickets de soporte.</p>
      </LegalSection>
      <LegalSection title="2. Para qué los usamos">
        <p>Para gestionar tu cuenta, procesar depósitos y retiros, liquidar apuestas, atender soporte, prevenir fraude y abusos, proteger la seguridad de la plataforma y cumplir obligaciones legales.</p>
      </LegalSection>
      <LegalSection title="3. Con quién los compartimos">
        <p>No vendemos tus datos. Los comparten únicamente los proveedores necesarios para operar el servicio (alojamiento e infraestructura, y envío de correos como el de recuperación de contraseña) y las autoridades cuando la ley lo exija.</p>
      </LegalSection>
      <LegalSection title="4. Cómo los protegemos">
        <p>Las contraseñas se guardan cifradas, limitamos los intentos de acceso, las sesiones caducan y las acciones del equipo de administración quedan registradas. Ningún sistema es infalible: si detectamos un incidente que te afecte, te lo comunicaremos.</p>
      </LegalSection>
      <LegalSection title="5. Cuánto tiempo los conservamos">
        <p>Mientras tu cuenta esté activa y durante el tiempo necesario para cumplir obligaciones legales, resolver disputas y prevenir fraude.</p>
      </LegalSection>
      <LegalSection title="6. Tus derechos">
        <p>Puedes pedir acceso a tus datos, corregirlos o solicitar la eliminación de tu cuenta, salvo lo que debamos conservar por ley. Escribe a <Link href="/support"><span className="text-primary hover:underline cursor-pointer">Soporte</span></Link>{CONTACT_EMAIL ? <> o a <a className="text-primary hover:underline" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a></> : null}.</p>
      </LegalSection>
      <LegalSection title="7. Almacenamiento en tu navegador">
        <p>Guardamos en tu navegador los datos de sesión necesarios para mantenerte conectado. No usamos cookies de publicidad.</p>
      </LegalSection>
      <LegalSection title="8. Menores de edad">
        <p>La plataforma está prohibida para menores de edad. Si descubrimos una cuenta de un menor, la cerraremos.</p>
      </LegalSection>
      <LegalSection title="9. Cambios">
        <p>Si cambiamos esta política, publicaremos la nueva fecha en esta página.</p>
      </LegalSection>
    </LegalPage>
  );
}
