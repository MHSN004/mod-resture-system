'use client';

import { use, useEffect } from 'react';
import { Button, ErrorNote, Loading } from '../../../../../components/ui';
import { dateTime, label, pct, pkr } from '../../../../../lib/format';
import { useApi } from '../../../../../lib/hooks';

interface Receipt {
  restaurant: { name: string; ntn: string | null; phone: string | null };
  branch: { name: string; code: string; city: string; address: string | null; phone: string | null };
  order: {
    number: number;
    receiptNo: string;
    type: string;
    status: string;
    table: string | null;
    customerName: string | null;
    customerPhone: string | null;
    deliveryAddress: string | null;
    createdAt: string;
    paidAt: string | null;
    servedBy: string | null;
  };
  items: { name: string; modifiers: string[]; quantity: number; unitPrice: number; lineTotal: number }[];
  totals: { subtotal: number; discount: number; serviceCharge: number; serviceChargeBps: number; tax: number; taxBps: number; deliveryFee: number; total: number };
  payments: { id: string; method: string; amount: number; isRefund: boolean; tendered: number | null; change: number | null; reference: string | null }[];
  paid: number;
  balance: number;
}

/** 80mm thermal-printer friendly bill. Opens the print dialog automatically. */
export default function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: r, error } = useApi<Receipt>(`/orders/${id}/receipt`);

  useEffect(() => {
    if (r) setTimeout(() => window.print(), 300);
  }, [r]);

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!r) return <Loading />;
  const line = 'my-2 border-t border-dashed border-slate-400';

  return (
    <div className="mx-auto max-w-[320px] bg-white p-4 font-mono text-[12px] leading-snug text-black print:p-0">
      <div className="no-print mb-4 flex gap-2">
        <Button size="sm" onClick={() => window.print()}>
          Print
        </Button>
        <Button size="sm" variant="secondary" onClick={() => window.close()}>
          Close
        </Button>
      </div>
      <div className="text-center">
        <div className="text-base font-bold">{r.restaurant.name}</div>
        <div>
          {r.branch.name}, {r.branch.city}
        </div>
        {r.branch.address && <div>{r.branch.address}</div>}
        {(r.branch.phone || r.restaurant.phone) && <div>Tel: {r.branch.phone ?? r.restaurant.phone}</div>}
        {r.restaurant.ntn && <div>NTN: {r.restaurant.ntn}</div>}
      </div>
      <div className={line} />
      <div className="flex justify-between">
        <span>Bill: {r.order.receiptNo}</span>
        <span>#{r.order.number}</span>
      </div>
      <div>{dateTime(r.order.paidAt ?? r.order.createdAt)}</div>
      <div>
        {label(r.order.type)}
        {r.order.table ? ` · Table ${r.order.table}` : ''}
      </div>
      {r.order.customerName && <div>Customer: {r.order.customerName}</div>}
      {r.order.customerPhone && <div>Phone: {r.order.customerPhone}</div>}
      {r.order.deliveryAddress && <div>Address: {r.order.deliveryAddress}</div>}
      {r.order.servedBy && <div>Served by: {r.order.servedBy}</div>}
      <div className={line} />
      {r.items.map((i, idx) => (
        <div key={idx} className="mb-1">
          <div className="flex justify-between gap-2">
            <span>
              {i.quantity} x {i.name}
            </span>
            <span>{pkr(i.lineTotal)}</span>
          </div>
          {i.modifiers.length > 0 && <div className="pl-3 text-[11px]">{i.modifiers.join(', ')}</div>}
        </div>
      ))}
      <div className={line} />
      <Line k="Subtotal" v={pkr(r.totals.subtotal)} />
      {r.totals.discount > 0 && <Line k="Discount" v={`-${pkr(r.totals.discount)}`} />}
      {r.totals.serviceCharge > 0 && <Line k={`Service (${pct(r.totals.serviceChargeBps)})`} v={pkr(r.totals.serviceCharge)} />}
      {r.totals.tax > 0 && <Line k={`Sales tax (${pct(r.totals.taxBps)})`} v={pkr(r.totals.tax)} />}
      {r.totals.deliveryFee > 0 && <Line k="Delivery" v={pkr(r.totals.deliveryFee)} />}
      <div className="mt-1 flex justify-between text-sm font-bold">
        <span>TOTAL</span>
        <span>{pkr(r.totals.total)}</span>
      </div>
      {r.payments.length > 0 && <div className={line} />}
      {r.payments.map((p) => (
        <div key={p.id}>
          <Line k={`${p.isRefund ? 'Refund' : 'Paid'} ${label(p.method)}${p.reference ? ` (${p.reference})` : ''}`} v={`${p.isRefund ? '-' : ''}${pkr(p.amount)}`} />
          {p.tendered !== null && p.tendered > p.amount && (
            <>
              <Line k="  Cash received" v={pkr(p.tendered)} />
              <Line k="  Change" v={pkr(p.change ?? 0)} />
            </>
          )}
        </div>
      ))}
      {r.order.status !== 'PAID' && r.order.status !== 'CANCELLED' && (
        <div className="mt-1 flex justify-between font-bold">
          <span>BALANCE DUE</span>
          <span>{pkr(r.balance)}</span>
        </div>
      )}
      {r.order.status === 'CANCELLED' && <div className="mt-2 text-center font-bold">*** CANCELLED ***</div>}
      <div className={line} />
      <div className="text-center">Thank you! Please visit again.</div>
    </div>
  );
}

const Line = ({ k, v }: { k: string; v: string }) => (
  <div className="flex justify-between gap-2">
    <span>{k}</span>
    <span>{v}</span>
  </div>
);
