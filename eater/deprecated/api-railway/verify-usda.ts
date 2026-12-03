// Verify all reference table values against USDA FoodData Central API

const API_KEY = process.env["USDA_API_KEY"] || "DEMO_KEY";
const BASE = "https://api.nal.usda.gov/fdc/v1/foods/search";

interface TableEntry {
  name: string;
  query: string;
  cal: number;
  protein: number;
  carbs: number;
  fat: number;
}

const ENTRIES: TableEntry[] = [
  { name: "Chicken breast cooked", query: "chicken broiler breast meat only roasted", cal: 165, protein: 31, carbs: 0, fat: 3.6 },
  { name: "Chicken thigh cooked", query: "chicken broiler thigh meat only roasted", cal: 179, protein: 24.8, carbs: 0, fat: 8.2 },
  { name: "Turkey breast cooked", query: "turkey whole breast meat only roasted", cal: 147, protein: 30.1, carbs: 0, fat: 2.1 },
  { name: "Salmon cooked", query: "salmon atlantic farmed cooked dry heat", cal: 206, protein: 22, carbs: 0, fat: 12.4 },
  { name: "Shrimp cooked", query: "crustaceans shrimp cooked", cal: 99, protein: 24, carbs: 0.2, fat: 0.3 },
  { name: "Ground beef 80/20", query: "beef ground 80 lean 20 fat patty cooked pan-broiled", cal: 246, protein: 24, carbs: 0, fat: 15.9 },
  { name: "Bacon cooked", query: "pork cured bacon cooked broiled pan-fried roasted", cal: 541, protein: 37, carbs: 1.4, fat: 42 },
  { name: "Egg hard-boiled", query: "egg whole cooked hard-boiled", cal: 155, protein: 12.6, carbs: 1.1, fat: 10.6 },
  { name: "Egg scrambled", query: "egg whole cooked scrambled", cal: 149, protein: 10, carbs: 1.6, fat: 11 },
  { name: "Egg fried", query: "egg whole cooked fried", cal: 196, protein: 13.6, carbs: 0.8, fat: 14.8 },
  { name: "White rice cooked", query: "rice white long-grain regular cooked", cal: 130, protein: 2.7, carbs: 28.2, fat: 0.3 },
  { name: "Brown rice cooked", query: "rice brown long-grain cooked", cal: 123, protein: 2.7, carbs: 25.6, fat: 1 },
  { name: "Pasta cooked", query: "pasta cooked enriched without added salt", cal: 158, protein: 5.8, carbs: 30.9, fat: 0.9 },
  { name: "Rice noodles cooked", query: "rice noodles cooked", cal: 108, protein: 0.9, carbs: 24, fat: 0.2 },
  { name: "Bread whole wheat", query: "bread whole-wheat commercially prepared", cal: 252, protein: 12.4, carbs: 42.7, fat: 3.5 },
  { name: "Flour tortilla", query: "tortillas ready-to-bake flour enriched", cal: 306, protein: 8.2, carbs: 49.4, fat: 8 },
  { name: "Oats rolled dry", query: "cereals oats regular quick rolled dry", cal: 379, protein: 13.2, carbs: 67.7, fat: 6.5 },
  { name: "Oatmeal cooked water", query: "cereals oats regular cooked with water without salt", cal: 68, protein: 2.4, carbs: 12, fat: 1.1 },
  { name: "French fries", query: "potatoes french fried frozen oven-heated without salt", cal: 333, protein: 3.6, carbs: 40, fat: 18.7 },
  { name: "Sweet potato baked", query: "sweet potato cooked baked in skin flesh without salt", cal: 90, protein: 2, carbs: 20.7, fat: 0.1 },
  { name: "Banana", query: "bananas raw", cal: 89, protein: 1.1, carbs: 22.8, fat: 0.3 },
  { name: "Avocado", query: "avocados raw all commercial varieties", cal: 160, protein: 2, carbs: 8.5, fat: 14.7 },
  { name: "Apple raw", query: "apples raw golden delicious with skin", cal: 57, protein: 0.3, carbs: 13.6, fat: 0.2 },
  { name: "Blueberries raw", query: "blueberries raw", cal: 57, protein: 0.7, carbs: 14.5, fat: 0.3 },
  { name: "Broccoli cooked", query: "broccoli cooked boiled drained without salt", cal: 35, protein: 2.4, carbs: 7.2, fat: 0.4 },
  { name: "Lettuce romaine", query: "lettuce cos or romaine raw", cal: 17, protein: 1.2, carbs: 3.3, fat: 0.3 },
  { name: "Spinach raw", query: "spinach raw", cal: 23, protein: 2.9, carbs: 3.6, fat: 0.4 },
  { name: "Tomato raw", query: "tomatoes red ripe raw year round average", cal: 18, protein: 0.9, carbs: 3.9, fat: 0.2 },
  { name: "Cheddar cheese", query: "cheese cheddar sharp sliced", cal: 410, protein: 24.2, carbs: 2.1, fat: 33.8 },
  { name: "Mozzarella", query: "cheese mozzarella whole milk", cal: 299, protein: 22.2, carbs: 2.4, fat: 22.1 },
  { name: "Greek yogurt nonfat", query: "yogurt greek plain nonfat", cal: 59, protein: 10.2, carbs: 3.6, fat: 0.4 },
  { name: "Sour cream", query: "cream sour cultured", cal: 198, protein: 2.4, carbs: 4.6, fat: 19.4 },
  { name: "Milk whole", query: "milk whole 3.25% milkfat", cal: 61, protein: 3.2, carbs: 4.8, fat: 3.3 },
  { name: "Butter", query: "butter salted", cal: 717, protein: 0.9, carbs: 0.1, fat: 81.1 },
  { name: "Olive oil", query: "oil olive salad or cooking", cal: 884, protein: 0, carbs: 0, fat: 100 },
  { name: "Peanut butter", query: "peanut butter smooth style without salt", cal: 598, protein: 22.2, carbs: 22.3, fat: 51.4 },
  { name: "Almond milk unsweet", query: "beverages almond milk unsweetened shelf stable", cal: 15, protein: 0.6, carbs: 1.3, fat: 1.1 },
  { name: "Honey", query: "honey", cal: 304, protein: 0.3, carbs: 82.4, fat: 0 },
  { name: "Black beans cooked", query: "beans black mature seeds cooked boiled without salt", cal: 132, protein: 8.9, carbs: 23.7, fat: 0.5 },
  { name: "Tomato sauce", query: "tomato sauce canned no salt added", cal: 24, protein: 1.2, carbs: 5.3, fat: 0.3 },
  { name: "Pepperoni", query: "pepperoni beef and pork sliced", cal: 504, protein: 19.2, carbs: 1.2, fat: 46.3 },
  { name: "Tofu firm", query: "tofu firm prepared with calcium sulfate", cal: 144, protein: 17.3, carbs: 2.8, fat: 8.7 },
  { name: "Soy sauce", query: "soy sauce made from soy wheat shoyu", cal: 53, protein: 8.1, carbs: 4.9, fat: 0.6 },
  { name: "Mustard", query: "mustard prepared yellow", cal: 60, protein: 3.7, carbs: 5.8, fat: 3.3 },
];

