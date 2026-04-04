import Anthropic from "@anthropic-ai/sdk";

// =============================================================================
// Ground Truth Dataset — USDA FoodData Central values
// Emphasis on home-cooked / whole foods with exact known macros
// Sources: USDA SR Legacy, USDA FoodData Central (fdc.nal.usda.gov)
// =============================================================================

interface GroundTruth {
  description: string;       // What we send to Claude (natural language)
  calories: number;          // Expected total calories
  protein_g: number;         // Expected total protein
  carbs_g: number;           // Expected total carbs
  fat_g: number;             // Expected total fat
  source: string;            // USDA reference
}

// Each entry is a specific portion with pre-calculated macros from USDA data.
// We deliberately specify exact quantities so there's no ambiguity about portion size.
const GROUND_TRUTH: GroundTruth[] = [
  // === Single ingredient, exact weight ===
  {
    description: "6 oz grilled chicken breast, no skin",
    calories: 281,
    protein_g: 52.7,
    carbs_g: 0,
    fat_g: 6.1,
    source: "USDA #05062 chicken breast roasted: 165cal/31P/0C/3.6F per 100g × 170g",
  },
  {
    description: "1 cup cooked white rice",
    calories: 242,
    protein_g: 5.0,
    carbs_g: 52.5,
    fat_g: 0.6,
    source: "USDA #20051 white rice cooked: 130cal/2.7P/28.2C/0.3F per 100g × 186g",
  },
  {
    description: "1 medium banana",
    calories: 105,
    protein_g: 1.3,
    carbs_g: 26.9,
    fat_g: 0.4,
    source: "USDA #09040 banana raw: 89cal/1.1P/22.8C/0.3F per 100g × 118g",
  },
  {
    description: "2 large eggs scrambled with 1 tsp butter",
    calories: 220,
    protein_g: 13.4,
    carbs_g: 2.0,
    fat_g: 17.0,
    source: "USDA #01132 scrambled egg: 149cal/10P/1.6C/11F per 100g × 122g + 5g butter (36cal/0.4F)",
  },
  {
    description: "5 oz baked salmon fillet",
    calories: 292,
    protein_g: 31.2,
    carbs_g: 0,
    fat_g: 17.6,
    source: "USDA #15236 atlantic salmon cooked: 206cal/22P/0C/12.4F per 100g × 142g",
  },
  {
    description: "1 cup cooked oatmeal made with water",
    calories: 154,
    protein_g: 5.3,
    carbs_g: 27.4,
    fat_g: 2.6,
    source: "USDA #08120 oatmeal cooked: 68cal/2.4P/12C/1.1F per 100g × 234g (1 cup cooked)",
  },
  {
    description: "1 cup steamed broccoli",
    calories: 55,
    protein_g: 3.7,
    carbs_g: 11.2,
    fat_g: 0.6,
    source: "USDA #11091 broccoli cooked: 35cal/2.4P/7.2C/0.4F per 100g × 156g",
  },
  {
    description: "2 tablespoons peanut butter",
    calories: 188,
    protein_g: 7.0,
    carbs_g: 6.4,
    fat_g: 16.0,
    source: "USDA #16098 peanut butter: 588cal/22P/20C/50F per 100g × 32g",
  },
  {
    description: "1 cup nonfat plain greek yogurt",
    calories: 145,
    protein_g: 25.0,
    carbs_g: 8.8,
    fat_g: 1.0,
    source: "USDA #01287 greek yogurt nonfat: 59cal/10.2P/3.6C/0.4F per 100g × 245g",
  },
  {
    description: "4 oz ground beef patty, 80/20, pan cooked",
    calories: 288,
    protein_g: 29.5,
    carbs_g: 0,
    fat_g: 19.5,
    source: "USDA #23557 ground beef 80/20 cooked: 254cal/26P/0C/17.2F per 100g × 113g",
  },

  // === Simple multi-component home meals ===
  {
    description: "6 oz grilled chicken breast with 1 cup steamed broccoli and 1 cup cooked brown rice",
    calories: 565,
    protein_g: 61.4,
    carbs_g: 58.7,
    fat_g: 8.5,
    source: "chicken 170g(281cal/52.7P/0C/6.1F) + broccoli 156g(55cal/3.7P/11.2C/0.6F) + brown rice 186g(229cal/5P/47.5C/1.9F)",
  },
  {
    description: "2 scrambled eggs with 2 slices whole wheat toast and 1 tablespoon butter",
    calories: 473,
    protein_g: 22.3,
    carbs_g: 26.3,
    fat_g: 30.5,
    source: "2 eggs scram 122g(182cal/12.2P/2C/13.4F) + 2 slices bread 56g(138cal/7.3P/23C/1.9F) + 1 tbsp butter 14g(100cal/0.1P/0C/11.3F) + 1tsp butter in eggs 5g(36cal)",
  },
  {
    description: "5 oz salmon with 1 cup cooked white rice and 1 tablespoon soy sauce",
    calories: 543,
    protein_g: 36.2,
    carbs_g: 53.5,
    fat_g: 18.2,
    source: "salmon 142g(292cal/31.2P/0C/17.6F) + white rice 186g(242cal/5P/52.5C/0.6F) + soy sauce 16ml(9cal/1P/1C/0F)",
  },
  {
    description: "1 cup cooked pasta with 1/2 cup tomato sauce and 2 oz shredded mozzarella",
    calories: 404,
    protein_g: 25.5,
    carbs_g: 44.7,
    fat_g: 12.9,
    source: "pasta 140g(183cal/7P/35C/1.5F) + sauce 123g(36cal/1.6P/6.6C/0.6F) + mozz 57g(160cal/16P/1.8C/9.7F)",
  },
  {
    description: "3 oz sliced turkey breast on 2 slices whole wheat bread with lettuce and mustard",
    calories: 295,
    protein_g: 28.5,
    carbs_g: 25.5,
    fat_g: 5.0,
    source: "turkey breast 85g(125cal/18P/0C/1F) + 2 slices bread 56g(138cal/7.3P/23C/1.9F) + lettuce 30g(5cal/0.4P/1C/0.1F) + mustard 10g(7cal/0.5P/0.5C/0.3F)",
  },

  // === Specific measured snacks/sides ===
  {
    description: "1 medium avocado, sliced",
    calories: 240,
    protein_g: 3.0,
    carbs_g: 12.8,
    fat_g: 22.1,
    source: "USDA #09037 avocado raw: 160cal/2P/8.5C/14.7F per 100g × 150g flesh",
  },
  {
    description: "1/2 cup black beans with 1/2 cup cooked brown rice",
    calories: 228,
    protein_g: 11.3,
    carbs_g: 44.1,
    fat_g: 1.4,
    source: "black beans 86g(114cal/7.7P/20.4C/0.4F) + brown rice 93g(114cal/2.5P/23.8C/0.9F)",
  },
  {
    description: "overnight oats: 1/2 cup rolled oats, 1 cup almond milk, 1 tablespoon peanut butter, 1 medium banana",
    calories: 441,
    protein_g: 14.0,
    carbs_g: 64.5,
    fat_g: 14.4,
    source: "oats 40g(152cal/5.3P/27.1C/2.6F) + almond milk 240g(36cal/1.4P/0.7C/2.6F) + PB 16g(94cal/3.5P/3.2C/8F) + banana 118g(105cal/1.3P/26.9C/0.4F)",
  },
  {
    description: "4 oz chicken thigh, grilled, with skin removed",
    calories: 236,
    protein_g: 29.4,
    carbs_g: 0,
    fat_g: 12.3,
    source: "USDA #05076 chicken thigh cooked skinless: 209cal/26P/0C/10.9F per 100g × 113g",
  },
  {
    description: "2 hard boiled eggs",
    calories: 154,
    protein_g: 12.6,
    carbs_g: 1.1,
    fat_g: 10.6,
    source: "USDA #01129 egg hard-boiled: 155cal/12.6P/1.1C/10.6F per 100g × 100g (2 large eggs ~50g each)",
  },
];

