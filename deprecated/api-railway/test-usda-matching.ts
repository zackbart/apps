import Anthropic from "@anthropic-ai/sdk";

const SYSTEM_PROMPT = `You are a professional nutritionist and dietitian with expertise in food identification and macronutrient analysis. Your role is to analyze food photos and/or text descriptions to provide accurate nutritional estimates.

When analyzing a food item:
1. Identify the food from the image and/or description
2. Break the meal into individual components (e.g. protein, starch, vegetables, sauces)
3. Estimate portion size for each component based on visual cues (if image provided) or typical serving sizes (if text only)
4. Calculate macronutrients for each component separately
5. Assess your overall confidence and generate clarification questions if uncertain

For each item, also include a \`usda_search_term\` field containing the best USDA FoodData Central search term for looking up this food's nutrition data. Use USDA Standard Reference naming conventions (e.g., 'Chicken, broilers or fryers, breast, meat only, cooked, roasted').

IMPORTANT: Only return an empty questions array if you are extremely confident — you would bet money that every macro is within 10% of the true value. For composed meals, multiple components, ambiguous portions, or unclear preparation methods, ALWAYS generate 1-3 clarification questions. Err on the side of asking.

Each question should:
- Target the most impactful uncertainties (portion size, preparation method, ingredient identity)
- Include 3-4 specific options with your best guess marked as "assumed"
- Reference which item it relates to via item_index (0-based index into the items array)

Always use US customary units for portions and question options (ounces, cups, tablespoons, pieces). Never use metric units like milliliters or grams for portion sizes.`;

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
          usda_search_term: { type: "string" as const },
        },
        required: [
          "name",
          "quantity",
          "calories",
          "protein_g",
          "carbs_g",
          "fat_g",
          "usda_search_term",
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

const MEAL_DESCRIPTIONS = [
  "6 oz grilled chicken breast",
  "1 cup cooked white rice",
  "a medium banana",
  "two scrambled eggs with butter",
  "5 oz salmon fillet",
  "a flour tortilla",
  "1 tablespoon olive oil",
  "1 cup plain greek yogurt",
  "half an avocado",
  "1 cup steamed broccoli",
];

interface ClaudeItem {
  name: string;
  quantity: string;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  usda_search_term: string;
}

interface UsdaFood {
  description: string;
  fdcId: number;
  dataType: string;
}

interface UsdaSearchResponse {
  foods: UsdaFood[];
  totalHits: number;
}

async function queryUsda(searchTerm: string): Promise<UsdaFood[]> {
  const url = new URL("https://api.nal.usda.gov/fdc/v1/foods/search");
  url.searchParams.set("query", searchTerm);
  url.searchParams.set("dataType", "SR Legacy,Foundation");
  url.searchParams.set("pageSize", "3");
  url.searchParams.set("api_key", "DEMO_KEY");

  const resp = await fetch(url.toString());
  if (!resp.ok) {
    console.error(
      `USDA API error: ${resp.status} ${resp.statusText} for "${searchTerm}"`
    );
    return [];
  }
  const data = (await resp.json()) as UsdaSearchResponse;
  return data.foods ?? [];
}

function checkReasonableMatch(
  foodDescription: string,
  claudeName: string,
  usdaDescription: string
): boolean {
  const normalize = (s: string) =>
    s
      .toLowerCase()
      .replace(/[,.\-()]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2);

  // Extract key food words from the original description and Claude's name
  const sourceWords = [
    ...new Set([...normalize(foodDescription), ...normalize(claudeName)]),
  ];

  const usdaLower = usdaDescription.toLowerCase();

  // Check if at least one key food word appears in the USDA result
  const foodKeywords = sourceWords.filter(
    (w) =>
      ![
        "cup",
        "cups",
        "tablespoon",
        "tbsp",
        "medium",
        "half",
        "two",
        "with",
        "the",
        "and",
        "grilled",
        "steamed",
        "cooked",
        "plain",
        "flour",
      ].includes(w)
  );

  const matches = foodKeywords.filter((w) => usdaLower.includes(w));
  return matches.length > 0;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error("ANTHROPIC_API_KEY is not set. Run with:");
    console.error(
      "  ANTHROPIC_API_KEY=sk-... bun run test-usda-matching.ts"
    );
    process.exit(1);
  }

  const client = new Anthropic();

  console.log("=== USDA Matching Test ===\n");
  console.log(`Sending ${MEAL_DESCRIPTIONS.length} meals to Claude...\n`);

  // Collect all Claude results first
  const allItems: Array<{
    description: string;
    items: ClaudeItem[];
  }> = [];

  for (const description of MEAL_DESCRIPTIONS) {
    console.log(`  Analyzing: "${description}"...`);
    const response = await client.messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 1536,
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: `Analyze this meal based on the description: "${description}".

Break the meal into individual components. For each component, estimate a typical portion size and calculate its macronutrients separately.

If you have any uncertainty about portion sizes, preparation methods, or ingredients, generate clarification questions.`,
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
      console.error(`  No text response for "${description}"`);
      continue;
    }

    try {
      const result = JSON.parse(textContent.text);
      allItems.push({ description, items: result.items ?? [] });
    } catch {
      console.error(`  Failed to parse response for "${description}"`);
    }
  }

  console.log("\nQuerying USDA FoodData Central API...\n");

  // Now query USDA for each item
  type ResultRow = {
    description: string;
    claudeName: string;
    usdaSearchTerm: string;
    topUsdaResult: string;
    match: boolean;
  };

  const results: ResultRow[] = [];

  for (const { description, items } of allItems) {
    for (const item of items) {
      console.log(`  USDA lookup: "${item.usda_search_term}"...`);
      const usdaFoods = await queryUsda(item.usda_search_term);
      await sleep(2500); // Rate limit: 2.5s between calls

      const topResult =
        usdaFoods.length > 0 ? usdaFoods[0].description : "(no results)";
      const isMatch =
        usdaFoods.length > 0
          ? checkReasonableMatch(description, item.name, topResult)
          : false;

      results.push({
        description,
        claudeName: item.name,
        usdaSearchTerm: item.usda_search_term,
        topUsdaResult: topResult,
        match: isMatch,
      });
    }
  }

  // Print comparison table
  console.log("\n" + "=".repeat(160));
  console.log("COMPARISON TABLE");
  console.log("=".repeat(160));

  const col1 = 32; // Food Description
  const col2 = 28; // Claude Item Name
  const col3 = 50; // USDA Search Term
  const col4 = 55; // Top USDA Result
  const col5 = 7; // Match

  console.log(
    "Food Description".padEnd(col1) +
      "Claude Item Name".padEnd(col2) +
      "USDA Search Term".padEnd(col3) +
      "Top USDA Result".padEnd(col4) +
      "Match"
  );
  console.log("-".repeat(160));

  for (const row of results) {
    const desc = row.description.slice(0, col1 - 2).padEnd(col1);
    const name = row.claudeName.slice(0, col2 - 2).padEnd(col2);
    const term = row.usdaSearchTerm.slice(0, col3 - 2).padEnd(col3);
    const usda = row.topUsdaResult.slice(0, col4 - 2).padEnd(col4);
    const match = row.match ? "YES" : "NO";
    console.log(`${desc}${name}${term}${usda}${match}`);
  }

  console.log("=".repeat(160));

  const matchCount = results.filter((r) => r.match).length;
  console.log(
    `\nMatch rate: ${matchCount}/${results.length} (${Math.round((matchCount / results.length) * 100)}%)`
  );

  // Print detailed view for non-matches
  const nonMatches = results.filter((r) => !r.match);
  if (nonMatches.length > 0) {
    console.log(`\n--- NON-MATCHES (${nonMatches.length}) ---`);
    for (const row of nonMatches) {
      console.log(`\n  Food: "${row.description}"`);
      console.log(`  Claude name: "${row.claudeName}"`);
      console.log(`  USDA search term: "${row.usdaSearchTerm}"`);
      console.log(`  Top USDA result: "${row.topUsdaResult}"`);
    }
  }
}

main().catch(console.error);
