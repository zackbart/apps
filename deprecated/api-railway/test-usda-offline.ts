import Anthropic from "@anthropic-ai/sdk";

// =============================================================================
// USDA SR Legacy Reference Table (~30 common foods, per 100g)
// =============================================================================

interface USDAEntry {
  name: string;
  cal: number;
  protein: number;
  carbs: number;
  fat: number;
}

const USDA_TABLE: USDAEntry[] = [
  { name: "chicken breast cooked", cal: 165, protein: 31, carbs: 0, fat: 3.6 },
  { name: "chicken thigh cooked", cal: 209, protein: 26, carbs: 0, fat: 10.9 },
  { name: "white rice cooked", cal: 130, protein: 2.7, carbs: 28.2, fat: 0.3 },
  { name: "brown rice cooked", cal: 123, protein: 2.7, carbs: 25.6, fat: 1.0 },
  { name: "banana raw", cal: 89, protein: 1.1, carbs: 22.8, fat: 0.3 },
  { name: "salmon atlantic cooked", cal: 208, protein: 20.4, carbs: 0, fat: 13.4 },
  { name: "egg whole scrambled", cal: 149, protein: 10, carbs: 1.6, fat: 11 },
  { name: "broccoli cooked", cal: 35, protein: 2.4, carbs: 7.2, fat: 0.4 },
  { name: "olive oil", cal: 884, protein: 0, carbs: 0, fat: 100 },
  { name: "flour tortilla", cal: 312, protein: 8.2, carbs: 51.6, fat: 8.0 },
  { name: "cheddar cheese", cal: 403, protein: 24.9, carbs: 1.3, fat: 33.1 },
  { name: "greek yogurt nonfat", cal: 59, protein: 10.2, carbs: 3.6, fat: 0.4 },
  { name: "avocado raw", cal: 160, protein: 2, carbs: 8.5, fat: 14.7 },
  { name: "black beans cooked", cal: 132, protein: 8.9, carbs: 23.7, fat: 0.5 },
  { name: "butter salted", cal: 717, protein: 0.9, carbs: 0.1, fat: 81.1 },
  { name: "bread whole wheat", cal: 247, protein: 13, carbs: 41, fat: 3.4 },
  { name: "pasta cooked", cal: 131, protein: 5, carbs: 25, fat: 1.1 },
  { name: "ground beef 80 lean cooked", cal: 254, protein: 26, carbs: 0, fat: 17.2 },
  { name: "mozzarella cheese", cal: 280, protein: 28, carbs: 3.1, fat: 17 },
  { name: "bacon cooked", cal: 541, protein: 37, carbs: 1.4, fat: 42 },
  { name: "peanut butter", cal: 588, protein: 25, carbs: 20, fat: 50 },
  { name: "sour cream", cal: 193, protein: 2.1, carbs: 4.6, fat: 19.4 },
  { name: "tomato sauce", cal: 29, protein: 1.3, carbs: 5.4, fat: 0.5 },
  { name: "lettuce romaine", cal: 17, protein: 1.2, carbs: 3.3, fat: 0.3 },
  { name: "shrimp cooked", cal: 99, protein: 24, carbs: 0.2, fat: 0.3 },
  { name: "french fries", cal: 312, protein: 3.4, carbs: 41, fat: 15 },
  { name: "rice noodles cooked", cal: 109, protein: 0.9, carbs: 25.2, fat: 0.2 },
  { name: "pepperoni", cal: 494, protein: 22.4, carbs: 2.1, fat: 43.9 },
  { name: "oats rolled dry", cal: 379, protein: 13.2, carbs: 67.7, fat: 6.5 },
  { name: "almond milk unsweetened", cal: 15, protein: 0.6, carbs: 0.3, fat: 1.1 },
];

// =============================================================================
// Fuzzy Matching
// =============================================================================

const STOP_WORDS = new Set([
  "with", "and", "the", "a", "of", "in", "for", "or", "on", "to", "some",
]);
const PREP_WORDS = new Set([
  "grilled", "baked", "fried", "steamed", "roasted", "raw", "cooked",
  "fresh", "homemade", "sauteed", "boiled", "broiled", "pan", "deep",
  "crispy", "sliced", "diced", "chopped", "minced", "dried",
]);