// =============================================================================
// Test harness
// =============================================================================

const MODELS_TO_TEST = ["claude-sonnet-4-6", "claude-haiku-4-5-20251001"] as const;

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
        required: ["name", "quantity", "calories", "protein_g", "carbs_g", "fat_g"] as const,
      },
    },
    confidence: { type: "string" as const, enum: ["low", "medium", "high"] },
    questions: {
      type: "array" as const,
      items: {
        type: "object" as const,
        additionalProperties: false,
        properties: {
          id: { type: "string" as const },
          question: { type: "string" as const },
          options: { type: "array" as const, items: { type: "string" as const } },
          assumed: { type: "string" as const },
          item_index: { type: "integer" as const },
        },
        required: ["id", "question", "options", "assumed"] as const,
      },
    },
  },
  required: ["name", "items", "confidence", "questions"] as const,
};

// Uses the production system prompt with USDA reference table (api/src/lib/prompts.ts)
const SYSTEM_PROMPT = `You are a professional nutritionist and dietitian with expertise in food identification and macronutrient analysis. Your role is to analyze food photos and/or text descriptions to provide accurate nutritional estimates.

When analyzing a food item:
1. Identify the food from the image and/or description
2. Break the meal into individual components (e.g. protein, starch, vegetables, sauces)
3. Estimate the weight in grams for each component based on visual cues (if image provided) or typical serving sizes (if text only)
4. Look up per-100g nutritional values from the reference table below, then multiply by (grams / 100) to calculate macronutrients for each component
5. Include the gram weight in the quantity field, e.g. "6 oz (170g)" or "1 cup (186g)"

Common unit conversions: 1 oz = 28.35g, 1 cup cooked rice = 186g, 1 medium banana = 118g, 1 large egg = 50g, 1 tbsp oil/butter = 14g, 1 cup cooked pasta = 140g, 1 slice bread = 28-30g, 1 cup broccoli = 156g, 1 cup yogurt = 245g, 1/2 cup cooked beans = 86g, 1 cup cooked oatmeal = 234g.

NUTRITION REFERENCE TABLE (per 100g, use for calculations):
Chicken breast cooked: 165cal 31P 0C 3.6F | Chicken thigh cooked: 209cal 26P 0C 10.9F
Turkey breast cooked: 147cal 21.2P 0C 1.2F | Salmon cooked: 206cal 22P 0C 12F
Shrimp cooked: 99cal 24P 0.2C 0.3F | Ground beef 80/20 cooked: 254cal 26P 0C 17.2F
Bacon cooked: 541cal 37P 1.4C 42F | Egg hard-boiled: 155cal 12.6P 1.1C 10.6F
Egg scrambled (includes cooking fat): 149cal 10P 1.6C 11F | Egg fried: 196cal 14P 0.8C 15F
White rice cooked: 130cal 2.7P 28.2C 0.3F | Brown rice cooked: 123cal 2.7P 25.6C 1F
Pasta cooked: 131cal 5P 25C 1.1F | Rice noodles cooked: 109cal 0.9P 25.2C 0.2F
Bread whole wheat: 247cal 13P 41C 3.4F | Flour tortilla: 312cal 8.2P 51.6C 8F
Oats rolled dry: 379cal 13.2P 67.7C 6.5F | Oatmeal cooked (water): 68cal 2.4P 12C 1.1F
French fries: 312cal 3.4P 41C 15F | Sweet potato baked: 90cal 2P 20.7C 0.1F
Banana: 89cal 1.1P 22.8C 0.3F | Avocado: 160cal 2P 8.5C 14.7F
Apple raw: 52cal 0.3P 13.8C 0.2F | Blueberries raw: 57cal 0.7P 14.5C 0.3F
Broccoli cooked: 35cal 2.4P 7.2C 0.4F | Lettuce romaine: 17cal 1.2P 3.3C 0.3F
Spinach raw: 23cal 2.9P 3.6C 0.4F | Tomato raw: 18cal 0.9P 3.9C 0.2F
Cheddar cheese: 403cal 24.9P 1.3C 33.1F | Mozzarella: 280cal 28P 3.1C 17F
Greek yogurt nonfat: 59cal 10.2P 3.6C 0.4F | Sour cream: 193cal 2.1P 4.6C 19.4F
Milk whole: 61cal 3.2P 4.8C 3.3F | Butter: 717cal 0.9P 0.1C 81.1F
Olive oil: 884cal 0P 0C 100F | Peanut butter: 588cal 22P 20C 50F
Almond milk unsweetened: 15cal 0.6P 0.3C 1.1F | Honey: 304cal 0.3P 82.4C 0F
Black beans cooked: 132cal 8.9P 23.7C 0.5F | Tomato sauce: 29cal 1.3P 5.4C 0.5F
Pepperoni: 494cal 22.4P 2.1C 43.9F | Tofu firm: 144cal 17P 3C 8.7F
Soy sauce: 53cal 8.1P 4.9C 0.6F | Mustard: 66cal 4.4P 5.3C 3.3F

NOTE: "Egg scrambled" values already include typical cooking fat (butter/oil). If the user mentions butter with scrambled eggs, only add extra butter beyond ~1 tsp per 2 eggs which is already accounted for in the scrambled egg values.

For foods not in the table, use your best knowledge of per-100g values and apply the same gram-based calculation method.

Assess your overall confidence and generate clarification questions if uncertain.

IMPORTANT: Only return an empty questions array if you are extremely confident — you would bet money that every macro is within 10% of the true value. For composed meals, multiple components, ambiguous portions, or unclear preparation methods, ALWAYS generate 1-3 clarification questions. Err on the side of asking.

Each question should:
- Target the most impactful uncertainties (portion size, preparation method, ingredient identity)
- Include 3-4 specific options with your best guess marked as "assumed"
- Reference which item it relates to via item_index (0-based index into the items array)`;

