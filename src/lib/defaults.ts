import type { Account, Category, CategoryGroup, DB, Settings } from './types';

export const uid = (prefix = '') =>
  prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export const SERIES = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'];

type Seed = [id: string, name: string, icon: string, group: CategoryGroup, nature: 'fixed' | 'variable', children?: [string, string][]];

// Expense categories. Ids are stable slugs so imports/rules can refer to them.
const EXPENSE: Seed[] = [
  ['family', 'Family', '👨‍👩‍👧', 'family', 'fixed', [['family-parents', 'Parents'], ['family-siblings', 'Siblings'], ['family-support', 'Support / Others']]],
  ['rent', 'Rent', '🏠', 'housing', 'fixed'],
  ['food', 'Food', '🍽️', 'food', 'variable', [['food-breakfast', 'Breakfast'], ['food-lunch', 'Lunch'], ['food-dinner', 'Dinner'], ['food-snacks', 'Snacks'], ['food-tea', 'Tea / Coffee / Juice'], ['food-groceries', 'Groceries'], ['food-eatingout', 'Eating Out']]],
  ['transport', 'Transportation', '🛵', 'transport', 'variable', [['transport-petrol', 'Petrol'], ['transport-public', 'Public Transport'], ['transport-auto', 'Auto / Cab'], ['transport-vehicle', 'Vehicle Service'], ['transport-other', 'Other']]],
  ['recharge', 'Recharge', '📱', 'bills', 'fixed'],
  ['electricity', 'Electricity', '💡', 'bills', 'fixed'],
  ['internet', 'Internet', '🌐', 'bills', 'fixed'],
  ['subscriptions', 'Subscriptions', '🔁', 'bills', 'fixed'],
  ['emi', 'EMI', '🏦', 'debt', 'fixed'],
  ['shopping', 'Shopping', '🛍️', 'shopping', 'variable', [['shopping-clothes', 'Clothes'], ['shopping-essentials', 'Essentials'], ['shopping-gifts', 'Gifts'], ['shopping-other', 'Other']]],
  ['medical', 'Medical', '💊', 'health', 'variable'],
  ['education', 'Education', '📚', 'education', 'variable', [['education-print', 'Print / Stationery'], ['education-fees', 'Fees']]],
  ['entertainment', 'Entertainment', '🎬', 'entertainment', 'variable', [['entertainment-sports', 'Sports'], ['entertainment-movies', 'Movies'], ['entertainment-other', 'Other']]],
  ['personal', 'Personal', '🧴', 'personal', 'variable'],
  ['savings', 'Savings / Investment', '🐖', 'savings', 'fixed'],
  ['bankcharges', 'ATM / Bank Charges', '🏧', 'bills', 'variable'],
  ['misc', 'Miscellaneous', '📦', 'other', 'variable'],
];

const INCOME: [string, string, string][] = [
  ['salary', 'Salary / Stipend', '💼'],
  ['freelance', 'Freelance', '🧑‍💻'],
  ['refund', 'Refund', '↩️'],
  ['interest', 'Interest', '📈'],
  ['otherincome', 'Other Income', '💰'],
];

export function defaultCategories(): Category[] {
  const out: Category[] = [];
  let sort = 0;
  EXPENSE.forEach(([id, name, icon, group, nature, children], i) => {
    const color = SERIES[i % SERIES.length];
    out.push({ id, name, icon, group, nature, type: 'expense', parentId: '', color, archived: false, sort: sort++ });
    children?.forEach(([cid, cname]) =>
      out.push({ id: cid, name: cname, icon: '', group, nature, type: 'expense', parentId: id, color, archived: false, sort: sort++ }),
    );
  });
  INCOME.forEach(([id, name, icon], i) =>
    out.push({ id, name, icon, group: 'other', nature: 'variable', type: 'income', parentId: '', color: SERIES[i], archived: false, sort: sort++ }),
  );
  return out;
}

const acct = (id: string, name: string, type: Account['type'], color: string, sort: number): Account => ({
  id, name, type, openingBalance: 0, color, archived: false, lowBalanceAlert: 0, creditLimit: 0, statementDay: 0, dueDay: 0, minPaymentPct: 5, sort,
});

export function defaultAccounts(): Account[] {
  // Mirrors the "Cash" and "Gpay" balances tracked at the bottom of each month in the old sheet.
  return [acct('acc-bank', 'Bank / GPay', 'bank', SERIES[0], 0), acct('acc-cash', 'Cash', 'cash', SERIES[2], 1)];
}