function tokenize(s: string): { tokens: string[]; prepTokens: string[] } {
  const all = s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const tokens: string[] = [];
  const prepTokens: string[] = [];
  for (const t of all) {
    if (STOP_WORDS.has(t)) continue;
    if (PREP_WORDS.has(t)) {
      prepTokens.push(t);
    } else {
      tokens.push(t);
    }
  }
  return { tokens, prepTokens };
}

interface MatchResult {
  entry: USDAEntry;
  score: number;
}

function fuzzyMatch(claudeName: string): MatchResult {
  const { tokens: queryTokens } = tokenize(claudeName);
  let bestScore = 0;
  let bestEntry = USDA_TABLE[0];

  for (const entry of USDA_TABLE) {
    const { tokens: refTokens } = tokenize(entry.name);
    const overlap = queryTokens.filter((t) => refTokens.includes(t)).length;
    const maxLen = Math.max(queryTokens.length, refTokens.length);
    const score = maxLen > 0 ? overlap / maxLen : 0;
    if (score > bestScore) {
      bestScore = score;
      bestEntry = entry;
    }
  }

  return { entry: bestEntry, score: bestScore };
}

// =============================================================================
// Quantity → Grams Estimation
// =============================================================================

function estimateGrams(quantity: string, matchedFood: string): number {
  const q = quantity.toLowerCase();

  // Try to extract a numeric value
  const numMatch = q.match(
    /(\d+\.?\d*)\s*(oz|ounce|cup|cups|tbsp|tablespoon|tsp|teaspoon|slice|slices|medium|large|small|piece|pieces|g|gram|lb|pound)?/
  );

  let num = 1;
  let unit = "";
  if (numMatch) {
    num = parseFloat(numMatch[1]);
    unit = (numMatch[2] || "").replace(/s$/, "");
  }

  // Check for word numbers
  const wordNums: Record<string, number> = {
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
    seven: 7, eight: 8, nine: 9, ten: 10, half: 0.5,
  };
  for (const [word, val] of Object.entries(wordNums)) {
    if (q.includes(word) && num === 1 && !numMatch) {
      num = val;
      break;
    }
  }

  // Unit-based conversions
  if (unit === "oz" || unit === "ounce") return num * 28.35;
  if (unit === "lb" || unit === "pound") return num * 453.6;
  if (unit === "g" || unit === "gram") return num;
  if (unit === "tbsp" || unit === "tablespoon") return num * 14;
  if (unit === "tsp" || unit === "teaspoon") return num * 5;

  if (unit === "cup") {
    // Specific cup weights for different foods
    if (matchedFood.includes("rice")) return num * 186;
    if (matchedFood.includes("pasta") || matchedFood.includes("noodle")) return num * 140;
    if (matchedFood.includes("bean")) return num * 172;
    if (matchedFood.includes("broccoli")) return num * 91;
    if (matchedFood.includes("lettuce")) return num * 47;
    if (matchedFood.includes("oat")) return num * 80;
    if (matchedFood.includes("yogurt")) return num * 245;
    if (matchedFood.includes("milk")) return num * 240;
    if (matchedFood.includes("sauce")) return num * 245;
    if (matchedFood.includes("sour cream")) return num * 230;
    if (matchedFood.includes("cheese")) return num * 113;
    return num * 150; // generic cup
  }

  if (unit === "slice") {
    if (matchedFood.includes("bread")) return num * 28;
    if (matchedFood.includes("bacon")) return num * 8;
    if (matchedFood.includes("cheese")) return num * 28;
    if (matchedFood.includes("pepperoni")) return num * 3;
    return num * 30;
  }

  // Item-based defaults (no explicit unit)
  if (matchedFood.includes("egg")) return num * 61; // 1 large scrambled egg ~61g
  if (matchedFood.includes("banana")) return num * 118;
  if (matchedFood.includes("tortilla")) return num * 45;
  if (matchedFood.includes("avocado")) return num * 150; // 1 medium avocado flesh

  // Fallback: "serving" or unrecognized → estimate ~150g
  if (q.includes("serving") || q.includes("portion")) return num * 150;
  if (q.includes("fillet")) return num * 170;
  if (q.includes("patty") || q.includes("pattie")) return num * 113;
  if (q.includes("bun")) return num * 43;

  // Generic fallback
  return num * 100;
}

