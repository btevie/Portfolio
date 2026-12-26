import type { SeoSlug } from "./routes";

/** A question used as an H2, answered directly in two sentences, with optional detail below. */
export type Answer = { q: string; a: string; more?: string[] };
export type Topic = {
  name: string;
  tool: { title: string; intro: string };
  check: { title: string; intro: string; answers: Answer[] };
  guide: { title: string; intro: string; answers: Answer[] };
  template: { title: string; intro: string; subject: string; body: string; attach: string[] };
};

export const TOPICS: Record<SeoSlug, Topic> = {
  "expired-promo-rate": {
    name: "Expired promo rate",
    tool: { title: "Promo price increase calculator", intro: "Enter the price you had and the price you pay now to see the difference per bill and per year." },
    check: {
      title: "Check for an expired promo rate",
      intro: "A discount that ends quietly looks like any other bill. These are the signs to look for.",
      answers: [
        { q: "How can I tell if a promotional rate has ended?", a: "Compare the latest bill with one from three or more months ago, line by line. A discount line that disappeared, or a base price that rose with no change in service, is the usual sign." },
        { q: "Where is the promo end date written?", a: "Look at your order confirmation, contract summary or the first bill after you signed up. If none of them shows a date, ask the provider in writing for the start and end date of the discount." },
        { q: "Is a higher bill after a promo always a mistake?", a: "No, a discount that ends on the agreed date is usually allowed. It is worth disputing when it ended early, was promised for longer, or the new price differs from the one you were told." },
      ],
    },
    guide: {
      title: "What to do when a promo rate expires",
      intro: "How to find what you were promised, and how to ask for it.",
      answers: [
        { q: "Can I get the old price back after a promo ends?", a: "Often you can ask, but a provider is not obliged to renew a discount that ran its agreed course. Ask what current offers apply to your account and compare them with what you could get elsewhere." },
        { q: "What should I send with a complaint about a promo price?", a: "Send the offer or confirmation showing the promised price and its length, plus one bill from before and one after the change. State the difference per bill and the correction you want." },
        { q: "How long do I have to question the increase?", a: "Time limits depend on your contract and where you live, so check the terms on the bill. Write as soon as you notice, because a dated message is easier to act on than a late one." },
      ],
    },
    template: {
      title: "Expired promo rate dispute letter",
      intro: "For a discount that ended early, or a price that is not the one you were told.",
      subject: "Price on invoice [invoice number] does not match the offer",
      body: `Hello [company name],

Account: [account number]
Invoice: [invoice number], dated [invoice date]

I was offered [service] at [promised price] per [month] until [end date]. The attached invoice charges [new price], which is [difference] more.

Please:
1. Confirm the start and end date of my discount and where I agreed to them.
2. Apply the promised price for any period it still covers.
3. Credit [amount] already charged above that price.

Please reply in writing by [date].

Kind regards,
[your name]`,
      attach: ["The offer or order confirmation", "A bill from before the change", "The bill with the new price"],
    },
  },
  "duplicate-charge": {
    name: "Duplicate charge",
    tool: { title: "Duplicate charge finder", intro: "Paste one charge per line, ending with the amount. Lines with the same words and amount are listed." },
    check: {
      title: "Check for a duplicate charge",
      intro: "A charge can repeat inside one bill, across two bills or on your bank statement.",
      answers: [
        { q: "What counts as a duplicate charge?", a: "It is the same item, for the same period, billed more than once. Two equal amounts for different dates, seats or visits are not duplicates on their own." },
        { q: "Where should I look for a double charge?", a: "Check the lines inside the bill, then earlier invoices for the same number, total or period. Also check your bank statement, because one invoice can be collected twice." },
        { q: "What if the two charges have different descriptions?", a: "Compare the date, quantity and amount, since one item can appear under two names. Ask the company to say what each line paid for before calling it a duplicate." },
      ],
    },
    guide: {
      title: "How to get a duplicate charge refunded",
      intro: "Who to contact first, and what proof helps.",
      answers: [
        { q: "Who do I contact about a duplicate charge?", a: "Start with the company that billed you, in writing. If the money left your account twice and they do not fix it, ask your bank or card issuer about its dispute process." },
        { q: "What proof do I need for a duplicate charge?", a: "Mark both lines or both payments, with their dates and amounts. A bank statement showing two collections is strong evidence that money moved twice." },
        { q: "Should I ask for a refund or a credit?", a: "Ask for a refund if you have already paid and will not be billed again soon. A credit on the next invoice is fine for a continuing service, as long as you check that it appears." },
      ],
    },
    template: {
      title: "Duplicate charge dispute letter",
      intro: "For the same item billed or collected twice.",
      subject: "Duplicate charge on invoice [invoice number]",
      body: `Hello [company name],

Account: [account number]
Invoice: [invoice number], dated [invoice date]

The charge "[description]" of [amount] appears more than once:
- [first date or line]
- [second date or line]

Please remove the repeat and refund or credit [amount]. If the two charges are for different things, please tell me what each one covers.

Please reply in writing by [date].

Kind regards,
[your name]`,
      attach: ["The invoice with both lines marked", "A bank statement showing both payments, if both were collected"],
    },
  },
  "eob-provider-mismatch": {
    name: "EOB and provider bill mismatch",
    tool: { title: "EOB vs. provider bill calculator", intro: "Compare what the provider asks with what your explanation of benefits says you owe." },
    check: {
      title: "Check a medical bill against your EOB",
      intro: "For US health insurance: an explanation of benefits (EOB) is your insurer's record of a claim, not a bill.",
      answers: [
        { q: "Why is my medical bill higher than my EOB says?", a: "The provider may have billed before insurance finished, missed a payment or adjustment, or charged the difference above the allowed amount. Match the service dates first, then ask the provider and insurer which applies." },
        { q: "Which number on the EOB should I compare?", a: "Compare the patient responsibility, sometimes labelled what you may owe, with the balance on the provider bill. Subtract anything you already paid for the same claim." },
        { q: "Should I pay a bill that does not match the EOB?", a: "Ask the provider to hold the account while the difference is reviewed, and get that in writing. Do not ignore the bill, because unpaid balances can be sent to collections." },
      ],
    },
    guide: {
      title: "How to resolve an EOB and provider mismatch",
      intro: "The order to ask questions in, so each answer helps the next.",
      answers: [
        { q: "Who do I call first, the insurer or the provider?", a: "Call the provider to get an itemized bill and confirm the claim was processed. Call the insurer if the EOB shows a denial, an out-of-network rate or a service you do not recognise." },
        { q: "What is an itemized bill and why ask for one?", a: "It lists each service with its date, code and price instead of one total. You need it to match lines against the EOB and to spot repeats or services you did not receive." },
        { q: "What if the insurer denied the claim?", a: "Read the denial reason on the EOB and ask about an appeal and its deadline. Tell the provider an appeal is open and ask them to pause collection." },
      ],
    },
    template: {
      title: "EOB and provider bill mismatch letter",
      intro: "For a provider balance that differs from your explanation of benefits.",
      subject: "Balance does not match my explanation of benefits: claim [claim number]",
      body: `Hello [provider name] billing department,

Patient: [patient name]
Account: [account number]
Date of service: [date]
Claim: [claim number]

Your bill asks for [bill amount]. My insurer's explanation of benefits says my responsibility is [EOB amount], and I have paid [amount paid].

Please:
1. Send an itemized bill with service codes.
2. Check that insurance payments and adjustments were applied.
3. Correct the balance, or explain the difference of [difference] in writing.
4. Place the account on hold while this is reviewed.

Please reply in writing by [date].

Kind regards,
[your name]`,
      attach: ["The explanation of benefits", "The provider bill", "Proof of any payment"],
    },
  },
  "28-day-billing-cycle": {
    name: "28-day billing cycle",
    tool: { title: "28-day billing cycle calculator", intro: "See what a price charged every 28 days costs in a year, compared with monthly billing." },
    check: {
      title: "Check whether you are billed every 28 days",
      intro: "A four-week cycle can look monthly until you count the bills.",
      answers: [
        { q: "How do I know if I am billed every 28 days?", a: "Count the days between the service periods on two bills in a row. If it is always 28 and the dates drift earlier each month, you are on a four-week cycle." },
        { q: "How much more does 28-day billing cost?", a: "There are 13 periods of 28 days in 364 days, against 12 months. At the same price per bill that is one extra payment a year, about 8.3% more." },
      ],
    },
    guide: {
      title: "What to ask about a 28-day billing cycle",
      intro: "How to find out whether it was agreed, and what to ask for.",
      answers: [
        { q: "Is 28-day billing allowed?", a: "It depends on your contract, the type of service and where you live. Check whether the terms you accepted say every 28 days or four weeks, or say monthly." },
        { q: "What can I ask the company to do?", a: "Ask where the four-week cycle was agreed and whether a calendar-month plan exists. If you were sold a monthly price, ask them to bill monthly and credit the extra payments." },
        { q: "How do I compare a 28-day price with a monthly one?", a: "Multiply the 28-day price by 13 and the monthly price by 12. Compare the two yearly totals, including any fees charged per bill." },
      ],
    },
    template: {
      title: "28-day billing cycle inquiry letter",
      intro: "For asking why bills arrive every four weeks instead of every month.",
      subject: "Question about my billing cycle, account [account number]",
      body: `Hello [company name],

Account: [account number]

My recent bills cover 28 days each: [first period] and [second period]. That is 13 bills a year rather than 12.

Please tell me:
1. Where I agreed to a 28-day cycle.
2. The total yearly cost on this cycle.
3. Whether I can move to calendar-month billing at [monthly price].

If the service was sold to me as monthly, please bill it monthly and credit any extra charge.

Please reply in writing by [date].

Kind regards,
[your name]`,
      attach: ["Two bills in a row", "The offer or contract showing the price period"],
    },
  },
};
