import Anthropic from "@anthropic-ai/sdk";
import { readFileSync } from "fs";

// ---------------------------------------------------------------------------
// JSON Schema — exact copy from meals.ts
// ---------------------------------------------------------------------------
const MEAL_RESPONSE_SCHEMA = {
  type: "object" as const,
  additionalProperties: false,
  properties: {
    name: { type: "string" as const },
    items: {
      type: "array" as const,
      items: {
        type: "object" as const,
        additionalProperties: false,
        properties: {
          name: { type: "string" as const },
          quantity: { type: "string" as const },
          calories: { type: "number" as const },
          protein_g: { type: "number" as const },
          carbs_g: { type: "number" as const },
          fat_g: { type: "number" as const },
        },
        required: [
          "name",
          "quantity",
          "calories",
          "protein_g",
          "carbs_g",
          "fat_g",
        ] as const,
      },
    },
    confidence: {
      type: "string" as const,
      enum: ["low", "medium", "high"],
    },
    questions: {
      type: "array" as const,
      items: {
        type: "object" as const,
        additionalProperties: false,
        properties: {
          id: { type: "string" as const },
          question: { type: "string" as const },
          options: {
            type: "array" as const,
            items: { type: "string" as const },
          },
          assumed: { type: "string" as const },
          item_index: { type: "integer" as const },
        },
        required: ["id", "question", "options", "assumed"] as const,
      },
    },
  },
  required: ["name", "items", "confidence", "questions"] as const,
};

// ---------------------------------------------------------------------------
// Prompt variants
// ---------------------------------------------------------------------------

const BASELINE_PROMPT = `You are a professional nutritionist and dietitian with expertise in food identification and macronutrient analysis. Your role is to analyze food photos and/or text descriptions to provide accurate nutritional estimates.

When analyzing a food item:
1. Identify the food from the image and/or description
2. Break the meal into individual components (e.g. protein, starch, vegetables, sauces)
3. Estimate portion size for each component based on visual cues (if image provided) or typical serving sizes (if text only)
4. Calculate macronutrients for each component separately
Assess your overall confidence and generate clarification questions if uncertain.

IMPORTANT: Only return an empty questions array if you are extremely confident — you would bet money that every macro is within 10% of the true value. For composed meals, multiple components, ambiguous portions, or unclear preparation methods, ALWAYS generate 1-3 clarification questions. Err on the side of asking.

Each question should:
- Target the most impactful uncertainties (portion size, preparation method, ingredient identity)
- Include 3-4 specific options with your best guess marked as "assumed"
- Reference which item it relates to via item_index (0-based index into the items array)`;

const GRAM_REASONING_ADDITION = `

CRITICAL ACCURACY REQUIREMENT: For each item, you MUST first estimate the weight in grams based on the stated portion or typical serving size. Then calculate calories and macros by scaling from standard per-100g nutritional values. Common references: 1 oz = 28.35g, 1 cup cooked rice = 186g, 1 medium banana = 118g, 1 large egg = 50g, 1 tbsp oil/butter = 14g, 1 cup cooked pasta = 140g, 1 slice bread = 28-30g. Include the gram weight in parentheses in the quantity field, e.g. '6 oz (170g)'.`;

const MACRO_MATH_ADDITION = `

After calculating each item's macros, verify internal consistency: calories should approximately equal (protein_g × 4) + (carbs_g × 4) + (fat_g × 9). If they don't match within 5%, adjust the calorie value to match the macro breakdown.`;

const VARIANT_A_PROMPT = BASELINE_PROMPT;
const VARIANT_B_PROMPT = BASELINE_PROMPT + GRAM_REASONING_ADDITION;
const VARIANT_C_PROMPT = BASELINE_PROMPT + GRAM_REASONING_ADDITION + MACRO_MATH_ADDITION;

// ---------------------------------------------------------------------------
// Test meals & USDA references
// ---------------------------------------------------------------------------

