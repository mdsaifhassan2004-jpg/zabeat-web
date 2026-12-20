import crypto from 'node:crypto';
import { randomId, roundMoney } from '../utils/crypto.js';
import { badRequest } from '../utils/errors.js';

/**
 * Posts a strictly balanced double-entry journal.
 * Every journal MUST satisfy SUM(debit_amount) === SUM(credit_amount) to 0.01 precision.
 */
export async function postBalancedJournal(db, {
  sourceModule,
  sourceReferenceId = null,
  journalType,
  description = '',
  currency = 'INR',
  entries,
}) {
  if (!Array.isArray(entries) || entries.length < 2) {
    throw badRequest('Double-entry journal requires at least two lines', 'LEDGER_INVALID_JOURNAL');
  }

  let totalDebit = 0;
  let totalCredit = 0;
  const normalized = entries.map((e) => {
    const debit = roundMoney(Number(e.debit || 0));
    const credit = roundMoney(Number(e.credit || 0));
    if (debit < 0 || credit < 0 || (debit === 0 && credit === 0) || (debit > 0 && credit > 0)) {
      throw badRequest('Each journal line must have either a positive debit or credit amount', 'LEDGER_INVALID_LINE');
    }
    totalDebit += debit;
    totalCredit += credit;
    return {
      accountCode: String(e.accountCode),
      debit,
      credit,
      counterpartyType: e.counterpartyType || null,
      counterpartyId: e.counterpartyId || null,
    };
  });

  totalDebit = roundMoney(totalDebit);
  totalCredit = roundMoney(totalCredit);
  if (Math.abs(totalDebit - totalCredit) > 0.01) {
    throw badRequest(`Unbalanced journal rejected: debits=${totalDebit}, credits=${totalCredit}`, 'LEDGER_UNBALANCED');
  }

  const journalId = randomId();
  const journalNumber = `JRN-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  await db.run(
    `INSERT INTO financial_journals (id, journal_number, source_module, source_reference_id, journal_type, description, currency)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [journalId, journalNumber, sourceModule, sourceReferenceId, journalType, description, currency]
  );

  for (const line of normalized) {
    await db.run(
      `INSERT INTO financial_journal_entries (id, journal_id, account_code, debit_amount, credit_amount, counterparty_type, counterparty_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [randomId(), journalId, line.accountCode, line.debit, line.credit, line.counterpartyType, line.counterpartyId]
    );
  }

  return { journalId, journalNumber, totalDebit, totalCredit };
}

export async function getTrialBalance(db) {
  const rows = await db.all(
    `SELECT a.code, a.name, a.account_type, a.normal_balance,
            COALESCE(SUM(e.debit_amount), 0) AS total_debits,
            COALESCE(SUM(e.credit_amount), 0) AS total_credits
     FROM financial_ledger_accounts a
     LEFT JOIN financial_journal_entries e ON e.account_code = a.code
     GROUP BY a.code, a.name, a.account_type, a.normal_balance
     ORDER BY a.code ASC`
  );
  let sumDebits = 0;
  let sumCredits = 0;
  const accounts = rows.map((r) => {
    const debits = roundMoney(Number(r.total_debits || 0));
    const credits = roundMoney(Number(r.total_credits || 0));
    sumDebits += debits;
    sumCredits += credits;
    const balance = r.normal_balance === 'debit' ? roundMoney(debits - credits) : roundMoney(credits - debits);
    return {
      code: r.code,
      name: r.name,
      accountType: r.account_type,
      normalBalance: r.normal_balance,
      totalDebits: debits,
      totalCredits: credits,
      balance,
    };
  });
  sumDebits = roundMoney(sumDebits);
  sumCredits = roundMoney(sumCredits);
  return {
    accounts,
    totalDebits: sumDebits,
    totalCredits: sumCredits,
    balanced: Math.abs(sumDebits - sumCredits) < 0.01,
  };
}