// =============================================================================
// Anthropic API Call — same schema/prompt as production
// =============================================================================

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
  description: string
): Promise<ClaudeResponse> {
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
    throw new Error("No text response from AI");
  }

  const cleaned = textContent.text
    .replace(/^```(?:json)?\s*/m, "")
    .replace(/\s*```$/m, "")
    .trim();
  return JSON.parse(cleaned) as ClaudeResponse;
}

// =============================================================================
// Main Script
// =============================================================================

const MEALS = [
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

interface ItemResult {
  meal: string;
  claudeItem: string;
  quantity: string;
  matchName: string;
  matchScore: number;
  claudeCal: number;
  usdaCal: number;
  diffPct: number;
}

interface MealResult {
  meal: string;
  claudeTotal: number;
  usdaTotal: number;
  diff: number;
  diffPct: number;
  matchedCount: number;
  totalItems: number;
}

async function main() {
  const apiKey = process.env["ANTHROPIC_API_KEY"];
  if (!apiKey) {
    console.error("ANTHROPIC_API_KEY not set");
    process.exit(1);
  }

  const client = new Anthropic({ apiKey });

  const allItems: ItemResult[] = [];
  const mealResults: MealResult[] = [];

  console.log("Analyzing 15 meals via Claude API...\n");

  for (let i = 0; i < MEALS.length; i++) {
    const meal = MEALS[i];
    console.log(`  [${i + 1}/15] ${meal}...`);

    let response: ClaudeResponse;
    try {
      response = await analyzeMeal(client, meal);
    } catch (err) {
      console.error(`    ERROR: ${err}`);
      continue;
    }

    let mealClaudeTotal = 0;
    let mealUsdaTotal = 0;
    let matchedCount = 0;

    for (const item of response.items) {
      const match = fuzzyMatch(item.name);
      const grams = estimateGrams(item.quantity, match.entry.name);
      const usdaCal = Math.round((match.entry.cal * grams) / 100);
      const diffPct =
        usdaCal > 0
          ? Math.round(((item.calories - usdaCal) / usdaCal) * 100)
          : 0;

      allItems.push({
        meal,
        claudeItem: item.name,
        quantity: item.quantity,
        matchName: match.entry.name,
        matchScore: match.score,
        claudeCal: Math.round(item.calories),
        usdaCal,
        diffPct,
      });

      mealClaudeTotal += Math.round(item.calories);
      mealUsdaTotal += usdaCal;
      if (match.score > 0.5) matchedCount++;
    }

    const mealDiff = mealClaudeTotal - mealUsdaTotal;
    const mealDiffPct =
      mealUsdaTotal > 0 ? Math.round((mealDiff / mealUsdaTotal) * 100) : 0;

    mealResults.push({
      meal,
      claudeTotal: mealClaudeTotal,
      usdaTotal: mealUsdaTotal,
      diff: mealDiff,
      diffPct: mealDiffPct,
      matchedCount,
      totalItems: response.items.length,
    });
  }

  // =========================================================================
  // Section A: Per-Item Matching Results
  // =========================================================================
  console.log("\n" + "=".repeat(140));
  console.log("SECTION A: Per-Item Matching Results");
  console.log("=".repeat(140));
  console.log(
    padR("Meal", 45) +
      padR("Claude Item", 30) +
      padR("Qty", 20) +
      padR("Match → USDA Entry", 30) +
      padR("Score", 7) +
      padR("Claude", 8) +
      padR("USDA", 8) +
      padR("Diff%", 8)
  );
  console.log("-".repeat(140));

  for (const r of allItems) {
    const mealShort = r.meal.length > 43 ? r.meal.slice(0, 40) + "..." : r.meal;
    const itemShort =
      r.claudeItem.length > 28
        ? r.claudeItem.slice(0, 25) + "..."
        : r.claudeItem;
    const qtyShort =
      r.quantity.length > 18 ? r.quantity.slice(0, 15) + "..." : r.quantity;
    const matchShort =
      r.matchName.length > 28
        ? r.matchName.slice(0, 25) + "..."
        : r.matchName;

    console.log(
      padR(mealShort, 45) +
        padR(itemShort, 30) +
        padR(qtyShort, 20) +
        padR(matchShort, 30) +
        padR(r.matchScore.toFixed(2), 7) +
        padR(String(r.claudeCal), 8) +
        padR(String(r.usdaCal), 8) +
        padR(`${r.diffPct > 0 ? "+" : ""}${r.diffPct}%`, 8)
    );
  }

  // =========================================================================
  // Section B: Per-Meal Totals
  // =========================================================================
  console.log("\n" + "=".repeat(120));
  console.log("SECTION B: Per-Meal Totals");
  console.log("=".repeat(120));
  console.log(
    padR("Meal", 55) +
      padR("Claude Cal", 12) +
      padR("USDA Cal", 12) +
      padR("Diff", 10) +
      padR("Diff%", 8) +
      padR("Matched", 10)
  );
  console.log("-".repeat(120));

  for (const r of mealResults) {
    const mealShort = r.meal.length > 53 ? r.meal.slice(0, 50) + "..." : r.meal;
    console.log(
      padR(mealShort, 55) +
        padR(String(r.claudeTotal), 12) +
        padR(String(r.usdaTotal), 12) +
        padR(
          `${r.diff > 0 ? "+" : ""}${r.diff}`,
          10
        ) +
        padR(`${r.diffPct > 0 ? "+" : ""}${r.diffPct}%`, 8) +
        padR(`${r.matchedCount}/${r.totalItems}`, 10)
    );
  }

  // =========================================================================
  // Section C: Summary Statistics
  // =========================================================================
  const matchedItems = allItems.filter((r) => r.matchScore > 0.5);
  const calErrors = matchedItems.map((r) => r.diffPct);
  const absErrors = calErrors.map(Math.abs);
  const avgError =
    absErrors.length > 0
      ? Math.round(absErrors.reduce((a, b) => a + b, 0) / absErrors.length)
      : 0;

  const sorted = [...absErrors].sort((a, b) => a - b);
  const medianError =
    sorted.length > 0
      ? sorted.length % 2 === 0
        ? Math.round((sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2)
        : sorted[Math.floor(sorted.length / 2)]
      : 0;

  const over20 = matchedItems.filter((r) => Math.abs(r.diffPct) > 20).length;

  const totalClaudeCal = mealResults.reduce((s, r) => s + r.claudeTotal, 0);
  const totalUsdaCal = mealResults.reduce((s, r) => s + r.usdaTotal, 0);
  const totalDiff = totalClaudeCal - totalUsdaCal;

  const overCount = matchedItems.filter((r) => r.diffPct > 0).length;
  const underCount = matchedItems.filter((r) => r.diffPct < 0).length;
  const biasDir =
    overCount > underCount
      ? `OVER-counting (${overCount} over vs ${underCount} under)`
      : underCount > overCount
      ? `UNDER-counting (${underCount} under vs ${overCount} over)`
      : "No clear bias";

  console.log("\n" + "=".repeat(80));
  console.log("SECTION C: Summary Statistics");
  console.log("=".repeat(80));
  console.log(`Total items analyzed:                ${allItems.length}`);
  console.log(
    `Items successfully matched (>0.5):   ${matchedItems.length} / ${allItems.length} (${Math.round((matchedItems.length / allItems.length) * 100)}%)`
  );
  console.log(
    `Average absolute calorie error:      ${avgError}% (matched items only)`
  );
  console.log(`Median absolute calorie error:       ${medianError}%`);
  console.log(
    `Items >20% off from USDA:            ${over20} / ${matchedItems.length} (${matchedItems.length > 0 ? Math.round((over20 / matchedItems.length) * 100) : 0}%)`
  );
  console.log(`Systematic bias direction:           ${biasDir}`);
  console.log(
    `Total calorie error (all meals):     ${totalDiff > 0 ? "+" : ""}${totalDiff} cal (Claude: ${totalClaudeCal}, USDA: ${totalUsdaCal})`
  );
  console.log(
    `Overall percentage error:            ${totalUsdaCal > 0 ? (totalDiff > 0 ? "+" : "") + Math.round((totalDiff / totalUsdaCal) * 100) : 0}%`
  );
  console.log("=".repeat(80));
}

function padR(s: string, len: number): string {
  return s.length >= len ? s : s + " ".repeat(len - s.length);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
