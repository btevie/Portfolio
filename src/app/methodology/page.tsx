import type { Metadata } from "next";
import { publicPage } from "@/lib/seo";
import { PageShell, Section } from "@/components/site/page-shell";
import { BIK_STAFFEL_DATA, EIGEN_RISICO_DATA, GAS_PRICE_DATA, INFLATION_DATA, INTEREST_DATA, type Dated } from "@/lib/rules-data";

export const metadata: Metadata = { ...publicPage("/methodology"), title: "Methodology" };

interface Method { name: string; question: string; formulas: string[]; detail: string; limit: string }

const METHODS: Method[] = [
  { name: "Robust price score", question: "Is this total far from what this vendor usually charges?",
    formulas: ["z = (ln x − median ln x) ÷ (1.4826 × MAD)"],
    detail: "MAD is the median absolute deviation of the logarithms of up to 12 earlier totals. Logs make a 10% rise count the same on small and large bills.",
    limit: "With few bills the spread is poorly estimated; a minimum of 0.01 stops division by zero." },
  { name: "Billing rhythm (Lomb–Scargle)", question: "Do the amounts repeat on a period, on dates that are unevenly spaced?",
    formulas: ["tan 2ωτ = Σ sin 2ωtᵢ ÷ Σ cos 2ωtᵢ", "P(ω) = [ (Σ yᵢ cos ω(tᵢ−τ))² ÷ Σ cos² + (Σ yᵢ sin ω(tᵢ−τ))² ÷ Σ sin² ] ÷ Σ yᵢ²"],
    detail: "A plain FFT assumes evenly spaced samples, which bills are not. A straight-line trend is removed, 200 frequencies are scanned, and the best peak must beat 199 seeded shuffles of the amounts (p ≤ 0.05). Separately, a schedule is called four-weekly (13 a year) when at least 80% of gaps are 27 to 29 days and the median gap is at most 28.5.",
    limit: "Needs 8 bills; periods longer than half the history cannot be seen." },
  { name: "Unit price filter (Kalman)", question: "Is the newest unit price a real step or ordinary noise?",
    formulas: ["predict: P⁻ = P + Q", "gain: K = P⁻ ÷ (P⁻ + R)", "update: x̂ = x̂ + K (z − x̂),  P = (1 − K) P⁻", "flag if (z − x̂) ÷ √(P⁻ + R) > 3 and the rise is over 1%"],
    detail: "A local level model. R comes from the median bill-to-bill move (at least 0.5% of price) and Q = 0.1 R.",
    limit: "Q and R are set by rule, not fitted by maximum likelihood. Without market prices a supplier markup and a wholesale rise look the same." },
  { name: "Difference-in-differences", question: "How much of a rise is this vendor's change rather than a general movement?",
    formulas: ["δ = (mean ln y_post − mean ln y_pre)_vendor − average over controls of the same difference", "effect = e^δ − 1", "cost per bill = G_post − G_pre × e^(control change), where G is the geometric mean"],
    detail: "Controls are your other vendors in the same category and currency with bills on both sides of the date you pick. The estimate is repeated with one control at a time to show how much it depends on any one of them.",
    limit: "The identifying assumption is parallel trends, which a handful of household bills cannot test. No standard error is reported. With no controls it is a before/after difference and is labelled as such." },
  { name: "Plan optimisation", question: "Which entered price list would have been cheapest on your own usage?",
    formulas: ["minimise Σₚ bₚ Cₚ  with bₚ ∈ {0,1} and Σₚ bₚ = 1", "Cₚ = periods a year × mean tiered charge + 12 × standing charge"],
    detail: "With one choice among a few plans, evaluating every plan is the exact solution of this binary programme. Cashback is shown for year one only.",
    limit: "Assumes future usage looks like past usage and that bills are regular. Exit fees are not modelled." },
  { name: "Isolation forest", question: "How quickly can random splits separate this bill from earlier ones?",
    formulas: ["s(x) = 2^(−E[h(x)] ÷ c(ψ))", "c(n) = 2 H(n−1) − 2(n−1) ÷ n"],
    detail: "200 seeded trees over nine features: log total, unit price, quantity, tax rate, fee share, discount, day of month, cent ending and cent-ending entropy, H = −Σ p log₂ p (Liu, Ting and Zhou, 2008).",
    limit: "A score, not a probability. Household histories are far smaller than the method was designed for." },
  { name: "Linear autoencoder", question: "Can this bill be rebuilt from the patterns in earlier ones?",
    formulas: ["x̂ = Vₖ Vₖᵀ x  (k = 2)", "error = √(mean (x − x̂)²)  on standardised features"],
    detail: "The best linear autoencoder spans the first principal components, so it is solved directly by power iteration instead of trained. The error is ranked against each earlier bill left out in turn.",
    limit: "It only captures straight-line relationships between features." },
  { name: "Fee share", question: "How much of the price sits outside the headline?",
    formulas: ["ratio = fees ÷ (items + fees), before tax"],
    detail: "Counts lines marked as fees and item lines worded as surcharges.",
    limit: "A description of the bill, not a legal finding about drip pricing." },
];

/** The newest entry of each table of public figures the checks lean on. */
const FIGURES: [string, Dated][] = ([["Inflation", INFLATION_DATA], ["Gas prices", GAS_PRICE_DATA], ["Eigen risico", EIGEN_RISICO_DATA], ["Statutory interest", INTEREST_DATA], ["Collection cost scale", BIK_STAFFEL_DATA]] as const)
  .map(([name, rows]) => [name, rows[rows.length - 1]]);

export default function Methodology() {
  return (
    <PageShell title="Methodology" intro="What each statistical check computes, and what it cannot tell you. Everything here runs on your device. These are signals to investigate, not proof of an overcharge.">
      {METHODS.map((m) => (
        <Section key={m.name} title={m.name}>
          <p><strong>{m.question}</strong></p>
          <div className="space-y-1">{m.formulas.map((f) => <p key={f} className="num overflow-x-auto text-base">{f}</p>)}</div>
          <p>{m.detail}</p>
          <p><strong>Limit.</strong> {m.limit}</p>
        </Section>
      ))}
      <Section title="Reference figures">
        <ul className="space-y-1">{FIGURES.map(([name, f]) => <li key={name}>{name}, {f.year}: <a href={f.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline">source</a>, checked {f.lastVerified}</li>)}</ul>
      </Section>
    </PageShell>
  );
}