export function defaultSettings(): Settings {
  return {
    monthlySavingsTarget: 0,
    monthlyBudget: 0,
    upcomingDays: 7,
    alertBills: true,
    alertBudget: true,
    alertLowBalance: true,
    alertCardDue: true,
    alertRecurring: true,
    alertHighSpending: true,
    alertSavingsMissed: true,
    cardUtilWarnPct: 30,
    emailReminders: false,
    theme: 'system',
    lockHash: '',
    lockSalt: '',
    lockIterations: 210000,
    lockTimeout: 5,
    lockOff: false,
    lockDevices: '',
  };
}

export function emptyDB(): DB {
  return {
    transactions: [],
    categories: defaultCategories(),
    accounts: defaultAccounts(),
    budgets: [],
    recurring: [],
    goals: [],
    debts: [],
    ious: [],
    people: [],
    settings: defaultSettings(),
  };
}

/**
 * Keyword → [categoryId, subcategoryId]. Built from the labels used in the old Excel sheet,
 * plus common Indian merchants. User history overrides these (see smart.ts).
 */
export const KEYWORD_RULES: [RegExp, string, string][] = [
  [/\b(atm|atm service|atm charges?|bank charges?|service charge)\b/i, 'bankcharges', ''],
  [/\b(petrol|fuel|diesel|hp|indian ?oil|bpcl)\b/i, 'transport', 'transport-petrol'],
  [/\b(train|metro|bus|ticket|irctc|local)\b/i, 'transport', 'transport-public'],
  [/\b(auto|rapido|uber|ola|cab|taxi|atho)\b/i, 'transport', 'transport-auto'],
  [/\b(bike|bike service|wash|puncture|parking|bike park|bike stand|tyre|vehicle service)\b/i, 'transport', 'transport-vehicle'],
  [/\b(swiggy|zomato|biryani|restaurant|hotel|kfc|mcd|domino|pizza|burger|chilli beef|shawarma)\b/i, 'food', 'food-eatingout'],
  [/\bbreakfast\b/i, 'food', 'food-breakfast'],
  [/\blunch\b/i, 'food', 'food-lunch'],
  [/\bdinner\b/i, 'food', 'food-dinner'],
  [/\b(tea|coffee|juice|milkshake|water)\b/i, 'food', 'food-tea'],
  [/\b(snacks?|cake|sweet|ice ?cream|pista|sandwich|chips|puffs|bakery)\b/i, 'food', 'food-snacks'],
  [/\b(grocery|groceries|vegetables?|milk|chicken|mutton|fish|egg|blinkit|zepto|bigbasket|all ?mart|dmart|instamart)\b/i, 'food', 'food-groceries'],
  [/\b(rent|room|hostel|pg)\b/i, 'rent', ''],
  [/\b(recharge|jio|airtel|vi|prepaid)\b/i, 'recharge', ''],
  [/\b(eb|electricity|current bill|tneb)\b/i, 'electricity', ''],
  [/\b(wifi|wi-fi|internet|broadband|net)\b/i, 'internet', ''],
  [/\b(netflix|prime|hotstar|spotify|youtube|subscription|steam)\b/i, 'subscriptions', ''],
  [/\b(emi|loan)\b/i, 'emi', ''],
  [/\b(amma|appa|mom|dad|mother|father|parents|family|home)\b/i, 'family', 'family-parents'],
  [/\b(anna|akka|thambi|brother|sister)\b/i, 'family', 'family-siblings'],
  [/\b(saree|shirt|pant|dress|chennai silks|clothes|slipper|shoe|wallet)\b/i, 'shopping', 'shopping-clothes'],
  [/\b(essentials?|esstentials|esstenstials|shampoo|soap|things|id holder)\b/i, 'shopping', 'shopping-essentials'],
  [/\b(gift)\b/i, 'shopping', 'shopping-gifts'],
  [/\b(amazon|flipkart|myntra|meesho)\b/i, 'shopping', 'shopping-other'],
  [/\b(apollo|hospital|medical|medicine|pharmacy|doctor|clinic|tablet)\b/i, 'medical', ''],
  [/\b(print|printout|print out|xerox|scanning|stationary|stationery|stamp paper)\b/i, 'education', 'education-print'],
  [/\b(fees?|course|exam|books?)\b/i, 'education', 'education-fees'],
  [/\b(cricket|turf|badminton|shuttle|bat|football|gym)\b/i, 'entertainment', 'entertainment-sports'],
  [/\b(movie|cinema|theatre|pvr)\b/i, 'entertainment', 'entertainment-movies'],
  [/\b(hair ?cut|salon|perfume|trimmer)\b/i, 'personal', ''],
  [/\b(savings?|sip|mutual fund|kvp|rd|fd|investment)\b/i, 'savings', ''],
  // income
  [/\b(stipend|salary|payroll)\b/i, 'salary', ''],
  [/\b(freelance|project|client)\b/i, 'freelance', ''],
  [/\b(refund|cashback)\b/i, 'refund', ''],
  [/\b(interest)\b/i, 'interest', ''],
];