interface ClaudeItem {
  name: string;
  quantity: string;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
}

interface ClaudeResponse {
  name: string;
  items: ClaudeItem[];
  confidence: string;
  questions: unknown[];
}

async function analyzeMeal(
  client: Anthropic,
  model: string,
  description: string
): Promise<ClaudeResponse> {
  const response = await client.messages.create({
    model,
    max_tokens: 1536,
    system: SYSTEM_PROMPT,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "text",
            text: `Analyze this meal based on the description: "${description}".\n\nBreak the meal into individual components. For each component, estimate a typical portion size and calculate its macronutrients separately.\n\nIf you have any uncertainty about portion sizes, preparation methods, or ingredients, generate clarification questions.`,
          },
        ],
      },
    ],
    output_config: {
      format: { type: "json_schema", schema: MEAL_RESPONSE_SCHEMA },
    },
  });

  const textContent = response.content.find((c) => c.type === "text");
  if (!textContent || textContent.type !== "text") throw new Error("No text response");

  return JSON.parse(
    textContent.text.replace(/^```(?:json)?\s*/m, "").replace(/\s*```$/m, "").trim()
  ) as ClaudeResponse;
}

// =============================================================================
// Metrics
// =============================================================================

interface MealResult {
  description: string;
  truth: GroundTruth;
  claude: { calories: number; protein_g: number; carbs_g: number; fat_g: number };
  errors: { calories: number; protein: number; carbs: number; fat: number }; // % error
}