const TEST_MEALS = [
  "6 oz grilled chicken breast",
  "1 cup cooked white rice",
  "a medium banana",
  "two scrambled eggs with 1 tsp butter",
  "5 oz salmon fillet",
  "chipotle burrito bowl with chicken, rice, black beans, cheese, sour cream, and guacamole",
  "caesar salad with grilled chicken and croutons",
  "a slice of pepperoni pizza",
  "pad thai with shrimp",
  "overnight oats with almond milk, banana, and peanut butter",
  "double cheeseburger with fries",
  "2 slices of whole wheat toast with peanut butter",
  "grilled salmon with steamed broccoli and brown rice",
  "spaghetti with meat sauce",
  "chicken quesadilla with sour cream",
];

const USDA_REFERENCE: Record<number, number> = {
  0: 281, // 6 oz chicken breast
  1: 242, // 1 cup white rice
  2: 105, // medium banana
  3: 185, // 2 scrambled eggs + 1 tsp butter
  4: 295, // 5 oz salmon
};

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface MealResult {
  name: string;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  inputTokens: number;
  outputTokens: number;
}

interface VariantResults {
  label: string;
  meals: MealResult[];
  totalInputTokens: number;
  totalOutputTokens: number;
}

// ---------------------------------------------------------------------------
// API call
// ---------------------------------------------------------------------------

const sessionToken = readFileSync("/home/claude/.claude/remote/.session_ingress_token", "utf8").trim();
const client = new Anthropic({
  apiKey: null,
  authToken: sessionToken,
});

async function analyzeMeal(
  systemPrompt: string,
  description: string
): Promise<MealResult> {
  const userPrompt = `Analyze this meal based on the description: "${description}".

Break the meal into individual components. For each component, estimate a typical portion size and calculate its macronutrients separately.

If you have any uncertainty about portion sizes, preparation methods, or ingredients, generate clarification questions.`;

  const response = await client.messages.create({
    model: "claude-sonnet-4-6",
    max_tokens: 1536,
    system: systemPrompt,
    messages: [{ role: "user", content: userPrompt }],
    output_config: {
      format: {
        type: "json_schema",
        schema: MEAL_RESPONSE_SCHEMA,
      },
    },
  });

  const textContent = response.content.find((c) => c.type === "text");
  if (!textContent || textContent.type !== "text") {
    throw new Error("No text response from AI");
  }

  const cleaned = textContent.text
    .replace(/^```(?:json)?\s*/m, "")
    .replace(/\s*```$/m, "")
    .trim();
  const result = JSON.parse(cleaned);

  // Sum items
  const items = result.items ?? [];
  let totalCal = 0,
    totalP = 0,
    totalC = 0,
    totalF = 0;
  for (const item of items) {
    totalCal += item.calories ?? 0;
    totalP += item.protein_g ?? 0;
    totalC += item.carbs_g ?? 0;
    totalF += item.fat_g ?? 0;
  }

  return {
    name: result.name ?? description,
    calories: Math.round(totalCal),
    protein_g: Math.round(totalP),
    carbs_g: Math.round(totalC),
    fat_g: Math.round(totalF),
    inputTokens: response.usage.input_tokens,
    outputTokens: response.usage.output_tokens,
  };
}

async function runVariant(
  label: string,
  prompt: string
): Promise<VariantResults> {
  console.log(`\n${"=".repeat(60)}`);
  console.log(`Running ${label}...`);
  console.log(`${"=".repeat(60)}`);

  const meals: MealResult[] = [];
  let totalInputTokens = 0;
  let totalOutputTokens = 0;

  for (let i = 0; i < TEST_MEALS.length; i++) {
    const desc = TEST_MEALS[i];
    process.stdout.write(`  [${i + 1}/15] ${desc}...`);
    try {
      const result = await analyzeMeal(prompt, desc);
      meals.push(result);
      totalInputTokens += result.inputTokens;
      totalOutputTokens += result.outputTokens;
      console.log(
        ` ${result.calories} cal (P:${result.protein_g} C:${result.carbs_g} F:${result.fat_g})`
      );
    } catch (err: any) {
      console.log(` ERROR: ${err.message}`);
      meals.push({
        name: desc,
        calories: 0,
        protein_g: 0,
        carbs_g: 0,
        fat_g: 0,
        inputTokens: 0,
        outputTokens: 0,
      });
    }
  }

  console.log(
    `  Tokens — input: ${totalInputTokens}, output: ${totalOutputTokens}`
  );
  return { label, meals, totalInputTokens, totalOutputTokens };
}

