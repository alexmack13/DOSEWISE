import { useMemo, useState } from "react";
import "./index.css";

const INSULINS = {
  FIASP: {
    label: "Fiasp (faster aspart)",
    prebolusMin: [0, 10],
    delayModestMin: [90, 120],
    delayHighMin: [120, 150],
    aitHours: 4,
  },
  NOVORAPID: {
    label: "NovoRapid (aspart)",
    prebolusMin: [10, 15],
    delayModestMin: [120, 150],
    delayHighMin: [150, 180],
    aitHours: 4.5,
  },
  HUMALOG: {
    label: "Humalog (lispro)",
    prebolusMin: [10, 15],
    delayModestMin: [120, 150],
    delayHighMin: [150, 180],
    aitHours: 4,
  },
};

const DEFAULTS = {
  CIR: 10,
  ISF: 3,
  targetBG: 5.5,
  weightKg: 70,
  TDD: 40,
  insulin: "NOVORAPID",
  hfhpMethod: "PERCENT", // or "FPU"
  percentAddDefault: 0.2,
  roundMode: "EXACT", // EXACT | STEP_0_5 | STEP_1_0
  roundUpOnly: false,
};

const toNumber = (x) => (isFinite(+x) ? +x : 0);

function roundToStep(value, step, upOnly = false) {
  if (!step) return value;
  return upOnly ? Math.ceil(value / step) * step : Math.round(value / step) * step;
}
function clamp2(x) {
  return Math.round((x + Number.EPSILON) * 100) / 100;
}

