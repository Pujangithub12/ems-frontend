import React, { useState } from "react";
import { Trash2 } from "lucide-react";
import { cleanNumberText, formatPoMoney, rowTotal, type CustomCol, type ItemRow } from "../utils/poLineItems";

export const cellInputCls =
  "w-full h-full px-2.5 py-2 text-[12px] text-left text-slate-800 bg-transparent border-0 outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-blue-500 disabled:text-slate-600";

type Props = {
  row: ItemRow;
  index: number;
  customCols: CustomCol[];
  isAdmin: boolean;
  itemsBusy: boolean;
  /** Tab out of the very last row's last cell starts a new row, like a spreadsheet. */
  isLast: boolean;
  /** The PO's Currency field, shown as the prefix of the row total. */
  currency: string;
  onUpdate: (key: string, patch: Partial<ItemRow>) => void;
  onUpdateCustom: (rowKey: string, colKey: string, value: string) => void;
  onRemove: (key: string) => void;
  onAddRow: () => void;
};

/** Unit price that makes `quantity` x price come to `total`, kept to 6 decimals (trailing zeros dropped). */
const priceForTotal = (total: number, quantity: number) => String(Number((total / quantity).toFixed(6)));

/** The row's Total Price: worked out from quantity x unit price, but also typeable. Typing a total sets the unit
 * price to total / quantity (quantity becomes 1 when it's empty or 0), so only quantity and unit price are saved
 * and the PDF, exports and finance pages keep adding up the same way. */
const TotalCell: React.FC<{ row: ItemRow; total: number; currency: string; disabled: boolean; onUpdate: Props["onUpdate"] }> = ({ row, total, currency, disabled, onUpdate }) => {
  // The text being typed while the cell has focus; null shows the worked-out total.
  const [draft, setDraft] = useState<string | null>(null);
  const change = (text: string) => {
    const clean = cleanNumberText(text);
    setDraft(clean);
    const value = parseFloat(clean);
    if (!Number.isFinite(value)) return onUpdate(row.key, { unitPrice: "" });
    const qty = parseFloat(row.quantity);
    if (Number.isFinite(qty) && qty > 0) onUpdate(row.key, { unitPrice: priceForTotal(value, qty) });
    else onUpdate(row.key, { quantity: "1", unitPrice: priceForTotal(value, 1) });
  };
  return (
    <input
      disabled={disabled}
      inputMode="decimal"
      value={draft ?? (total > 0 ? formatPoMoney(total, currency) : "")}
      onFocus={() => setDraft(total > 0 ? String(Number(total.toFixed(2))) : "")}
      onBlur={() => setDraft(null)}
      onChange={(e) => change(e.target.value)}
      title="Type a total to work out the unit price"
      className={`${cellInputCls} font-medium`}
    />
  );
};

/** One line-item row. Memoised: the parent keeps unchanged rows referentially equal and its handlers
 * stable, so typing in one cell re-renders only that row instead of the whole table. */
const PoLineItemRow = React.memo(function PoLineItemRow({ row, index, customCols, isAdmin, itemsBusy, isLast, currency, onUpdate, onUpdateCustom, onRemove, onAddRow }: Props) {
  const disabled = !isAdmin || itemsBusy;
  const total = rowTotal(row);
  return (
    <tr data-row-key={row.key} className="border-b border-slate-200 last:border-b-0">
      <td className="px-2.5 py-2 text-left text-slate-500 bg-slate-50/60 border-r border-slate-200">{index + 1}</td>
      <td className="p-0 border-r border-slate-200">
        <input
          disabled={disabled}
          value={row.itemName}
          onChange={(e) => onUpdate(row.key, { itemName: e.target.value })}
          placeholder="Item name"
          className={cellInputCls}
        />
      </td>
      <td className="p-0 border-r border-slate-200">
        <input disabled={disabled} value={row.hsnCode} onChange={(e) => onUpdate(row.key, { hsnCode: e.target.value })} className={cellInputCls} />
      </td>
      <td className="p-0 border-r border-slate-200">
        <input
          disabled={disabled}
          inputMode="decimal"
          value={row.quantity}
          onChange={(e) => onUpdate(row.key, { quantity: cleanNumberText(e.target.value) })}
          className={cellInputCls}
        />
      </td>
      <td className="p-0 border-r border-slate-200">
        <input
          disabled={disabled}
          value={row.unit}
          onChange={(e) => onUpdate(row.key, { unit: e.target.value })}
          placeholder="e.g. pcs"
          className={cellInputCls}
        />
      </td>
      {customCols.map((col) => (
        <td key={col.key} className="p-0 border-r border-slate-200">
          <input
            disabled={disabled}
            value={row.custom[col.key] ?? ""}
            onChange={(e) => onUpdateCustom(row.key, col.key, e.target.value)}
            className={cellInputCls}
          />
        </td>
      ))}
      <td className="p-0 border-r border-slate-200">
        <input
          disabled={disabled}
          inputMode="decimal"
          value={row.unitPrice}
          onChange={(e) => onUpdate(row.key, { unitPrice: cleanNumberText(e.target.value) })}
          onKeyDown={(e) => {
            if (e.key === "Tab" && !e.shiftKey && isLast && isAdmin) {
              e.preventDefault();
              onAddRow();
            }
          }}
          className={cellInputCls}
        />
      </td>
      <td className="p-0 text-center border-r border-slate-200">
        <input
          type="checkbox"
          checked={row.taxable}
          disabled={disabled}
          onChange={(e) => onUpdate(row.key, { taxable: e.target.checked })}
          title={row.taxable ? "VAT applies to this item" : "VAT does not apply to this item"}
          aria-label="VAT applies"
          className="w-4 h-4 align-middle accent-blue-900"
        />
      </td>
      <td className="p-0 bg-slate-50/60 border-r border-slate-200">
        <TotalCell row={row} total={total} currency={currency} disabled={disabled} onUpdate={onUpdate} />
      </td>
      <td className="px-1 py-1 text-center">
        {isAdmin && (
          <button
            type="button"
            onClick={() => onRemove(row.key)}
            disabled={itemsBusy}
            tabIndex={-1}
            title="Remove row"
            className="p-1.5 rounded text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
          >
            <Trash2 size={13} />
          </button>
        )}
      </td>
    </tr>
  );
});

export default PoLineItemRow;
