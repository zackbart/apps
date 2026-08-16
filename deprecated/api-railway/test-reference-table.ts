import { execSync, spawnSync } from "child_process";
import { writeFileSync, mkdtempSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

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

const BASE_SYSTEM_PROMPT = `You are a professional nutritionist and dietitian with expertise in food identification and macronutrient analysis. Your role is to analyze food photos and/or text descriptions to provide accurate nutritional estimates.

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

const REFERENCE_TABLE = `
NUTRITION REFERENCE TABLE (per 100g, use for calculations):
Chicken breast cooked: 165cal 31P 0C 3.6F | Chicken thigh cooked: 209cal 26P 0C 10.9F
Salmon cooked: 208cal 20.4P 0C 13.4F | Shrimp cooked: 99cal 24P 0.2C 0.3F
Ground beef 80/20 cooked: 254cal 26P 0C 17.2F | Bacon cooked: 541cal 37P 1.4C 42F
Egg scrambled: 149cal 10P 1.6C 11F | Egg fried: 196cal 14P 0.8C 15F
White rice cooked: 130cal 2.7P 28.2C 0.3F | Brown rice cooked: 123cal 2.7P 25.6C 1F
Pasta cooked: 131cal 5P 25C 1.1F | Rice noodles cooked: 109cal 0.9P 25.2C 0.2F
Bread whole wheat: 247cal 13P 41C 3.4F | Flour tortilla: 312cal 8.2P 51.6C 8F
Oats rolled dry: 379cal 13.2P 67.7C 6.5F | French fries: 312cal 3.4P 41C 15F
Banana: 89cal 1.1P 22.8C 0.3F | Avocado: 160cal 2P 8.5C 14.7F
Broccoli cooked: 35cal 2.4P 7.2C 0.4F | Lettuce romaine: 17cal 1.2P 3.3C 0.3F
Cheddar cheese: 403cal 24.9P 1.3C 33.1F | Mozzarella: 280cal 28P 3.1C 17F
Greek yogurt nonfat: 59cal 10.2P 3.6C 0.4F | Sour cream: 193cal 2.1P 4.6C 19.4F
Butter: 717cal 0.9P 0.1C 81.1F | Olive oil: 884cal 0P 0C 100F
Peanut butter: 588cal 25P 20C 50F | Almond milk unsweetened: 15cal 0.6P 0.3C 1.1F
Black beans cooked: 132cal 8.9P 23.7C 0.5F | Tomato sauce: 29cal 1.3P 5.4C 0.5F
Pepperoni: 494cal 22.4P 2.1C 43.9F

For each item, estimate weight in grams from the portion, then multiply per-100g values. Include gram weight in quantity field, e.g. "6 oz (170g)". Verify: calories ≈ P×4 + C×4 + F×9.`;

const SYSTEM_PROMPT_WITH_TABLE = BASE_SYSTEM_PROMPT + "\n" + REFERENCE_TABLE;

const meals = [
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

const groundTruth: Record<
  number,
  { cal: number; p: number; c: number; f: number }
> = {
  0: { cal: 281, p: 52.7, c: 0, f: 6.1 },
  1: { cal: 242, p: 5, c: 52.5, f: 0.6 },
  2: { cal: 105, p: 1.3, c: 26.9, f: 0.4 },
  3: { cal: 185, p: 10.5, c: 1.6, f: 15.1 },
  4: { cal: 295, p: 29, c: 0, f: 19 },
};

type MealResult = {
  index: number;
  description: string;
  name: string;
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  confidence: string;
  macroMathCal: number;
  macroMathDiff: number;
  hasGramWeights: boolean;
  items: Array<{
    name: string;
    quantity: string;
    calories: number;
    protein_g: number;
    carbs_g: number;
    fat_g: number;
  }>;
};

// Create temp dir for prompt files
const tmpDir = mkdtempSync(join(tmpdir(), "eater-test-"));
const systemPromptFile = join(tmpDir, "system-prompt.txt");
writeFileSync(systemPromptFile, SYSTEM_PROMPT_WITH_TABLE);

function callClaude(userPrompt: string): string {
  const result = spawnSync(
    "claude",
    [
      "--print",
      "--model",
      "claude-sonnet-4-6",
      "--system-prompt-file",
      systemPromptFile,
      "--allowed-tools",
      "",
      "-p",
      userPrompt,
    ],
    {
      encoding: "utf-8",
      timeout: 120000,
      maxBuffer: 1024 * 1024,
      cwd: "/tmp",  // Run from /tmp to avoid project CLAUDE.md and hooks
    },
  );

  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`claude CLI exited with status ${result.status}: ${result.stderr}`);
  }

  return result.stdout.trim();
}

function extractJSON(text: string): any {
  // Try direct parse first
  try {
    return JSON.parse(text);
  } catch {}

  // Strip markdown code fences
  const cleaned = text
    .replace(/^```(?:json)?\s*/m, "")
    .replace(/\s*```$/m, "")
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {}

  // Find the first { and last } for JSON extraction
  const firstBrace = text.indexOf("{");
  const lastBrace = text.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const jsonStr = text.substring(firstBrace, lastBrace + 1);
    return JSON.parse(jsonStr);
  }

  throw new Error("Could not extract JSON from response");
}

function analyzeMeal(description: string, retries = 2): any {
  const userPrompt = `Analyze this meal based on the description: "${description}".

Break the meal into individual components. For each component, estimate a typical portion size and calculate its macronutrients separately.

If you have any uncertainty about portion sizes, preparation methods, or ingredients, generate clarification questions.

CRITICAL: Your entire response must be a single JSON object. No text before or after it. No markdown code fences. The JSON must match this schema:
${JSON.stringify(MEAL_RESPONSE_SCHEMA, null, 2)}`;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const text = callClaude(userPrompt);
      return extractJSON(text);
    } catch (err: any) {
      if (attempt < retries) {
        console.log(`     (retry ${attempt + 1}/${retries}...)`);
        continue;
      }
      throw err;
    }
  }
}

function hasGramWeight(items: Array<{ quantity: string }>): boolean {
  return items.some((item) => /\d+\s*g\b/i.test(item.quantity));
}

function pctError(actual: number, expected: number): string {
  if (expected === 0) {
    return actual === 0 ? "0.0%" : "N/A";
  }
  const err = ((actual - expected) / expected) * 100;
  return `${err >= 0 ? "+" : ""}${err.toFixed(1)}%`;
}

function main() {
  const results: MealResult[] = [];

  console.log("=== REFERENCE TABLE PROMPT VARIANT TEST ===");
  console.log(`Model: claude-sonnet-4-6`);
  console.log(`Testing ${meals.length} meals...\n`);

  for (let i = 0; i < meals.length; i++) {
    const desc = meals[i];
    console.log(`[${i + 1}/${meals.length}] Analyzing: "${desc}"...`);

    try {
      const result = analyzeMeal(desc);

      const items = result.items ?? [];
      const totalCal = items.reduce(
        (s: number, it: any) => s + (it.calories ?? 0),
        0,
      );
      const totalP = items.reduce(
        (s: number, it: any) => s + (it.protein_g ?? 0),
        0,
      );
      const totalC = items.reduce(
        (s: number, it: any) => s + (it.carbs_g ?? 0),
        0,
      );
      const totalF = items.reduce(
        (s: number, it: any) => s + (it.fat_g ?? 0),
        0,
      );

      const macroMathCal = Math.round(totalP * 4 + totalC * 4 + totalF * 9);
      const macroMathDiff = Math.abs(Math.round(totalCal) - macroMathCal);

      const mealResult: MealResult = {
        index: i,
        description: desc,
        name: result.name,
        calories: Math.round(totalCal),
        proteinG: Math.round(totalP * 10) / 10,
        carbsG: Math.round(totalC * 10) / 10,
        fatG: Math.round(totalF * 10) / 10,
        confidence: result.confidence,
        macroMathCal,
        macroMathDiff,
        hasGramWeights: hasGramWeight(items),
        items,
      };

      results.push(mealResult);

      console.log(`  => ${result.name}: ${Math.round(totalCal)} cal`);
      console.log(
        `     P: ${mealResult.proteinG}g  C: ${mealResult.carbsG}g  F: ${mealResult.fatG}g`,
      );
      console.log(
        `     Macro-math: ${macroMathCal} cal (diff: ${macroMathDiff})  Gram weights: ${mealResult.hasGramWeights ? "yes" : "no"}`,
      );
      console.log(
        `     Confidence: ${result.confidence}  Questions: ${(result.questions ?? []).length}`,
      );

      // Show items breakdown
      for (const item of items) {
        console.log(
          `     - ${item.name} (${item.quantity}): ${item.calories}cal ${item.protein_g}P ${item.carbs_g}C ${item.fat_g}F`,
        );
      }

      if (i in groundTruth) {
        const gt = groundTruth[i];
        console.log(
          `     USDA ref: ${gt.cal}cal ${gt.p}P ${gt.c}C ${gt.f}F`,
        );
        console.log(
          `     Error: cal ${pctError(Math.round(totalCal), gt.cal)}  P ${pctError(mealResult.proteinG, gt.p)}  C ${pctError(mealResult.carbsG, gt.c)}  F ${pctError(mealResult.fatG, gt.f)}`,
        );
      }

      console.log();
    } catch (err: any) {
      console.error(
        `  ERROR analyzing meal ${i + 1}:`,
        err.message?.substring(0, 300) || err,
      );
      console.log();
    }
  }

  // Cleanup temp files
  try {
    rmSync(tmpDir, { recursive: true });
  } catch {}

  // ============================================================
  // SUMMARY
  // ============================================================
  console.log("\n" + "=".repeat(70));
  console.log("SUMMARY");
  console.log("=".repeat(70));

  // 1. Simple meal accuracy table
  console.log("\n--- 1. Simple Meal Accuracy (Meals 1-5) ---\n");
  console.log(
    "Meal                                    | Cal(USDA) | Cal(Claude) | Cal Err  | P Err     | C Err     | F Err",
  );
  console.log("-".repeat(110));

  let totalAbsCalError = 0;
  let simpleCount = 0;

  for (let i = 0; i < 5; i++) {
    const r = results.find((r) => r.index === i);
    if (!r) continue;
    const gt = groundTruth[i];
    const calErr = pctError(r.calories, gt.cal);
    const pErr = pctError(r.proteinG, gt.p);
    const cErr = pctError(r.carbsG, gt.c);
    const fErr = pctError(r.fatG, gt.f);
    const absCalErr = Math.abs(r.calories - gt.cal);
    totalAbsCalError += absCalErr;
    simpleCount++;

    const name = r.description.padEnd(40).slice(0, 40);
    console.log(
      `${name}| ${String(gt.cal).padStart(9)} | ${String(r.calories).padStart(11)} | ${calErr.padStart(8)} | ${pErr.padStart(9)} | ${cErr.padStart(9)} | ${fErr.padStart(9)}`,
    );
  }

  // 2. All 15 meals calorie totals
  console.log("\n--- 2. All 15 Meals Calorie Totals ---\n");
  for (const r of results) {
    const gramTag = r.hasGramWeights ? " [g]" : "    ";
    console.log(
      `  ${String(r.index + 1).padStart(2)}. ${r.description.padEnd(65)} ${String(r.calories).padStart(5)} cal${gramTag}  (${r.confidence})`,
    );
  }

  // 3. Avg absolute calorie error for simple meals
  const avgAbsCalError =
    simpleCount > 0 ? (totalAbsCalError / simpleCount).toFixed(1) : "N/A";
  console.log("\n--- 3. Avg Absolute Calorie Error (Simple Meals 1-5) ---");
  console.log(`  ${avgAbsCalError} calories\n`);

  // 4. Macro-math avg consistency
  const avgMacroMathDiff =
    results.length > 0
      ? (
          results.reduce((s, r) => s + r.macroMathDiff, 0) / results.length
        ).toFixed(1)
      : "N/A";
  console.log(
    "--- 4. Macro-Math Consistency (reported cal vs P*4+C*4+F*9) ---",
  );
  console.log(`  Avg absolute difference: ${avgMacroMathDiff} calories`);
  for (const r of results) {
    console.log(
      `    ${String(r.index + 1).padStart(2)}. reported=${r.calories}  computed=${r.macroMathCal}  diff=${r.macroMathDiff}`,
    );
  }

  // 5. Estimated prompt token count
  const promptCharCount = SYSTEM_PROMPT_WITH_TABLE.length;
  const estimatedTokens = Math.round(promptCharCount / 4);
  console.log("\n--- 5. Estimated Prompt Token Count ---");
  console.log(
    `  System prompt: ${promptCharCount} chars / ~${estimatedTokens} tokens`,
  );

  // Gram weight inclusion rate
  const gramWeightCount = results.filter((r) => r.hasGramWeights).length;
  console.log(
    `\n--- Gram Weight Inclusion Rate: ${gramWeightCount}/${results.length} meals (${((gramWeightCount / results.length) * 100).toFixed(0)}%) ---`,
  );
}

main();
