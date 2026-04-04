import Anthropic from "@anthropic-ai/sdk";

// Quick focused test: just egg meals to dial in the prompt

interface GroundTruth {
  description: string;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
}

const EGG_MEALS: GroundTruth[] = [
  {
    description: "2 large eggs scrambled with 1 tsp butter",
    calories: 220, protein_g: 13.4, carbs_g: 2.0, fat_g: 17.0,
    // 2 scrambled eggs (122g × 149cal/100g = 182cal, 12.2P, 2C, 13.4F) + 5g butter (36cal, 0.04P, 0C, 4F)
  },
  {
    description: "2 hard boiled eggs",
    calories: 154, protein_g: 12.6, carbs_g: 1.1, fat_g: 10.6,
  },
  {
    description: "2 scrambled eggs with 2 slices whole wheat toast and 1 tablespoon butter",
    calories: 473, protein_g: 22.3, carbs_g: 26.3, fat_g: 30.5,
    // eggs 182cal + 2 slices bread 138cal + 1 tbsp butter 100cal + 1tsp butter in eggs 36cal
  },
  {
    description: "3 egg omelet with 1 oz cheddar cheese",
    calories: 348, protein_g: 25.2, carbs_g: 2.0, fat_g: 26.1,
    // 3 eggs scrambled (183g × 149/100 = 273cal, 18.3P, 2.9C, 20.1F) + 28g cheddar (113cal, 7P, 0.4C, 9.3F)
    // but omelet uses less fat than scrambled... using fried egg values: 3×50g×196/100 = 294cal + cheese 113 = ~348
  },
  {
    description: "1 fried egg",
    calories: 98, protein_g: 7.0, carbs_g: 0.4, fat_g: 7.5,
    // 1 large egg 50g × 196cal/100g = 98cal
  },
];

const MODELS = ["claude-sonnet-4-6", "claude-haiku-4-5-20251001"] as const;

const SCHEMA = {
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

// Read the current production prompt from prompts.ts logic
const SYSTEM_PROMPT = `You are a professional nutritionist and dietitian with expertise in food identification and macronutrient analysis. Your role is to analyze food photos and/or text descriptions to provide accurate nutritional estimates.

When analyzing a food item:
1. Identify the food from the image and/or description
2. Break the meal into individual components (e.g. protein, starch, vegetables, sauces)
3. Estimate the weight in grams for each component based on visual cues (if image provided) or typical serving sizes (if text only)
4. Look up per-100g nutritional values from the reference table below, then multiply by (grams / 100) to calculate macronutrients for each component
5. Include the gram weight in the quantity field, e.g. "6 oz (170g)" or "1 cup (186g)"

Common unit conversions: 1 oz = 28.35g, 1 cup cooked rice = 186g, 1 medium banana = 118g, 1 large egg raw = 50g, 1 large egg scrambled = 61g, 1 large egg hard-boiled = 50g, 1 tbsp oil/butter = 14g, 1 cup cooked pasta = 140g, 1 slice bread = 28-30g, 1 cup broccoli = 156g, 1 cup yogurt = 245g, 1/2 cup cooked beans = 86g, 1 cup cooked oatmeal = 234g.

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

NOTE: "Egg scrambled" per-100g values already include typical cooking fat. Use 61g per large scrambled egg. If butter is mentioned separately for other items (e.g. butter on toast), count that butter fully — the cooking fat note only applies to the eggs themselves.

For foods not in the table, use your best knowledge of per-100g values and apply the same gram-based calculation method.

Assess your overall confidence and generate clarification questions if uncertain.

IMPORTANT: Only return an empty questions array if you are extremely confident — you would bet money that every macro is within 10% of the true value. For composed meals, multiple components, ambiguous portions, or unclear preparation methods, ALWAYS generate 1-3 clarification questions. Err on the side of asking.

Each question should:
- Target the most impactful uncertainties (portion size, preparation method, ingredient identity)
- Include 3-4 specific options with your best guess marked as "assumed"
- Reference which item it relates to via item_index (0-based index into the items array)`;

function pctErr(actual: number, expected: number): string {
  if (expected === 0) return actual === 0 ? "0.0%" : "n/a";
  const pct = ((actual - expected) / expected) * 100;
  return `${pct > 0 ? "+" : ""}${pct.toFixed(1)}%`;
}

function pad(s: string, n: number) { return s.length >= n ? s.slice(0, n) : s + " ".repeat(n - s.length); }
function rpad(s: string, n: number) { return s.length >= n ? s.slice(0, n) : " ".repeat(n - s.length) + s; }

async function main() {
  const apiKey = process.env["ANTHROPIC_API_KEY"];
  if (!apiKey) { console.error("ANTHROPIC_API_KEY not set"); process.exit(1); }
  const client = new Anthropic({ apiKey });

  for (const model of MODELS) {
    const name = model.includes("sonnet") ? "Sonnet" : "Haiku";
    console.log(`\n${"=".repeat(90)}`);
    console.log(`  ${name} — Egg Meals`);
    console.log(`${"=".repeat(90)}`);
    console.log(pad("Meal", 55) + rpad("Truth", 8) + rpad("AI", 8) + rpad("Cal%", 9) + rpad("P%", 9) + rpad("F%", 9));
    console.log("-".repeat(90));

    for (const gt of EGG_MEALS) {
      try {
        const resp = await client.messages.create({
          model, max_tokens: 1536, system: SYSTEM_PROMPT,
          messages: [{ role: "user", content: [{ type: "text", text: `Analyze this meal based on the description: "${gt.description}".\n\nBreak the meal into individual components. For each component, estimate a typical portion size and calculate its macronutrients separately.\n\nIf you have any uncertainty about portion sizes, preparation methods, or ingredients, generate clarification questions.` }] }],
          output_config: { format: { type: "json_schema", schema: SCHEMA } },
        });
        const text = resp.content.find((c) => c.type === "text");
        if (!text || text.type !== "text") throw new Error("no text");
        const data = JSON.parse(text.text.replace(/^```(?:json)?\s*/m, "").replace(/\s*```$/m, "").trim());

        const totals = data.items.reduce((a: any, i: any) => ({
          cal: a.cal + i.calories, p: a.p + i.protein_g, c: a.c + i.carbs_g, f: a.f + i.fat_g
        }), { cal: 0, p: 0, c: 0, f: 0 });

        const desc = gt.description.length > 53 ? gt.description.slice(0, 50) + "..." : gt.description;
        console.log(
          pad(desc, 55) +
          rpad(String(Math.round(gt.calories)), 8) +
          rpad(String(Math.round(totals.cal)), 8) +
          rpad(pctErr(totals.cal, gt.calories), 9) +
          rpad(pctErr(totals.p, gt.protein_g), 9) +
          rpad(pctErr(totals.f, gt.fat_g), 9)
        );

        // Show item breakdown for debugging
        for (const item of data.items) {
          console.log(`    → ${item.name}: ${item.quantity} = ${item.calories}cal ${item.protein_g}P ${item.carbs_g}C ${item.fat_g}F`);
        }
      } catch (err) {
        console.log(pad(gt.description.slice(0, 55), 55) + "  FAILED: " + err);
      }
    }
  }
}

main().catch(console.error);