function pctError(actual: number, expected: number): number {
  if (expected === 0) return actual === 0 ? 0 : 100;
  return ((actual - expected) / expected) * 100;
}

function computeTotals(items: ClaudeItem[]) {
  return items.reduce(
    (acc, item) => ({
      calories: acc.calories + item.calories,
      protein_g: acc.protein_g + item.protein_g,
      carbs_g: acc.carbs_g + item.carbs_g,
      fat_g: acc.fat_g + item.fat_g,
    }),
    { calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }
  );
}

// =============================================================================
// Formatting helpers
// =============================================================================

function pad(s: string, n: number): string {
  return s.length >= n ? s.slice(0, n) : s + " ".repeat(n - s.length);
}

function rpad(s: string, n: number): string {
  return s.length >= n ? s.slice(0, n) : " ".repeat(n - s.length) + s;
}

function fmtPct(val: number): string {
  const sign = val > 0 ? "+" : "";
  return `${sign}${val.toFixed(1)}%`;
}

function colorPct(val: number): string {
  const abs = Math.abs(val);
  const str = fmtPct(val);
  if (abs <= 10) return str;        // good
  if (abs <= 20) return `${str} *`;  // caution
  return `${str} **`;                // bad
}

// =============================================================================
// Main
// =============================================================================

