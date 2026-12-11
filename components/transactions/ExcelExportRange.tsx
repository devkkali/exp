'use client';

import { useState } from 'react';
import { getCurrentMonthKey } from '@/lib/format';
import { MonthPicker } from '@/components/ui/MonthPicker';
import { Button } from '@/components/ui/Button';

/** Several months in one .xlsx; a single month is exported from the Transactions screen */
export function ExcelExportRange() {
  const currentMonth = getCurrentMonthKey();
  const [from, setFrom] = useState(`${currentMonth.slice(0, 4)}-01`);
  const [to, setTo] = useState(currentMonth);
  const isValid = from <= to;

  function handleExport() {
    const link = document.createElement('a');
    link.href = `/api/export?from=${from}&to=${to}`;
    link.download = '';
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <p className="text-xs text-white/50">From</p>
        <MonthPicker value={from} onChange={setFrom} />
      </div>
      <div className="space-y-1">
        <p className="text-xs text-white/50">To</p>
        <MonthPicker value={to} onChange={setTo} />
      </div>

      <Button type="button" variant="secondary" fullWidth onClick={handleExport} disabled={!isValid}>
        ⬇ Export to Excel
      </Button>

      {!isValid && (
        <p className="text-xs text-red-300 text-center">&quot;From&quot; must not be after &quot;To&quot;.</p>
      )}
      <p className="text-xs text-white/30 text-center">
        All months in one file: transactions in the import columns, plus a summary per month.
      </p>
      <p className="text-xs text-white/30 text-center">
        The file can be imported again. Opening balances are only in the summary.
      </p>
    </div>
  );
}
