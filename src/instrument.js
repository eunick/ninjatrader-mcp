// Instrument normalization — always resolve to the current CME front-month contract.

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

// 3rd Friday of a month (CME quarterly equity-index expiry).
function thirdFriday(year, month1) {
  const firstDay = new Date(year, month1 - 1, 1).getDay(); // 0=Sun..6=Sat
  const firstFriday = 1 + ((5 - firstDay + 7) % 7);
  return new Date(year, month1 - 1, firstFriday + 14);
}

// Current front-month suffix, e.g. "SEP26". Rolls 7 days before expiry
// (the Friday before the 3rd Friday of Mar/Jun/Sep/Dec — when volume
// migrates to the next contract, e.g. 2026-06-12 for JUN26 → SEP26).
export function currentFrontMonth(now = new Date()) {
  const year = now.getFullYear();
  for (const q of [3, 6, 9, 12]) {
    const roll = thirdFriday(year, q);
    roll.setDate(roll.getDate() - 7);
    if (now < roll) return MONTHS[q - 1] + String(year).slice(-2);
  }
  return 'MAR' + String(year + 1).slice(-2);
}

// "SEP" + "26" → sortable number for contract comparison.
function contractOrder(mon, yy) {
  return parseInt(yy, 10) * 12 + MONTHS.indexOf(mon);
}

/**
 * Resolve args.instrument to a full current contract like "MNQ SEP26".
 * Handles every form a model might pass:
 *   (omitted)      → root derived from strategy name (_MNQ_/_MES_) + front month
 *   "MNQ" / "mes"  → root + front month
 *   "MNQ 09-26"    → converted to "MNQ SEP26"
 *   "MNQ JUN26"    → auto-rolled to the front month if expired (unless pinContract=true)
 *   anything else  → passed through unchanged
 * pinContract is consumed here and never forwarded to NT8.
 */
export function normalizeInstrument(a, now = new Date()) {
  const front = currentFrontMonth(now);
  const { pinContract, ...rest } = a;
  const inst = (a.instrument ?? '').trim().toUpperCase();

  if (!inst) {
    if (!a.strategy) return rest;
    const m = /_(MNQ|MES)(_|$)/i.exec(a.strategy);
    if (!m)
      throw new Error(
        `instrument not provided and not derivable from strategy name "${a.strategy}" — ` +
        'expected _MNQ_ or _MES_ in the name, or pass instrument explicitly (e.g. "MNQ")',
      );
    return { ...rest, instrument: `${m[1].toUpperCase()} ${front}` };
  }

  // Bare root ("MNQ", "MES") → append current front month
  let m = /^(MNQ|MES)$/.exec(inst);
  if (m) return { ...rest, instrument: `${m[1]} ${front}` };

  // NT8 numeric style "MNQ 09-26" → "MNQ SEP26"
  let full = inst;
  m = /^(MNQ|MES)\s+(\d{1,2})-(\d{2})$/.exec(inst);
  if (m) full = `${m[1]} ${MONTHS[parseInt(m[2], 10) - 1]}${m[3]}`;

  // Full contract "MNQ JUN26" → roll forward if older than the front month
  m = /^(MNQ|MES)\s+([A-Z]{3})(\d{2})$/.exec(full);
  if (m && MONTHS.includes(m[2])) {
    if (pinContract) return { ...rest, instrument: full };
    const stale = contractOrder(m[2], m[3]) < contractOrder(front.slice(0, 3), front.slice(3));
    return { ...rest, instrument: stale ? `${m[1]} ${front}` : full };
  }

  return { ...rest, instrument: a.instrument }; // unknown format — pass through as given
}