async function main() {
  const apiKey = process.env["ANTHROPIC_API_KEY"];
  if (!apiKey) {
    console.error("ANTHROPIC_API_KEY not set. Run with:\n  ANTHROPIC_API_KEY=sk-... bun run test-accuracy.ts");
    process.exit(1);
  }

  const client = new Anthropic({ apiKey });
  const allModelResults: Map<string, MealResult[]> = new Map();

  for (const model of MODELS_TO_TEST) {
    const modelShort = model.includes("sonnet") ? "Sonnet" : model.includes("haiku") ? "Haiku" : model;
    console.log(`\n${"=".repeat(100)}`);
    console.log(`  MODEL: ${modelShort} (${model})`);
    console.log(`  Testing ${GROUND_TRUTH.length} meals with USDA ground truth`);
    console.log(`${"=".repeat(100)}`);

    const results: MealResult[] = [];

    for (let i = 0; i < GROUND_TRUTH.length; i++) {
      const gt = GROUND_TRUTH[i];
      process.stdout.write(`  [${String(i + 1).padStart(2)}/${GROUND_TRUTH.length}] ${gt.description.slice(0, 60)}...`);

      try {
        const response = await analyzeMeal(client, model, gt.description);
        const totals = computeTotals(response.items);

        const errors = {
          calories: pctError(totals.calories, gt.calories),
          protein: pctError(totals.protein_g, gt.protein_g),
          carbs: gt.carbs_g > 0 ? pctError(totals.carbs_g, gt.carbs_g) : 0,
          fat: pctError(totals.fat_g, gt.fat_g),
        };

        results.push({
          description: gt.description,
          truth: gt,
          claude: totals,
          errors,
        });

        console.log(` ${fmtPct(errors.calories)} cal`);
      } catch (err) {
        console.log(` FAILED: ${err}`);
      }
    }

    allModelResults.set(model, results);

    // Print detailed results for this model
    printModelResults(modelShort, results);
  }

  // Print head-to-head comparison
  if (allModelResults.size > 1) {
    printComparison(allModelResults);
  }
}

