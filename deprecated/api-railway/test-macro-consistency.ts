import Anthropic from "@anthropic-ai/sdk";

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

const MEALS = [
  "a medium banana",
  "6 oz grilled chicken breast",
  "1 cup cooked white rice",
  "two scrambled eggs with butter",
  "chipotle burrito bowl with chicken, rice, black beans, cheese, sour cream, and guacamole",
  "caesar salad with grilled chicken and croutons",
  "a slice of pepperoni pizza",
  "pad thai with shrimp",
  "overnight oats with almond milk, banana, and peanut butter",
  "double cheeseburger with fries",
];

type Item = {
  name: string;
  quantity: string;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
};

type MealResult = {
  name: string;
  items: Item[];
  confidence: string;
  questions: unknown[];
};

function computeCals(protein: number, carbs: number, fat: number): number {
  return protein * 4 + carbs * 4 + fat * 9;
}

async function analyzeMeal(
  client: Anthropic,
  description: string
): Promise<MealResult> {
  const response = await client.messages.create({
    model: "claude-sonnet-4-6",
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
  return JSON.parse(cleaned) as MealResult;
}

function pad(s: string, n: number): string {
  return s.length >= n ? s.slice(0, n) : s + " ".repeat(n - s.length);
}

function rpad(s: string, n: number): string {
  return s.length >= n ? s.slice(0, n) : " ".repeat(n - s.length) + s;
}

async function main() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error(
      "ANTHROPIC_API_KEY not set. Run with:\n  ANTHROPIC_API_KEY=sk-... bun run test-macro-consistency.ts"
    );
    process.exit(1);
  }

  const client = new Anthropic({ apiKey });

  console.log("Analyzing 10 meals for macro-calorie consistency...\n");

  type RowData = {
    description: string;
    name: string;
    items: Array<{
      name: string;
      calories: number;
      protein_g: number;
      carbs_g: number;
      fat_g: number;
      computed: number;
      diff: number;
      pctDiff: number;
    }>;
    totalCals: number;
    totalProtein: number;
    totalCarbs: number;
    totalFat: number;
    totalComputed: number;
    totalDiff: number;
    totalPctDiff: number;
  };

  const results: RowData[] = [];

  for (const desc of MEALS) {
    process.stdout.write(`  Analyzing: ${desc}...`);
    try {
      const result = await analyzeMeal(client, desc);

      let totalCals = 0;
      let totalProtein = 0;
      let totalCarbs = 0;
      let totalFat = 0;

      const itemRows = result.items.map((item) => {
        const computed = computeCals(item.protein_g, item.carbs_g, item.fat_g);
        const diff = item.calories - computed;
        const pctDiff =
          computed === 0 ? 0 : ((item.calories - computed) / computed) * 100;
        totalCals += item.calories;
        totalProtein += item.protein_g;
        totalCarbs += item.carbs_g;
        totalFat += item.fat_g;
        return {
          name: item.name,
          calories: item.calories,
          protein_g: item.protein_g,
          carbs_g: item.carbs_g,
          fat_g: item.fat_g,
          computed: Math.round(computed),
          diff: Math.round(diff),
          pctDiff: Math.round(pctDiff * 10) / 10,
        };
      });

      const totalComputed = computeCals(totalProtein, totalCarbs, totalFat);
      const totalDiff = totalCals - totalComputed;
      const totalPctDiff =
        totalComputed === 0
          ? 0
          : ((totalCals - totalComputed) / totalComputed) * 100;

      results.push({
        description: desc,
        name: result.name,
        items: itemRows,
        totalCals: Math.round(totalCals),
        totalProtein: Math.round(totalProtein * 10) / 10,
        totalCarbs: Math.round(totalCarbs * 10) / 10,
        totalFat: Math.round(totalFat * 10) / 10,
        totalComputed: Math.round(totalComputed),
        totalDiff: Math.round(totalDiff),
        totalPctDiff: Math.round(totalPctDiff * 10) / 10,
      });

      console.log(` done (${result.items.length} items)`);
    } catch (err) {
      console.log(` FAILED: ${err}`);
    }
  }

  // Print results
  console.log("\n" + "=".repeat(120));
  console.log("MACRO-CALORIE CONSISTENCY RESULTS");
  console.log("Formula: computed_cal = protein*4 + carbs*4 + fat*9");
  console.log("=".repeat(120));

  for (const r of results) {
    console.log(
      `\n${"─".repeat(120)}`
    );
    console.log(
      `MEAL: ${r.description}`
    );
    console.log(
      `  Claude's name: ${r.name}`
    );
    console.log(
      `${"─".repeat(120)}`
    );

    // Item-level table
    const hdr = `  ${pad("Item", 35)} ${rpad("Cal", 6)} ${rpad("P(g)", 6)} ${rpad("C(g)", 6)} ${rpad("F(g)", 6)} ${rpad("Computed", 8)} ${rpad("Diff", 6)} ${rpad("Diff%", 7)}`;
    console.log(hdr);
    console.log(`  ${"-".repeat(hdr.length - 2)}`);

    for (const item of r.items) {
      const line = `  ${pad(item.name, 35)} ${rpad(String(item.calories), 6)} ${rpad(String(item.protein_g), 6)} ${rpad(String(item.carbs_g), 6)} ${rpad(String(item.fat_g), 6)} ${rpad(String(item.computed), 8)} ${rpad(String(item.diff), 6)} ${rpad(item.pctDiff.toFixed(1) + "%", 7)}`;
      console.log(line);
    }

    console.log(`  ${"-".repeat(hdr.length - 2)}`);
    const totalLine = `  ${pad("TOTAL", 35)} ${rpad(String(r.totalCals), 6)} ${rpad(String(r.totalProtein), 6)} ${rpad(String(r.totalCarbs), 6)} ${rpad(String(r.totalFat), 6)} ${rpad(String(r.totalComputed), 8)} ${rpad(String(r.totalDiff), 6)} ${rpad(r.totalPctDiff.toFixed(1) + "%", 7)}`;
    console.log(totalLine);
  }

  // Summary
  console.log(`\n${"=".repeat(120)}`);
  console.log("SUMMARY");
  console.log("=".repeat(120));
  console.log(
    `${pad("Meal", 55)} ${rpad("Reported", 8)} ${rpad("Computed", 8)} ${rpad("Diff", 6)} ${rpad("Diff%", 7)}`
  );
  console.log("-".repeat(90));

  let totalAbsDiffSum = 0;
  let totalPctDiffSum = 0;
  for (const r of results) {
    console.log(
      `${pad(r.description, 55)} ${rpad(String(r.totalCals), 8)} ${rpad(String(r.totalComputed), 8)} ${rpad(String(r.totalDiff), 6)} ${rpad(r.totalPctDiff.toFixed(1) + "%", 7)}`
    );
    totalAbsDiffSum += Math.abs(r.totalDiff);
    totalPctDiffSum += Math.abs(r.totalPctDiff);
  }

  console.log("-".repeat(90));
  console.log(
    `Mean absolute diff: ${(totalAbsDiffSum / results.length).toFixed(1)} cal`
  );
  console.log(
    `Mean absolute % diff: ${(totalPctDiffSum / results.length).toFixed(1)}%`
  );
  console.log();
}

main();