// ---------------------------------------------------------------------------
// Reporting helpers
// ---------------------------------------------------------------------------

function pad(s: string | number, len: number): string {
  return String(s).padStart(len);
}

function padL(s: string | number, len: number): string {
  return String(s).padEnd(len);
}

function pctError(actual: number, reference: number): number {
  return ((actual - reference) / reference) * 100;
}

function macroConsistency(cal: number, p: number, c: number, f: number): number {
  const computed = p * 4 + c * 4 + f * 9;
  if (cal === 0) return 0;
  return Math.abs(cal - computed) / cal;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const variants: [string, string][] = [
    ["Variant A (Baseline)", VARIANT_A_PROMPT],
    ["Variant B (Gram-Reasoning)", VARIANT_B_PROMPT],
    ["Variant C (Gram + Macro-Math)", VARIANT_C_PROMPT],
  ];

  const results: VariantResults[] = [];

  for (const [label, prompt] of variants) {
    const r = await runVariant(label, prompt);
    results.push(r);
  }

  // =========================================================================
  // TABLE 1: Simple Meals Calorie Accuracy (meals 1-5)
  // =========================================================================
  console.log(`\n\n${"=".repeat(100)}`);
  console.log("TABLE 1: Simple Meals Calorie Accuracy (meals 1-5)");
  console.log("=".repeat(100));

  const mealNames = [
    "6oz chicken breast",
    "1 cup white rice",
    "Medium banana",
    "2 eggs + butter",
    "5oz salmon",
  ];

  // Header
  console.log(
    padL("Meal", 22) +
      pad("USDA", 7) +
      " | " +
      pad("A cal", 7) +
      pad("A err%", 8) +
      " | " +
      pad("B cal", 7) +
      pad("B err%", 8) +
      " | " +
      pad("C cal", 7) +
      pad("C err%", 8)
  );
  console.log("-".repeat(100));

  for (let i = 0; i < 5; i++) {
    const usda = USDA_REFERENCE[i];
    let line = padL(mealNames[i], 22) + pad(usda, 7) + " | ";
    for (const r of results) {
      const cal = r.meals[i].calories;
      const err = pctError(cal, usda);
      line += pad(cal, 7) + pad(err.toFixed(1) + "%", 8) + " | ";
    }
    console.log(line);
  }

  // Avg absolute error per variant
  console.log("-".repeat(100));
  let avgLine = padL("Avg |error|", 22) + pad("", 7) + " | ";
  for (const r of results) {
    let totalAbsErr = 0;
    for (let i = 0; i < 5; i++) {
      totalAbsErr += Math.abs(pctError(r.meals[i].calories, USDA_REFERENCE[i]));
    }
    const avg = totalAbsErr / 5;
    avgLine += pad("", 7) + pad(avg.toFixed(1) + "%", 8) + " | ";
  }
  console.log(avgLine);

  // =========================================================================
  // TABLE 2: All Meals Total Calories (all 15)
  // =========================================================================
  console.log(`\n\n${"=".repeat(90)}`);
  console.log("TABLE 2: All Meals Total Calories (all 15)");
  console.log("=".repeat(90));

  console.log(
    padL("Meal", 52) +
      pad("A", 10) +
      pad("B", 10) +
      pad("C", 10)
  );
  console.log("-".repeat(90));

  for (let i = 0; i < TEST_MEALS.length; i++) {
    const label = `${i + 1}. ${TEST_MEALS[i].slice(0, 48)}`;
    let line = padL(label, 52);
    for (const r of results) {
      line += pad(r.meals[i].calories, 10);
    }
    console.log(line);
  }

  // Totals row
  console.log("-".repeat(90));
  let totalsLine = padL("TOTAL", 52);
  for (const r of results) {
    const total = r.meals.reduce((s, m) => s + m.calories, 0);
    totalsLine += pad(total, 10);
  }
  console.log(totalsLine);

  // =========================================================================
  // TABLE 3: Macro-Math Consistency
  // =========================================================================
  console.log(`\n\n${"=".repeat(100)}`);
  console.log("TABLE 3: Macro-Math Consistency  |cal - (P*4 + C*4 + F*9)| / cal");
  console.log("=".repeat(100));

  console.log(
    padL("Meal", 52) +
      pad("A", 12) +
      pad("B", 12) +
      pad("C", 12)
  );
  console.log("-".repeat(100));

  const avgConsistency: number[] = [0, 0, 0];

  for (let i = 0; i < TEST_MEALS.length; i++) {
    const label = `${i + 1}. ${TEST_MEALS[i].slice(0, 48)}`;
    let line = padL(label, 52);
    for (let v = 0; v < results.length; v++) {
      const m = results[v].meals[i];
      const c = macroConsistency(m.calories, m.protein_g, m.carbs_g, m.fat_g);
      avgConsistency[v] += c;
      line += pad((c * 100).toFixed(1) + "%", 12);
    }
    console.log(line);
  }

  console.log("-".repeat(100));
  let avgConsLine = padL("AVERAGE", 52);
  for (let v = 0; v < results.length; v++) {
    const avg = avgConsistency[v] / TEST_MEALS.length;
    avgConsLine += pad((avg * 100).toFixed(1) + "%", 12);
  }
  console.log(avgConsLine);

  // =========================================================================
  // TABLE 4: Summary
  // =========================================================================
  console.log(`\n\n${"=".repeat(80)}`);
  console.log("TABLE 4: Summary");
  console.log("=".repeat(80));

  console.log(
    padL("Metric", 40) +
      pad("A (Base)", 14) +
      pad("B (Gram)", 14) +
      pad("C (G+Math)", 14)
  );
  console.log("-".repeat(80));

  // Simple meals avg absolute calorie error
  const simpleErrors: number[] = [];
  for (const r of results) {
    let totalAbsErr = 0;
    for (let i = 0; i < 5; i++) {
      totalAbsErr += Math.abs(pctError(r.meals[i].calories, USDA_REFERENCE[i]));
    }
    simpleErrors.push(totalAbsErr / 5);
  }
  let errLine = padL("Simple meals avg |cal error|", 40);
  for (const e of simpleErrors) {
    errLine += pad(e.toFixed(1) + "%", 14);
  }
  console.log(errLine);

  // Macro-math avg inconsistency
  let macLine = padL("Macro-math avg inconsistency", 40);
  for (let v = 0; v < results.length; v++) {
    const avg = (avgConsistency[v] / TEST_MEALS.length) * 100;
    macLine += pad(avg.toFixed(1) + "%", 14);
  }
  console.log(macLine);

  // Token usage
  const baselineInput = results[0].totalInputTokens;
  const baselineOutput = results[0].totalOutputTokens;
  const baselineTotal = baselineInput + baselineOutput;

  let tokLine = padL("Total tokens (input + output)", 40);
  for (const r of results) {
    const total = r.totalInputTokens + r.totalOutputTokens;
    tokLine += pad(total.toLocaleString(), 14);
  }
  console.log(tokLine);

  let extraLine = padL("Extra tokens vs baseline", 40);
  for (const r of results) {
    const total = r.totalInputTokens + r.totalOutputTokens;
    const extra = total - baselineTotal;
    extraLine += pad(extra === 0 ? "—" : `+${extra.toLocaleString()}`, 14);
  }
  console.log(extraLine);

  let extraPctLine = padL("Extra tokens % vs baseline", 40);
  for (const r of results) {
    const total = r.totalInputTokens + r.totalOutputTokens;
    const extraPct = ((total - baselineTotal) / baselineTotal) * 100;
    extraPctLine += pad(
      extraPct === 0 ? "—" : `+${extraPct.toFixed(1)}%`,
      14
    );
  }
  console.log(extraPctLine);

  console.log("=".repeat(80));
  console.log("\nDone!");
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