export default function App() {
  // Profile
  const [CIR, setCIR] = useState(DEFAULTS.CIR);
  const [ISF, setISF] = useState(DEFAULTS.ISF);
  const [targetBG, setTargetBG] = useState(DEFAULTS.targetBG);
  const [weightKg, setWeightKg] = useState(DEFAULTS.weightKg);
  const [TDD, setTDD] = useState(DEFAULTS.TDD);
  const [insulin, setInsulin] = useState(DEFAULTS.insulin);

  // Meal
  const [carb, setCarb] = useState(65);
  const [protein, setProtein] = useState(48);
  const [fat, setFat] = useState(44);
  const [kcal, setKcal] = useState("");

  // Real‑time
  const [bg, setBg] = useState(10.0);
  const [iob, setIob] = useState(0.3);

  // HFHP
  const [method, setMethod] = useState(DEFAULTS.hfhpMethod);
  const [percentAdd, setPercentAdd] = useState(0.3);

  // Rounding
  const [roundMode, setRoundMode] = useState(DEFAULTS.roundMode);
  const [roundUpOnly, setRoundUpOnly] = useState(DEFAULTS.roundUpOnly);

  const result = useMemo(() => {
    const lowBgLock = bg < 4.0;
    const warnings = [];

    if (CIR < 5 || CIR > 25) warnings.push("CIR outside typical range (1:5–1:25). Please verify with your clinician.");
    if (ISF < 1.5 || ISF > 10) warnings.push("ISF outside typical range (1.5–10 mmol/L per unit). Please verify with your clinician.");

    const kcalFat = 9 * fat;
    const kcalProtein = 4 * protein;
    const kcalCarb = 4 * carb;
    const totalKcal = kcal ? toNumber(kcal) : kcalFat + kcalProtein + kcalCarb;

    const carbDose = carb > 0 && CIR > 0 ? carb / CIR : 0;
    const correctionRaw = bg > targetBG ? (bg - targetBG) / (ISF || 1) : 0;
    const iobComponent = Math.min(iob, correctionRaw);
    const correctionDose = Math.max(0, correctionRaw - iobComponent);

    const modestHFHP =
      (fat >= 30 || protein >= 40 || (fat >= 15 && protein >= 25)) &&
      (fat < 40 && protein < 50);
    const highHFHP = fat >= 40 || protein >= 50;

    let hfhpAdd = 0;
    let hfhpExplainer = "";

    if (modestHFHP || highHFHP) {
      if (method === "PERCENT") {
        const pct = highHFHP ? Math.max(percentAdd, 0.3) : Math.max(percentAdd, 0.2);
        const pctCapped = Math.min(pct, 0.5);
        hfhpAdd = carbDose * pctCapped;
        hfhpExplainer = `Applied ${Math.round(pctCapped * 100)}% add‑on for delayed rise from fat/protein.`;
      } else {
        const fpKcal = kcalFat + kcalProtein;
        const FPUs = Math.round(fpKcal / 200);
        hfhpAdd = (FPUs * 10) / (CIR || 1);
        hfhpExplainer = `Modified FPU: ${FPUs} FPU(s) from ${fpKcal} kcal fat+protein → ${FPUs * 10} g carb‑equivalent.`;
      }
    }

    let totalDose = Math.max(0, carbDose + correctionDose + hfhpAdd);

    const perKgCap = weightKg ? 0.2 * weightKg : Infinity;
    const tddCap = TDD ? 0.25 * TDD : Infinity;
    const softCap = Math.min(perKgCap, tddCap);
    const softCapHit = totalDose > softCap && softCap !== Infinity;
    if (softCapHit) warnings.push(`High meal dose vs. guardrails (>${clamp2(softCap)} U). Recheck entries or consult your clinician.`);

    const ins = INSULINS[insulin];
    const isHigh = highHFHP;
    const upfrontPct = isHigh ? 0.6 : modestHFHP ? 0.65 : 1.0;
    const delayWindow = isHigh ? ins.delayHighMin : ins.delayModestMin;
    const delayMin = modestHFHP || highHFHP ? Math.round((delayWindow[0] + delayWindow[1]) / 2) : 0;

    const step = roundMode === "STEP_0_5" ? 0.5 : roundMode === "STEP_1_0" ? 1.0 : 0;
    const totalDoseRounded = step ? roundToStep(totalDose, step, roundUpOnly) : totalDose;

    const upfrontDose = clamp2(totalDoseRounded * upfrontPct);
    const delayedDose = clamp2(totalDoseRounded - upfrontDose);

    const explain = [
      `Carb dose = ${carb} g / CIR ${CIR} = ${clamp2(carbDose)} U.`,
      bg > targetBG
        ? `Correction = (BG ${bg} − Target ${targetBG}) / ISF ${ISF} = ${clamp2(correctionRaw)} U minus IOB ${iobComponent} U → ${clamp2(correctionDose)} U.`
        : `No correction (BG ≤ target).`,
    ];
    if (modestHFHP || highHFHP) {
      explain.push(`HFHP detected (${fat} g fat, ${protein} g protein). ${hfhpExplainer}`);
      explain.push(`Split dosing: ${Math.round(upfrontPct * 100)}% upfront, ${100 - Math.round(upfrontPct * 100)}% delayed.`);
    } else {
      explain.push("Standard meal: 100% upfront dose.");
    }
    if (step) {
      explain.push(`${roundUpOnly ? "Rounded up" : "Rounded"} total to step ${step} U → ${clamp2(totalDoseRounded)} U.`);
    }
    if (lowBgLock) {
      warnings.unshift("BG < 4.0 mmol/L. Treat hypoglycaemia first; calculator is locked until BG recovers.");
    }

    return {
      lowBgLock,
      numbers: {
        carbDose: clamp2(carbDose),
        correctionDose: clamp2(correctionDose),
        hfhpAdd: clamp2(hfhpAdd),
        totalDose: clamp2(totalDose),
        totalDoseRounded: clamp2(totalDoseRounded),
        upfrontDose,
        delayedDose,
      },
      meta: {
        modestHFHP,
        highHFHP,
        delayMin,
        prebolusMin: ins.prebolusMin,
        aitHours: ins.aitHours,
      },
      warnings,
      explain,
      totalKcal,
    };
  }, [
    CIR, ISF, targetBG, weightKg, TDD, insulin,
    carb, protein, fat, kcal, bg, iob,
    method, percentAdd, roundMode, roundUpOnly
  ]);

  const {
    lowBgLock,
    numbers,
    meta: { modestHFHP, highHFHP, delayMin, prebolusMin, aitHours },
    warnings,
    explain,
  } = result;

  return (
    <div className="app">
      <header className="hero">
        <h1>DoseWise <span className="badge">prototype</span></h1>
        <p className="subtitle">Complex‑meal insulin calculator — bright purple/blue theme + dose rounding</p>
      </header>

      <main className="grid">
        <section className="card">
          <h2>Profile & Safety</h2>
          <div className="row">
            <label>CIR (g/U)</label>
            <input type="number" step="0.5" value={CIR} onChange={(e)=>setCIR(toNumber(e.target.value))} />
            <label>ISF (mmol/L per U)</label>
            <input type="number" step="0.1" value={ISF} onChange={(e)=>setISF(toNumber(e.target.value))} />
          </div>
          <div className="row">
            <label>Target BG (mmol/L)</label>
            <input type="number" step="0.1" value={targetBG} onChange={(e)=>setTargetBG(toNumber(e.target.value))} />
            <label>Weight (kg)</label>
            <input type="number" step="0.1" value={weightKg} onChange={(e)=>setWeightKg(toNumber(e.target.value))} />
          </div>
          <div className="row">
            <label>TDD (U/day)</label>
            <input type="number" step="0.1" value={TDD} onChange={(e)=>setTDD(toNumber(e.target.value))} />
            <label>Insulin</label>
            <select value={insulin} onChange={(e)=>setInsulin(e.target.value)}>
              {Object.entries(INSULINS).map(([k,v])=>(
                <option key={k} value={k}>{v.label}</option>
              ))}
            </select>
          </div>
          <p className="hint">Guardrails: soft caps at ≤0.2 U/kg and ≤25% of TDD. AIT defaults to {aitHours} h for this insulin.</p>
        </section>

        <section className="card">
          <h2>Meal</h2>
          <div className="row">
            <label>Carbs (g)</label>
            <input type="number" step="1" value={carb} onChange={(e)=>setCarb(toNumber(e.target.value))} />
            <label>Protein (g)</label>
            <input type="number" step="1" value={protein} onChange={(e)=>setProtein(toNumber(e.target.value))} />
          </div>
          <div className="row">
            <label>Fat (g)</label>
            <input type="number" step="1" value={fat} onChange={(e)=>setFat(toNumber(e.target.value))} />
            <label>Calories (kcal)</label>
            <input type="number" step="1" value={kcal} placeholder="auto if blank" onChange={(e)=>setKcal(e.target.value)} />
          </div>
          <div className="row">
            <label>Current BG (mmol/L)</label>
            <input type="number" step="0.1" value={bg} onChange={(e)=>setBg(toNumber(e.target.value))} />
            <label>IOB (U)</label>
            <input type="number" step="0.1" value={iob} onChange={(e)=>setIob(toNumber(e.target.value))} />
          </div>
          <div className="row">
            <label>HFHP method</label>
            <select value={method} onChange={(e)=>setMethod(e.target.value)}>
              <option value="PERCENT">Percentage add‑on (default)</option>
              <option value="FPU">Modified FPU method</option>
            </select>
            {method === "PERCENT" && (
              <>
                <label>Percent add‑on</label>
                <input type="number" step="0.05" min="0" max="0.5" value={percentAdd} onChange={(e)=>setPercentAdd(toNumber(e.target.value))} />
              </>
            )}
          </div>
          <div className="row">
            <label>Rounding</label>
            <select value={roundMode} onChange={(e)=>setRoundMode(e.target.value)}>
              <option value="EXACT">Exact (no rounding)</option>
              <option value="STEP_0_5">Nearest 0.5 U</option>
              <option value="STEP_1_0">Nearest 1.0 U</option>
            </select>
            <label className="toggle">
              <input type="checkbox" checked={roundUpOnly} onChange={(e)=>setRoundUpOnly(e.target.checked)} />
              Always round up
            </label>
          </div>

          {lowBgLock && (
            <div className="alert danger">
              BG is below 4.0 mmol/L — treat hypoglycaemia first. Calculator is locked.
            </div>
          )}
        </section>

        <section className="card">
          <h2>Recommendation</h2>
          <div className="result">
            <div className="dose">
              <div className="dose-title">Total dose</div>
              <div className="dose-value">
                {numbers.totalDoseRounded} <span className="unit">U</span>
              </div>
              <div className="dose-sub">(Unrounded: {numbers.totalDose} U)</div>
            </div>

            {(modestHFHP || highHFHP) ? (
              <div className="split">
                <div className="pill">Split dosing active</div>
                <div className="split-row">
                  <span>Upfront</span><strong>{numbers.upfrontDose} U</strong>
                </div>
                <div className="split-row">
                  <span>Delayed (inject at +{delayMin} min)</span><strong>{numbers.delayedDose} U</strong>
                </div>
              </div>
            ) : (
              <div className="split">
                <div className="pill neutral">Standard dosing</div>
                <div className="split-row">
                  <span>Upfront</span><strong>{numbers.upfrontDose} U</strong>
                </div>
              </div>
            )}

            <div className="timing">
              <div className="pill outline">Timing</div>
              <p>
                With <strong>{INSULINS[insulin].label}</strong>, start eating{" "}
                <strong>{prebolusMin[0]}–{prebolusMin[1]} min</strong> after the upfront dose.
              </p>
              {(modestHFHP || highHFHP) && (
                <p>Delayed dose window targets the late glucose rise from fat/protein.</p>
              )}
            </div>
          </div>

          {warnings.length > 0 && (
            <div className="alert warn">
              <strong>Check before you dose:</strong>
              <ul>
                {warnings.map((w, i) => <li key={i}>{w}</li>)}
              </ul>
            </div>
          )}

          <details className="card muted">
            <summary>How we calculated this</summary>
            <ul className="explain">
              {explain.map((e, i) => <li key={i}>{e}</li>)}
              <li>Defaults: split 60/40–65/35 for HFHP meals; timing tailored to Fiasp/NovoRapid/Humalog.</li>
              <li>Decision support only — confirm your settings with your healthcare team.</li>
            </ul>
          </details>
        </section>
      </main>

      <footer className="footer">
        <span>v0.2 — bright theme + rounding</span>
      </footer>
    </div>
  );
}
