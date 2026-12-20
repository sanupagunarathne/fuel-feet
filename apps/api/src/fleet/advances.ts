type MonthlyAmount = { employeeId: string; month: string; amount: string };

/** Carries an employee's overpayment (advances plus salary paid beyond earnings) into later months. */
export function carryAdvances(earnings: MonthlyAmount[], advances: MonthlyAmount[]) {
  const earnedByMonth = new Map(earnings.map((row) => [`${row.employeeId}:${row.month}`, BigInt(row.amount)]));
  const advanceByMonth = new Map<string, bigint>();
  for (const row of advances) {
    const key = `${row.employeeId}:${row.month}`;
    advanceByMonth.set(key, (advanceByMonth.get(key) ?? 0n) + BigInt(row.amount));
  }
  const months = [...new Set([...earnings, ...advances].map((row) => `${row.employeeId}:${row.month}`))].sort();
  const balance = new Map<string, bigint>();
  for (const key of months) {
    const employeeId = key.slice(0, key.indexOf(':'));
    const due = (balance.get(employeeId) ?? 0n) + (advanceByMonth.get(key) ?? 0n) - (earnedByMonth.get(key) ?? 0n);
    balance.set(employeeId, due > 0n ? due : 0n);
  }
  return balance;
}
