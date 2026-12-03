import Anthropic from "@anthropic-ai/sdk";

// ---------------------------------------------------------------------------
// USDA SR Legacy ground-truth values per 100g
// ---------------------------------------------------------------------------
interface NutritionPer100g {
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
}

const USDA_PER_100G: Record<string, NutritionPer100g> = {
  "chicken breast cooked": { calories: 165, proteinG: 31, carbsG: 0, fatG: 3.6 },
  "white rice cooked": { calories: 130, proteinG: 2.7, carbsG: 28.2, fatG: 0.3 },
  "banana raw": { calories: 89, proteinG: 1.1, carbsG: 22.8, fatG: 0.3 },
  "scrambled eggs": { calories: 149, proteinG: 10, carbsG: 1.6, fatG: 11 },
  "salmon atlantic cooked": { calories: 208, proteinG: 20, carbsG: 0, fatG: 13.4 },
  "flour tortilla": { calories: 312, proteinG: 8.2, carbsG: 51.6, fatG: 8 },
  "olive oil": { calories: 884, proteinG: 0, carbsG: 0, fatG: 100 },
  "greek yogurt nonfat": { calories: 59, proteinG: 10.2, carbsG: 3.6, fatG: 0.4 },
  "avocado raw": { calories: 160, proteinG: 2, carbsG: 8.5, fatG: 14.7 },
  "broccoli cooked": { calories: 35, proteinG: 2.4, carbsG: 7.2, fatG: 0.4 },
};

// ---------------------------------------------------------------------------
// Test foods with descriptions and portion weights in grams
// ---------------------------------------------------------------------------
interface TestFood {
  description: string;
  usdaKey: string;
  portionGrams: number;
  portionLabel: string;
}

const TEST_FOODS: TestFood[] = [
  { description: "6 oz grilled chicken breast", usdaKey: "chicken breast cooked", portionGrams: 170, portionLabel: "6 oz / 170g" },
  { description: "1 cup cooked white rice", usdaKey: "white rice cooked", portionGrams: 186, portionLabel: "1 cup / 186g" },
  { description: "1 medium banana", usdaKey: "banana raw", portionGrams: 118, portionLabel: "1 medium / 118g" },
  { description: "2 scrambled eggs with 1 tsp butter", usdaKey: "scrambled eggs", portionGrams: 122, portionLabel: "2 eggs + butter / ~122g" },
  { description: "5 oz cooked salmon fillet", usdaKey: "salmon atlantic cooked", portionGrams: 142, portionLabel: "5 oz / 142g" },
  { description: "1 large flour tortilla", usdaKey: "flour tortilla", portionGrams: 64, portionLabel: "1 large / 64g" },
  { description: "1 tablespoon olive oil", usdaKey: "olive oil", portionGrams: 14, portionLabel: "1 tbsp / 14g" },
  { description: "1 cup plain nonfat greek yogurt", usdaKey: "greek yogurt nonfat", portionGrams: 245, portionLabel: "1 cup / 245g" },
  { description: "half a medium avocado", usdaKey: "avocado raw", portionGrams: 68, portionLabel: "1/2 medium / 68g" },
  { description: "1 cup steamed broccoli", usdaKey: "broccoli cooked", portionGrams: 156, portionLabel: "1 cup / 156g" },
];

// ---------------------------------------------------------------------------
// Same system prompt from the codebase (meals.ts lines 52-68)
// ---------------------------------------------------------------------------
const SYSTEM_PROMPT = `You are a professional nutritionist and dietitian with expertise in food identification and macronutrient analysis. Your role is to analyze food photos and/or text descriptions to provide accurate nutritional estimates.

When analyzing a food item:
1. Identify the food from the image and/or description
2. Break the meal into individual components (e.g. protein, starch, vegetables, sauces)
3. Estimate portion size for each component based on visual cues (if image provided) or typical serving sizes (if text only)
4. Calculate macronutrients for each component separately
5. Assess your overall confidence and generate clarification questions if uncertain

IMPORTANT: Only return an empty questions array if you are extremely confident — you would bet money that every macro is within 10% of the true value. For composed meals, multiple components, ambiguous portions, or unclear preparation methods, ALWAYS generate 1-3 clarification questions. Err on the side of asking.

Each question should:
- Target the most impactful uncertainties (portion size, preparation method, ingredient identity)
- Include 3-4 specific options with your best guess marked as "assumed"
- Reference which item it relates to via item_index (0-based index into the items array)

Always use US customary units for portions and question options (ounces, cups, tablespoons, pieces). Never use metric units like milliliters or grams for portion sizes.`;