function printModelResults(modelName: string, results: MealResult[]) {
  console.log(`\n${"─".repeat(120)}`);
  console.log(`${modelName} — Per-Meal Results`);
  console.log(`${"─".repeat(120)}`);
  console.log(
    pad("Meal", 50) +
    rpad("True Cal", 10) +
    rpad("AI Cal", 10) +
    rpad("Cal Err", 10) +
    rpad("P Err", 10) +
    rpad("C Err", 10) +
    rpad("F Err", 10)
  );
  console.log("-".repeat(110));

  for (const r of results) {
    const desc = r.description.length > 48 ? r.description.slice(0, 45) + "..." : r.description;
    console.log(
      pad(desc, 50) +
      rpad(String(Math.round(r.truth.calories)), 10) +
      rpad(String(Math.round(r.claude.calories)), 10) +
      rpad(colorPct(r.errors.calories), 10) +
      rpad(colorPct(r.errors.protein), 10) +
      rpad(r.truth.carbs_g > 0 ? colorPct(r.errors.carbs) : "n/a", 10) +
      rpad(colorPct(r.errors.fat), 10)
    );
  }

  // Summary stats
  const calErrors = results.map((r) => r.errors.calories);
  const absCalErrors = calErrors.map(Math.abs);
  const proteinErrors = results.map((r) => Math.abs(r.errors.protein));
  const carbErrors = results.filter((r) => r.truth.carbs_g > 0).map((r) => Math.abs(r.errors.carbs));
  const fatErrors = results.map((r) => Math.abs(r.errors.fat));

  const mean = (arr: number[]) => arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
  const median = (arr: number[]) => {
    if (arr.length === 0) return 0;
    const sorted = [...arr].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  };
  const p90 = (arr: number[]) => {
    if (arr.length === 0) return 0;
    const sorted = [...arr].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length * 0.9)];
  };

  const within10 = absCalErrors.filter((e) => e <= 10).length;
  const within20 = absCalErrors.filter((e) => e <= 20).length;
  const over30 = absCalErrors.filter((e) => e > 30).length;

  const overCount = calErrors.filter((e) => e > 0).length;
  const underCount = calErrors.filter((e) => e < 0).length;

  const totalTruth = results.reduce((s, r) => s + r.truth.calories, 0);
  const totalClaude = results.reduce((s, r) => s + r.claude.calories, 0);

  console.log(`\n${"=".repeat(80)}`);
  console.log(`${modelName} — Summary`);
  console.log(`${"=".repeat(80)}`);
  console.log(`Meals tested:                 ${results.length}`);
  console.log();
  console.log(`  CALORIE ACCURACY`);
  console.log(`  Mean absolute error:        ${mean(absCalErrors).toFixed(1)}%`);
  console.log(`  Median absolute error:      ${median(absCalErrors).toFixed(1)}%`);
  console.log(`  90th percentile error:      ${p90(absCalErrors).toFixed(1)}%`);
  console.log(`  Within 10% of truth:        ${within10}/${results.length} (${Math.round((within10 / results.length) * 100)}%)`);
  console.log(`  Within 20% of truth:        ${within20}/${results.length} (${Math.round((within20 / results.length) * 100)}%)`);
  console.log(`  Over 30% off:               ${over30}/${results.length} (${Math.round((over30 / results.length) * 100)}%)`);
  console.log(`  Bias:                       ${overCount > underCount ? "OVER" : underCount > overCount ? "UNDER" : "NEUTRAL"}-estimates (${overCount} over, ${underCount} under)`);
  console.log(`  Total cal (truth vs AI):    ${totalTruth} vs ${totalClaude} (${fmtPct(pctError(totalClaude, totalTruth))})`);
  console.log();
  console.log(`  MACRO ACCURACY (mean |error|)`);
  console.log(`  Protein:                    ${mean(proteinErrors).toFixed(1)}%`);
  console.log(`  Carbs:                      ${mean(carbErrors).toFixed(1)}%`);
  console.log(`  Fat:                        ${mean(fatErrors).toFixed(1)}%`);
  console.log(`${"=".repeat(80)}`);
}

