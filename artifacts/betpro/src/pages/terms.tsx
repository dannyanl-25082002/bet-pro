import { Link } from "wouter";
import LegalPage, { LegalSection } from "@/components/legal-page";
import { CONTACT_EMAIL, MIN_AGE, OPERATOR_NAME } from "@/lib/legal";

export default function TermsPage() {
  return (
    <LegalPage title="Términos y condiciones">
      <LegalSection title="1. Quién puede usar la plataforma">
        <p>Para crear una cuenta debes tener al menos {MIN_AGE} años (o la mayoría de edad que establezca la ley donde vives, si es mayor). Cada persona puede tener una sola cuenta y los datos que entregues deben ser verdaderos.</p>
        <p>Eres responsable de comprobar que apostar en línea está permitido donde te encuentras. Si no lo está, no debes usar {OPERATOR_NAME}.</p>
      </LegalSection>
      <LegalSection title="2. Tu cuenta">
        <p>Mantén tu contraseña en secreto y no la compartas. Todo lo que ocurra desde tu cuenta se considera hecho por ti. Si sospechas que alguien la usa, cambia la contraseña y avisa a soporte.</p>
        <p>Podemos bloquear o suspender una cuenta si detectamos fraude, comprobantes falsos, varias cuentas de una misma persona, o cualquier incumplimiento de estos términos.</p>
      </LegalSection>
      <LegalSection title="3. Depósitos">
        <p>Los depósitos se hacen por transferencia a los datos de pago que muestra la plataforma. Después debes enviar la referencia y una imagen del comprobante. Un administrador revisa cada solicitud y el saldo se acredita solo cuando se aprueba.</p>
        <p>Podemos rechazar un depósito o pedirte más información. Una misma referencia o transacción no puede usarse en más de un depósito. Pueden aplicarse montos mínimos y máximos.</p>
      </LegalSection>
      <LegalSection title="4. Retiros">
        <p>Al solicitar un retiro, el monto se reserva de inmediato y deja de estar disponible para apostar. Un administrador lo procesa manualmente. Los retiros se asocian al método de pago con el que tienes saldo.</p>
        <p>Si un retiro se rechaza, el monto reservado vuelve a tu saldo. Pueden aplicarse montos mínimos y máximos.</p>
      </LegalSection>
      <LegalSection title="5. Apuestas">
        <p>La cuota que se aplica es la vigente en el momento en que confirmas la apuesta. Solo se aceptan apuestas en eventos que aún no han empezado o que están en vivo y abiertos. Hay un monto mínimo y máximo por apuesta y un pago máximo por apuesta.</p>
        <p>Una apuesta confirmada no se puede cancelar ni modificar, salvo en los casos de anulación descritos más abajo. En una apuesta combinada, todas las selecciones deben acertar para que se pague.</p>
      </LegalSection>
      <LegalSection title="6. Resultados y liquidación">
        <p>Las apuestas se liquidan con el resultado oficial del evento registrado por el operador. Si un evento se cancela o se anula, las apuestas pendientes se devuelven. En una combinada, la selección anulada se retira del cálculo y las demás siguen.</p>
        <p>En mercados de línea entera (por ejemplo, más o menos de 3 goles, o un hándicap entero), si el resultado cae exactamente en la línea, esa selección se anula y se devuelve.</p>
        <p>Si se detecta un error evidente en una cuota, en un resultado o en una liquidación, podemos corregirlo, anular las apuestas afectadas y ajustar los saldos.</p>
      </LegalSection>
      <LegalSection title="7. Juego responsable">
        <p>Puedes fijar límites diarios, semanales y mensuales, y autoexcluirte por un tiempo desde tu perfil. Consulta también la página de <Link href="/responsible-gaming"><span className="text-primary hover:underline cursor-pointer">juego responsable</span></Link>.</p>
      </LegalSection>
      <LegalSection title="8. Responsabilidad">
        <p>El servicio se ofrece tal como está, sin garantía de disponibilidad continua. No somos responsables de las pérdidas propias del juego ni de interrupciones fuera de nuestro control. Nada de esto limita los derechos que la ley te reconozca.</p>
      </LegalSection>
      <LegalSection title="9. Cambios en estos términos">
        <p>Podemos actualizar estos términos. Publicaremos la nueva fecha en esta página y, si el cambio es importante, te avisaremos. Seguir usando la plataforma después del cambio implica que lo aceptas.</p>
      </LegalSection>
      <LegalSection title="10. Contacto">
        <p>Para dudas o reclamaciones, escribe a soporte desde la sección <Link href="/support"><span className="text-primary hover:underline cursor-pointer">Soporte</span></Link>{CONTACT_EMAIL ? <> o al correo <a className="text-primary hover:underline" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a></> : null}.</p>
      </LegalSection>
    </LegalPage>
  );
}