async function lookup(entry: TableEntry): Promise<any> {
  const url = `${BASE}?query=${encodeURIComponent(entry.query)}&dataType=SR%20Legacy&pageSize=3&api_key=${API_KEY}`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const data = await resp.json() as any;
  if (!data.foods || data.foods.length === 0) return null;

  const food = data.foods[0];
  const nutrients: Record<string, number> = {};
  for (const n of food.foodNutrients) {
    if (n.nutrientName === "Energy" && n.unitName === "KCAL") nutrients.cal = n.value;
    if (n.nutrientName === "Protein") nutrients.protein = n.value;
    if (n.nutrientName === "Carbohydrate, by difference") nutrients.carbs = n.value;
    if (n.nutrientName === "Total lipid (fat)") nutrients.fat = n.value;
  }
  return { description: food.description, fdcId: food.fdcId, ...nutrients };
}

function pad(s: string, n: number) { return s.length >= n ? s.slice(0, n) : s + " ".repeat(n - s.length); }
function rpad(s: string, n: number) { return s.length >= n ? s.slice(0, n) : " ".repeat(n - s.length) + s; }

async function main() {
  console.log(`Using API key: ${API_KEY.slice(0, 6)}...\n`);
  console.log(
    pad("Food", 24) +
    rpad("Our Cal", 8) + rpad("USDA", 8) +
    rpad("Our P", 7) + rpad("USDA", 7) +
    rpad("Our C", 7) + rpad("USDA", 7) +
    rpad("Our F", 7) + rpad("USDA", 7) +
    "  USDA Description"
  );
  console.log("-".repeat(140));

  const issues: string[] = [];

  for (const e of ENTRIES) {
    try {
      const usda = await lookup(e);
      if (!usda) {
        console.log(pad(e.name, 24) + "  NOT FOUND");
        issues.push(`${e.name}: NOT FOUND in USDA`);
        continue;
      }

      const calOff = Math.abs(e.cal - (usda.cal || 0)) > 5;
      const pOff = Math.abs(e.protein - (usda.protein || 0)) > 1;
      const cOff = Math.abs(e.carbs - (usda.carbs || 0)) > 1;
      const fOff = Math.abs(e.fat - (usda.fat || 0)) > 1;
      const flag = (calOff || pOff || cOff || fOff) ? " <<<" : "";

      const line = pad(e.name, 24) +
        rpad(String(e.cal), 8) + rpad(String(usda.cal ?? "?"), 8) +
        rpad(String(e.protein), 7) + rpad(String(usda.protein ?? "?"), 7) +
        rpad(String(e.carbs), 7) + rpad(String(usda.carbs ?? "?"), 7) +
        rpad(String(e.fat), 7) + rpad(String(usda.fat ?? "?"), 7) +
        "  " + (usda.description || "").slice(0, 55) + flag;
      console.log(line);

      if (flag) {
        const diffs: string[] = [];
        if (calOff) diffs.push(`cal: ours=${e.cal} usda=${usda.cal}`);
        if (pOff) diffs.push(`P: ours=${e.protein} usda=${usda.protein}`);
        if (cOff) diffs.push(`C: ours=${e.carbs} usda=${usda.carbs}`);
        if (fOff) diffs.push(`F: ours=${e.fat} usda=${usda.fat}`);
        issues.push(`${e.name}: ${diffs.join(", ")}`);
      }
    } catch (err: any) {
      console.log(pad(e.name, 24) + `  ERROR: ${err.message}`);
      issues.push(`${e.name}: ERROR ${err.message}`);
    }
  }

  console.log("\n" + "=".repeat(80));
  if (issues.length === 0) {
    console.log("ALL VALUES VERIFIED - no significant discrepancies found");
  } else {
    console.log(`FOUND ${issues.length} DISCREPANCIES (thresholds: cal >5, macros >1g):`);
    for (const issue of issues) {
      console.log(`  ! ${issue}`);
    }
  }
}

main().catch(console.error);