function printComparison(allResults: Map<string, MealResult[]>) {
  const models = [...allResults.entries()];
  if (models.length < 2) return;

  console.log(`\n${"*".repeat(100)}`);
  console.log(`  HEAD-TO-HEAD COMPARISON`);
  console.log(`${"*".repeat(100)}\n`);

  const mean = (arr: number[]) => arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
  const median = (arr: number[]) => {
    if (arr.length === 0) return 0;
    const sorted = [...arr].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  };

  // Header
  const metricWidth = 35;
  let header = pad("Metric", metricWidth);
  for (const [model] of models) {
    const name = model.includes("sonnet") ? "Sonnet" : model.includes("haiku") ? "Haiku" : model.slice(0, 15);
    header += rpad(name, 15);
  }
  console.log(header);
  console.log("-".repeat(metricWidth + models.length * 15));

  // Rows
  const metrics: Array<{ label: string; fn: (results: MealResult[]) => string }> = [
    {
      label: "Mean |cal error|",
      fn: (r) => `${mean(r.map((x) => Math.abs(x.errors.calories))).toFixed(1)}%`,
    },
    {
      label: "Median |cal error|",
      fn: (r) => `${median(r.map((x) => Math.abs(x.errors.calories))).toFixed(1)}%`,
    },
    {
      label: "Within 10% (cal)",
      fn: (r) => {
        const n = r.filter((x) => Math.abs(x.errors.calories) <= 10).length;
        return `${n}/${r.length} (${Math.round((n / r.length) * 100)}%)`;
      },
    },
    {
      label: "Within 20% (cal)",
      fn: (r) => {
        const n = r.filter((x) => Math.abs(x.errors.calories) <= 20).length;
        return `${n}/${r.length} (${Math.round((n / r.length) * 100)}%)`;
      },
    },
    {
      label: "Over 30% off (cal)",
      fn: (r) => {
        const n = r.filter((x) => Math.abs(x.errors.calories) > 30).length;
        return `${n}/${r.length}`;
      },
    },
    {
      label: "Bias direction",
      fn: (r) => {
        const over = r.filter((x) => x.errors.calories > 0).length;
        const under = r.filter((x) => x.errors.calories < 0).length;
        return over > under ? `OVER (${over}/${r.length})` : under > over ? `UNDER (${under}/${r.length})` : "NEUTRAL";
      },
    },
    {
      label: "Mean |protein error|",
      fn: (r) => `${mean(r.map((x) => Math.abs(x.errors.protein))).toFixed(1)}%`,
    },
    {
      label: "Mean |carbs error|",
      fn: (r) => `${mean(r.filter((x) => x.truth.carbs_g > 0).map((x) => Math.abs(x.errors.carbs))).toFixed(1)}%`,
    },
    {
      label: "Mean |fat error|",
      fn: (r) => `${mean(r.map((x) => Math.abs(x.errors.fat))).toFixed(1)}%`,
    },
    {
      label: "Total cal (truth)",
      fn: (r) => String(Math.round(r.reduce((s, x) => s + x.truth.calories, 0))),
    },
    {
      label: "Total cal (AI)",
      fn: (r) => String(Math.round(r.reduce((s, x) => s + x.claude.calories, 0))),
    },
    {
      label: "Overall cal error",
      fn: (r) => {
        const truth = r.reduce((s, x) => s + x.truth.calories, 0);
        const ai = r.reduce((s, x) => s + x.claude.calories, 0);
        return fmtPct(pctError(ai, truth));
      },
    },
  ];

  for (const metric of metrics) {
    let row = pad(metric.label, metricWidth);
    for (const [, results] of models) {
      row += rpad(metric.fn(results), 15);
    }
    console.log(row);
  }

  // Per-meal comparison
  console.log(`\n${"─".repeat(100)}`);
  console.log("Per-Meal Calorie Error Comparison");
  console.log(`${"─".repeat(100)}`);

  let mealHeader = pad("Meal", 50) + rpad("Truth", 8);
  for (const [model] of models) {
    const name = model.includes("sonnet") ? "Sonnet" : model.includes("haiku") ? "Haiku" : model.slice(0, 10);
    mealHeader += rpad(name, 12);
  }
  console.log(mealHeader);
  console.log("-".repeat(50 + 8 + models.length * 12));

  // Assume same order of meals across models
  const firstResults = models[0][1];
  for (let i = 0; i < firstResults.length; i++) {
    const desc = firstResults[i].description;
    const short = desc.length > 48 ? desc.slice(0, 45) + "..." : desc;
    let row = pad(short, 50) + rpad(String(Math.round(firstResults[i].truth.calories)), 8);

    for (const [, results] of models) {
      if (results[i]) {
        const err = results[i].errors.calories;
        const cal = Math.round(results[i].claude.calories);
        row += rpad(`${cal} (${fmtPct(err)})`, 12);
      } else {
        row += rpad("—", 12);
      }
    }
    console.log(row);
  }

  // Winner tally
  console.log(`\n${"─".repeat(60)}`);
  console.log("Closer to truth (per meal):");
  if (models.length === 2) {
    let wins = [0, 0];
    let ties = 0;
    for (let i = 0; i < firstResults.length; i++) {
      const err0 = models[0][1][i] ? Math.abs(models[0][1][i].errors.calories) : Infinity;
      const err1 = models[1][1][i] ? Math.abs(models[1][1][i].errors.calories) : Infinity;
      if (Math.abs(err0 - err1) < 1) ties++;
      else if (err0 < err1) wins[0]++;
      else wins[1]++;
    }
    const name0 = models[0][0].includes("sonnet") ? "Sonnet" : "Model A";
    const name1 = models[1][0].includes("haiku") ? "Haiku" : "Model B";
    console.log(`  ${name0}: ${wins[0]} wins`);
    console.log(`  ${name1}: ${wins[1]} wins`);
    console.log(`  Ties (within 1%): ${ties}`);
  }

  console.log(`\n${"*".repeat(100)}`);
  console.log("Legend: * = 10-20% off  |  ** = >20% off");
  console.log(`${"*".repeat(100)}`);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