// ---------------------------------------------------------------------------
// Same schema from the codebase (meals.ts lines 11-50)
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

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function scaleUsda(usdaKey: string, grams: number): NutritionPer100g {
  const per100 = USDA_PER_100G[usdaKey];
  const factor = grams / 100;
  return {
    calories: Math.round(per100.calories * factor),
    proteinG: Math.round(per100.proteinG * factor * 10) / 10,
    carbsG: Math.round(per100.carbsG * factor * 10) / 10,
    fatG: Math.round(per100.fatG * factor * 10) / 10,
  };
}

function pctError(estimate: number, reference: number): number {
  if (reference === 0) return estimate === 0 ? 0 : 100;
  return Math.round(((estimate - reference) / reference) * 1000) / 10;
}

function absPctError(estimate: number, reference: number): number {
  return Math.abs(pctError(estimate, reference));
}

function pad(s: string, n: number): string {
  return s.length >= n ? s : s + " ".repeat(n - s.length);
}

function padL(s: string, n: number): string {
  return s.length >= n ? s : " ".repeat(n - s.length) + s;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

interface ClaudeResult {
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  confidence: string;
}

async function analyzeFood(client: Anthropic, description: string): Promise<ClaudeResult> {
  const userPrompt = `Analyze this meal based on the description: "${description}".

Break the meal into individual components. For each component, estimate a typical portion size and calculate its macronutrients separately.

If you have any uncertainty about portion sizes, preparation methods, or ingredients, generate clarification questions.`;

  const response = await client.messages.create({
    model: "claude-sonnet-4-6",
    max_tokens: 1536,
    system: SYSTEM_PROMPT,
    messages: [{ role: "user", content: [{ type: "text", text: userPrompt }] }],
    output_config: {
      format: {
        type: "json_schema",
        schema: MEAL_RESPONSE_SCHEMA,
      },
    },
  });

  const textContent = response.content.find((c) => c.type === "text");
  if (!textContent || textContent.type !== "text") {
    throw new Error("No text response from Claude");
  }

  const cleaned = textContent.text
    .replace(/^```(?:json)?\s*/m, "")
    .replace(/\s*```$/m, "")
    .trim();
  const result = JSON.parse(cleaned);

  // Sum items like the real handler does
  const items = result.items ?? [];
  if (items.length > 0) {
    const totals = items.reduce(
      (acc: any, item: any) => ({
        calories: acc.calories + (item.calories ?? 0),
        proteinG: acc.proteinG + (item.protein_g ?? 0),
        carbsG: acc.carbsG + (item.carbs_g ?? 0),
        fatG: acc.fatG + (item.fat_g ?? 0),
      }),
      { calories: 0, proteinG: 0, carbsG: 0, fatG: 0 }
    );
    return {
      calories: Math.round(totals.calories),
      proteinG: Math.round(totals.proteinG * 10) / 10,
      carbsG: Math.round(totals.carbsG * 10) / 10,
      fatG: Math.round(totals.fatG * 10) / 10,
      confidence: result.confidence ?? "medium",
    };
  }

  return {
    calories: Math.round(result.calories ?? 0),
    proteinG: Math.round((result.protein_g ?? 0) * 10) / 10,
    carbsG: Math.round((result.carbs_g ?? 0) * 10) / 10,
    fatG: Math.round((result.fat_g ?? 0) * 10) / 10,
    confidence: result.confidence ?? "medium",
  };
}

async function main() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error("ERROR: ANTHROPIC_API_KEY not set.");
    console.error("Run with: ANTHROPIC_API_KEY=sk-... bun run test-usda-crossval.ts");
    process.exit(1);
  }

  const client = new Anthropic({ apiKey });

  console.log("=".repeat(120));
  console.log("  USDA Cross-Validation Test: Claude Nutrition Estimates vs USDA SR Legacy Reference Data");
  console.log("=".repeat(120));
  console.log();
  console.log("Analyzing 10 common foods with known USDA values...");
  console.log();

  interface ResultRow {
    food: TestFood;
    claude: ClaudeResult;
    usda: NutritionPer100g;
    reference: NutritionPer100g;
  }

  const results: ResultRow[] = [];

  for (const food of TEST_FOODS) {
    process.stdout.write(`  Analyzing: ${food.description} ... `);
    try {
      const claude = await analyzeFood(client, food.description);
      const usda = scaleUsda(food.usdaKey, food.portionGrams);
      const reference = usda; // For simple single-ingredient foods, reference = USDA
      results.push({ food, claude, usda, reference });
      console.log(`done (${claude.confidence} confidence)`);
    } catch (err: any) {
      console.log(`FAILED: ${err.message}`);
    }
  }

  console.log();
  console.log("=".repeat(120));
  console.log("  DETAILED RESULTS");
  console.log("=".repeat(120));

  const FLAG_THRESHOLD = 15; // % divergence to flag

  let totalClaudeCalErr = 0;
  let totalUsdaCalErr = 0;
  let totalClaudeAbsPctCal = 0;
  let totalUsdaAbsPctCal = 0;
  let totalClaudeAbsPctProtein = 0;
  let totalClaudeAbsPctCarbs = 0;
  let totalClaudeAbsPctFat = 0;
  let flaggedCount = 0;
  let totalClaudeCalDiff = 0;
  let totalUsdaCalDiff = 0;

  for (const row of results) {
    const { food, claude, usda, reference } = row;

    const calErrClaude = pctError(claude.calories, reference.calories);
    const calErrUsda = pctError(usda.calories, reference.calories);
    const protErrClaude = pctError(claude.proteinG, reference.proteinG);
    const protErrUsda = pctError(usda.proteinG, reference.proteinG);
    const carbErrClaude = pctError(claude.carbsG, reference.carbsG);
    const carbErrUsda = pctError(usda.carbsG, reference.carbsG);
    const fatErrClaude = pctError(claude.fatG, reference.fatG);
    const fatErrUsda = pctError(usda.fatG, reference.fatG);

    const flagged = absPctError(claude.calories, reference.calories) > FLAG_THRESHOLD;
    if (flagged) flaggedCount++;

    totalClaudeCalErr += Math.abs(calErrClaude);
    totalUsdaCalErr += Math.abs(calErrUsda);
    totalClaudeAbsPctCal += Math.abs(calErrClaude);
    totalUsdaAbsPctCal += Math.abs(calErrUsda);
    totalClaudeAbsPctProtein += Math.abs(protErrClaude);
    totalClaudeAbsPctCarbs += reference.carbsG > 0 ? Math.abs(carbErrClaude) : 0;
    totalClaudeAbsPctFat += reference.fatG > 0 ? Math.abs(fatErrClaude) : 0;
    totalClaudeCalDiff += claude.calories - reference.calories;
    totalUsdaCalDiff += usda.calories - reference.calories;

    console.log();
    console.log(`${"─".repeat(120)}`);
    console.log(`  ${food.description.toUpperCase()}  (${food.portionLabel})${flagged ? "  ⚠️  FLAGGED (>15% calorie divergence)" : ""}`);
    console.log(`${"─".repeat(120)}`);
    console.log();

    // Header
    console.log(
      `  ${pad("Metric", 16)} ${padL("Claude", 10)} ${padL("USDA-Corr", 10)} ${padL("Reference", 10)} ${padL("Claude %err", 12)} ${padL("USDA %err", 12)}`
    );
    console.log(`  ${"-".repeat(70)}`);

    // Calories
    console.log(
      `  ${pad("Calories", 16)} ${padL(String(claude.calories), 10)} ${padL(String(usda.calories), 10)} ${padL(String(reference.calories), 10)} ${padL(calErrClaude.toFixed(1) + "%", 12)} ${padL(calErrUsda.toFixed(1) + "%", 12)}`
    );
    // Protein
    console.log(
      `  ${pad("Protein (g)", 16)} ${padL(String(claude.proteinG), 10)} ${padL(String(usda.proteinG), 10)} ${padL(String(reference.proteinG), 10)} ${padL(protErrClaude.toFixed(1) + "%", 12)} ${padL(protErrUsda.toFixed(1) + "%", 12)}`
    );
    // Carbs
    console.log(
      `  ${pad("Carbs (g)", 16)} ${padL(String(claude.carbsG), 10)} ${padL(String(usda.carbsG), 10)} ${padL(String(reference.carbsG), 10)} ${padL(carbErrClaude.toFixed(1) + "%", 12)} ${padL(carbErrUsda.toFixed(1) + "%", 12)}`
    );
    // Fat
    console.log(
      `  ${pad("Fat (g)", 16)} ${padL(String(claude.fatG), 10)} ${padL(String(usda.fatG), 10)} ${padL(String(reference.fatG), 10)} ${padL(fatErrClaude.toFixed(1) + "%", 12)} ${padL(fatErrUsda.toFixed(1) + "%", 12)}`
    );
  }

  // ---------------------------------------------------------------------------
  // Summary
  // ---------------------------------------------------------------------------
  const n = results.length;

  console.log();
  console.log("=".repeat(120));
  console.log("  SUMMARY STATISTICS");
  console.log("=".repeat(120));
  console.log();
  console.log(`  Foods tested:                           ${n}`);
  console.log();
  console.log(`  Avg absolute % error (Calories):`);
  console.log(`    Claude alone:                         ${(totalClaudeAbsPctCal / n).toFixed(1)}%`);
  console.log(`    USDA-corrected:                       ${(totalUsdaAbsPctCal / n).toFixed(1)}%`);
  console.log();
  console.log(`  Avg absolute % error (Protein):`)
  console.log(`    Claude alone:                         ${(totalClaudeAbsPctProtein / n).toFixed(1)}%`);
  console.log();

  // Count foods with nonzero carbs/fat for fair average
  const carbFoods = results.filter(r => r.reference.carbsG > 0).length;
  const fatFoods = results.filter(r => r.reference.fatG > 0).length;

  console.log(`  Avg absolute % error (Carbs):`)
  console.log(`    Claude alone:                         ${carbFoods > 0 ? (totalClaudeAbsPctCarbs / carbFoods).toFixed(1) : "N/A"}%  (${carbFoods} foods with carbs)`);
  console.log();
  console.log(`  Avg absolute % error (Fat):`)
  console.log(`    Claude alone:                         ${fatFoods > 0 ? (totalClaudeAbsPctFat / fatFoods).toFixed(1) : "N/A"}%  (${fatFoods} foods with fat)`);
  console.log();
  console.log(`  Items flagged (>15% cal divergence):    ${flaggedCount} / ${n}`);
  console.log();
  console.log(`  Total calorie error across all foods:`);
  console.log(`    Claude:                               ${totalClaudeCalDiff > 0 ? "+" : ""}${totalClaudeCalDiff} cal`);
  console.log(`    USDA-corrected:                       ${totalUsdaCalDiff > 0 ? "+" : ""}${totalUsdaCalDiff} cal`);
  console.log();
  console.log(`  Conclusion:`);

  if (flaggedCount >= 3) {
    console.log(`    Cross-referencing USDA data would meaningfully improve accuracy.`);
    console.log(`    ${flaggedCount} out of ${n} items had >15% calorie error from Claude alone.`);
  } else if (flaggedCount >= 1) {
    console.log(`    Cross-referencing USDA data would provide modest improvement.`);
    console.log(`    ${flaggedCount} out of ${n} items had >15% calorie error from Claude alone.`);
  } else {
    console.log(`    Claude's estimates are very close to USDA values for these simple foods.`);
    console.log(`    Cross-referencing may add more value for complex/composed meals.`);
  }

  console.log();
  console.log("=".repeat(120));
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
