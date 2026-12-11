import { NextRequest, NextResponse } from 'next/server';
import ExcelJS from 'exceljs';
import { prisma } from '@/lib/db';
export const runtime = 'nodejs';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const MAX_MONTHS = 120;

/**
 * Transactions as .xlsx
 *   GET /api/export?month=2026-03              one month
 *   GET /api/export?from=2026-01&to=2026-12    every month in the range, in one file
 *
 * Sheet 1 "Transactions" uses the import columns, so the file can be imported again:
 *   date | title | amount (negative = expense) | category | note | estimated (yes/no)
 * Opening balances are left out of it (import would read them as income) and are
 * listed on sheet 2 "Summary", one row per month; import only reads the first sheet.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const from = params.get('month') ?? params.get('from') ?? '';
  const to = params.get('month') ?? params.get('to') ?? '';
  if (!MONTH_RE.test(from) || !MONTH_RE.test(to)) {
    return NextResponse.json({ error: 'give month=YYYY-MM, or from=YYYY-MM&to=YYYY-MM' }, { status: 400 });
  }
  if (from > to) {
    return NextResponse.json({ error: '"from" must not be after "to"' }, { status: 400 });
  }
  const months = monthsBetween(from, to);
  if (months.length > MAX_MONTHS) {
    return NextResponse.json({ error: `at most ${MAX_MONTHS} months per export` }, { status: 400 });
  }

  const all = await prisma.transaction.findMany({
    where: { date: { gte: `${from}-01`, lt: `${nextMonth(to)}-01` } },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
  });
  const rows = all.filter((tx) => tx.type !== 'opening');

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Transactions', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  sheet.columns = [
    { header: 'date', key: 'date', width: 14, style: { numFmt: 'yyyy-mm-dd' } },
    { header: 'title', key: 'title', width: 24 },
    { header: 'amount', key: 'amount', width: 12, style: { numFmt: '#,##0.00' } },
    { header: 'category', key: 'category', width: 18 },
    { header: 'note', key: 'note', width: 28 },
    { header: 'estimated', key: 'estimated', width: 14 },
  ];

  for (const tx of rows) {
    const [y, m, d] = tx.date.split('-').map(Number);
    sheet.addRow({
      // A real date cell (UTC midnight), so Excel can sort it and import reads it back exactly
      date: new Date(Date.UTC(y, m - 1, d)),
      title: tx.title,
      amount: tx.type === 'expense' ? -tx.amount : tx.amount,
      category: tx.category,
      note: tx.note,
      estimated: tx.isEstimated ? 'yes' : 'no',
    });
  }

  styleHeader(sheet.getRow(1));
  if (rows.length > 0) {
    sheet.autoFilter = { from: 'A1', to: `F${rows.length + 1}` };
  }

  const summary = workbook.addWorksheet('Summary', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  const money = { numFmt: '#,##0.00' };
  summary.columns = [
    { header: 'month', key: 'month', width: 10 },
    { header: 'opening balance', key: 'opening', width: 16, style: money },
    { header: 'income (actual)', key: 'income', width: 16, style: money },
    { header: 'expenses (actual)', key: 'expenses', width: 18, style: money },
    { header: 'net (actual)', key: 'net', width: 14, style: money },
    { header: 'planned income', key: 'plannedIncome', width: 16, style: money },
    { header: 'planned expenses', key: 'plannedExpenses', width: 18, style: money },
    { header: 'transactions', key: 'count', width: 13 },
  ];

  const sum = (list: typeof all, type: string, planned?: boolean) =>
    cents(
      list
        .filter((tx) => tx.type === type && (planned === undefined || tx.isEstimated === planned))
        .reduce((total, tx) => total + tx.amount, 0)
    );

  for (const month of months) {
    const inMonth = all.filter((tx) => tx.date.startsWith(month));
    const opening = sum(inMonth, 'opening');
    const income = sum(inMonth, 'income', false);
    const expenses = sum(inMonth, 'expense', false);
    summary.addRow({
      month,
      opening,
      income,
      expenses,
      net: cents(opening + income - expenses),
      plannedIncome: sum(inMonth, 'income', true),
      plannedExpenses: sum(inMonth, 'expense', true),
      count: inMonth.filter((tx) => tx.type !== 'opening').length,
    });
  }

  if (months.length > 1) {
    // Opening and net are per-month balances, so they are not added up
    const total = summary.addRow({
      month: 'total',
      income: sum(rows, 'income', false),
      expenses: sum(rows, 'expense', false),
      plannedIncome: sum(rows, 'income', true),
      plannedExpenses: sum(rows, 'expense', true),
      count: rows.length,
    });
    total.font = { bold: true };
  }
  styleHeader(summary.getRow(1));

  const buffer = await workbook.xlsx.writeBuffer();
  const name = from === to ? from : `${from}-to-${to}`;

  return new NextResponse(Buffer.from(buffer), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="pocket-budget-${name}.xlsx"`,
      'Cache-Control': 'no-store',
    },
  });
}

/** Float sums leave noise like 6091.119999…; keep whole cents */
function cents(value: number): number {
  return Math.round(value * 100) / 100;
}

function nextMonth(monthKey: string): string {
  const [year, month] = monthKey.split('-').map(Number);
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;
}

function monthsBetween(from: string, to: string): string[] {
  const months: string[] = [];
  for (let m = from; m <= to && months.length <= MAX_MONTHS; m = nextMonth(m)) months.push(m);
  return months;
}

function styleHeader(row: ExcelJS.Row) {
  row.font = { bold: true };
  row.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFEEE7FF' },
  };
}
