import Link from "next/link";
export function RefundSyncButton() {
  return (
    <p>
      <Link className="button secondary" href="/admin/orders/refunds">
        Sincronizar estornos com o Asaas
      </Link>
    </p>
  );
}
